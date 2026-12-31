'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const L = require('../lockin.js');
const docs = require('../docs.js');

const REPO = path.join(__dirname, '../../..');
const ALL = { browsers: ['chrome', 'edge', 'brave', 'firefox'] };
const has = cmd => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

test('Firefox ID matches the extension manifest', () => {
  const m = JSON.parse(fs.readFileSync(path.join(REPO, 'apps/extension/manifest.json'), 'utf8'));
  assert.equal(L.STORES.firefox.id, m.browser_specific_settings.gecko.id);
  assert.ok(L.STORES.firefox.installUrl.includes(m.browser_specific_settings.gecko.id));
});

test('Chrome and Edge IDs match the store links in the README', () => {
  const readme = fs.readFileSync(path.join(REPO, 'README.md'), 'utf8');
  assert.ok(readme.includes(`chromewebstore.google.com/detail/${L.STORES.chrome.id}`));
  assert.ok(readme.includes(`/addons/detail/kairos/${L.STORES.edge.id}`));
});

test('force-install is always on, whatever is selected', () => {
  for (const b of Object.keys(L.BROWSERS)) {
    const p = L.policiesFor(b, { protections: [] });
    assert.deepEqual(Object.keys(p), b === 'firefox' ? ['ExtensionSettings', 'Preferences'] : ['ExtensionInstallForcelist'], b);
  }
});

test('each protection maps to the browser’s own policy names', () => {
  assert.equal(L.policiesFor('edge', ALL).InPrivateModeAvailability, 1);
  assert.equal(L.policiesFor('edge', ALL).BrowserAddProfileEnabled, false);
  assert.equal(L.policiesFor('chrome', ALL).IncognitoModeAvailability, 1);
  assert.equal(L.policiesFor('chrome', ALL).BrowserAddPersonEnabled, false);
  assert.equal(L.policiesFor('brave', ALL).TorDisabled, true);
  assert.equal(L.policiesFor('brave', ALL).ExtensionInstallForcelist[0].split(';')[0], L.STORES.chrome.id);
  assert.equal(L.policiesFor('firefox', ALL).DisableSafeMode, true);
  assert.equal(L.policiesFor('firefox', { protections: ['devtools'] }).DisableDeveloperTools, true);
  assert.equal(L.policiesFor('firefox', { protections: ['profiles'] }).BlockAboutProfiles, undefined);
  assert.equal(L.policiesFor('chrome', { protections: ['firefoxExtras'] }).DisableSafeMode, undefined);
});

test('Firefox: the preferences that could keep Kairos off a site are locked', () => {
  const p = L.policiesFor('firefox', { protections: [] }).Preferences;
  assert.ok(Object.values(p).every(x => x.Status === 'locked'));
  assert.ok(!/youtube|\*/.test(p['extensions.webextensions.restrictedDomains'].Value));
  assert.equal(p['extensions.quarantineIgnoredByUser.kairos@rileyeldridge.com'].Value, true);
});

test('every protection says what it does; developer tools is a question', () => {
  for (const p of L.PROTECTIONS) assert.ok(p.id && p.label, p.id);
  assert.equal(L.PROTECTIONS.find(p => p.id === 'devtools').ask, true);
});

test('.reg: ASCII, Windows line endings, a key per browser, forcelist entry "1"', () => {
  const reg = L.toReg(ALL);
  assert.ok(/^[\x00-\x7f]*$/.test(reg), 'ASCII only');
  assert.ok(reg.startsWith('Windows Registry Editor Version 5.00\r\n'));
  assert.ok(!/[^\r]\n/.test(reg), 'CRLF only');
  for (const b of Object.values(L.BROWSERS)) assert.ok(reg.includes(`[HKEY_LOCAL_MACHINE\\${b.windows}]`), b.name);
  assert.ok(reg.includes('[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\ExtensionInstallForcelist]\r\n"1"="jfgfnaajlfliffbgoonabobnpghkkknp;'));
  // Firefox's ExtensionSettings as nested keys, booleans as DWORDs.
  assert.ok(reg.includes('[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Mozilla\\Firefox\\ExtensionSettings\\kairos@rileyeldridge.com]\r\n"installation_mode"="force_installed"'));
  assert.ok(reg.includes('"private_browsing"=dword:00000001'));
  assert.ok(reg.includes('"DeveloperToolsAvailability"=dword:00000002'));
});

test('undo .reg removes every value it set and leaves other forcelist entries', () => {
  const undo = L.toUndoReg(ALL);
  for (const b of Object.keys(L.BROWSERS)) {
    for (const [key, values] of L.registryFor(b, ALL)) {
      if (/ExtensionSettings|Preferences/.test(key)) { assert.ok(undo.includes(`[-${key}]`), key); continue; }
      assert.ok(undo.includes(`[${key}]`), key);
      for (const [name] of values) assert.ok(undo.includes(`"${name}"=-`), `${key} ${name}`);
    }
  }
  assert.ok(!undo.includes('[-HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\ExtensionInstallForcelist]'));
});

test('a selection limits the browsers and keeps a stable order', () => {
  const reg = L.toReg({ browsers: ['firefox', 'chrome'] });
  assert.ok(reg.indexOf('; Chrome') < reg.indexOf('; Firefox'));
  assert.ok(!reg.includes('Edge'));
});

test('configuration profile: valid plist with a payload per browser', { skip: !has('python3') && 'needs python3' }, () => {
  let n = 0;
  const xml = L.toMobileconfig(ALL, () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`);
  const json = execFileSync('python3', ['-c', 'import plistlib,sys,json; print(json.dumps(plistlib.loads(sys.stdin.buffer.read())))'], { input: xml });
  const p = JSON.parse(json);
  assert.equal(p.PayloadType, 'Configuration');
  assert.equal(p.PayloadScope, 'System');
  assert.equal(p.PayloadRemovalDisallowed, true);
  assert.deepEqual(p.PayloadContent.map(c => c.PayloadType), ['com.google.Chrome', 'com.microsoft.Edge', 'com.brave.Browser', 'org.mozilla.firefox']);
  const ff = p.PayloadContent[3];
  assert.equal(ff.EnterprisePoliciesEnabled, true);
  assert.equal(ff.ExtensionSettings['kairos@rileyeldridge.com'].installation_mode, 'force_installed');
  assert.deepEqual(p.PayloadContent[0].ExtensionInstallForcelist, L.policiesFor('chrome', ALL).ExtensionInstallForcelist);
  assert.equal(new Set([p.PayloadUUID, ...p.PayloadContent.map(c => c.PayloadUUID)]).size, 5);
});

test('configuration profile: a fresh UUID each time by default', () => {
  const uuids = s => s.match(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/g);
  assert.notDeepEqual(uuids(L.toMobileconfig(ALL)), uuids(L.toMobileconfig(ALL)));
});

// ── Linux script, run for real against a temporary root ────

function runScript(rootDir, args = [], env = {}) {
  // Point every /etc path into the temporary root and skip the root check.
  const script = L.toLinuxScript(ALL)
    .replace(/'\/etc\//g, `'${rootDir}/etc/`)
    .replace('if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo." >&2; exit 1; fi', '');
  const file = path.join(rootDir, 'lock-in.sh');
  fs.writeFileSync(file, script);
  return execFileSync('sh', [file, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
}

test('Linux script: valid shell', { skip: !has('sh') && 'needs sh' }, () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-')), 's.sh');
  fs.writeFileSync(file, L.toLinuxScript(ALL));
  execFileSync('sh', ['-n', file]);
});

test('Linux script: writes, merges an existing Firefox policy, undoes exactly', { skip: !(has('sh') && has('python3')) && 'needs sh and python3' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-'));
  const ff = path.join(root, 'etc/firefox/policies/policies.json');
  fs.mkdirSync(path.dirname(ff), { recursive: true });
  const before = JSON.stringify({ policies: { DisableTelemetry: true, ExtensionSettings: { 'other@example.com': { installation_mode: 'allowed' } } } });
  fs.writeFileSync(ff, before);

  runScript(root);
  const chrome = JSON.parse(fs.readFileSync(path.join(root, 'etc/opt/chrome/policies/managed/kairos.json'), 'utf8'));
  assert.deepEqual(chrome, L.policiesFor('chrome', ALL));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'etc/opt/edge/policies/managed/kairos.json'), 'utf8')), L.policiesFor('edge', ALL));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'etc/brave/policies/managed/kairos.json'), 'utf8')), L.policiesFor('brave', ALL));
  const merged = JSON.parse(fs.readFileSync(ff, 'utf8')).policies;
  assert.equal(merged.DisableTelemetry, true, 'existing policy kept');
  assert.ok(merged.ExtensionSettings['other@example.com'], 'existing extension kept');
  assert.equal(merged.ExtensionSettings['kairos@rileyeldridge.com'].installation_mode, 'force_installed');
  assert.equal(merged.DisablePrivateBrowsing, true);

  // Running it again doesn't lose the original or merge twice.
  runScript(root);
  assert.equal(fs.readFileSync(ff + '.kairos-backup', 'utf8'), before);
  assert.deepEqual(JSON.parse(fs.readFileSync(ff, 'utf8')).policies, merged);

  runScript(root, ['--undo']);
  assert.equal(fs.readFileSync(ff, 'utf8'), before, 'original restored');
  assert.ok(!fs.existsSync(ff + '.kairos') && !fs.existsSync(ff + '.kairos-backup'));
  assert.ok(!fs.existsSync(path.join(root, 'etc/opt/chrome/policies/managed/kairos.json')));
});

test('Linux script: an empty existing policies.json, and none at all', { skip: !(has('sh') && has('python3')) && 'needs sh and python3' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-'));
  const ff = path.join(root, 'etc/firefox/policies/policies.json');
  fs.mkdirSync(path.dirname(ff), { recursive: true });
  fs.writeFileSync(ff, '\n');
  runScript(root);
  assert.deepEqual(JSON.parse(fs.readFileSync(ff, 'utf8')).policies, L.policiesFor('firefox', ALL));
  runScript(root, ['--undo']);
  assert.equal(fs.readFileSync(ff, 'utf8'), '\n');

  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-'));
  runScript(fresh);
  const f2 = path.join(fresh, 'etc/firefox/policies/policies.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(f2, 'utf8')), JSON.parse(L.toFirefoxJson(ALL)));
  runScript(fresh, ['--undo']);
  assert.ok(!fs.existsSync(f2));
});

test('Linux script: policies added since stay, and only Kairos’s go', { skip: !(has('sh') && has('python3')) && 'needs sh and python3' }, () => {
  for (const first of [null, { policies: { Homepage: { URL: 'https://a.example' }, DisablePrivateBrowsing: false } }]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-'));
    const ff = path.join(root, 'etc/firefox/policies/policies.json');
    if (first) {
      fs.mkdirSync(path.dirname(ff), { recursive: true });
      fs.writeFileSync(ff, JSON.stringify(first));
    }
    const read = () => JSON.parse(fs.readFileSync(ff, 'utf8'));
    runScript(root);
    const later = read();
    later.policies.DisableTelemetry = true;
    later.policies.BlockAboutConfig = false; // someone's own choice since
    later.policies.ExtensionSettings['other@example.com'] = { installation_mode: 'allowed' };
    fs.writeFileSync(ff, JSON.stringify(later));
    runScript(root); // again: theirs isn't lost
    assert.equal(read().policies.DisableTelemetry, true);
    assert.equal(read().policies.BlockAboutConfig, true);
    runScript(root, ['--undo']);
    assert.deepEqual(read(), { policies: {
      ...(first?.policies || {}), DisableTelemetry: true, BlockAboutConfig: false,
      ExtensionSettings: { 'other@example.com': { installation_mode: 'allowed' } },
    } });
    runScript(root, ['--undo']);
    assert.ok(fs.existsSync(ff), 'undoing twice removes nothing more');
  }
});

test('Linux script: warns when another file has an extension list too', { skip: !has('sh') && 'needs sh' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-'));
  const dir = path.join(root, 'etc/opt/chrome/policies/managed');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'other.json'), '{"ExtensionInstallForcelist":["x;y"]}');
  runScript(root);
  const r = spawnSync('sh', [path.join(root, 'lock-in.sh')], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stderr.match(/Warning: .*other\.json also installs extensions/g).length, 1);
});

test('Linux script: both Chromium folders, only when Chromium is installed', { skip: (process.platform === 'win32' || !has('sh')) && 'needs a Unix sh' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-bin-'));
  const folders = ['etc/chromium', 'etc/chromium-browser'].map(d => path.join(root, d, 'policies/managed/kairos.json'));
  if (!has('chromium') && !has('chromium-browser')) {
    runScript(root);
    assert.ok(!folders.some(f => fs.existsSync(f)));
  }
  // Fedora's name for it, though it reads /etc/chromium.
  fs.writeFileSync(path.join(bin, 'chromium-browser'), '#!/bin/sh\n', { mode: 0o755 });
  runScript(root, [], { PATH: `${bin}:/usr/bin:/bin` });
  assert.ok(folders.every(f => fs.existsSync(f)));
});

test('docs/LOCK_IN.md examples match the generated files', () => {
  const text = fs.readFileSync(docs.GUIDE, 'utf8');
  assert.equal(docs.render(text), text, 'run npm run lockin:docs');
  for (const name of Object.keys(docs.BLOCKS)) assert.ok(text.includes(`<!-- lockin:${name} -->`), name);
});

test('lockin.json (read by Kairos Locker) matches lockin.js', () => {
  const json = require('../build-json.js');
  assert.equal(fs.readFileSync(json.FILE, 'utf8'), json.build(), 'run npm run lockin:json');
});

test('family-safe DNS locks each browser to the service, only when chosen', () => {
  for (const [id, s] of Object.entries(L.DNS)) {
    for (const b of ['chrome', 'edge', 'brave']) {
      const p = L.policiesFor(b, { ...ALL, dns: id });
      assert.equal(p.DnsOverHttpsMode, 'secure');
      assert.equal(p.DnsOverHttpsTemplates, s.https);
      assert.ok(!('DnsOverHttpsMode' in L.policiesFor(b, ALL)), b);
    }
    assert.deepEqual(L.policiesFor('firefox', { ...ALL, dns: id }).DNSOverHTTPS,
      { Enabled: true, ProviderURL: s.https, Fallback: false, Locked: true });
  }
  assert.throws(() => L.policiesFor('chrome', { dns: 'other' }));
});

test('the router guide names the same DNS addresses', () => {
  const guide = fs.readFileSync(path.join(REPO, 'docs/ROUTER_AND_TV.md'), 'utf8');
  for (const s of Object.values(L.DNS)) {
    for (const x of [s.servers[0], s.servers[1], s.https]) assert.ok(guide.includes(`\`${x}\``), x);
  }
});
