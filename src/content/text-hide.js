/**
 * Kairos — text-based hiding
 *
 * Some sites (Facebook, Instagram, LinkedIn…) obfuscate their markup, so the
 * only reliable signal for "Suggested for you" or "Promoted" posts is the
 * label text. A profile feature can declare:
 *
 *   textRules: [{ texts: ['Suggested for you'], container: 'article', pages: ['home'] }]
 *
 * Any `container` element that has a descendant whose own text is exactly one
 * of `texts` gets hidden. Containers are re-checked as the page changes,
 * because infinite lists recycle their elements.
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  const ATTR = 'data-kairos-hidden';
  const LEAF = 'span, h2, h3, h4, a, div[dir="auto"], p';
  let settings = null;
  let rules = [];
  let timer = null;

  function collectRules() {
    const profile = U.findProfileForUrl(location.href, settings);
    if (!profile) return [];
    const config = U.getEffectiveConfig(settings, profile.id);
    if (!config || !config.active) return [];
    const out = [];
    for (const [key, feature] of Object.entries(profile.features)) {
      if (!feature.textRules || !config.toggles[key]) continue;
      for (const r of feature.textRules) out.push({ key, ...r, texts: r.texts.map(t => t.toLowerCase()) });
    }
    return out;
  }

  function matches(container, texts) {
    const all = (container.textContent || '').toLowerCase();
    if (!texts.some(t => all.includes(t))) return false;
    for (const leaf of container.querySelectorAll(LEAF)) {
      const own = (leaf.textContent || '').trim().toLowerCase();
      if (own.length <= 60 && texts.includes(own)) return true;
    }
    return false;
  }

  function scan() {
    timer = null;
    const page = document.documentElement.getAttribute('data-kairos-page');
    const wanted = new Map(); // element -> feature key
    for (const rule of rules) {
      if (rule.pages && !rule.pages.includes(page)) continue;
      let containers;
      try {
        containers = document.querySelectorAll(rule.container);
      } catch {
        continue;
      }
      for (const c of containers) {
        if (!wanted.has(c) && matches(c, rule.texts)) wanted.set(c, rule.key);
      }
    }
    // Unhide anything that no longer matches (recycled list items, toggles off).
    for (const el of document.querySelectorAll(`[${ATTR}]`)) {
      if (!wanted.has(el)) el.removeAttribute(ATTR);
    }
    for (const [el, key] of wanted) {
      if (el.getAttribute(ATTR) !== key) el.setAttribute(ATTR, key);
    }
  }

  function schedule() {
    if (!timer && rules.length) timer = setTimeout(scan, 300);
  }

  function refresh() {
    rules = collectRules();
    if (!rules.length) {
      for (const el of document.querySelectorAll(`[${ATTR}]`)) el.removeAttribute(ATTR);
      return;
    }
    if (!document.getElementById('kairos-text-hide')) {
      const style = document.createElement('style');
      style.id = 'kairos-text-hide';
      style.textContent = `[${ATTR}] { display: none !important; }`;
      (document.head || document.documentElement).appendChild(style);
    }
    schedule();
  }

  browser.storage.local.get(U.STORAGE_KEYS.SETTINGS).then((r) => {
    settings = U.normalizeSettings(r[U.STORAGE_KEYS.SETTINGS]);
    refresh();
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) {
      settings = U.normalizeSettings(changes[U.STORAGE_KEYS.SETTINGS].newValue);
      refresh();
    }
  });

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  // Page-type changes (SPA navigation) can change which rules apply.
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['data-kairos-page'] });
})();
