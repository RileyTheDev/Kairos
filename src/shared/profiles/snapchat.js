/**
 * Snapchat (web) profile. The web app is mostly chat; Spotlight and
 * Discover are the infinite feeds, so those can be blocked.
 */

'use strict';

(function (U) {
  const features = {
    blockSpotlight: {
      label: 'Block Spotlight',
      category: 'feed',
      behavior: true,
    },
    blockDiscover: {
      label: 'Block Discover & Stories pages',
      category: 'feed',
      behavior: true,
    },
    hideSpotlightLinks: {
      label: 'Spotlight & Discover links',
      category: 'feed',
      selectors: ['a[href^="/spotlight"]', 'a[href*="snapchat.com/spotlight"]', 'a[href^="/discover"]', 'a[href*="snapchat.com/discover"]'],
    },
  };

  U.registerProfile({
    id: 'snapchat',
    name: 'Snapchat',
    hosts: ['snapchat.com'],
    homeUrl: 'https://web.snapchat.com/',
    pages: [],
    navRules: [
      { feature: 'blockSpotlight', path: '^/spotlight', action: 'block', reason: 'spotlight', title: 'Spotlight is blocked' },
      { feature: 'blockDiscover', path: '^/(discover|stories)', action: 'block', reason: 'discover', title: 'Discover is blocked' },
    ],
    categories: [{ id: 'feed', label: 'Feeds' }],
    features,
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: ['blockSpotlight', 'blockDiscover', 'hideSpotlightLinks'],
    },
  });
})(globalThis.Kairos);
