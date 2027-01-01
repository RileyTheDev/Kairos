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
  const K = U.STORAGE_KEYS;
  const revoked = [], removed = [];
  const session = { [K.SESSION]: { unlocked: true }, [K.INTENTS]: {}, [K.VISITS]: {}, [K.PAUSES]: {}, [K.CREDITED]: {}, other: 1 };
  const api = {
    permissions: { remove: async ({ origins }) => revoked.push(...origins) },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async keys => removed.push(...keys) }, session: { remove: async (keys) => { for (const k of [].concat(keys)) delete session[k]; } } },
  };
  await U.changeEffects({ type: 'reset' }, settings, api);
  assert.deepEqual(revoked.sort(), ['*://*.example.test/*', '*://example.test/*']);
  // The finished reset request goes too: otherwise "Erase everything now" stays on offer.
  for (const key of [K.TIME, K.HISTORY, K.BLOCKLIST, K.RESET, K.FAILS]) assert.ok(removed.includes(key), key);
  assert.deepEqual(session, { other: 1 });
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

// ── Commitment: what counts as loosening ──────────────────
test('loosenings: each kind of loosening is caught; tightening and neutral changes pass', () => {
  const base = onboarded({
    siteOverrides: { youtube: { timeLimit: { enabled: true, dailyMinutes: 30, lockBehavior: 'hard' }, interventions: { entryPauseSeconds: 10, maxVisitsPerDay: 3, askIntent: true } } },
    budget: { enabled: true, dailyMinutes: 60, lockBehavior: 'hard', scope: { mode: 'except', sites: [] } },
    contentFilter: { words: ['spoiler'], blockedDomains: ['bad.example'], accounts: { youtube: ['someone'] }, allowOnly: { youtube: ['good'] } },
    unlockDelayMinutes: 10,
  });
  const loose = change => U.loosenings(base, U.normalizeSettings(U.applyChange(base, change)));
  const caught = [
    { type: 'master', value: false },
    { type: 'siteEnabled', site: 'youtube', value: false },
    { type: 'override', site: 'youtube', group: 'toggles', key: Object.keys(U.getEffectiveConfig(base, 'youtube').toggles).find(k => U.getEffectiveConfig(base, 'youtube').toggles[k]), value: false },
    { type: 'override', site: 'youtube', group: 'timeLimit', key: 'enabled', value: false },
    { type: 'override', site: 'youtube', group: 'timeLimit', key: 'dailyMinutes', value: 45 },
    { type: 'override', site: 'youtube', group: 'timeLimit', key: 'lockBehavior', value: 'soft' },
    { type: 'override', site: 'youtube', group: 'interventions', key: 'entryPauseSeconds', value: 5 },
    { type: 'override', site: 'youtube', group: 'interventions', key: 'maxVisitsPerDay', value: 0 },
    { type: 'override', site: 'youtube', group: 'interventions', key: 'askIntent', value: false },
    { type: 'discardOverrides', site: 'youtube' },
    { type: 'set', values: { 'budget.dailyMinutes': 90 } },
    { type: 'set', values: { 'budget.enabled': false } },
    { type: 'set', values: { 'contentFilter.explicit': false } },
    { type: 'set', values: { 'contentFilter.safeSearch.google': false } },
    { type: 'set', values: { unlockDelayMinutes: 5 } },
    { type: 'filterRemove', list: 'words', value: 'spoiler' },
    { type: 'filterRemove', list: 'blockedDomains', value: 'bad.example' },
    { type: 'filterAdd', list: 'allowedDomains', value: 'fine.example' },
    { type: 'filterRemove', list: 'accounts', site: 'youtube', value: 'someone' },
    { type: 'filterAdd', list: 'allowOnly', site: 'youtube', value: '@another' },
    { type: 'allowOnly', site: 'youtube', value: false },
    { type: 'reset' },
  ];
  for (const change of caught) assert.ok(loose(change).length, 'caught: ' + JSON.stringify(change));
  const fine = [
    { type: 'override', site: 'youtube', group: 'timeLimit', key: 'dailyMinutes', value: 20 },
    { type: 'override', site: 'reddit', group: 'toggles', key: 'blockSite', value: true },
    { type: 'set', values: { 'budget.dailyMinutes': 45 } },
    { type: 'set', values: { unlockDelayMinutes: 30 } },
    { type: 'set', values: { 'analytics.enabled': true, 'reminders.words': [{ id: 'a', text: 'Hi' }] } },
    { type: 'filterAdd', list: 'words', value: 'gossip' },
    { type: 'filterRemove', list: 'allowOnly', site: 'youtube', value: 'good' },
    { type: 'scheduleSlots', schedule: base.schedules[0].id, slots: Array(7).fill('1'.repeat(48)), enable: true },
  ];
  for (const change of fine) assert.deepEqual(loose(change), [], 'allowed: ' + JSON.stringify(change));
});

test('loosenings: fewer blocked hours, and a site left out of them', () => {
  const sch = U.normalizeSchedules([{ id: 'n', enabled: true, slots: Array(7).fill('1'.repeat(10) + '0'.repeat(38)), scope: { mode: 'except', sites: [] } }]);
  const base = onboarded({ schedules: sch });
  const after = c => U.loosenings(base, U.normalizeSettings(U.applyChange(base, c)));
  assert.ok(after({ type: 'scheduleEnabled', schedule: 'n', value: false }).length);
  assert.ok(after({ type: 'scheduleSite', schedule: 'n', site: 'reddit', value: false }).length);
  assert.ok(after({ type: 'scheduleSlots', schedule: 'n', slots: Array(7).fill('1'.repeat(9) + '0'.repeat(39)) }).length);
});

test('gradual limits: down by the step each week to the goal; restarting keeps today’s limit', () => {
  const now = new Date(2026, 11, 7, 12).getTime(); // a Monday
  const day = 86400000;
  let s = onboarded({ siteOverrides: { reddit: { timeLimit: { enabled: true, dailyMinutes: 60 } } } });
  s = U.applyChange(s, { type: 'gradual', site: 'reddit', step: 10, goal: 25, now });
  const at = t => U.getEffectiveConfig(s, 'reddit', t).timeLimit;
  assert.equal(at(now).dailyMinutes, 60);
  assert.equal(at(now + 6 * day).dailyMinutes, 60);
  assert.equal(at(now + 7 * day).dailyMinutes, 50);
  assert.equal(at(now + 21 * day).dailyMinutes, 30);
  assert.equal(at(now + 28 * day).dailyMinutes, 25, 'stops at the goal');
  assert.equal(at(now + 90 * day).dailyMinutes, 25);
  assert.equal(at(now + 28 * day).nextStepAt, null);
  assert.equal(at(now).nextStepAt, new Date(2026, 11, 14).getTime());
  // Restarting from week 2: today's 50 is the new start.
  const later = U.applyChange(s, { type: 'gradual', site: 'reddit', step: 5, goal: 25, now: now + 7 * day });
  assert.equal(U.getEffectiveConfig(later, 'reddit', now + 7 * day).timeLimit.dailyMinutes, 50);
  // Turning it off keeps today's limit rather than going back up.
  const off = U.applyChange(s, { type: 'gradual', site: 'reddit', step: 0, now: now + 14 * day });
  assert.equal(U.getEffectiveConfig(off, 'reddit', now + 30 * day).timeLimit.dailyMinutes, 40);
  // A slower schedule is a loosening during a commitment; turning it off isn't (today's limit stays).
  assert.ok(U.loosenings(s, later, now + 7 * day).length);
  // A saved preset keeps today's amount without the schedule.
  const p = U.presetFromEffective(U.getEffectiveConfig(s, 'reddit', now + 14 * day), 'Mine', '');
  assert.equal(p.timeLimit.dailyMinutes, 40);
  assert.equal(p.timeLimit.stepMinutes, 0);
});

test('gradual limits count whole days across a daylight-saving change', () => {
  // US clocks go forward on 2027-03-14; a week from 2027-03-10 is still 7 days.
  const tl = { dailyMinutes: 60, stepMinutes: 10, goalMinutes: 20, stepFrom: '2027-03-10' };
  assert.equal(U.gradualMinutes(tl, new Date(2027, 2, 17, 0, 30).getTime()).minutes, 50);
  assert.equal(U.gradualMinutes(tl, new Date(2027, 2, 16, 23, 30).getTime()).minutes, 60);
});

test('only these channels: list, address check and hiding CSS', () => {
  let s = onboarded();
  assert.throws(() => U.applyChange(s, { type: 'allowOnly', site: 'reddit', value: true }), /Not available/);
  s = U.applyChange(s, { type: 'allowOnly', site: 'youtube', value: true });
  assert.deepEqual(s.contentFilter.allowOnly.youtube, []);
  const yt = U.getProfile('youtube', s);
  assert.equal(U.accountBlockReason(s, yt, 'https://www.youtube.com/@anyone'), 'allowonly');
  assert.match(U.allowOnlyCss(s, yt), /^:is\(.*\) \{ display: none !important; \}$/, 'nothing allowed: every item hidden');
  s = U.applyChange(s, { type: 'filterAdd', list: 'allowOnly', site: 'youtube', value: 'https://www.youtube.com/@BibleProject/videos' });
  assert.deepEqual(s.contentFilter.allowOnly.youtube, ['bibleproject']);
  assert.equal(U.accountBlockReason(s, yt, 'https://www.youtube.com/@BibleProject'), null);
  assert.equal(U.accountBlockReason(s, yt, 'https://www.youtube.com/@other/videos'), 'allowonly');
  assert.equal(U.accountBlockReason(s, yt, 'https://www.youtube.com/results?search_query=x'), null, 'not an account page');
  assert.match(U.allowOnlyCss(s, yt), /:not\(:has\(a\[href="\/@bibleproject" i\]/);
  s = U.applyChange(s, { type: 'filterRemove', list: 'allowOnly', site: 'youtube', value: 'bibleproject' });
  assert.deepEqual(s.contentFilter.allowOnly.youtube, [], 'an empty list stays on');
  assert.equal(U.normalizeSettings(s).contentFilter.allowOnly.youtube.length, 0);
  // Protection off: nothing applies.
  assert.equal(U.accountBlockReason(U.applyChange(s, { type: 'master', value: false }), yt, 'https://www.youtube.com/@x'), null);
});

test('an imported settings file can’t start, end or change a commitment', () => {
  const now = Date.now();
  const mine = onboarded({ commitUntil: now + 86400000 });
  assert.equal(U.applyChange(mine, { type: 'import', settings: { commitUntil: null } }).commitUntil, now + 86400000);
  assert.equal(U.applyChange(onboarded(), { type: 'import', settings: { commitUntil: now + 1e12 } }).commitUntil, null);
});

test('choosing Default by hand is the same as never having chosen', () => {
  const s = U.applyChange(onboarded({ websitePresets: { youtube: 'custom-x' } }), { type: 'preset', site: 'youtube', presetId: 'default' });
  assert.equal('youtube' in s.websitePresets, false);
});

test('saving a preset keeps a limit that is being lowered each week', () => {
  const now = new Date(2026, 5, 10, 12).getTime();
  let s = U.applyChange(onboarded(), { type: 'override', site: 'youtube', group: 'timeLimit', key: 'enabled', value: true });
  s = U.applyChange(s, { type: 'gradual', site: 'youtube', step: 10, goal: 20, start: 60, now });
  const preset = U.presetFromEffective(U.getEffectiveConfig(s, 'youtube', now), 'Mine', '');
  s = U.applyChange(s, { type: 'savePreset', site: 'youtube', id: 'custom-mine', preset });
  const later = U.getEffectiveConfig(s, 'youtube', now + 7 * 86400000).timeLimit;
  assert.equal(later.enabled, true);
  assert.equal(later.dailyMinutes, 50);
  assert.equal(later.goalMinutes, 20);
});

test('blocking a site takes it off Always allow; under an allowed domain it says so', () => {
  const s = onboarded({ contentFilter: { allowedDomains: ['example.com'] } });
  const next = U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'example.com' });
  assert.deepEqual(next.contentFilter.blockedDomains, ['example.com']);
  assert.deepEqual(next.contentFilter.allowedDomains, []);
  assert.throws(() => U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'shop.example.com' }), /Always allow/);
});
