'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('./load');

const base = () => U.normalizeSettings({ enabled: true, onboardingComplete: true });

test('normalizeHost', () => {
  assert.equal(U.normalizeHost('https://www.Twitch.tv/directory'), 'twitch.tv');
  assert.equal(U.normalizeHost('news.ycombinator.com'), 'news.ycombinator.com');
  assert.equal(U.normalizeHost('not a site'), null);
  assert.equal(U.normalizeHost('localhost'), null);
});

test('custom site becomes a profile on Default', () => {
  const { settings, site } = U.addCustomSite(base(), 'Kick', 'https://kick.com/');
  assert.equal(site.hosts[0], 'kick.com');
  const p = U.findProfileForUrl('https://kick.com/somebody', settings);
  assert.equal(p.id, site.id);
  assert.ok(p.custom);
  const cfg = U.getEffectiveConfig(settings, site.id);
  assert.equal(cfg.presetId, 'default');
  assert.equal(cfg.timeLimit.enabled, false);
  assert.ok(U.findProfileForUrl('https://kick.com/', base()) === null, 'not without settings');
});

test('custom sites cannot shadow built-in sites, and are de-duplicated', () => {
  assert.throws(() => U.addCustomSite(base(), 'YT', 'm.youtube.com'), /already supported/);
  assert.throws(() => U.addCustomSite(base(), 'Twitch', 'twitch.tv'), /already supported/);
  const a = U.addCustomSite(base(), 'HN', 'news.ycombinator.com');
  const b = U.addCustomSite(a.settings, 'HN again', 'https://news.ycombinator.com/news');
  assert.equal(b.settings.customSites.length, 1);
});

test('custom rules: added as features, on by default, switchable off', () => {
  let { settings, rule } = U.addCustomRule(base(), 'youtube', 'Sidebar thing', 'ytd-thing');
  let cfg = U.getEffectiveConfig(settings, 'youtube');
  assert.equal(cfg.toggles['rule:' + rule.id], true);
  assert.deepEqual(U.getFeatures(U.getProfile('youtube'), settings)['rule:' + rule.id].selectors, ['ytd-thing']);
  settings.customRules.youtube[0].enabled = false;
  cfg = U.getEffectiveConfig(settings, 'youtube');
  assert.equal(cfg.toggles['rule:' + rule.id], false);
  assert.throws(() => U.addCustomRule(base(), 'youtube', 'x', 'a { color: red }'));
  // Saving a preset never includes user rules (they're per-site, not per-preset)
  const preset = U.presetFromEffective(U.getEffectiveConfig(settings, 'youtube'), 'P', '');
  assert.ok(!preset.blockList.some(k => k.startsWith('rule:')));
});

test('removing a custom site removes its settings', () => {
  let { settings, site } = U.addCustomSite(base(), 'Kick', 'kick.com');
  settings = U.addCustomRule(settings, site.id, 'x', '.x').settings;
  settings.websitePresets[site.id] = 'default';
  settings = U.removeCustomSite(settings, site.id);
  assert.equal(settings.customSites.length, 0);
  assert.equal(settings.customRules[site.id], undefined);
  assert.equal(settings.websitePresets[site.id], undefined);
});

test('your own words: none by default, one picked, never the same twice in a row', () => {
  const s = base();
  assert.equal(U.pickQuote(s), null);
  s.reminders.words = [{ id: 'a', text: 'Go outside.', ref: 'Me' }];
  assert.deepEqual(U.clone(U.pickQuote(s)), { id: 'a', text: 'Go outside.', ref: 'Me' });
  assert.equal(U.pickQuote(s, 'timeUp', 'a').id, 'a', 'the only one is shown again');
  s.reminders.words.push({ id: 'b', text: 'Call a friend.', ref: '' });
  for (let i = 0; i < 20; i++) assert.equal(U.pickQuote(s, 'timeUp', 'a').id, 'b');
});

test('your own words: shown only where chosen', () => {
  const s = U.normalizeSettings({ reminders: { words: [{ text: 'x' }] } });
  assert.ok(U.pickQuote(s, 'timeUp'));
  assert.equal(U.pickQuote(s, 'blocked'), null, 'blocked pages: off by default');
  assert.equal(U.pickQuote(s, 'pause'), null, 'pause page: off by default');
  s.reminders.showOn.blocked = true;
  assert.ok(U.pickQuote(s, 'blocked'));
});

test('your own words: the old single text becomes the list; bad entries are dropped', () => {
  const s = U.normalizeSettings({ reminders: { customText: 'Go outside.', customRef: 'Me' } });
  assert.deepEqual(U.clone(s.reminders.words).map(({ text, ref }) => ({ text, ref })), [{ text: 'Go outside.', ref: 'Me' }]);
  assert.ok(!('customText' in s.reminders));
  const odd = U.normalizeSettings({ reminders: { words: [{ text: '  ' }, 'x', { text: 'ok', ref: 5 }, { text: 'y'.repeat(900) }] } });
  assert.equal(odd.reminders.words.length, 2);
  assert.equal(odd.reminders.words[0].ref, '');
  assert.equal(odd.reminders.words[1].text.length, 400);
  assert.equal(U.normalizeSettings(U.normalizeSettings(s)).reminders.words[0].id, s.reminders.words[0].id, 'ids are stable');
});

test('your own words: text files, one per line with an optional attribution', () => {
  const words = U.parseWordsText('Go outside. — Me\n\nWell-being first – A. Friend\nA line - with hyphens\nDash — inside — Anon\n');
  assert.deepEqual(words.map(({ text, ref }) => [text, ref]), [
    ['Go outside.', 'Me'],
    ['Well-being first', 'A. Friend'],
    ['A line - with hyphens', ''],
    ['Dash — inside', 'Anon'],
  ]);
  assert.deepEqual(U.parseWordsText(U.wordsToText(words)).map(w => w.text), words.map(w => w.text));
});

test('history: records per day per site, caps heartbeats, prunes old days', () => {
  const t = new Date(2026, 5, 10, 12).getTime();
  let h = U.recordHistory(undefined, 'youtube', 30, t);
  h = U.recordHistory(h, 'youtube', 999, t);
  h = U.recordHistory(h, 'reddit', 20, t, { grace: true });
  const day = h.days[U.localDateKey(t)];
  assert.equal(day.sites.youtube, 90);
  assert.equal(day.sites.reddit, 20);
  assert.equal(day.graces, 1);
  h.days['2020-01-01'] = { sites: { youtube: 5 } };
  h = U.recordHistory(h, 'youtube', 1, t);
  assert.equal(h.days['2020-01-01'], undefined);
});

test('weekSummary compares to the same span of last week', () => {
  // Wednesday 2026-06-10
  const wed = new Date(2026, 5, 10, 12).getTime();
  const day = n => new Date(2026, 5, 10 + n, 12).getTime();
  let h = { days: {} };
  h = U.recordHistory(h, 'youtube', 60, day(-3)); // Sunday this week
  h = U.recordHistory(h, 'youtube', 60, wed);
  h = U.recordHistory(h, 'reddit', 30, wed);
  h = U.recordHistory(h, 'youtube', 60, day(-10)); // last Sunday (inside same span)
  h = U.recordHistory(h, 'youtube', 60, day(-5)); // last Friday (outside same span)
  const w = U.weekSummary(h, wed);
  assert.equal(w.days.length, 4);
  assert.equal(w.total, 150);
  assert.equal(w.lastWeekSameSpan, 60);
  assert.equal(w.lastWeekTotal, 120);
  assert.deepEqual(w.topSites.map(x => x.siteId), ['youtube', 'reddit']);
  const days = U.historyDays(h, 7, wed);
  assert.equal(days.length, 7);
  assert.equal(days[6].key, U.localDateKey(wed));
});

test('a custom site that is now built in is handled by the built-in profile', () => {
  const s = U.normalizeSettings({ customSites: [{ id: 'site-twitch-tv', name: 'Twitch', hosts: ['twitch.tv'] }] });
  assert.equal(U.getProfiles(s).filter(p => p.name === 'Twitch').length, 1);
  assert.equal(U.findProfileForUrl('https://www.twitch.tv/x', s).id, 'twitch');
});

test('settings backup round-trips custom sites and rejects malformed or newer backups', () => {
  const { settings, site } = U.addCustomSite(base(), 'Test', 'example.test');
  const data = { kairosSettings: 1, ...settings };
  assert.deepEqual(U.readSettingsBackup(data).customSites, settings.customSites);
  for (const bad of [{ reminders: null }, { customSites: [null] }, { customPresets: { p: null } }, { schemaVersion: 99 }]) {
    assert.throws(() => U.readSettingsBackup({ ...data, ...bad }));
  }
  settings.budget.scope.sites.push(site.id);
  assert.deepEqual(U.removeCustomSite(settings, site.id).budget.scope.sites, []);
});
