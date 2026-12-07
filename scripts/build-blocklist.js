#!/usr/bin/env node
/**
 * Builds the bundled explicit-content blocklist from pinned upstream lists:
 *   npm run blocklist
 *
 * Writes into src/blocklist/:
 *   explicit-rules.json   declarativeNetRequest static ruleset (blocks the domains);
 *                         also read for lookups (U.explicitDomains), so the list ships once
 *   explicit-meta.json    sources, versions, date and count, shown in settings
 *   LICENSES.txt          the upstream licenses (MIT requires its notice in copies)
 *
 * To update: change a source's `commit` to a newer one, run the script,
 * review the summary it prints and commit the generated files.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'src/blocklist');

const SOURCES = [
  {
    id: 'shadowwhisperer-adult',
    name: 'ShadowWhisperer BlockLists (Adult)',
    url: 'https://github.com/ShadowWhisperer/BlockLists',
    raw: c => `https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/${c}/Lists/Adult`,
    licenseRaw: c => `https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/${c}/LICENSE`,
    license: 'Unlicense',
    commit: '7430d64fbd3fff986db9a348b8bb3a0c6aa787ca',
  },
  {
    id: 'sinfonietta-pornography',
    name: 'Sinfonietta hostfiles (pornography-hosts)',
    url: 'https://github.com/Sinfonietta/hostfiles',
    raw: c => `https://raw.githubusercontent.com/Sinfonietta/hostfiles/${c}/pornography-hosts`,
    licenseRaw: c => `https://raw.githubusercontent.com/Sinfonietta/hostfiles/${c}/LICENSE`,
    license: 'MIT',
    commit: 'ebc26a55c012af6ffc6978374de4f633043304c7',
  },
];

/**
 * Never blocked, nor any domain above them: the sites Kairos manages (they
 * have their own controls) and large platforms whose blocking would break
 * much of the web. Subdomains of these stay on the list: a listed
 * "someone.tumblr.com" is one blog, not Tumblr.
 */
const NEVER_BLOCK_EXTRA = [
  'google.com', 'bing.com', 'duckduckgo.com', 'yahoo.com', 'wikipedia.org', 'wikimedia.org',
  'github.com', 'github.io', 'githubusercontent.com', 'gitlab.com',
  'blogspot.com', 'wordpress.com', 'tumblr.com', 'medium.com', 'substack.com',
  'imgur.com', 'discord.com', 'discord.gg', 'discordapp.com', 'telegram.org', 't.me',
  'cloudflare.com', 'cloudfront.net', 'amazonaws.com', 'akamaihd.net', 'akamaized.net', 'fastly.net',
  'googleusercontent.com', 'googleapis.com', 'gstatic.com', 'ggpht.com', 'ytimg.com', 'googlevideo.com',
  'apple.com', 'icloud.com', 'microsoft.com', 'live.com', 'office.com', 'amazon.com', 'archive.org',
  'mozilla.org', 'firefox.com',
];

/** Domains per declarativeNetRequest rule (`requestDomains` also matches subdomains). */
const PER_RULE = 1000;
const RESOURCE_TYPES = ['main_frame', 'sub_frame', 'image', 'media'];

function parse(text) {
  const domains = [];
  for (let line of text.split('\n')) {
    line = line.replace(/#.*/, '').trim().toLowerCase();
    if (!line) continue;
    const parts = line.split(/\s+/);
    let d = parts.length > 1 ? parts[1] : parts[0]; // hosts format: "0.0.0.0 domain"
    d = d.replace(/\.$/, '');
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) continue;
    if (/^[\d.]+$/.test(d)) continue; // an IP address
    domains.push(d);
  }
  return domains;
}

/** Every parent of a domain: a.b.c → b.c (the top-level domain alone is never a parent here). */
function parents(d) {
  const labels = d.split('.');
  const list = [];
  for (let i = 1; i < labels.length - 1; i++) list.push(labels.slice(i).join('.'));
  return list;
}

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

async function main() {
  // Profiles register themselves on globalThis.Kairos.
  require(path.join(root, 'src/shared/core.js'));
  const bootSrc = fs.readFileSync(path.join(root, 'src/shared/boot.js'), 'utf8');
  const ids = JSON.parse(bootSrc.match(/const PROFILES = (\[[^\]]*\])/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  for (const id of ids) require(path.join(root, `src/shared/profiles/${id}.js`));
  const managed = globalThis.Kairos.getProfiles().flatMap(p => p.hosts);
  const never = new Set([...managed, ...NEVER_BLOCK_EXTRA]);

  const all = new Set();
  const counts = {};
  const licenses = [];
  for (const src of SOURCES) {
    const list = parse(await get(src.raw(src.commit)));
    if (list.length < 1000) throw new Error(`${src.name}: only ${list.length} domains; refusing a list that small`);
    counts[src.id] = list.length;
    list.forEach(d => all.add(d));
    licenses.push(`${src.name}\n${src.url} (commit ${src.commit})\n\n${(await get(src.licenseRaw(src.commit))).trim()}\n`);
  }

  // Drop never-blocked domains and anything above them ("com", a platform
  // itself); then drop domains whose parent is already listed (matching
  // covers subdomains).
  const removed = [];
  const neverParents = new Set([...never].flatMap(d => [d, ...parents(d)]));
  for (const d of all) {
    if (neverParents.has(d)) { all.delete(d); removed.push(d); }
  }
  const domains = [...all].filter(d => !parents(d).some(p => all.has(p))).sort();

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
    sources: SOURCES.map(s => ({ id: s.id, name: s.name, url: s.url, license: s.license, commit: s.commit, domains: counts[s.id] })),
  };

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'explicit-rules.json'), JSON.stringify(rules) + '\n');
  fs.writeFileSync(path.join(out, 'explicit-meta.json'), JSON.stringify(meta, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'LICENSES.txt'),
    'Kairos bundles domain lists from these projects, under their licenses:\n\n' + licenses.join('\n---\n\n'));

  console.log(`${domains.length} domains in ${rules.length} rules (from ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  console.log(`Never-blocked entries removed: ${removed.length ? removed.sort().join(', ') : 'none'}`);
  const under = domains.filter(d => [...never].some(n => d.endsWith('.' + n)));
  console.log(`Kept subdomains of never-blocked domains (${under.length}), review: ${under.slice(0, 40).join(', ')}${under.length > 40 ? ' …' : ''}`);
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { parse, parents };
