/**
 * Threads profile. Threads' markup is heavily obfuscated, so this profile
 * leans on blocking the home feed and on links rather than layout.
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';

  const features = {
    hideFeed: {
      label: 'Home feed',
      category: 'feed',
      selectors: [`${HOME} [data-pressable-container="true"]`],
      css: U.feedNotice(`${HOME} body`, { pseudo: '::after', position: 'position: fixed; top: 40%; left: 0; right: 0;' }),
    },
    blockFeed: {
      label: 'Block the home feed',
      description: 'The home page shows a "blocked" screen instead. Search and profiles still open.',
      category: 'feed',
      behavior: true,
    },
    hideSuggested: {
      label: 'Suggested profiles',
      category: 'feed',
      textRules: [{ texts: ['Suggested for you', 'Follow suggestions'], container: '[data-pressable-container="true"]' }],
    },
    hideActivity: {
      label: 'Activity (notifications)',
      category: 'nav',
      selectors: ['a[href="/activity"]', 'a[href^="/activity/"]'],
    },
    hideMessages: {
      label: 'Messages',
      category: 'nav',
      selectors: ['a[href^="/messages"]', 'a[href*="instagram.com/direct"]'],
    },
  };

  U.registerProfile({
    id: 'threads',
    name: 'Threads',
    hosts: ['threads.net', 'threads.com'],
    homeUrl: 'https://www.threads.com/',
    searchUrl: 'https://www.threads.com/search?q={q}',
    pages: [
      { id: 'home', path: '^/$' },
      { id: 'search', path: '^/search' },
    ],
    navRules: [
      { feature: 'blockFeed', path: '^/$', action: 'block', reason: 'feed', title: 'The feed is blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feed' },
      { id: 'nav', label: 'Menu' },
    ],
    features,
    accounts: {
      placeholder: 'Account, like @name',
      paths: ['^/@{name}(/|$)'],
      hide: ['[data-pressable-container="true"]:has(a[href="/@{name}" i])'],
    },
    filterItems: ['[data-pressable-container="true"]'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: ['hideFeed', 'hideSuggested', 'blockFeed', 'hideActivity'],
    },
  });
})(globalThis.Kairos);
