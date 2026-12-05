/**
 * Kairos — YouTube-specific behaviors
 *
 * Element hiding lives in src/content/hide.js (driven by the YouTube profile).
 * This file only handles things CSS can't:
 *   - Shorts links: open in the normal player, or block (clicks are caught
 *     here to avoid a flash of the Shorts player; the background also
 *     enforces this at the navigation level as a fallback)
 *   - Autoplay: switch YouTube's autoplay toggle off
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  let config = null;

  function load(settings) {
    config = U.getEffectiveConfig(U.normalizeSettings(settings), 'youtube');
  }

  browser.storage.local.get(U.STORAGE_KEYS.SETTINGS).then(r => {
    load(r[U.STORAGE_KEYS.SETTINGS]);
    enforceAutoplay();
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) {
      load(changes[U.STORAGE_KEYS.SETTINGS].newValue);
      enforceAutoplay();
    }
  });

  const on = key => !!(config && config.active && config.toggles[key]);

  // ── Shorts ───────────────────────────────────────────────

  function shortsId(href) {
    try {
      const url = new URL(href, location.href);
      if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
      const m = url.pathname.match(/^\/shorts\/([^/?#]+)/);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  }

  document.addEventListener('click', (e) => {
    if (!on('redirectShorts') && !on('blockShorts')) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target.closest && e.target.closest('a[href]');
    if (!link) return;
    const id = shortsId(link.href);
    if (!id) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (on('blockShorts')) {
      // Let the background show the blocked page.
      location.href = link.href;
    } else {
      location.href = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    }
  }, true);

  // ── Autoplay ─────────────────────────────────────────────

  function enforceAutoplay() {
    if (!on('hideAutoNext') || !location.pathname.startsWith('/watch')) return;
    const toggle = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    const button = toggle && toggle.closest('button');
    if (button) button.click();
  }

  // The player is built lazily and YouTube navigates without page loads.
  document.addEventListener('yt-navigate-finish', () => setTimeout(enforceAutoplay, 1000));
  setInterval(enforceAutoplay, 3000);
})();
