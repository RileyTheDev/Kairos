/**
 * LinkedIn profile.
 */

'use strict';

(function (U) {
  const FEED = 'html[data-kairos-page="feed"]';
  const NAV = '#global-nav';
  // LinkedIn's 2026 layout uses class names that change with each deploy, so
  // these lean on data-testid, componentkey ids, hrefs and the page skeleton.
  // The older selectors stay as fallbacks for anyone still served the old page.
  const MAIN_FEED = '[data-testid="mainFeed"]';
  const POST = `${MAIN_FEED} > [data-lazy-mount-id], .feed-shared-update-v2, div[data-id^="urn:li:activity"]`;
  const TOP_NAV = 'header nav';
  const LEFT_RAIL = `${FEED} #workspace aside:has(~ section)`;
  const RIGHT_RAIL = `${FEED} #workspace section ~ aside`;
  // A sidebar card: card > div > [data-display-contents] > module.
  const card = inner => `aside div:has(> div > [data-display-contents] ${inner})`;

  const features = {
    hideFeed: {
      label: 'Home feed',
      category: 'feed',
      selectors: [
        // Every feed item except the "Start a post" box.
        `${FEED} ${MAIN_FEED} > :not(:has(#shareboxProfilePictureComponentRef))`,
        `${FEED} main .scaffold-finite-scroll`, `${FEED} main [data-finite-scroll-hotkey-context="FEED"]`, `${FEED} main .feed-shared-update-v2`,
      ],
      css: U.feedNotice(`${FEED} ${MAIN_FEED}`, { pseudo: '::after' }),
    },
    openProfile: {
      label: 'Open on your profile instead of the feed',
      description: 'Opening linkedin.com or the feed from outside LinkedIn (a new tab, a bookmark, another site) takes you to your own profile. Moving around inside LinkedIn, and links to posts or other people\'s profiles, work as usual.',
      category: 'feed',
      behavior: true,
    },
    hidePostBox: {
      label: '"Start a post" box',
      category: 'feed',
      selectors: [`${FEED} ${MAIN_FEED} > :has(#shareboxProfilePictureComponentRef)`, `${FEED} .share-box-feed-entry__closed-share-box`, `${FEED} .share-box-feed-entry`],
    },
    hidePromoted: {
      label: 'Promoted posts',
      category: 'feed',
      textRules: [{ texts: ['Promoted'], container: POST }],
    },
    hideSuggested: {
      label: '"Suggested" posts',
      category: 'feed',
      textRules: [{ texts: ['Suggested'], container: POST }],
    },
    hideNews: {
      label: 'LinkedIn News & puzzles',
      category: 'side',
      selectors: [
        card('a[href*="/news/"]'), card('#feedRightNavGamesComponentRef'),
        '#feed-news-module', '.news-module', '[data-view-name="news-module"]', 'aside .feed-follows-module',
      ],
    },
    hideLeftRail: {
      label: 'Left column on the feed (profile and stats)',
      category: 'side',
      selectors: [LEFT_RAIL, `${FEED} .scaffold-layout__sidebar`],
    },
    hideRightRail: {
      label: 'Right column on the feed',
      category: 'side',
      selectors: [RIGHT_RAIL, `${FEED} aside.scaffold-layout__aside`],
    },
    hidePeopleYouMayKnow: {
      label: '"People you may know" & follow suggestions',
      category: 'side',
      selectors: ['.feed-follows-module', 'aside .pv-browsemap-section'],
      textRules: [{ texts: ['People you may know', 'Add to your feed'], container: `${POST}, aside div:has(> div > [data-display-contents]), section` }],
    },
    hidePremiumUpsell: {
      label: 'Premium upsells',
      category: 'side',
      selectors: [card('a[href*="/premium/products"]'), 'a[href*="/premium/products"]', '.premium-upsell-link', '.premium-custom-cta'],
    },
    hideNotifications: {
      label: 'Notifications',
      category: 'nav',
      selectors: [`${TOP_NAV} li:has(a[href*="/notifications"])`, `${NAV} li:has(a[href*="/notifications/"])`],
    },
    hideMessaging: {
      label: 'Messaging & chat pop-up',
      category: 'nav',
      // The new top bar opens messaging from a button with no link, so only
      // its (English) label identifies it.
      selectors: [`${TOP_NAV} li:has(button[aria-label^="Messaging"])`, `${TOP_NAV} li:has(a[href*="/messaging"])`, `${NAV} li:has(a[href*="/messaging/"])`, '#msg-overlay', '.msg-overlay-list-bubble'],
    },
    hideJobs: {
      label: 'Jobs',
      category: 'nav',
      selectors: [`${TOP_NAV} li:has(a[href*="/jobs"])`, `${NAV} li:has(a[href*="/jobs/"])`],
    },
    hideMyNetwork: {
      label: 'My Network',
      category: 'nav',
      selectors: [`${TOP_NAV} li:has(a[href*="/mynetwork"])`, `${NAV} li:has(a[href*="/mynetwork/"])`],
    },
  };

  const MINIMAL = ['hidePromoted', 'hidePremiumUpsell', 'hideNews'];
  const FOCUS = [...MINIMAL, 'hideFeed', 'hideSuggested', 'hideRightRail', 'hidePeopleYouMayKnow'];

  U.registerProfile({
    id: 'linkedin',
    name: 'LinkedIn',
    hosts: ['linkedin.com'],
    homeUrl: 'https://www.linkedin.com/feed/',
    searchUrl: 'https://www.linkedin.com/search/results/all/?keywords={q}',
    pages: [
      { id: 'feed', path: '^/feed/?$' },
      { id: 'mynetwork', path: '^/mynetwork' },
      { id: 'jobs', path: '^/jobs' },
    ],
    navRules: [
      // linkedin.com/in/ sends a signed-in user to their own profile.
      { feature: 'openProfile', path: '^/(feed/?)?$', entryOnly: true, action: 'redirect', redirect: () => 'https://www.linkedin.com/in/' },
    ],
    categories: [
      { id: 'feed', label: 'Feed' },
      { id: 'side', label: 'Sidebars & suggestions' },
      { id: 'nav', label: 'Top bar' },
    ],
    features,
    accounts: {
      placeholder: 'Person or company, like linkedin.com/in/name',
      paths: ['^/in/{name}(/|$)', '^/company/{name}(/|$)', '^/school/{name}(/|$)'],
      hide: [`:is(${POST}):has(a[href*="/in/{name}/" i], a[href*="/in/{name}?" i], a[href*="/company/{name}/" i])`],
    },
    filterItems: [POST],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'openProfile', 'hidePostBox', 'hideLeftRail', 'hideNotifications', 'hideMyNetwork'],
    },
  });
})(globalThis.Kairos);
