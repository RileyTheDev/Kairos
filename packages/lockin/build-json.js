#!/usr/bin/env node
/**
 * Writes lockin.json: the data in lockin.js, for programs that can't run it
 * (Kairos Locker reads it at build time with include_str!).
 *
 * policies[browser][protection] holds the policies each protection adds, in the
 * order lockin.js writes them; protections that don't apply to a browser are
 * left out. dnsPolicies[service][browser] holds what family-safe DNS adds. `golden` holds lockin.js's own output for every browser and
 * protection, so Kairos Locker's tests can check that it writes the same thing.
 *
 *   node build-json.js           write lockin.json
 *   node build-json.js --check   exit 1 if lockin.json is out of date
 */

'use strict';

const fs = require('fs');
const path = require('path');
const L = require('./lockin.js');

const FILE = path.join(__dirname, 'lockin.json');

function build() {
  const browsers = Object.keys(L.BROWSERS);
  const policies = {};
  for (const b of browsers) {
    policies[b] = {};
    let before = {};
    const on = [];
    for (const { id } of L.PROTECTIONS) {
      on.push(id);
      const now = L.policiesFor(b, { protections: on });
      const added = Object.fromEntries(Object.entries(now).filter(([k]) => !(k in before)));
      if (Object.keys(added).length) policies[b][id] = added;
      before = now;
    }
  }
  const all = { browsers };
  const dnsPolicies = {};
  for (const dns of Object.keys(L.DNS)) {
    dnsPolicies[dns] = {};
    for (const b of browsers) {
      const before = L.policiesFor(b, all);
      dnsPolicies[dns][b] = Object.fromEntries(Object.entries(L.policiesFor(b, { dns })).filter(([k]) => !(k in before)));
    }
  }
  const golden = sel => ({
    reg: L.toReg(sel),
    undoReg: L.toUndoReg(sel),
    chromiumJson: Object.fromEntries(browsers.filter(b => L.BROWSERS[b].family === 'chromium').map(b => [b, L.toChromiumJson(b, sel)])),
    firefoxJson: L.toFirefoxJson(sel),
  });
  const data = {
    $comment: 'Generated from lockin.js by build-json.js. Do not edit.',
    stores: L.STORES,
    browsers: L.BROWSERS,
    protections: L.PROTECTIONS,
    policies,
    dns: L.DNS,
    dnsPolicies,
    golden: golden(all),
    goldenDns: golden({ ...all, dns: 'cloudflare' }),
  };
  return JSON.stringify(data, null, 2) + '\n';
}

if (require.main === module) {
  const out = build();
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
    if (current !== out) {
      console.error('packages/lockin/lockin.json is out of date: run npm run lockin:json');
      process.exit(1);
    }
  } else {
    fs.writeFileSync(FILE, out);
    console.log('Wrote packages/lockin/lockin.json');
  }
}

module.exports = { build, FILE };
