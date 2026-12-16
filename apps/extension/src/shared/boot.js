/**
 * Loads the shared scripts every extension page (not the background) needs, in order:
 * changes.js, then every site profile, then the page's own classic scripts
 * (data-then, relative to the page), and last the page's ES module (data-module),
 * which can then rely on globalThis.Kairos being complete.
 *
 * This is the single list of built-in site profiles for extension pages.
 * (Content scripts are listed per site in manifest.json.)
 *
 * Usage: <script src="../shared/core.js"></script>
 *        <script src="../shared/boot.js" data-then="../utils/crypto.js" data-module="main.js"></script>
 */

'use strict';

(function () {
  const PROFILES = [
    'youtube',
    'facebook',
    'instagram',
    'twitter',
    'reddit',
    'tiktok',
    'pinterest',
    'linkedin',
    'threads',
    'snapchat',
    'twitch',
    'bluesky',
  ];

  const me = document.currentScript;
  const base = me.src.slice(0, me.src.lastIndexOf('/') + 1);
  const files = [base + 'changes.js', ...PROFILES.map(p => `${base}profiles/${p}.js`)];
  const then = (me.dataset.then || '').split(/\s+/).filter(Boolean);
  const entry = me.dataset.module;

  let last = null;
  for (const src of files.concat(then)) {
    const s = document.createElement('script');
    s.src = src;
    s.async = false; // execute in insertion order
    document.head.appendChild(s);
    last = s;
  }
  // Classic scripts inserted this way run in order; the module goes after the last one.
  const entries = {
    'main.js': () => import('../settings/main.js'),
    'debug.js': () => import('../debug/debug.js'),
    'blocked.js': () => import('../pages/blocked.js'),
    'popup.js': () => import('../popup/popup.js'),
  };
  if (Object.hasOwn(entries, entry)) last.addEventListener('load', entries[entry]);
})();
