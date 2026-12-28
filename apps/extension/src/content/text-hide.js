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
 *
 * Content filtering also lives here: posts and videos (the profile's
 * `filterItems`) that contain one of the user's blocked words are hidden,
 * and a page that belongs to a blocked account without saying so in its
 * address (a YouTube video, an Instagram post) asks the background to
 * block the tab, found through the profile's `accounts.owner` link.
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  const ATTR = 'data-kairos-hidden';
  const LEAF = 'span, h2, h3, h4, a, div[dir="auto"], p';
  let settings = null;
  let rules = [];
  let words = null; // RegExp of blocked words, or null
  let profile = null;
  let reportedOwner = null;
  let timer = null;
  let ownerWait = { url: null, since: 0, timer: null };
  const OWNER_WAIT_MS = 8000; // Only these channels: no channel found by then means blocked

  function collectRules() {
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
    if (words && profile.filterItems) {
      for (const sel of profile.filterItems) {
        let items;
        try {
          items = document.querySelectorAll(sel);
        } catch {
          continue;
        }
        for (const item of items) {
          if (!wanted.has(item) && words.test(item.textContent || '')) wanted.set(item, 'blockedWords');
        }
      }
    }
    checkOwner();
    // Unhide anything that no longer matches (recycled list items, toggles off).
    for (const el of document.querySelectorAll(`[${ATTR}]`)) {
      if (!wanted.has(el)) el.removeAttribute(ATTR);
    }
    for (const [el, key] of wanted) {
      if (el.getAttribute(ATTR) !== key) el.setAttribute(ATTR, key);
    }
  }

  /**
   * This page belongs to a blocked account (its owner link says so), or,
   * with Only these channels, to one that isn't allowed or can't be found:
   * have the background block the tab.
   */
  function checkOwner() {
    const sel = profile && profile.accounts && profile.accounts.owner;
    if (!sel || window !== window.top || reportedOwner === location.href) return;
    let link;
    try {
      link = document.querySelector(sel);
    } catch {
      return;
    }
    let href = link && link.getAttribute('href');
    const byText = profile.accounts.ownerText;
    if (byText && new RegExp(byText.pages, 'i').test(location.pathname)) {
      const handle = [...document.querySelectorAll(byText.selector)].map(n => n.textContent.trim()).find(t => /^@\S+$/.test(t));
      href = handle ? '/' + handle : null;
    }
    const report = (extra) => {
      reportedOwner = location.href;
      browser.runtime.sendMessage({ type: 'blockAccount', siteId: profile.id, ...extra }).catch(() => {});
    };
    const name = href && U.accountForUrl(settings, profile, href);
    if (name) return report({ account: name });

    const a = profile.accounts.allowOnly;
    const allowed = a && U.allowOnlyList(settings, profile.id);
    if (!allowed || !(a.ownerPages || []).some(p => new RegExp(p).test(location.pathname))) return;
    if (allowed.includes(U.accountNameFromUrl(profile, location.href))) return; // listed by the address itself
    const owner = href && U.accountNameFromUrl(profile, href);
    if (owner) {
      if (!allowed.includes(owner)) report({ account: owner, allowOnly: true });
      return;
    }
    // No channel link yet: wait a little, then block (unknown means not allowed).
    if (ownerWait.url !== location.href) {
      clearTimeout(ownerWait.timer);
      ownerWait = { url: location.href, since: Date.now(), timer: setTimeout(scan, OWNER_WAIT_MS + 100) };
    } else if (Date.now() - ownerWait.since >= OWNER_WAIT_MS) {
      report({ account: null, allowOnly: true });
    }
  }

  function needed() {
    return rules.length || words || (profile && profile.accounts && (profile.accounts.owner || profile.accounts.allowOnly) && U.filterActive(settings));
  }

  function schedule() {
    if (!timer && needed()) timer = setTimeout(scan, 300);
  }

  function refresh() {
    profile = U.findProfileForUrl(location.href, settings);
    rules = collectRules();
    words = profile && profile.filterItems ? U.blockedWordsPattern(settings) : null;
    if (!needed()) {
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
