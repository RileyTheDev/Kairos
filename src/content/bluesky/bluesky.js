/**
 * Kairos — Bluesky behaviors
 *
 * hideDiscoverFeeds: on the home screen, select the "Following" feed tab
 * whenever another (algorithmic) feed is selected.
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  let config = null;

  function load(settings) {
    config = U.getEffectiveConfig(U.normalizeSettings(settings), 'bluesky');
  }
  browser.storage.local.get(U.STORAGE_KEYS.SETTINGS).then(r => load(r[U.STORAGE_KEYS.SETTINGS]));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) load(changes[U.STORAGE_KEYS.SETTINGS].newValue);
  });

  function enforceFollowing() {
    if (!config || !config.active || !config.toggles.hideDiscoverFeeds || location.pathname !== '/') return;
    const following = document.querySelector('[data-testid="homeScreenFeedTabs-Following"]');
    if (!following || following.getAttribute('aria-selected') === 'true') return;
    // Only click if some other tab is the selected one.
    if (document.querySelector('[data-testid^="homeScreenFeedTabs-"][aria-selected="true"]')) following.click();
  }

  setInterval(enforceFollowing, 1000);
})();
