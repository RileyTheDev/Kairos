/**
 * YouTube website profile.
 *
 * Every feature is either:
 *   - a CSS feature: `selectors` (hidden with display:none) and/or `css` (extra rules), or
 *   - a behavior (`behavior: true`) enforced by the content script / background.
 *
 * Selectors are scoped to the page they belong to wherever possible
 * (e.g. `ytd-browse[page-subtype="home"]`, `ytd-watch-flexy`, `ytd-search`)
 * so that a home-page toggle can never blank out search results or a channel.
 *
 * Mobile YouTube (m.youtube.com, Firefox for Android) uses `ytm-*` elements.
 * Its selectors sit next to the desktop ones in each feature and are scoped
 * with the page type the content script sets (`html[data-kairos-page="home"]`),
 * since mobile has no `page-subtype`. Checked against the live signed-out
 * site; see docs/ANDROID.md for the ones still to check signed in.
 *
 * YouTube changes its DOM often. When a toggle stops working, use
 * scripts/element-inspector.js to find the new structure and update it here —
 * this file is the only place selectors live.
 */

'use strict';

(function (U) {
  const HOME = 'ytd-browse[page-subtype="home"]';
  const M_HOME = 'html[data-kairos-page="home"] ytm-browse';
  const M_WATCH = 'ytm-single-column-watch-next-results-renderer';

  const features = {
    // ── Home ───────────────────────────────────────────────
    hideRecommendedFeed: {
      label: 'Home feed',
      category: 'home',
      selectors: [`${HOME} ytd-rich-grid-renderer`, `${HOME} #contents.ytd-rich-grid-renderer`, `${M_HOME} ytm-rich-grid-renderer`],
      css: U.feedNotice(`${HOME} #primary`) + U.feedNotice(M_HOME),
    },
    hideChannelRecommendations: {
      label: 'Topic chips on the home page',
      category: 'home',
      selectors: [`${HOME} ytd-feed-filter-chip-bar-renderer`, `${HOME} #chips-wrapper`, `${M_HOME} ytm-chip-cloud-renderer`],
    },
    hideTrending: {
      label: 'Explore and Trending links in the sidebar',
      category: 'home',
      selectors: [
        'ytd-guide-section-renderer:has(a[href^="/feed/trending"])',
        'ytd-guide-entry-renderer:has(a[href^="/feed/trending"])',
        'ytd-guide-entry-renderer:has(a[href^="/gaming"])',
        'ytd-guide-entry-renderer:has(a[href^="/feed/explore"])',
        'ytd-mini-guide-entry-renderer:has(a[href^="/feed/explore"])',
        // Signed-out "Explore" guide section (Music, Movies & TV, Live)
        'ytd-guide-section-renderer:has(a[href="/feed/storefront"])',
        'ytd-guide-section-renderer:has(a[href="/channel/UC4R8DWoMoI7CAwX8_LjQHig"])',
      ],
    },
    hideMixes: {
      label: '"Mix" playlists',
      category: 'home',
      selectors: [
        'ytd-rich-item-renderer:has(a[href*="start_radio=1"])',
        'ytd-compact-radio-renderer',
        'ytd-radio-renderer',
        'yt-lockup-view-model:has(a[href*="start_radio=1"])',
        // Not ytm-*:has(start_radio): mobile links ordinary music videos into a
        // mix too, so that would hide real search results.
        'ytm-compact-radio-renderer',
        'ytm-radio-renderer',
      ],
    },
    hideHomeSidebar: {
      label: 'Left sidebar',
      description: 'The menu with Home, Subscriptions and your playlists, on every page.',
      category: 'global',
      selectors: ['tp-yt-app-drawer#guide', 'ytd-mini-guide-renderer'],
      css: 'ytd-app ytd-page-manager#page-manager { margin-left: 0 !important; }',
    },
    hideMerchandiseShelf: {
      label: 'Merchandise & ticket shelves',
      category: 'home',
      selectors: ['ytd-merch-shelf-renderer', 'ytd-ticket-shelf-renderer', 'ytd-product-list-renderer', 'ytm-merch-shelf-renderer', 'ytm-ticket-shelf-renderer'],
    },
    hideBanners: {
      label: 'Promo banners & masthead ads',
      category: 'home',
      selectors: [
        'ytd-banner-promo-renderer',
        'ytd-statement-banner-renderer',
        'ytd-primetime-promo-renderer',
        'ytd-brand-video-singleton-renderer',
        '#masthead-ad',
        'ytm-statement-banner-renderer',
        'ytm-companion-slot',
        // "Open App" in the mobile top bar.
        'ytm-mobile-topbar-renderer a[aria-label="Open App"]',
      ],
    },

    // ── Watch page ─────────────────────────────────────────
    hideRecommendedSidebar: {
      label: 'Recommended videos beside the player',
      category: 'watch',
      selectors: ['ytd-watch-flexy #secondary #related'],
    },
    hideSuggestedVideos: {
      label: 'Recommended videos below the player',
      description: 'Where they appear in a narrow window or on a phone.',
      category: 'watch',
      selectors: [
        'ytd-watch-flexy #below #related',
        `${M_WATCH} ytm-item-section-renderer[section-identifier="related-items"]`,
        `${M_WATCH} .related-items-container`,
      ],
    },
    hideRelatedSearchChips: {
      label: 'Topic chips above recommended videos',
      category: 'watch',
      selectors: [
        'ytd-watch-next-secondary-results-renderer yt-related-chip-cloud-renderer',
        'ytd-watch-next-secondary-results-renderer yt-chip-cloud-renderer',
      ],
    },
    hideComments: {
      label: 'Comments',
      category: 'watch',
      selectors: [
        'ytd-watch-flexy #comments', 'ytd-watch-flexy ytd-comments',
        `${M_WATCH} ytm-item-section-renderer:has(comments-entry-point-teaser-view-model)`,
        `${M_WATCH} ytm-item-section-renderer:has(ytm-comments-entry-point-header-renderer)`,
        'ytm-comment-section-renderer',
      ],
    },
    hideLiveChat: {
      label: 'Live chat',
      category: 'watch',
      selectors: ['ytd-watch-flexy #chat-container', 'ytd-live-chat-frame#chat'],
    },
    hideChannelInfo: {
      label: 'Channel card in description',
      category: 'watch',
      selectors: ['ytd-video-description-infocards-section-renderer'],
    },
    hideAskYouTube: {
      label: '"Ask" AI button',
      category: 'watch',
      selectors: [
        'button[aria-label="Ask YouTube"]',
        'ytd-watch-metadata yt-button-view-model:has(button[aria-label="Ask"])',
      ],
    },

    // ── Playback ───────────────────────────────────────────
    hideAutoNext: {
      label: 'Turn off autoplay & up-next countdown',
      category: 'playback',
      behavior: true,
      selectors: ['.ytp-autonav-endscreen-countdown-overlay', '.ytp-autonav-endscreen-upnext-container'],
    },
    hideUpNext: {
      label: 'Autoplay toggle button',
      category: 'playback',
      selectors: ['.ytp-autonav-toggle-button-container', 'button[data-tooltip-target-id="ytp-autonav-toggle-button"]'],
    },
    hideEndScreen: {
      label: 'End screen cards & info cards',
      category: 'playback',
      selectors: [
        '.ytp-ce-element',
        '.ytp-cards-button',
        '.ytp-cards-teaser',
        '.ytp-ce-shadow',
      ],
    },
    hideVideoRecommendationsEnd: {
      label: 'Recommendations grid when a video ends',
      category: 'playback',
      selectors: ['.html5-endscreen', '.ytp-endscreen-content', '.ytp-fullscreen-grid', '.ytp-fullscreen-grid-stills-container'],
    },
    hideSubscribeOverlay: {
      label: 'Channel watermark in player',
      category: 'playback',
      selectors: ['.annotation.iv-branding', '.branding-img-container'],
    },
    hideMiniplayer: {
      label: 'Miniplayer',
      category: 'playback',
      selectors: ['ytd-miniplayer', '.ytp-miniplayer-button'],
    },

    // ── Shorts ─────────────────────────────────────────────
    redirectShorts: {
      label: 'Open Shorts in the normal player',
      description: 'youtube.com/shorts/… links open as regular videos, so there is no endless swipe feed.',
      category: 'shorts',
      behavior: true,
    },
    blockShorts: {
      label: 'Block Shorts completely',
      description: 'Shorts links show a "blocked" page instead. Overrides the option above.',
      category: 'shorts',
      behavior: true,
    },
    hideShortsShelf: {
      label: 'Shorts shelves in feeds',
      category: 'shorts',
      selectors: [
        'ytd-rich-shelf-renderer[is-shorts]',
        'ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])',
        'ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model)',
        'ytd-reel-shelf-renderer',
        'ytd-watch-flexy grid-shelf-view-model:has(ytm-shorts-lockup-view-model)',
        'ytm-reel-shelf-renderer',
        'ytm-rich-section-renderer:has(ytm-shorts-lockup-view-model)',
        `${M_HOME} grid-shelf-view-model:has(ytm-shorts-lockup-view-model)`,
        `${M_WATCH} grid-shelf-view-model:has(ytm-shorts-lockup-view-model)`,
      ],
    },
    hideShortsButton: {
      label: 'Shorts in navigation & channel tabs',
      category: 'shorts',
      selectors: [
        'ytd-guide-entry-renderer:has(a[title="Shorts"])',
        'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
        'ytd-mini-guide-entry-renderer:has(a[title="Shorts"])',
        'yt-tab-shape[tab-title="Shorts"]',
        // The mobile bottom bar.
        'ytm-pivot-bar-item-renderer:has(.pivot-shorts)',
      ],
    },
    hideShortsFromSearch: {
      label: 'Shorts in search results',
      category: 'shorts',
      selectors: [
        'ytd-search ytd-reel-shelf-renderer',
        'ytd-search grid-shelf-view-model',
        'ytd-search ytd-video-renderer:has(a[href^="/shorts/"])',
        'ytm-search grid-shelf-view-model:has(a[href^="/shorts/"])',
        'ytm-search ytm-reel-shelf-renderer',
        'ytm-search ytm-video-with-context-renderer:has(a[href^="/shorts/"])',
      ],
    },

    // ── Search ─────────────────────────────────────────────
    hideSearchSuggestions: {
      label: 'Search suggestions dropdown',
      category: 'search',
      selectors: ['.ytSearchboxComponentSuggestionsContainer', '.sbdd_a', '.gstl_50.sbdd_a'],
      // YouTube squares off the box's bottom corners to join the dropdown; keep it round.
      css: `.ytSearchboxComponentInputWrapperIsFocused { border-radius: 28px !important; }
        .ytSearchboxComponentHostIsFocused.ytSearchboxComponentHostUnified { border-radius: 28px !important; }`,
    },
    hideSearchRecommendations: {
      label: '"For you" / "People also watched" shelves in results',
      category: 'search',
      selectors: ['ytd-search ytd-shelf-renderer', 'ytd-search ytd-horizontal-card-list-renderer'],
    },

    // ── Channel ────────────────────────────────────────────
    hideCommunityTab: {
      label: '"Posts" tab and channel posts in feeds',
      category: 'channel',
      selectors: [
        'yt-tab-shape[tab-title="Community"]',
        'yt-tab-shape[tab-title="Posts"]',
        'ytd-rich-section-renderer:has(ytd-post-renderer)',
        'ytd-rich-section-renderer:has(ytd-backstage-post-thread-renderer)',
        'ytm-rich-section-renderer:has(ytm-backstage-post-thread-renderer)',
      ],
    },

    // ── Top bar & menus (all pages) ───────────────────────
    hideYouTubeLogo: {
      label: 'YouTube logo / Home link',
      category: 'global',
      selectors: ['#masthead ytd-topbar-logo-renderer', 'ytm-mobile-topbar-renderer ytm-home-logo'],
    },
    hideHamburgerMenu: {
      label: 'Menu button (☰)',
      category: 'global',
      selectors: ['#masthead #guide-button'],
    },
    hideSearchBar: {
      label: 'Search bar',
      category: 'global',
      selectors: [
        '#masthead ytd-searchbox', '#masthead yt-searchbox', '#masthead #voice-search-button',
        'ytm-mobile-topbar-renderer button[aria-label="Search YouTube"]',
        'ytm-mobile-topbar-renderer button[aria-label="Search"]',
        'ytm-mobile-topbar-renderer button[aria-label="Search with your voice"]',
        'ytm-search-bar-entry-point-view-model',
      ],
    },
    hideNotificationBell: {
      label: 'Notification bell',
      category: 'global',
      selectors: ['#masthead ytd-notification-topbar-button-renderer', '#masthead button[aria-label^="Notifications"]'],
    },
    hideCreateButton: {
      label: 'Create / upload button',
      category: 'global',
      selectors: [
        '#masthead ytd-button-renderer:has(button[aria-label="Create"])',
        '#masthead button[aria-label="Create"]',
      ],
    },
    hideAvatarDropdown: {
      label: 'Profile / avatar menu',
      category: 'global',
      selectors: ['#masthead ytd-topbar-menu-button-renderer:has(#avatar-btn)', '#masthead #avatar-btn', 'ytm-mobile-topbar-renderer button[aria-label="Account"]'],
    },
    hideFooter: {
      label: 'Footer links in sidebar',
      category: 'global',
      selectors: ['ytd-guide-renderer #footer'],
    },
    hideYouTubeMusicLinks: {
      label: '"More from YouTube" links',
      category: 'global',
      selectors: [
        'ytd-guide-section-renderer:has(a[href*="music.youtube.com"])',
        'ytd-guide-section-renderer:has(a[href^="/premium"])',
      ],
    },
    hideWatchLaterButton: {
      label: '"Watch later" on thumbnails',
      category: 'global',
      selectors: ['ytd-thumbnail-overlay-toggle-button-renderer[aria-label="Watch later"]', 'ytd-thumbnail-overlay-toggle-button-renderer:has([aria-label="Watch later"])'],
    },
  };

  // Shared between presets
  const SHORTS = ['redirectShorts', 'hideShortsShelf', 'hideShortsButton', 'hideShortsFromSearch'];
  const FOCUS = [
    ...SHORTS,
    'hideRecommendedFeed', 'hideChannelRecommendations', 'hideTrending', 'hideMixes',
    'hideMerchandiseShelf', 'hideBanners',
    'hideRecommendedSidebar', 'hideSuggestedVideos', 'hideRelatedSearchChips', 'hideAskYouTube',
    'hideAutoNext', 'hideEndScreen', 'hideVideoRecommendationsEnd',
    'hideSearchRecommendations', 'hideCommunityTab',
    'hideNotificationBell', 'hideCreateButton', 'hideFooter', 'hideYouTubeMusicLinks',
  ];

  U.registerProfile({
    id: 'youtube',
    name: 'YouTube',
    hosts: ['youtube.com'],
    homeUrl: 'https://www.youtube.com/',
    searchUrl: 'https://www.youtube.com/results?search_query={q}',
    pages: [
      { id: 'home', path: '^/$' },
      { id: 'watch', path: '^/watch' },
      { id: 'search', path: '^/results' },
      { id: 'shorts', path: '^/shorts/' },
    ],
    navRules: [
      { feature: 'blockShorts', path: '^/shorts/', action: 'block', reason: 'shorts', title: 'Shorts are blocked' },
      {
        feature: 'redirectShorts',
        path: '^/shorts/[^/?#]+',
        action: 'redirect',
        redirect: (url) => {
          const id = url.pathname.split('/')[2];
          return id ? `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` : null;
        },
      },
    ],
    categories: [
      { id: 'home', label: 'Home & feeds' },
      { id: 'watch', label: 'Watch page' },
      { id: 'playback', label: 'Player' },
      { id: 'shorts', label: 'Shorts' },
      { id: 'search', label: 'Search' },
      { id: 'channel', label: 'Channels' },
      { id: 'global', label: 'Top bar & menus' },
    ],
    features,
    accounts: {
      placeholder: 'Channel, like @name',
      paths: ['^/@{name}(/|$)', '^/c/{name}(/|$)', '^/channel/{name}(/|$)', '^/user/{name}(/|$)'],
      // Video tiles, search results, comments and channel results that link to the channel.
      hide: [
        ':is(ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-renderer, ytd-channel-renderer, ytd-reel-item-renderer, ytd-comment-thread-renderer, yt-lockup-view-model, ytm-video-with-context-renderer, ytm-compact-video-renderer, ytm-rich-item-renderer):has(a[href="/@{name}" i], a[href^="/@{name}/" i], a[href="/channel/{name}" i], a[href="/c/{name}" i], a[href="/user/{name}" i])',
      ],
      // A video's page: the channel under the player.
      owner: 'ytd-watch-metadata #owner a[href], ytd-video-owner-renderer a[href], ytm-slim-owner-renderer a[href]',
      // A channel opened by its id or an old-style address: the @name in its header.
      ownerText: { pages: '^/(channel|c|user)/', selector: 'ytd-browse:not([hidden]) yt-content-metadata-view-model span, ytd-browse:not([hidden]) #channel-handle' },
      // Content filtering → Only these channels: videos, channels and
      // playlists in lists, kept only when they link to an allowed channel;
      // on ownerPages, a video whose channel isn't allowed (or can't be
      // found) is blocked.
      allowOnly: {
        items: ':is(ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-renderer, ytd-channel-renderer, ytd-reel-item-renderer, yt-lockup-view-model, ytm-video-with-context-renderer, ytm-compact-video-renderer, ytm-rich-item-renderer)',
        links: ['a[href="/@{name}" i]', 'a[href^="/@{name}/" i]', 'a[href="/channel/{name}" i]', 'a[href="/c/{name}" i]', 'a[href="/user/{name}" i]'],
        ownerPages: ['^/watch', '^/shorts/', '^/embed/', '^/live/', '^/(channel|c|user)/'],
      },
    },
    filterItems: ['ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer', 'yt-lockup-view-model', 'ytd-reel-item-renderer', 'ytm-video-with-context-renderer', 'ytm-compact-video-renderer', 'ytm-rich-item-renderer'],
    presetSpec: {
      // Default preset: the recommended setup for this site, no time limit.
      // Shorts open in the normal player rather than being blocked; comments,
      // live chat, channel info, the Shorts button and the miniplayer stay.
      default: [
        ...FOCUS.filter(k => !['hideShortsButton', 'hideShortsFromSearch', 'hideCommunityTab'].includes(k)),
        'hideSearchSuggestions', 'hideHomeSidebar', 'hideHamburgerMenu', 'hideUpNext', 'hideSubscribeOverlay',
      ],
    },
  });
})(globalThis.Kairos);
