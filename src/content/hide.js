/**
 * Kairos — element hiding (every managed site)
 *
 * 1. Builds one stylesheet from the enabled features of this site's profile
 *    (plus the user's own rules) and keeps it in sync with settings.
 * 2. Marks the page type on <html data-kairos-page="…"> so profiles can scope
 *    selectors to e.g. the home feed of single-page apps.
 *
 * Pure CSS, from document_start. Settings arrive asynchronously, though,
 * often after the first paint, so until they do the page is held
 * transparent: the first frame anyone sees already has the feed hidden.
 * Text-based hiding ("Suggested for you") lives in text-hide.js.
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  const STYLE_ID = 'kairos-hide';
  const HOLD_ID = 'kairos-hold';
  let settings = null;
  let profile = null;

  // ── Hold the first paint until the hiding CSS is in place ──
  // Only while the page is still loading: injected into a page already on
  // screen, holding would blank it instead. Opacity on the root can't be
  // undone by the page's own styles. The timeout covers a storage call that
  // never answers.
  if (document.readyState === 'loading') {
    const hold = document.createElement('style');
    hold.id = HOLD_ID;
    hold.textContent = ':root { opacity: 0 !important; }';
    document.documentElement.appendChild(hold);
    setTimeout(release, 1000);
  }
  function release() {
    document.getElementById(HOLD_ID)?.remove();
  }

  function buildCss(config, features) {
    if (!config || !config.active) return '';
    const rules = [];
    for (const [key, on] of Object.entries(config.toggles)) {
      if (!on) continue;
      const feature = features[key];
      if (!feature) continue;
      // One rule per selector: an unsupported selector then only drops its
      // own rule instead of invalidating the whole list.
      // hideWith: 'visibility' keeps the element's space, so the page layout doesn't shift.
      const decl = feature.hideWith === 'visibility'
        ? 'visibility: hidden !important; pointer-events: none !important;'
        : 'display: none !important;';
      for (const s of feature.selectors || []) rules.push(`${s} { ${decl} }`);
      if (feature.css) rules.push(feature.css);
    }
    return rules.join('\n');
  }

  function apply() {
    profile = U.findProfileForUrl(location.href, settings);
    if (!profile) {
      document.getElementById(STYLE_ID)?.remove();
      document.documentElement.removeAttribute('data-kairos-page');
      lastUrl = null;
      return;
    }
    const config = U.getEffectiveConfig(settings, profile.id);
    // Blocked accounts (Content filtering) apply while protection is on, even on a site switched off.
    const css = [buildCss(config, U.getFeatures(profile, settings)), U.accountCss(settings, profile), U.allowOnlyCss(settings, profile)].filter(Boolean).join('\n');
    let style = document.getElementById(STYLE_ID);
    if (!css) {
      if (style) style.remove();
      return;
    }
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
  }

  // ── Page type (SPA-aware) ────────────────────────────────

  let lastUrl = null;
  function updatePageType() {
    if (location.href === lastUrl || !profile) return;
    lastUrl = location.href;
    document.documentElement.setAttribute('data-kairos-page', U.pageTypeFor(profile, location.href));
  }

  // ── Wiring ───────────────────────────────────────────────

  browser.storage.local.get(U.STORAGE_KEYS.SETTINGS).then((r) => {
    settings = U.normalizeSettings(r[U.STORAGE_KEYS.SETTINGS]);
    apply();
    updatePageType();
  }).finally(release);

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) {
      settings = U.normalizeSettings(changes[U.STORAGE_KEYS.SETTINGS].newValue);
      apply();
      updatePageType();
    }
  });

  // Single-page apps change the URL without reloading, and content scripts
  // can't hook history.pushState. The new page's content arrives as DOM
  // changes, and observer callbacks run before the next paint, so checking
  // the URL there scopes the CSS to the new page before it shows. The poll
  // catches a URL change that comes without any DOM change.
  new MutationObserver(updatePageType).observe(document, { childList: true, subtree: true });
  setInterval(updatePageType, 400);
  window.addEventListener('popstate', updatePageType);

  // Some sites rebuild <head>; make sure our style survives.
  new MutationObserver(() => {
    if (settings && !document.getElementById(STYLE_ID)) apply();
  }).observe(document.documentElement, { childList: true });

  // Debug page (src/debug/debug.html) asks which selectors match here.
  browser.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'selectorReport' || !profile) return undefined;
    if (window !== window.top) return undefined;
    const report = {};
    for (const [key, feature] of Object.entries(U.getFeatures(profile, settings))) {
      if (!feature.selectors) continue;
      report[key] = feature.selectors.map((selector) => {
        try {
          return { selector, count: document.querySelectorAll(selector).length, valid: true };
        } catch {
          return { selector, count: 0, valid: false };
        }
      });
    }
    // Text rules: report how many containers text-hide.js has hidden.
    for (const [key, feature] of Object.entries(profile.features)) {
      if (!feature.textRules) continue;
      (report[key] = report[key] || []).push({
        selector: 'text: ' + feature.textRules.map(r => r.texts.join(' / ')).join('; '),
        count: document.querySelectorAll(`[data-kairos-hidden="${key}"]`).length,
        valid: true,
      });
    }
    return Promise.resolve({ url: location.href, siteId: profile.id, page: document.documentElement.getAttribute('data-kairos-page'), report });
  });
})();
