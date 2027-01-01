#!/usr/bin/env node
/**
 * Copies the shared packages into the extension folder, at the paths the
 * extension loads them from, so the folder can be loaded unpacked or run
 * with web-ext as it is:
 *
 *   packages/core/core.js, changes.js   → src/shared/
 *   packages/core/profiles/             → src/shared/profiles/
 *   packages/lockin/lockin.js           → src/shared/lockin.js
 *   packages/blocklist/ (the built list) → src/blocklist/
 *   packages/brand/icons/               → icons/
 *   packages/brand/fonts/               → src/shared/fonts/
 *   packages/brand/theme.css            → src/shared/theme.css
 *
 * The copies are git-ignored: edit the files in packages/, never the copies.
 * npm test, the builds, e2e and dev run this first.
 *
 *   node scripts/sync-packages.js            # copy once
 *   node scripts/sync-packages.js --watch    # copy again whenever packages/ changes
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ext = path.join(__dirname, '..');
const packages = path.join(ext, '../../packages');

/** [source in packages/, destination in the extension, whole folder?] */
const MAP = [
  ['core/core.js', 'src/shared/core.js'],
  ['core/changes.js', 'src/shared/changes.js'],
  ['core/profiles', 'src/shared/profiles', true],
  ['lockin/lockin.js', 'src/shared/lockin.js'],
  ['blocklist/explicit-rules.json', 'src/blocklist/explicit-rules.json'],
  ['blocklist/explicit-meta.json', 'src/blocklist/explicit-meta.json'],
  ['blocklist/LICENSES.txt', 'src/blocklist/LICENSES.txt'],
  ['brand/icons', 'icons', true],
  ['brand/fonts', 'src/shared/fonts', true],
  ['brand/theme.css', 'src/shared/theme.css'],
];

function sync() {
  for (const [from, to, folder] of MAP) {
    const src = path.join(packages, from);
    const dest = path.join(ext, to);
    if (folder) {
      // Replace the whole folder, so a file deleted in packages/ goes here too.
      // Top-level files only: dot-folders such as icons/.old stay behind.
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(dest, { recursive: true });
      for (const f of fs.readdirSync(src, { withFileTypes: true })) {
        if (f.isFile() && !f.name.startsWith('.')) fs.copyFileSync(path.join(src, f.name), path.join(dest, f.name));
      }
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }
}

sync();

if (process.argv.includes('--watch')) {
  let timer = null;
  fs.watch(packages, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try { sync(); console.log('[sync] packages/ copied into the extension'); } catch (e) { console.error('[sync]', e.message); }
    }, 100);
  });
  console.log('[sync] watching packages/');
}

module.exports = { sync };
