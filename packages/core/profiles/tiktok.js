/**
 * TikTok profile.
 *
 * TikTok is built around the For You feed, so the strongest tool here is
 * blocking the feed pages while still allowing a single video someone sent
 * you, a profile, or a search. Selectors use TikTok's data-e2e attributes.
 */

'use strict';

(function (U) {
  const features = {
    // ── Feeds ──────────────────────────────────────────────
    blockForYou: {
      label: 'Block the For You feed',
      description: 'The home page shows a "blocked" screen instead. Search and single videos still open.',
      category: 'feed',
      behavior: true,
    },
    blockExplore: {
      label: 'Block Explore, LIVE and Short dramas',
      category: 'feed',
      behavior: true,
    },
    blockFollowing: {
      label: 'Block the Following / Friends feeds',
      category: 'feed',
      behavior: true,
    },
    hideVideoNav: {
      label: 'Next / previous video arrows',
      description: 'Makes it harder to slide from one video into the next.',
      category: 'feed',
      selectors: ['button[data-e2e="arrow-right"]', 'button[data-e2e="arrow-left"]', '[data-e2e="feed-nav-down"]', '[data-e2e="feed-nav-up"]', '[data-e2e="anchoring-scroll-controls"]', '[data-e2e="feed-navigation-next"]', '[data-e2e="feed-navigation-prev"]'],
      keys: { pages: ['video'], keys: ['ArrowDown', 'ArrowUp'] },
    },
    hideRelated: {
      label: '"You may like" next to a video',
      category: 'feed',
      selectors: ['[data-e2e="related-video-list"]', '[data-e2e="browse-video-list"]', '[data-e2e="video-detail-related-video"]'],
    },

    // ── Menu ───────────────────────────────────────────────
    hideNavFeeds: {
      label: 'For You / Explore / Following / LIVE / Short dramas in the menu',
      category: 'nav',
      selectors: ['[data-e2e="nav-foryou"]', '[data-e2e="nav-explore"]', '[data-e2e="nav-following"]', '[data-e2e="nav-friends"]', '[data-e2e="nav-live"]', '[data-e2e="nav-short-drama"]'],
    },
    hideSearchSuggestions: {
      label: 'Search suggestions',
      category: 'nav',
      selectors: ['[data-e2e="search-transfer"]', '[data-e2e^="search-suggest"]', '[data-e2e="search-suggestion-list"]'],
    },
    hideNotifications: {
      label: 'Notifications (inbox)',
      category: 'nav',
      selectors: ['[data-e2e="inbox-icon"]', '[data-e2e="nav-activity"]'],
    },
    hideMessages: {
      label: 'Messages',
      category: 'nav',
      selectors: ['[data-e2e="top-dm-icon"]', '[data-e2e="nav-messages"]'],
    },
    hideShop: {
      label: 'Shop',
      category: 'nav',
      selectors: ['[data-e2e="nav-shop"]', 'a[href*="/shop"]'],
    },
    hideComments: {
      label: 'Comments',
      category: 'nav',
      selectors: ['[data-e2e="comment-list"]', '[data-e2e="search-comment-container"]'],
    },
  };

  const MINIMAL = ['hideShop', 'hideSearchSuggestions'];
  const FOCUS = [...MINIMAL, 'blockForYou', 'blockExplore', 'hideNavFeeds', 'hideRelated', 'hideVideoNav'];

  U.registerProfile({
    id: 'tiktok',
    name: 'TikTok',
    hosts: ['tiktok.com'],
    homeUrl: 'https://www.tiktok.com/',
    searchUrl: 'https://www.tiktok.com/search?q={q}',
    pages: [
      { id: 'foryou', path: '^/(foryou)?/?$' },
      { id: 'video', path: '^/@[^/]+/video/' },
      { id: 'profile', path: '^/@' },
      { id: 'search', path: '^/search' },
    ],
    navRules: [
      { feature: 'blockForYou', path: '^/(foryou)?/?$', action: 'block', reason: 'foryou', title: 'The For You feed is blocked' },
      { feature: 'blockExplore', path: '^/(explore|live|discover|shortdrama)(/|$)', action: 'block', reason: 'explore', title: 'Explore is blocked' },
      { feature: 'blockFollowing', path: '^/(following|friends)(/|$)', action: 'block', reason: 'following', title: 'This feed is blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feeds' },
      { id: 'nav', label: 'Menu & page' },
    ],
    features,
    accounts: {
      placeholder: 'Account, like @name',
      paths: ['^/@{name}(/|$)'],
      hide: [':is(article, [data-e2e="recommend-list-item-container"], [data-e2e="search_top-item"], [data-e2e="search-card-container"]):has(a[href$="/@{name}" i], a[href*="/@{name}/" i], a[href*="/@{name}?" i])'],
    },
    filterItems: ['article', '[data-e2e="recommend-list-item-container"]', '[data-e2e="search_top-item"]', '[data-e2e="search-card-container"]'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'blockFollowing', 'hideComments', 'hideNotifications', 'hideMessages'],
    },
  });
})(globalThis.Kairos);
