'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

require('./load');
const U = globalThis.Kairos;

const onboarded = (extra = {}) => U.normalizeSettings({ onboardingComplete: true, enabled: true, passwordHash: 'x', ...extra });
const same = (a, b) => assert.equal(JSON.stringify(U.normalizeSettings(a)), JSON.stringify(U.normalizeSettings(b)));

const CHANGES = [
  { type: 'set', values: { sessionTimeout: 15, 'analytics.enabled': true } },
  { type: 'master', value: false },
  { type: 'override', site: 'youtube', group: 'toggles', key: 'hideComments', value: false },
  { type: 'override', site: 'youtube', group: 'timeLimit', key: 'enabled', value: true },
  { type: 'siteEnabled', site: 'reddit', value: false },
  { type: 'preset', site: 'youtube', presetId: 'default' },
  { type: 'discardOverrides', site: 'youtube' },
  { type: 'resetSites' },
  { type: 'savePreset', site: 'youtube', id: 'custom-mine', preset: { name: 'Mine', site: 'youtube', blockList: ['hideComments'] } },
  { type: 'addPreset', id: 'custom-other', preset: { name: 'Other', site: 'youtube', blockList: [] } },
  { type: 'deletePreset', id: 'custom-mine' },
  { type: 'addRule', site: 'youtube', label: 'Box', selector: '#box' },
  { type: 'scheduleEnabled', schedule: 's1', value: true },
  { type: 'scheduleSlots', schedule: 's1', slots: Array(7).fill('1'.repeat(48)), enable: true },
  { type: 'scheduleSite', schedule: 's1', site: 'reddit', value: false },
  { type: 'scheduleScope', schedule: 's1', mode: 'only' },
  { type: 'scheduleAdd', schedule: 'work', name: 'Work' },
  { type: 'scheduleRename', schedule: 's1', name: 'Nights' },
  { type: 'scheduleDelete', schedule: 's1' },
  { type: 'filterAdd', list: 'words', value: 'giveaway' },
  { type: 'filterAdd', list: 'accounts', site: 'youtube', value: '@SomeChannel' },
  { type: 'filterRemove', list: 'blockedDomains', value: 'example.com' },
  { type: 'reset' },
];

test('every change type applies, without touching the input', () => {
  const before = onboarded();
  const frozen = JSON.stringify(before);
  for (const change of CHANGES) {
    const after = U.applyChange(before, change);
    assert.ok(after && typeof after === 'object', change.type);
    assert.equal(JSON.stringify(before), frozen, `${change.type} mutated its input`);
  }
});

test('changes that set something are idempotent', () => {
  for (const change of CHANGES.filter(c => c.type !== 'addRule')) {
    const once = U.applyChange(onboarded(), change);
    same(U.applyChange(once, change), once);
  }
});

test('changes match what the old settings code did', () => {
  const s = onboarded();
  assert.equal(U.applyChange(s, { type: 'master', value: false }).enabled, false);
  assert.equal(U.applyChange(s, { type: 'siteEnabled', site: 'reddit', value: false }).siteEnabled.reddit, false);
  assert.equal('reddit' in U.applyChange(U.applyChange(s, { type: 'siteEnabled', site: 'reddit', value: false }),
    { type: 'siteEnabled', site: 'reddit', value: true }).siteEnabled, false);

  const off = U.applyChange(s, { type: 'override', site: 'youtube', group: 'toggles', key: 'hideComments', value: false });
  assert.equal(U.getEffectiveConfig(off, 'youtube').toggles.hideComments, false);
  assert.equal(U.applyChange(off, { type: 'discardOverrides', site: 'youtube' }).siteOverrides.youtube, undefined);

  // Deleting a preset puts every site that used it back on Default, without its changes.
  let p = U.applyChange(s, { type: 'savePreset', site: 'youtube', id: 'custom-mine', preset: { name: 'Mine', site: 'youtube', blockList: [] } });
  assert.equal(p.websitePresets.youtube, 'custom-mine');
  p = U.applyChange(p, { type: 'override', site: 'youtube', group: 'toggles', key: 'hideComments', value: true });
  p = U.applyChange(p, { type: 'deletePreset', id: 'custom-mine' });
  assert.equal(p.websitePresets.youtube, undefined);
  assert.equal(p.siteOverrides.youtube, undefined);

  // Rules
  let r = U.applyChange(s, { type: 'addRule', site: 'youtube', label: 'Box', selector: '#box' });
  const id = r.customRules.youtube[0].id;
  r = U.applyChange(r, { type: 'ruleEnabled', site: 'youtube', id, value: false });
  assert.equal(r.customRules.youtube[0].enabled, false);
  r = U.applyChange(r, { type: 'removeRule', site: 'youtube', id });
  assert.equal(r.customRules.youtube, undefined);

  // Custom sites
  let c = U.applyChange(s, { type: 'addSite', name: 'Example', host: 'example.com' });
  const site = c.customSites[0].id;
  c = U.applyChange(c, { type: 'removeSite', site });
  assert.equal(c.customSites.length, 0);

  // Blocked hours
  const sch = U.applyChange(s, { type: 'scheduleSite', schedule: 's1', site: 'reddit', value: false });
  assert.deepEqual(sch.schedules[0].scope.sites, ['reddit']);
  assert.deepEqual(U.applyChange(sch, { type: 'scheduleSite', schedule: 's1', site: 'reddit', value: true }).schedules[0].scope.sites, []);
  // 'Only these sites': listed means included.
  let only = U.applyChange(s, { type: 'scheduleScope', schedule: 's1', mode: 'only' });
  only = U.applyChange(only, { type: 'scheduleSite', schedule: 's1', site: 'reddit', value: true });
  assert.deepEqual(U.clone(only.schedules[0].scope), { mode: 'only', sites: ['reddit'] });
  // Adding, renaming, deleting; the last one can't disappear.
  let two = U.applyChange(s, { type: 'scheduleAdd', schedule: 'work', name: 'Work' });
  assert.deepEqual(two.schedules.map(x => x.name), ['Blocked hours', 'Work']);
  two = U.applyChange(two, { type: 'scheduleDelete', schedule: 's1' });
  two = U.applyChange(two, { type: 'scheduleDelete', schedule: 'work' });
  assert.equal(two.schedules.length, 1);
});

test('import keeps the password and onboarding; reset erases everything', () => {
  const s = onboarded({ passwordHash: 'mine' });
  const imported = U.applyChange(s, { type: 'import', settings: { enabled: false, passwordHash: 'theirs', customPresets: { x: { name: 'X', site: 'youtube', blockList: ['nope', 'hideComments'] } } } });
  assert.equal(imported.passwordHash, 'mine');
  assert.equal(imported.onboardingComplete, true);
  assert.deepEqual(imported.customPresets.x.blockList.includes('hideComments'), true);
  const reset = U.applyChange(s, { type: 'reset' });
  assert.equal(reset.onboardingComplete, false);
  assert.equal(reset.passwordHash, null);
});

test('history records seconds by hour of the day', () => {
  const at = new Date(2026, 11, 3, 21, 15).getTime();
  let h = U.recordHistory(null, 'youtube', 50, at);
  h = U.recordHistory(h, 'reddit', 30, at);
  const day = h.days[U.localDateKey(at)];
  assert.equal(day.hours.length, 24);
  assert.equal(day.hours[21], 80);
  assert.equal(day.hours.reduce((a, b) => a + b, 0), 80);
  // A day saved before hours existed gets them on the next record.
  delete day.hours;
  h = U.recordHistory(h, 'youtube', 10, at);
  assert.equal(h.days[U.localDateKey(at)].hours[21], 10);
});

test('reset drops optional site grants, local counters and session visit data', async () => {
  const { settings } = U.addCustomSite(onboarded(), 'Example', 'example.test');
  const revoked = [], removed = [], session = {};
  const api = {
    permissions: { remove: async ({ origins }) => revoked.push(...origins) },
    storage: { local: { remove: async keys => removed.push(...keys) }, session: { remove: async key => delete session[key], set: async values => Object.assign(session, values) } },
  };
  await U.changeEffects({ type: 'reset' }, settings, api);
  assert.deepEqual(revoked.sort(), ['*://*.example.test/*', '*://example.test/*']);
  assert.ok(removed.includes(U.STORAGE_KEYS.HISTORY));
  assert.deepEqual(session, { mm_visits: {}, mm_pauses: {}, mm_credited: {} });
});

test('content filter lists: add, remove, normalize and refuse bad entries', () => {
  let s = onboarded();
  s = U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'https://www.Casino.example/x' });
  s = U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'casino.example' }); // already there
  assert.deepEqual(s.contentFilter.blockedDomains, ['casino.example']);
  s = U.applyChange(s, { type: 'filterAdd', list: 'accounts', site: 'reddit', value: 'r/Funny' });
  s = U.applyChange(s, { type: 'filterAdd', list: 'words', value: '  free   giveaway ' });
  assert.deepEqual(s.contentFilter.accounts, { reddit: ['funny'] });
  assert.deepEqual(s.contentFilter.words, ['free giveaway']);
  s = U.applyChange(s, { type: 'filterRemove', list: 'accounts', site: 'reddit', value: 'funny' });
  assert.deepEqual(s.contentFilter.accounts, {});
  assert.throws(() => U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'not a site' }), /website address/);
  assert.throws(() => U.applyChange(s, { type: 'filterAdd', list: 'accounts', site: 'nowhere', value: 'x' }), /No such site/);
  assert.throws(() => U.applyChange(s, { type: 'filterAdd', list: 'passwordHash', value: 'x' }), /Unknown list/);
});
