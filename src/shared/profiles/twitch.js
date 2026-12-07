/**
 * Twitch profile. Twitch exposes data-a-target / data-test-selector
 * attributes; checked against the live signed-out site.
 */

'use strict';

(function (U) {
  const HOME = 'html[data-kairos-page="home"]';

  const features = {
    hideFrontPageCarousel: {
      label: 'Featured stream on the home page (autoplays)',
      category: 'feed',
      selectors: ['[data-a-target="front-page-carousel"]', '[data-a-target="frontpage-headliner"]', '[data-a-target="frontpage-headliner-layout"]'],
    },
    hideFrontPageFeed: {
      label: 'Recommendations on the home page',
      category: 'feed',
      selectors: [`${HOME} [data-a-target="front-page-main-content"]`],
      css: U.feedNotice(`${HOME} div:has(> [data-a-target="front-page-main-content"])`),
    },
    hideRecommendedChannels: {
      label: 'Recommended channels in the sidebar',
      description: 'Channels you follow stay.',
      category: 'feed',
      selectors: ['.side-nav-section:has([data-test-selector="recommended-channel"])', '.side-nav-section[aria-label="Recommended Channels"]', '.side-nav-section[aria-label="Live Channels"]', '.side-nav-section[aria-label="Viewers Also Watch"]'],
    },
    hideBrowse: {
      label: 'Browse in the top bar',
      category: 'nav',
      selectors: ['[data-a-target="browse-link"]'],
    },
    blockBrowse: {
      label: 'Block Browse (categories and directories)',
      category: 'nav',
      behavior: true,
    },
    hideChat: {
      label: 'Chat on channel pages',
      category: 'channel',
      selectors: ['.channel-root__right-column', '[data-a-target="right-column-chat-bar"]', '.chat-shell'],
    },
  };

  const MINIMAL = ['hideFrontPageCarousel'];
  const FOCUS = [...MINIMAL, 'hideFrontPageFeed', 'hideRecommendedChannels', 'hideBrowse', 'blockBrowse'];

  U.registerProfile({
    id: 'twitch',
    name: 'Twitch',
    hosts: ['twitch.tv'],
    homeUrl: 'https://www.twitch.tv/',
    searchUrl: 'https://www.twitch.tv/search?term={q}',
    pages: [
      { id: 'home', path: '^/$' },
      { id: 'directory', path: '^/directory' },
      { id: 'search', path: '^/search' },
    ],
    navRules: [
      { feature: 'blockBrowse', path: '^/directory(/|$)', action: 'block', reason: 'browse', title: 'Browse is blocked' },
    ],
    categories: [
      { id: 'feed', label: 'Recommendations' },
      { id: 'nav', label: 'Navigation' },
      { id: 'channel', label: 'Channel pages' },
    ],
    features,
    accounts: {
      placeholder: 'Channel, like name',
      paths: ['^/{name}(/|$)'],
      hide: [':is(article, .side-nav-card, [data-a-target="side-nav-card"]):has(a[href="/{name}" i], a[href^="/{name}/" i])'],
    },
    filterItems: ['article'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      default: [...FOCUS, 'hideChat'],
    },
  });
})(globalThis.Kairos);
