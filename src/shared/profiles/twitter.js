/**
 * X (Twitter) profile.
 *
 * X exposes fairly stable data-testid attributes; prefer those.
 * The "Following instead of For you" behavior lives in
 * src/content/twitter/twitter.js.
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';
  const SIDEBAR = '[data-testid="sidebarColumn"]';

  const features = {
    // ── Timeline ───────────────────────────────────────────
    forceFollowing: {
      label: 'Show "Following" instead of "For you"',
      description: 'Switches the home timeline to accounts you follow, in order.',
      category: 'timeline',
      behavior: true,
      selectors: [`${HOME} [data-testid="primaryColumn"] [role="tablist"] [role="presentation"]:first-child`],
    },
    hideTimeline: {
      label: 'Home timeline',
      category: 'timeline',
      selectors: [`${HOME} [data-testid="primaryColumn"] section[role="region"]`],
      css: U.feedNotice(`${HOME} [data-testid="primaryColumn"]`, { pseudo: '::after' }),
    },
    hidePromoted: {
      label: 'Promoted posts & ads',
      category: 'timeline',
      selectors: ['[data-testid="cellInnerDiv"]:has([data-testid="placementTracking"])'],
      textRules: [{ texts: ['Ad', 'Promoted'], container: '[data-testid="cellInnerDiv"]' }],
    },
    hideWhoToFollowTimeline: {
      label: '"Who to follow" in the timeline',
      category: 'timeline',
      selectors: [`${HOME} [data-testid="cellInnerDiv"]:has([data-testid="UserCell"])`],
      textRules: [{ texts: ['Who to follow'], container: '[data-testid="cellInnerDiv"]', pages: ['home'] }],
    },
    hideMetrics: {
      label: 'Like, repost and view counts',
      description: 'Judge posts by what they say, not by their numbers.',
      category: 'timeline',
      selectors: ['article [role="group"] [data-testid="app-text-transition-container"]'],
    },

    // ── Sidebar ────────────────────────────────────────────
    hideTrends: {
      label: 'Trends / "What\'s happening"',
      category: 'sidebar',
      selectors: [`${SIDEBAR} section:has([data-testid="trend"])`, `${SIDEBAR} div:has(> section [aria-label^="Timeline: Trending"])`, '[aria-label="Timeline: Trending now"]'],
    },
    hideWhoToFollow: {
      label: '"Who to follow" in the sidebar',
      category: 'sidebar',
      selectors: [`${SIDEBAR} aside[aria-label="Who to follow"]`, `${SIDEBAR} div:has(> aside[aria-label="Who to follow"])`],
    },
    hidePremiumUpsell: {
      label: 'Premium ads in the sidebar',
      category: 'sidebar',
      selectors: [`${SIDEBAR} aside[aria-label*="Premium"]`, `${SIDEBAR} div:has(> aside[aria-label*="Premium"])`, 'a[href="/i/premium_sign_up"]', 'a[href="/i/verified-choose"]'],
    },
    hideSidebar: {
      label: 'Right sidebar',
      description: 'Everything in it, including the search box on wide screens.',
      category: 'sidebar',
      selectors: [SIDEBAR],
    },

    // ── Explore & menus ────────────────────────────────────
    hideExplore: {
      label: 'Explore in the menu',
      category: 'nav',
      selectors: ['a[data-testid="AppTabBar_Explore_Link"]'],
    },
    blockExplore: {
      label: 'Block Explore',
      category: 'nav',
      behavior: true,
    },
    hideNotifications: {
      label: 'Notifications',
      category: 'nav',
      selectors: ['a[data-testid="AppTabBar_Notifications_Link"]'],
    },
    hideMessages: {
      label: 'Messages & chat drawer',
      category: 'nav',
      selectors: ['a[data-testid="AppTabBar_DirectMessage_Link"]', '[data-testid="DMDrawer"]'],
    },
    hideGrok: {
      label: 'Grok',
      category: 'nav',
      selectors: ['a[href="/i/grok"]', 'a[aria-label="Grok"]', '[data-testid="GrokDrawer"]'],
    },
    hideCommunities: {
      label: 'Communities',
      category: 'nav',
      selectors: ['a[href$="/communities"]', 'a[aria-label="Communities"]'],
    },
    hidePremiumNav: {
      label: 'Premium and Verified Orgs in the menu',
      category: 'nav',
      selectors: ['a[aria-label="Premium"]', 'a[aria-label="Verified Orgs"]', 'a[href="/i/premium_sign_up"]'],
    },
    hideLogo: {
      label: 'X logo',
      category: 'nav',
      selectors: ['h1[role="heading"] a[aria-label="X"]'],
    },
  };

  const MINIMAL = ['hidePromoted', 'hidePremiumUpsell', 'hidePremiumNav', 'hideGrok'];
  const FOCUS = [...MINIMAL, 'forceFollowing', 'hideWhoToFollowTimeline', 'hideTrends', 'hideWhoToFollow', 'hideCommunities'];

  U.registerProfile({
    id: 'twitter',
    name: 'X (Twitter)',
    hosts: ['x.com', 'twitter.com'],
    homeUrl: 'https://x.com/home',
    searchUrl: 'https://x.com/search?q={q}',
    pages: [
      { id: 'home', path: '^/home' },
      { id: 'explore', path: '^/explore' },
      { id: 'search', path: '^/search' },
      { id: 'notifications', path: '^/notifications' },
    ],
    navRules: [
      { feature: 'blockExplore', path: '^/explore', action: 'block', reason: 'explore', title: 'Explore is blocked' },
    ],
    categories: [
      { id: 'timeline', label: 'Timeline' },
      { id: 'sidebar', label: 'Right sidebar' },
      { id: 'nav', label: 'Menu' },
    ],
    features,
    accounts: {
      placeholder: 'Account, like @name',
      paths: ['^/{name}(/|$)'],
      // Posts by the account (its name block links to its profile), and it in "Who to follow".
      hide: ['[data-testid="cellInnerDiv"]:has([data-testid="User-Name"] a[href="/{name}" i])', '[data-testid="UserCell"]:has(a[href="/{name}" i])'],
    },
    filterItems: ['article[data-testid="tweet"]'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideTimeline', 'hideSidebar', 'hideNotifications', 'hideMetrics'],
    },
  });
})(globalThis.Kairos);
