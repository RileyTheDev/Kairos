#!/usr/bin/env node
/**
 * Copies the shared brand files into Kairos Locker's page, at the paths it
 * loads them from:
 *
 *   packages/brand/theme.css      → src/shared/theme.css
 *   packages/brand/fonts/         → src/shared/fonts/
 *   packages/brand/icons/icon.svg → src/shared/icon.svg
 *   the extension's crypto.js     → src/shared/crypto.js (the same password hash)
 *
 * The copies are git-ignored: edit the originals in packages/. npm run dev and
 * build run this first. (The policy data needs no copy: the Rust code reads
 * packages/lockin/lockin.json when it's compiled.)
 */
'use strict';

const fs = require('fs');
const path = require('path');

const app = path.join(__dirname, '..');
const packages = path.join(app, '../../packages');

const MAP = [
  ['brand/theme.css', 'src/shared/theme.css'],
  ['brand/fonts', 'src/shared/fonts', true],
  ['brand/icons/icon.svg', 'src/shared/icon.svg'],
  ['../apps/extension/src/utils/crypto.js', 'src/shared/crypto.js'],
];

for (const [from, to, dir] of MAP) {
  const src = path.join(packages, from);
  const dest = path.join(app, to);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (dir) fs.cpSync(src, dest, { recursive: true });
  else fs.copyFileSync(src, dest);
}
console.log('Synced packages/brand into apps/desktop/src/shared');
