/**
 * Kairos — X (Twitter) behaviors
 *
 * forceFollowing: on the home timeline, select the "Following" tab whenever
 * "For you" is selected (X remembers the last tab, but resets it often).
 * Other tabs (the user's pinned lists) are left alone.
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  let config = null;

  function load(settings) {
    config = U.getEffectiveConfig(U.normalizeSettings(settings), 'twitter');
  }
  browser.storage.local.get(U.STORAGE_KEYS.SETTINGS).then(r => load(r[U.STORAGE_KEYS.SETTINGS]));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) load(changes[U.STORAGE_KEYS.SETTINGS].newValue);
  });

  function enforceFollowing() {
    if (!config || !config.active || !config.toggles.forceFollowing) return;
    if (!location.pathname.startsWith('/home')) return;
    const tabs = Array.from(document.querySelectorAll('[data-testid="primaryColumn"] [role="tablist"] [role="tab"]'));
    if (tabs.length < 2) return;
    // "For you" is the first tab (matched by position so other languages work too).
    const forYou = tabs.find(t => /^for you$/i.test((t.textContent || '').trim())) || tabs[0];
    if (forYou.getAttribute('aria-selected') !== 'true') return;
    const following = tabs.find(t => /^following$/i.test((t.textContent || '').trim())) || tabs[1];
    following.click();
  }

  setInterval(enforceFollowing, 1000);
})();
