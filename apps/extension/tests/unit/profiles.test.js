'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const U = require('./load');

const root = path.join(__dirname, '../..');
const profiles = U.getProfiles();

test('every profile file in packages/core/profiles is registered in boot.js', () => {
  const files = fs.readdirSync(path.join(root, '../../packages/core/profiles')).map(f => f.replace(/\.js$/, ''));
  assert.deepEqual(files.sort(), profiles.map(p => p.id).sort());
});

test('manifest has a content script and host permissions for every profile', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  for (const p of profiles) {
    const entry = m.content_scripts.find(c => c.js.includes(`src/shared/profiles/${p.id}.js`));
    assert.ok(entry, `no content script for ${p.id} (run npm run manifest)`);
    for (const h of p.hosts) {
      assert.ok(entry.matches.includes(`*://*.${h}/*`), `${p.id}: ${h} not matched`);
      assert.ok(m.host_permissions.includes(`*://*.${h}/*`), `${p.id}: ${h} not permitted`);
    }
    for (const file of entry.js) assert.ok(fs.existsSync(path.join(root, file)), file);
    assert.ok(m.background.scripts.includes(`src/shared/profiles/${p.id}.js`), `${p.id} missing from background scripts`);
  }
  assert.equal(m.background.scripts.at(-1), 'src/background/background.js');
});

for (const p of profiles) {
  test(`${p.id}: profile is well-formed`, () => {
    assert.ok(p.name && p.hosts.length && p.homeUrl);
    assert.deepEqual(Object.keys(p.presets), U.PRESET_IDS, 'standard preset ids');
    const cats = new Set(p.categories.map(c => c.id));
    for (const [key, f] of Object.entries(p.features)) {
      assert.ok(f.label, `${key} label`);
      assert.ok(cats.has(f.category), `${key}: unknown category ${f.category}`);
      assert.ok(f.behavior || (f.selectors && f.selectors.length) || f.css || f.textRules, `${key} does nothing`);
      for (const s of f.selectors || []) {
        assert.equal(typeof s, 'string');
        assert.ok(!/[{}]/.test(s), `${key}: selector contains braces: ${s}`);
        // One selector per entry so one unsupported selector can't break the rest.
        let depth = 0;
        for (const ch of s) {
          if (ch === '(' || ch === '[') depth++;
          if (ch === ')' || ch === ']') depth--;
          assert.ok(!(ch === ',' && depth === 0), `${key}: split this selector list: ${s}`);
        }
      }
      for (const r of f.textRules || []) {
        assert.ok(Array.isArray(r.texts) && r.texts.length && r.container, `${key}: bad text rule`);
      }
    }
    for (const [id, preset] of Object.entries(p.presets)) {
      for (const key of preset.blockList) assert.ok(p.features[key], `${id} references unknown feature ${key}`);
    }
    for (const rule of p.navRules) {
      assert.ok(p.features[rule.feature], `navRule for unknown feature ${rule.feature}`);
      assert.doesNotThrow(() => new RegExp(rule.path));
      if (rule.action === 'block') assert.ok(rule.title && rule.reason, `${rule.feature}: block rules need a title and reason`);
    }
    for (const page of p.pages) assert.doesNotThrow(() => new RegExp(page.path));
    assert.ok(p.features.blockSite, 'every profile can be blocked completely');
    // Default is strict but has no time limit
    assert.ok(p.presets.default.blockList.length > 0, 'Default hides something');
    assert.equal(p.presets.default.timeLimit.enabled, false);
    assert.ok(!p.presets.default.blockList.includes('blockSite'));
  });

  test(`${p.id}: Default hides something and its home page is reachable`, () => {
    const s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
    const cfg = U.getEffectiveConfig(s, p.id);
    assert.ok(Object.values(cfg.toggles).some(Boolean));
    assert.equal(cfg.toggles.blockSite, false);
  });
}

// ── Navigation rules ─────────────────────────────────────

const on = (siteId, toggles = {}) =>
  U.getEffectiveConfig(U.normalizeSettings({ enabled: true, onboardingComplete: true, siteOverrides: Object.keys(toggles).length ? { [siteId]: { toggles } } : {} }), siteId);
const nav = (url, cfg) => U.matchNavigation(url, cfg, U.findProfileForUrl(url));

test('YouTube Shorts: opened in the normal player by Default, or blocked', () => {
  assert.deepEqual(nav('https://www.youtube.com/shorts/abc123', on('youtube')), { action: 'redirect', url: 'https://www.youtube.com/watch?v=abc123' });
  assert.equal(nav('https://www.youtube.com/shorts/abc123', on('youtube', { blockShorts: true })).action, 'block');
  assert.equal(nav('https://www.youtube.com/watch?v=abc', on('youtube')), null);
});

test('Instagram: shared reel opens as a post; reels feed and explore blocked', () => {
  assert.deepEqual(nav('https://www.instagram.com/reel/Cxyz_1/', on('instagram')), { action: 'redirect', url: 'https://www.instagram.com/p/Cxyz_1/' });
  assert.equal(nav('https://www.instagram.com/reels/', on('instagram')).reason, 'reels');
  assert.equal(nav('https://www.instagram.com/explore/', on('instagram')).reason, 'explore');
  assert.equal(nav('https://www.instagram.com/someone/', on('instagram')), null);
});

test('Facebook: Watch feed blocked but single videos allowed; reels blocked', () => {
  assert.equal(nav('https://www.facebook.com/watch/', on('facebook')).reason, 'watch');
  assert.equal(nav('https://www.facebook.com/watch/?v=123', on('facebook')), null);
  assert.equal(nav('https://www.facebook.com/reel/123', on('facebook')).reason, 'reels');
  assert.equal(nav('https://www.facebook.com/', on('facebook')), null);
});

test('Reddit: popular/all/explore blocked, communities fine', () => {
  for (const u of ['https://www.reddit.com/r/popular/', 'https://www.reddit.com/r/all', 'https://www.reddit.com/explore/']) {
    assert.equal(nav(u, on('reddit')).reason, 'popular', u);
  }
  assert.equal(nav('https://www.reddit.com/r/allthingsx/', on('reddit')), null);
  assert.equal(nav('https://www.reddit.com/r/Christianity/', on('reddit')), null);
});

test('TikTok: For You blocked, single videos and search allowed', () => {
  assert.equal(nav('https://www.tiktok.com/', on('tiktok')).reason, 'foryou');
  assert.equal(nav('https://www.tiktok.com/foryou', on('tiktok')).reason, 'foryou');
  assert.equal(nav('https://www.tiktok.com/@someone/video/123', on('tiktok')), null);
  assert.equal(nav('https://www.tiktok.com/search?q=bread', on('tiktok')), null);
});

test('X: explore blocked on both domains', () => {
  assert.equal(nav('https://x.com/explore', on('twitter', { blockExplore: true })).reason, 'explore');
  assert.equal(nav('https://twitter.com/explore/tabs/trending', on('twitter', { blockExplore: true })).reason, 'explore');
  assert.equal(nav('https://x.com/home', on('twitter', { blockExplore: true })), null);
});

test('blockSite blocks every page; inactive config blocks nothing', () => {
  let s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
  s = U.setOverride(s, 'reddit', 'toggles', 'blockSite', true);
  assert.deepEqual(nav('https://old.reddit.com/r/anything', U.getEffectiveConfig(s, 'reddit')), { action: 'block', reason: 'site' });
  s.enabled = false;
  assert.equal(nav('https://old.reddit.com/r/anything', U.getEffectiveConfig(s, 'reddit')), null);
});

test('page types', () => {
  const yt = U.getProfile('youtube');
  assert.equal(U.pageTypeFor(yt, 'https://www.youtube.com/'), 'home');
  assert.equal(U.pageTypeFor(yt, 'https://www.youtube.com/watch?v=1'), 'watch');
  assert.equal(U.pageTypeFor(U.getProfile('reddit'), 'https://www.reddit.com/r/a/comments/x/y/'), 'post');
  assert.equal(U.pageTypeFor(U.getProfile('reddit'), 'https://www.reddit.com/'), 'home');
  assert.equal(U.pageTypeFor(U.getProfile('linkedin'), 'https://www.linkedin.com/feed/'), 'feed');
});

test('LinkedIn "open on your profile": entry-only redirect of the home page and feed', () => {
  const cfg = on('linkedin', { openProfile: true });
  const li = U.getProfile('linkedin');
  const go = (url, entry) => U.matchNavigation(url, cfg, li, { entry });
  assert.deepEqual(go('https://www.linkedin.com/feed/', true), { action: 'redirect', url: 'https://www.linkedin.com/in/' });
  assert.deepEqual(go('https://www.linkedin.com/', true), { action: 'redirect', url: 'https://www.linkedin.com/in/' });
  assert.equal(go('https://www.linkedin.com/feed/', false), null);
  assert.equal(go('https://www.linkedin.com/in/someone/', true), null);
  assert.equal(go('https://www.linkedin.com/feed/update/urn:li:activity:1/', true), null);
  assert.equal(go('https://www.linkedin.com/in/', true), null);
  assert.equal(nav('https://www.linkedin.com/feed/', on('linkedin')), null); // off unless chosen
});

test('blocked-account descriptions are complete', () => {
  for (const p of U.getProfiles()) {
    if (!p.accounts) continue;
    assert.ok(p.accounts.placeholder, `${p.id}: placeholder`);
    assert.ok(p.accounts.paths.length && p.accounts.paths.every(x => x.includes('{name}') && x.startsWith('^/')), `${p.id}: paths`);
    for (const x of p.accounts.paths) new RegExp(x.replace(/\{name\}/g, 'abc'));
    assert.ok((p.accounts.hide || []).every(x => x.includes('{name}')), `${p.id}: hide`);
    assert.ok(Array.isArray(p.filterItems) && p.filterItems.length, `${p.id}: filterItems`);
  }
  assert.equal(U.getProfiles().filter(p => p.accounts).length, 11); // every site but Snapchat
});
