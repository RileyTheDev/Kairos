/**
 * Facebook profile.
 *
 * Facebook's class names are generated and change constantly, so these
 * selectors lean on roles, aria-labels, hrefs and data-pagelet names, and on
 * text rules (text-hide.js) for labels like "Suggested for you".
 * Verify with the debug report (Settings → About → Debug report) after Facebook redesigns.
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';
  const MARKET_FEED = 'html[data-kairos-page="marketplace-feed"]';
  const BANNER = 'div[role="banner"]';

  const features = {
    // ── Feed ───────────────────────────────────────────────
    hideNewsFeed: {
      label: 'Home feed',
      description: 'The posts on your home page. Groups, profiles and search still work.',
      category: 'feed',
      // The feed isn't always inside [role="main"], so don't require it.
      // src/content/facebook/facebook.js also finds the feed from the
      // "What's on your mind?" box, in case Facebook drops role="feed".
      behavior: true,
      selectors: [
        `${HOME} div[role="feed"]`,
        `${HOME} [data-pagelet^="FeedUnit"]`,
        `${HOME} div[role="main"] div[aria-posinset]`,
        `${HOME} [data-kairos-fb-feed]`,
      ],
      css: U.feedNotice(`${HOME} div:has(> div[role="feed"])`) + U.feedNotice(`${HOME} [data-kairos-fb-notice]`, { pseudo: '::after' }),
    },
    hidePostBox: {
      label: '"What\'s on your mind?" post box',
      description: 'The box at the top of the home feed for writing a post. You can still post from your profile.',
      category: 'feed',
      // src/content/facebook/facebook.js marks the whole box with
      // data-kairos-fb-composer, found from its "What's on your mind" text.
      behavior: true,
      selectors: [`${HOME} [data-pagelet="FeedComposer"]`, `${HOME} [data-kairos-fb-composer]`],
    },
    hideSuggestedPosts: {
      label: '"Suggested for you" posts',
      category: 'feed',
      textRules: [{ texts: ['Suggested for you', 'Suggested post'], container: 'div[role="feed"] > div' }],
    },
    hideSponsored: {
      label: 'Sponsored posts & ads',
      category: 'feed',
      selectors: ['div[role="feed"] > div:has(a[href*="/ads/about"])', 'div[role="complementary"] [data-pagelet="RightRail"] > div:first-child:has(a[href*="/ads/"])'],
      textRules: [{ texts: ['Sponsored'], container: 'div[role="feed"] > div' }],
    },
    hidePeopleYouMayKnow: {
      label: '"People you may know"',
      category: 'feed',
      textRules: [{ texts: ['People you may know', 'People You May Know'], container: 'div[role="feed"] > div' }],
    },
    hideStories: {
      label: 'Stories bar',
      category: 'feed',
      selectors: ['div[aria-label="Stories"]', '[data-pagelet="Stories"]', 'div[aria-label="Stories"][role="region"]'],
    },

    // ── Reels & video ──────────────────────────────────────
    hideReels: {
      label: 'Reels in the feed and menus',
      category: 'video',
      selectors: [
        'div[role="feed"] > div:has(a[href*="/reel/"])',
        'a[href="/reel/"]', 'a[href^="/reels"]', 'a[href*="facebook.com/reel/"]',
        'div[aria-label="Reels"]',
      ],
      textRules: [{ texts: ['Reels and short videos', 'Reels'], container: 'div[role="feed"] > div' }],
    },
    blockReels: {
      label: 'Block Reels pages',
      description: 'facebook.com/reel/… and /reels/ show a "blocked" page.',
      category: 'video',
      behavior: true,
    },
    hideWatch: {
      label: 'Video tab',
      category: 'video',
      selectors: [`${BANNER} a[href*="/watch"]`, 'div[role="navigation"] a[href*="/watch"]'],
    },
    blockWatch: {
      label: 'Block the Video feed',
      description: 'facebook.com/watch shows a "blocked" page. Single videos still open.',
      category: 'video',
      behavior: true,
    },

    // ── Navigation ─────────────────────────────────────────
    hideMarketplaceFeed: {
      label: 'Marketplace feed',
      description: 'Marketplace browsing and categories are hidden; searching and your own listings still work.',
      category: 'nav',
      selectors: [`${MARKET_FEED} div[role="main"]`],
      css: U.feedNotice(`${MARKET_FEED} div:has(> div[role="main"])`),
    },
    hideMarketplace: {
      label: 'Marketplace link',
      category: 'nav',
      selectors: [`${BANNER} a[href*="/marketplace"]`, 'div[role="navigation"] a[href*="/marketplace"]'],
    },
    hideGroupsNav: {
      label: 'Groups tab',
      category: 'nav',
      selectors: [`${BANNER} a[href*="/groups"]`],
    },
    hideGaming: {
      label: 'Gaming link',
      category: 'nav',
      selectors: [`${BANNER} a[href*="/gaming"]`, 'div[role="navigation"] a[href*="/gaming"]'],
    },
    hideLeftNav: {
      label: 'Left menu on the home page (shortcuts)',
      category: 'nav',
      selectors: [`${HOME} div[role="navigation"][aria-label="Shortcuts"]`, `${HOME} [data-pagelet="LeftRail"]`],
    },
    hideRightRail: {
      label: 'Right column on the home page (contacts, birthdays, ads)',
      description: 'Its space is kept, so the feed doesn’t shift sideways.',
      category: 'nav',
      hideWith: 'visibility',
      selectors: [`${HOME} div[role="complementary"]`, `${HOME} [data-pagelet="RightRail"]`],
    },

    // ── Top bar ────────────────────────────────────────────
    hideNotifications: {
      label: 'Notifications button',
      category: 'global',
      selectors: [`${BANNER} [aria-label^="Notifications"]`, `${BANNER} a[href*="/notifications"]`],
    },
    hideMessenger: {
      label: 'Messenger button & chat pop-ups',
      category: 'global',
      selectors: [`${BANNER} [aria-label="Messenger"]`, `${BANNER} a[href*="/messages"]`, 'div[aria-label="New message"]', 'div[data-pagelet="ChatTab"]'],
    },
    hideLogo: {
      label: 'Facebook logo / Home link',
      category: 'global',
      selectors: [`${BANNER} a[aria-label="Facebook"]`],
    },
  };

  const MINIMAL = ['hideReels', 'blockReels', 'hideStories', 'hideSponsored', 'hideGaming'];
  const FOCUS = [...MINIMAL, 'hideNewsFeed', 'hideSuggestedPosts', 'hidePeopleYouMayKnow', 'hideWatch', 'blockWatch', 'hideRightRail'];

  U.registerProfile({
    id: 'facebook',
    name: 'Facebook',
    hosts: ['facebook.com'],
    homeUrl: 'https://www.facebook.com/',
    searchUrl: 'https://www.facebook.com/search/top?q={q}',
    pages: [
      { id: 'home', path: '^/(home\\.php)?$' },
      { id: 'watch', path: '^/watch' },
      { id: 'reels', path: '^/reels?/' },
      // Browsing feeds: /marketplace/, /marketplace/<city>/, categories — not items, search, or your own pages.
      { id: 'marketplace-feed', path: '^/marketplace(?!.*/search)(?!/(item|you|inbox|create|notifications|saved|profile|buying|selling|groups)(/|$))(/[^/]+)*/?$' },
      { id: 'marketplace', path: '^/marketplace' },
      { id: 'groups', path: '^/groups' },
    ],
    navRules: [
      { feature: 'blockReels', path: '^/reels?/', action: 'block', reason: 'reels', title: 'Reels are blocked' },
      { feature: 'blockWatch', path: '^/watch/?$', test: url => !url.searchParams.has('v'), action: 'block', reason: 'watch', title: 'The video feed is blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feed' },
      { id: 'video', label: 'Reels & video' },
      { id: 'nav', label: 'Menus & side columns' },
      { id: 'global', label: 'Top bar' },
    ],
    features,
    accounts: {
      placeholder: 'Page or profile, like facebook.com/name',
      paths: ['^/{name}(/|$)'],
      // Feed posts whose heading links to the page.
      hide: ['div[role="feed"] > div:has(:is(h2, h3, h4) a[href^="https://www.facebook.com/{name}?" i], :is(h2, h3, h4) a[href^="https://www.facebook.com/{name}/" i], :is(h2, h3, h4) a[href="https://www.facebook.com/{name}" i])'],
    },
    filterItems: ['div[role="feed"] > div'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hidePostBox', 'hideMarketplaceFeed', 'hideLeftNav', 'hideNotifications'],
    },
  });
})(globalThis.Kairos);
