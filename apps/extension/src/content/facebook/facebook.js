/**
 * Kairos — Facebook behaviors
 *
 * hideNewsFeed fallback. The profile's CSS hides div[role="feed"], which is
 * what Facebook uses today. If a redesign drops that role, this finds the
 * feed from the "What's on your mind?" composer instead: the content that
 * follows the composer in the same column is the feed. Found elements get
 * data-kairos-fb-feed (hidden by the profile's CSS) and the first one also gets
 * data-kairos-fb-notice for the "Feed hidden" line.
 *
 * hidePostBox. The "What's on your mind?" box has no stable name, so this
 * finds its text and marks the whole box with data-kairos-fb-composer (hidden
 * by the profile's CSS).
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  let config = null;

  function load(settings) {
    config = U.getEffectiveConfig(U.normalizeSettings(settings), 'facebook');
    schedule();
  }
  browser.storage.local.get(U.STORAGE_KEYS.SETTINGS).then(r => load(r[U.STORAGE_KEYS.SETTINGS]));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) load(changes[U.STORAGE_KEYS.SETTINGS].newValue);
  });

  const COMPOSER_TEXT = /^what['’]s on your mind/i;

  function onHome() {
    return document.documentElement.getAttribute('data-kairos-page') === 'home';
  }

  function findComposer(main) {
    const byLabel = main.querySelector('[aria-label="Create a post"], [data-pagelet="FeedComposer"]');
    if (byLabel) return byLabel;
    for (const el of main.querySelectorAll('span, div[role="button"]')) {
      if (el.childElementCount <= 1 && COMPOSER_TEXT.test((el.textContent || '').trim())) return el;
    }
    return null;
  }

  function clear() {
    for (const el of document.querySelectorAll('[data-kairos-fb-feed], [data-kairos-fb-notice]')) {
      el.removeAttribute('data-kairos-fb-feed');
      el.removeAttribute('data-kairos-fb-notice');
    }
  }

  /**
   * The whole post box: walk up from its text to the last ancestor before the
   * one that also holds the feed. Without a feed in the page, stop before the
   * box would grow past post-box height.
   */
  function composerBox(main, composer) {
    const feed = main.querySelector('div[role="feed"], [data-kairos-fb-feed]');
    let node = composer;
    while (node.parentElement && node.parentElement !== main) {
      const parent = node.parentElement;
      if (feed ? parent.contains(feed) : parent.getBoundingClientRect().height > 200) break;
      node = parent;
    }
    return node;
  }

  function enforcePostBox() {
    const active = config && config.active && config.toggles.hidePostBox && onHome();
    const marked = document.querySelector('[data-kairos-fb-composer]');
    if (!active) { if (marked) marked.removeAttribute('data-kairos-fb-composer'); return; }
    if (marked && marked.isConnected) return;
    const main = document.querySelector('div[role="main"]');
    const composer = main && findComposer(main);
    if (composer) composerBox(main, composer).setAttribute('data-kairos-fb-composer', '');
  }

  function enforce() {
    enforcePostBox();
    const active = config && config.active && config.toggles.hideNewsFeed && onHome();
    if (!active) { clear(); return; }
    if (document.querySelector('div[role="feed"]')) return; // the CSS already handles it
    const main = document.querySelector('div[role="main"]');
    if (!main) return;
    const composer = findComposer(main);
    if (!composer) return;

    // Walk up from the composer; at the first level where later siblings hold
    // real content (a post-sized block), those siblings are the feed.
    for (let node = composer; node && node !== main; node = node.parentElement) {
      const after = [];
      for (let sib = node.nextElementSibling; sib; sib = sib.nextElementSibling) after.push(sib);
      const big = after.some(sib => sib.hasAttribute('data-kairos-fb-feed') || sib.getBoundingClientRect().height > 200);
      if (!big) continue;
      after.forEach((sib, i) => {
        sib.setAttribute('data-kairos-fb-feed', '');
        if (i === 0 && sib.previousElementSibling) sib.previousElementSibling.setAttribute('data-kairos-fb-notice', '');
      });
      return;
    }
  }

  let timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; enforce(); }, 300);
  }

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
})();
