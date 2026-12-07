/**
 * Bluesky profile. Bluesky's web app uses data-testid attributes.
 * "Discover" and other custom feeds are algorithmic; "Following" is
 * chronological. hideDiscoverFeeds hides the custom feeds and selects
 * Following (src/content/bluesky/bluesky.js); hideHomeFeed hides every
 * home feed, Following included.
 *
 * A feed page and its list span the whole window; the posts sit in a
 * centred column inside the list. The column keeps its place and shows the
 * "Feed hidden" notice, and its contents are hidden.
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';
  // The trending.bsky.app account, whose feeds the "Trending" box links to.
  const TRENDING = 'a[href*="/profile/did:plc:qrz3lhbyuxbeilrc6nekdqme/feed/"]';
  const column = page => `${HOME} [data-testid="homeScreen"] [data-testid${page}] [data-testid$="-feed-flatlist"] > div:has([data-testid^="feedItem-"])`;

  const features = {
    hideDiscoverFeeds: {
      label: 'Discover and other algorithmic feeds',
      description: 'Your Following feed stays, and is selected for you.',
      category: 'feed',
      behavior: true,
      selectors: [
        `${column('="customFeedPage"')} > *`,
        '[data-testid="homeScreenFeedTabs-Discover"]',
        '[data-testid^="homeScreenFeedTabs-Feeds"]',
        '[data-testid="homeScreenFeedTabs-Popular With Friends"]',
      ],
      css: U.feedNotice(column('="customFeedPage"')),
    },
    hideHomeFeed: {
      label: 'Home feed',
      description: 'Every feed on the home screen, Following included. Search, profiles and notifications still work.',
      category: 'feed',
      selectors: [`${column('$="FeedPage"')} > *`],
      css: U.feedNotice(column('$="FeedPage"')),
    },
    hideTrending: {
      label: '"Trending" box',
      category: 'nav',
      selectors: [`div[style*="position: fixed"] > div:has(${TRENDING})`],
      textRules: [{ texts: ['Trending'], container: 'div[style*="position: fixed"] > div' }],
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
      { id: 'nav', label: 'Menu & side column' },
    ],
    features,
    accounts: {
      placeholder: 'Handle, like name.bsky.social',
      paths: ['^/profile/{name}(/|$)'],
      hide: ['[data-testid="feedItem-by-{name}" i]', '[data-testid="postThreadItem-by-{name}" i]'],
    },
    filterItems: ['[data-testid^="feedItem-by-"]', '[data-testid^="postThreadItem-by-"]'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideHomeFeed', 'hideTrending', 'hideMetrics', 'hideNotifications'],
    },
  });
})(globalThis.Kairos);
