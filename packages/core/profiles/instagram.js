/**
 * Instagram profile.
 *
 * Instagram's markup is obfuscated; selectors rely on hrefs, aria-labels on
 * icons (svg[aria-label]) and page scoping. Text rules handle
 * "Suggested for you" / "Suggested posts".
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';
  // A nav item is the link wrapping an icon with a given aria-label.
  const navItem = label => [`a:has(svg[aria-label="${label}"])`, `div[role="button"]:has(> div svg[aria-label="${label}"])`];

  const features = {
    // ── Feed ───────────────────────────────────────────────
    hideFeed: {
      label: 'Home feed',
      category: 'feed',
      selectors: [`${HOME} main article`],
      css: U.feedNotice(`${HOME} main`),
    },
    hideStories: {
      label: 'Stories tray',
      category: 'feed',
      selectors: [`${HOME} main div:has(> div > ul li canvas)`, `${HOME} main [role="menu"]:has(canvas)`],
    },
    hideSuggestedPosts: {
      label: 'Suggested posts and reels',
      category: 'feed',
      textRules: [{ texts: ['Suggested for you', 'Suggested posts', 'Suggested reels'], container: 'article' }],
    },
    hideSuggestedAccounts: {
      label: '"Suggested for you" accounts',
      category: 'feed',
      selectors: [`${HOME} a[href="/explore/people/"]`, `${HOME} div:has(> div > div > a[href="/explore/people/"])`],
    },
    hideSponsored: {
      label: 'Sponsored posts',
      category: 'feed',
      textRules: [{ texts: ['Sponsored'], container: 'article' }],
    },

    // ── Reels & Explore ────────────────────────────────────
    hideReelsNav: {
      label: 'Reels in the menu',
      category: 'reels',
      selectors: ['a[href="/reels/"]', ...navItem('Reels')],
    },
    openReelsAsPosts: {
      label: 'Open shared Reels as a single post',
      description: 'instagram.com/reel/… opens as a normal post, so there is no swipe feed.',
      category: 'reels',
      behavior: true,
    },
    blockReels: {
      label: 'Block the Reels feed',
      category: 'reels',
      behavior: true,
    },
    hideExploreNav: {
      label: 'Explore in the menu',
      category: 'reels',
      selectors: ['a[href="/explore/"]', ...navItem('Explore')],
    },
    blockExplore: {
      label: 'Block Explore',
      category: 'reels',
      behavior: true,
    },

    // ── Menu ───────────────────────────────────────────────
    hideNotifications: {
      label: 'Notifications',
      category: 'global',
      selectors: navItem('Notifications'),
    },
    hideMessages: {
      label: 'Messages',
      category: 'global',
      selectors: ['a[href^="/direct/"]', ...navItem('Direct'), ...navItem('Messenger')],
    },
    hideThreadsLink: {
      label: 'Threads link',
      category: 'global',
      selectors: ['a[href*="threads.net"]', 'a[href*="threads.com"]'],
    },
    hideLogo: {
      label: 'Instagram logo',
      category: 'global',
      selectors: ['a:has(svg[aria-label="Instagram"])'],
    },
  };

  const MINIMAL = ['hideReelsNav', 'openReelsAsPosts', 'blockReels', 'hideSponsored', 'hideThreadsLink'];
  const FOCUS = [...MINIMAL, 'hideFeed', 'hideStories', 'hideSuggestedPosts', 'hideSuggestedAccounts', 'hideExploreNav', 'blockExplore'];

  U.registerProfile({
    id: 'instagram',
    name: 'Instagram',
    hosts: ['instagram.com'],
    homeUrl: 'https://www.instagram.com/',
    pages: [
      { id: 'home', path: '^/$' },
      { id: 'explore', path: '^/explore' },
      { id: 'reels', path: '^/reels?/' },
      { id: 'direct', path: '^/direct' },
    ],
    navRules: [
      {
        feature: 'openReelsAsPosts',
        path: '^/reels?/(?!audio(/|$))[A-Za-z0-9_-]+', // /reels/audio/… lists the Reels with a sound
        action: 'redirect',
        redirect: (url) => {
          const id = url.pathname.split('/')[2];
          return id ? `https://www.instagram.com/p/${encodeURIComponent(id)}/` : null;
        },
      },
      { feature: 'blockReels', path: '^/reels?/?$|^/reels/audio(/|$)', action: 'block', reason: 'reels', title: 'Reels are blocked' },
      { feature: 'blockExplore', path: '^/explore/?$', action: 'block', reason: 'explore', title: 'Explore is blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Feed' },
      { id: 'reels', label: 'Reels & Explore' },
      { id: 'global', label: 'Menu' },
    ],
    features,
    accounts: {
      placeholder: 'Account, like @name',
      paths: ['^/{name}(/|$)', '^/stories/{name}(/|$)'],
      hide: ['article:has(header a[href="/{name}/" i])'],
      // A post's page: the author in its header.
      owner: 'main article header a[href], main header a[role="link"][href]',
    },
    filterItems: ['article'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideNotifications'],
    },
  });
})(globalThis.Kairos);
