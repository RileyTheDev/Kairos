#!/usr/bin/env node
/**
 * Builds the bundled explicit-content blocklist from pinned upstream lists:
 *   npm run blocklist
 *
 * Writes into src/blocklist/:
 *   explicit-rules.json   declarativeNetRequest static ruleset (blocks the domains);
 *                         also read for lookups, so the list ships once
 *   explicit-meta.json    sources, versions, date and count, shown in settings
 *   LICENSES.txt          the upstream licenses (MIT requires its notice in copies)
 *
 * The sources, parsing and never-blocked domains live in src/shared/core.js
 * (U.EXPLICIT_SOURCES, parseDomainList, compactDomains): the background uses
 * the same code for "Keep the list up to date".
 *
 * To update: change a commit below to a newer one, run the script, review
 * the summary it prints and commit the generated files.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'src/blocklist');

const COMMITS = {
  'shadowwhisperer-adult': '7430d64fbd3fff986db9a348b8bb3a0c6aa787ca',
  'sinfonietta-pornography': 'ebc26a55c012af6ffc6978374de4f633043304c7',
};

/** Domains per declarativeNetRequest rule (`requestDomains` also matches subdomains). */
const PER_RULE = 1000;
const RESOURCE_TYPES = ['main_frame', 'sub_frame', 'image', 'media'];

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

async function main() {
  require(path.join(root, 'src/shared/core.js'));
  const bootSrc = fs.readFileSync(path.join(root, 'src/shared/boot.js'), 'utf8');
  const ids = JSON.parse(bootSrc.match(/const PROFILES = (\[[^\]]*\])/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  for (const id of ids) require(path.join(root, `src/shared/profiles/${id}.js`));
  const U = globalThis.Kairos;

  const all = [];
  const counts = {};
  const licenses = [];
  for (const src of U.EXPLICIT_SOURCES) {
    const commit = COMMITS[src.id];
    const list = U.parseDomainList(await get(src.raw(commit)));
    if (list.length < U.MIN_SOURCE_DOMAINS) throw new Error(`${src.name}: only ${list.length} domains; refusing a list that small`);
    counts[src.id] = list.length;
    for (const d of list) all.push(d);
    licenses.push(`${src.name}\n${src.url} (commit ${commit})\n\n${(await get(src.licenseRaw(commit))).trim()}\n`);
  }
  const { domains, removed } = U.compactDomains(all);

  const rules = [];
  for (let i = 0; i < domains.length; i += PER_RULE) {
    rules.push({
      id: rules.length + 1,
      priority: 1,
      action: { type: 'block' },
      condition: { requestDomains: domains.slice(i, i + PER_RULE), resourceTypes: RESOURCE_TYPES },
    });
  }

  const meta = {
    builtAt: new Date().toLocaleDateString('en-CA'), // YYYY-MM-DD, local
    count: domains.length,
    rules: rules.length,
    sources: U.EXPLICIT_SOURCES.map(s => ({ id: s.id, name: s.name, url: s.url, license: s.license, commit: COMMITS[s.id], domains: counts[s.id] })),
  };

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'explicit-rules.json'), JSON.stringify(rules) + '\n');
  fs.writeFileSync(path.join(out, 'explicit-meta.json'), JSON.stringify(meta, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'LICENSES.txt'),
    'Kairos bundles domain lists from these projects, under their licenses:\n\n' + licenses.join('\n---\n\n'));

  console.log(`${domains.length} domains in ${rules.length} rules (from ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  console.log(`Never-blocked entries removed: ${removed.length ? removed.join(', ') : 'none'}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
