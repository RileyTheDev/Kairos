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
    hideMoreSpotlights: {
      label: '"Up next" and the arrows beside a video',
      description: 'A Spotlight video someone sent you opens, without leading on to the next one.',
      category: 'feed',
      selectors: ['[data-testid="spotlight-up-next-panel"]', '[data-testid="spotlight-up-next"]', '[data-testid="spotlight-feed-nav"]'],
      keys: { pages: ['video'], keys: ['ArrowDown', 'ArrowUp'] },
    },
  };

  U.registerProfile({
    id: 'snapchat',
    name: 'Snapchat',
    hosts: ['snapchat.com'],
    homeUrl: 'https://web.snapchat.com/',
    pages: [{ id: 'video', path: '^/@[^/]+/spotlight/' }],
    navRules: [
      { feature: 'blockSpotlight', path: '^/spotlight', action: 'block', reason: 'spotlight', title: 'Spotlight is blocked' },
      { feature: 'blockDiscover', path: '^/(discover|stories)', action: 'block', reason: 'discover', title: 'Discover is blocked' },
    ],
    categories: [{ id: 'feed', label: 'Feeds' }],
    features,
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: ['blockSpotlight', 'blockDiscover', 'hideSpotlightLinks', 'hideMoreSpotlights'],
    },
  });
})(globalThis.Kairos);
