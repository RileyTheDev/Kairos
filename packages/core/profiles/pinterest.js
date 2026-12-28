/**
 * Pinterest profile. Pinterest uses data-test-id attributes; country
 * domains (pinterest.co.uk, .ca, …) are included.
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';
  // The welcome page someone signed out sees has the same address, but no feed.
  const HOME_FEED = `${HOME}:not(:has([data-test-id="unauth-header"]))`;
  const PIN = 'html[data-kairos-page="pin"]';

  const features = {
    hideHomeFeed: {
      label: 'Home feed',
      category: 'feed',
      selectors: [`${HOME} [data-test-id="homefeed-feed"]`, `${HOME_FEED} div[role="main"] [role="list"]`, `${HOME} [data-test-id="masonry-container"]`],
      css: U.feedNotice(`${HOME_FEED} div[role="main"]`),
    },
    hideRelatedPins: {
      label: '"More to explore" under a pin',
      category: 'feed',
      selectors: [`${PIN} [data-test-id="relatedPins"]`, `${PIN} [data-test-id="related-pins"]`, `${PIN} [data-test-id="closeup-related-pins"]`],
    },
    hidePromoted: {
      label: 'Promoted pins',
      category: 'feed',
      selectors: ['[data-test-id="pin"]:has([data-test-id="one-tap-desktop-promoted"])', '[data-test-id="pinWrapper"]:has([data-test-id*="promoted" i])'],
      textRules: [{ texts: ['Promoted by', 'Promoted'], container: '[data-test-id="pinWrapper"], [data-test-id="pin"]' }],
    },
    hideShopping: {
      label: 'Shopping modules',
      category: 'feed',
      selectors: ['[data-test-id*="shopping" i]', '[data-test-id="product-module"]', 'a[href*="/shopping/"]'],
    },
    blockExplore: {
      label: 'Block Explore / Today',
      category: 'nav',
      behavior: true,
    },
    hideExplore: {
      label: 'Explore in the menu',
      category: 'nav',
      selectors: ['a[href="/ideas/"]', 'a[href="/today/"]', '[data-test-id="today-tab"]', '[data-test-id="explore-tab"]'],
    },
    hideSearchSuggestions: {
      label: 'Search suggestions',
      category: 'nav',
      selectors: ['[data-test-id="search-suggestions"]', '[data-test-id*="typeahead" i]', '[data-test-id="search-guide"]'],
    },
    hideNotifications: {
      label: 'Notifications',
      category: 'nav',
      selectors: ['[data-test-id="notifications-button"]', 'div[aria-label="Notifications"]', 'a[aria-label="Notifications"]'],
    },
    hideMessages: {
      label: 'Messages',
      category: 'nav',
      selectors: ['[data-test-id="messages-button"]', 'div[aria-label="Messages"]', 'a[aria-label="Messages"]'],
    },
  };

  const MINIMAL = ['hidePromoted', 'hideShopping'];
  const FOCUS = [...MINIMAL, 'hideHomeFeed', 'hideRelatedPins', 'blockExplore', 'hideExplore', 'hideSearchSuggestions'];

  U.registerProfile({
    id: 'pinterest',
    name: 'Pinterest',
    hosts: ['pinterest.com', 'pinterest.co.uk', 'pinterest.ca', 'pinterest.com.au', 'pinterest.de', 'pinterest.fr', 'pinterest.es', 'pinterest.it', 'pinterest.com.mx', 'pinterest.nz', 'pinterest.ie'],
    homeUrl: 'https://www.pinterest.com/',
    searchUrl: 'https://www.pinterest.com/search/pins/?q={q}',
    pages: [
      { id: 'home', path: '^/(homefeed/?)?$' },
      { id: 'pin', path: '^/pin/' },
      { id: 'search', path: '^/search' },
      { id: 'explore', path: '^/(ideas|today)' },
    ],
    navRules: [
      { feature: 'blockExplore', path: '^/(ideas|today)(/|$)', action: 'block', reason: 'explore', title: 'Explore is blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feeds & pins' },
      { id: 'nav', label: 'Menu' },
    ],
    features,
    accounts: {
      placeholder: 'Profile, like pinterest.com/name',
      paths: ['^/{name}(/|$)'],
      hide: ['[data-test-id="pinWrapper"]:has(a[href="/{name}/" i])'],
    },
    filterItems: ['[data-test-id="pinWrapper"]'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideNotifications', 'hideMessages'],
    },
  });
})(globalThis.Kairos);
