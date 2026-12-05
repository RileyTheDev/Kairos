/**
 * Bluesky profile. Bluesky's web app uses data-testid attributes.
 * "Discover" and other custom feeds are algorithmic; "Following" is
 * chronological, so Focus Mode keeps Following and hides custom feeds
 * (src/content/bluesky/bluesky.js switches to Following when available).
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';

  const features = {
    hideDiscoverFeeds: {
      label: 'Discover and other algorithmic feeds',
      description: 'Your Following feed stays, and is selected for you.',
      category: 'feed',
      behavior: true,
      selectors: [
        `${HOME} [data-testid="homeScreen"] [data-testid="customFeedPage"]`,
        '[data-testid="homeScreenFeedTabs-Discover"]',
        '[data-testid^="homeScreenFeedTabs-Feeds"]',
        '[data-testid="homeScreenFeedTabs-Popular With Friends"]',
      ],
    },
    blockFeedPages: {
      label: 'Block feed pages',
      description: 'Pages for custom feeds and the feed directory show a "blocked" page.',
      category: 'feed',
      behavior: true,
    },
    hideFeedsNav: {
      label: 'Feeds in the menu',
      category: 'nav',
      selectors: ['a[href="/feeds"]', 'a[aria-label="Feeds"]'],
    },
    hideMetrics: {
      label: 'Like and repost counts',
      category: 'feed',
      selectors: ['[data-testid="likeCount"]', '[data-testid="repostCount"]'],
    },
    hideNotifications: {
      label: 'Notifications',
      category: 'nav',
      selectors: ['a[href="/notifications"]', 'a[aria-label^="Notifications"]'],
    },
  };

  const FOCUS = ['hideDiscoverFeeds', 'blockFeedPages', 'hideFeedsNav'];

  U.registerProfile({
    id: 'bluesky',
    name: 'Bluesky',
    hosts: ['bsky.app'],
    homeUrl: 'https://bsky.app/',
    searchUrl: 'https://bsky.app/search?q={q}',
    pages: [
      { id: 'home', path: '^/$' },
      { id: 'search', path: '^/search' },
      { id: 'profile', path: '^/profile/' },
    ],
    navRules: [
      { feature: 'blockFeedPages', path: '^/(feeds/?$|profile/[^/]+/feed/)', action: 'block', reason: 'feeds', title: 'Feeds are blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feeds' },
      { id: 'nav', label: 'Menu' },
    ],
    features,
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideMetrics', 'hideNotifications'],
    },
  });
})(globalThis.Kairos);
