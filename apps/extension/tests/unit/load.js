'use strict';
// Loads core, changes (packages/core) and every profile listed in src/shared/boot.js — the same set the extension uses.
const fs = require('fs');
const path = require('path');
// Web Locks serialize extension pages and the service worker in a real browser.
if (!globalThis.navigator?.locks) {
  const queues = new Map();
  const locks = { request(name, run) {
    const next = (queues.get(name) || Promise.resolve()).then(run);
    queues.set(name, next.catch(() => {}));
    return next;
  } };
  if (!globalThis.navigator) globalThis.navigator = {};
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks });
}
const root = path.join(__dirname, '../..');
const core = path.join(root, '../../packages/core');
if (!globalThis.Kairos) {
  require(path.join(core, 'core.js'));
  require(path.join(core, 'changes.js'));
  const boot = fs.readFileSync(path.join(root, 'src/shared/boot.js'), 'utf8');
  const ids = boot.match(/const PROFILES = \[([^\]]*)\]/)[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));
  for (const id of ids) require(path.join(core, `profiles/${id}.js`));
}
module.exports = globalThis.Kairos;
