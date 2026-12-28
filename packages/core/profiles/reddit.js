/**
 * Reddit profile — the current "shreddit" web-component UI, with a few
 * old.reddit.com equivalents.
 */

'use strict';

(function (U) {
  const FEEDS = ['html[data-kairos-page="home"]', 'html[data-kairos-page="popular"]', 'html[data-kairos-page="all"]'];
  const onFeeds = sel => FEEDS.map(p => `${p} ${sel}`);

  const features = {
    // ── Feeds ──────────────────────────────────────────────
    hideHomeFeed: {
      label: 'Home feed',
      description: 'Includes the For You / Following tabs and sort bar above it.',
      category: 'feed',
      // Everything in the home column: the feed, the For You / Following tabs, the sort bar.
      selectors: ['html[data-kairos-page="home"] shreddit-feed', 'html[data-kairos-page="home"] main > *', 'html[data-kairos-page="home"] #siteTable'],
      css: U.feedNotice(`html[data-kairos-page="home"] main`),
    },
    blockPopular: {
      label: 'Block r/popular, r/all, News and Explore',
      category: 'feed',
      behavior: true,
    },
    hidePopularLinks: {
      label: 'Popular / All / News / Explore links',
      category: 'feed',
      selectors: ['a[href="/r/popular/"]', 'a[href="/r/all/"]', 'a[href="/news/"]', 'a[href^="/explore"]', '#sr-header-area a[href$="/r/popular/"]', '#sr-header-area a[href$="/r/all/"]'],
    },
    hidePromoted: {
      label: 'Promoted posts & ads',
      category: 'feed',
      selectors: ['shreddit-ad-post', 'shreddit-comments-page-ad', 'shreddit-sidebar-ad', '[data-testid="ad-unit"]', '.promotedlink'],
    },
    blockNsfw: {
      label: 'NSFW posts',
      category: 'feed',
      selectors: ['shreddit-post[nsfw]', 'shreddit-post[over-18]', '.thing.over18'],
    },

    // ── Posts ──────────────────────────────────────────────
    hideComments: {
      label: 'Comments',
      category: 'post',
      selectors: ['shreddit-comment-tree', 'comment-body-header', '.commentarea'],
    },
    hideRelatedPosts: {
      label: 'Recommended posts & "Related answers"',
      category: 'post',
      selectors: ['pdp-right-rail shreddit-feed', 'related-community-posts', 'shreddit-related-answers', 'aside[aria-label="Related Posts Section"]', '#answers-suggested-queries-pdp'],
      textRules: [{ texts: ['More posts you may like', 'Related answers'], container: 'section, aside' }],
    },
    hideVoteCounts: {
      label: 'Vote and comment counts',
      category: 'post',
      selectors: ['shreddit-post faceplate-number', '.score.unvoted', '.score.likes', '.score.dislikes'],
      // A post's counts are inside its shadow root, where the page's styles don't reach.
      shadow: [{ host: 'shreddit-post', selectors: ['faceplate-number'] }],
    },

    // ── Sidebars & header ──────────────────────────────────
    hideRecentPosts: {
      label: '"Recent posts" (posts you viewed)',
      category: 'side',
      selectors: ['recent-posts', '#recent-posts-container'],
    },
    hideRightSidebar: {
      label: 'Right sidebar on feeds (popular communities)',
      category: 'side',
      selectors: [...onFeeds('#right-sidebar-container'), ...onFeeds('[slot="right-sidebar"]'), 'aside[aria-label="Popular Communities"]'],
    },
    hideTrendingSearches: {
      label: 'Trending searches',
      category: 'side',
      selectors: ['#reddit-trending-searches-partial-container', 'faceplate-tracker[noun="trending"]'],
    },
    hideNotifications: {
      label: 'Notifications',
      category: 'side',
      selectors: ['reddit-header-large [aria-label*="notification" i]', 'a[href="/notifications"]', '#mail'],
    },
    hideChat: {
      label: 'Chat',
      category: 'side',
      selectors: ['reddit-header-large [aria-label*="chat" i]', 'reddit-chat-rails', 'shreddit-async-loader[bundlename="chat"]', 'a[href^="https://chat.reddit.com"]'],
    },
  };

  const MINIMAL = ['hidePromoted', 'blockNsfw', 'hideTrendingSearches'];
  const FOCUS = [...MINIMAL, 'hideHomeFeed', 'blockPopular', 'hidePopularLinks', 'hideRelatedPosts', 'hideRecentPosts', 'hideRightSidebar'];

  U.registerProfile({
    id: 'reddit',
    name: 'Reddit',
    hosts: ['reddit.com'],
    homeUrl: 'https://www.reddit.com/',
    searchUrl: 'https://www.reddit.com/search/?q={q}',
    pages: [
      { id: 'home', path: '^/(best/|hot/|new/|top/|rising/)?$' },
      { id: 'popular', path: '^/r/popular' },
      { id: 'all', path: '^/r/all' },
      { id: 'post', path: '^/r/[^/]+/comments/' },
      { id: 'community', path: '^/r/[^/]+/?' },
    ],
    navRules: [
      { feature: 'blockPopular', path: '^/(r/(popular|all)|news|explore)(/|$)', action: 'block', reason: 'popular', title: 'Popular feeds are blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feeds' },
      { id: 'post', label: 'Posts' },
      { id: 'side', label: 'Sidebars & header' },
    ],
    features,
    accounts: {
      placeholder: 'Subreddit or user, like r/name or u/name',
      paths: ['^/r/{name}(/|$)', '^/user/{name}(/|$)', '^/u/{name}(/|$)'],
      hide: [
        'shreddit-post[subreddit-prefixed-name="r/{name}" i]', 'shreddit-post[author="{name}" i]',
        'shreddit-comment[author="{name}" i]',
        '.thing[data-subreddit="{name}" i]', '.thing[data-author="{name}" i]',
      ],
    },
    filterItems: ['shreddit-post', '.thing.link'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideNotifications', 'hideChat'],
    },
  });
})(globalThis.Kairos);
