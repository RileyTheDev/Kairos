'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('./load');
const U = globalThis.Kairos;

const onboarded = (extra = {}) => U.normalizeSettings({ onboardingComplete: true, enabled: true, passwordHash: 'x', ...extra });
// YouTube with a time limit switched on (Default has none): 60 min, warn at 5, grace 15 min ×2, 3/week.
const limited = (s = onboarded()) => U.getEffectiveConfig(U.setOverride(s, 'youtube', 'timeLimit', 'enabled', true), 'youtube');

test('fresh settings are off until the user opts in', () => {
  const s = U.normalizeSettings(undefined);
  assert.equal(s.enabled, false);
  assert.equal(U.getEffectiveConfig(s, 'youtube').active, false);
});

test('preset resolution: site choice > Default', () => {
  assert.equal(U.resolvePresetId(onboarded(), 'youtube'), 'default');
  const mine = { name: 'Mine', site: 'youtube', blockList: ['hideComments'] };
  assert.equal(U.resolvePresetId(onboarded({ customPresets: { mine }, websitePresets: { youtube: 'mine' } }), 'youtube'), 'mine');
  assert.equal(U.resolvePresetId(onboarded({ websitePresets: { youtube: 'missing' } }), 'youtube'), 'default');
});

test('Default is strict with no time limit', () => {
  const cfg = U.getEffectiveConfig(onboarded(), 'youtube');
  assert.equal(cfg.presetName, 'Default');
  assert.equal(cfg.toggles.hideRecommendedFeed, true);
  assert.equal(cfg.toggles.hideUpNext, true);
  assert.equal(cfg.toggles.hideComments, false);
  assert.equal(cfg.toggles.blockSite, false);
  assert.equal(cfg.timeLimit.enabled, false);
});

test('the old suggested presets are retired', () => {
  const s = U.normalizeSettings({
    defaultPreset: 'focus-mode',
    websitePresets: { youtube: 'strict', reddit: 'off', tiktok: 'custom-x' },
    siteOverrides: { youtube: { toggles: { hideComments: false }, timeLimit: { dailyMinutes: 20 } } },
    lockMessage: 'Go outside.',
  });
  assert.equal(s.defaultPreset, 'default');
  assert.deepEqual(U.clone(s.websitePresets), { tiktok: 'custom-x' });
  assert.equal(s.siteEnabled.reddit, false);
  assert.deepEqual(U.clone(s.siteOverrides.youtube), { timeLimit: { dailyMinutes: 20 } });
  assert.deepEqual(U.clone(s.reminders.words).map(w => w.text), ['Go outside.']);
  assert.ok(!('lockMessage' in s));
});

test('effective config applies preset then overrides', () => {
  let s = onboarded();
  const before = U.getEffectiveConfig(s, 'youtube');
  assert.equal(before.toggles.hideRecommendedFeed, true);
  assert.equal(before.toggles.hideUpNext, true);
  assert.equal(before.modified, false);

  s = U.setOverride(s, 'youtube', 'toggles', 'hideUpNext', false);
  s = U.setOverride(s, 'youtube', 'timeLimit', 'dailyMinutes', 45);
  const after = U.getEffectiveConfig(s, 'youtube');
  assert.equal(after.toggles.hideUpNext, false);
  assert.equal(after.timeLimit.dailyMinutes, 45);
  assert.equal(after.modified, true);

  // Setting back to the preset value removes the override entirely.
  s = U.setOverride(s, 'youtube', 'toggles', 'hideUpNext', true);
  s = U.setOverride(s, 'youtube', 'timeLimit', 'dailyMinutes', 60);
  assert.equal(U.getEffectiveConfig(s, 'youtube').modified, false);
  assert.deepEqual(s.siteOverrides, {});
});

test('site and master switches', () => {
  assert.equal(U.getEffectiveConfig(onboarded({ siteEnabled: { youtube: false } }), 'youtube').active, false);
  assert.equal(U.getEffectiveConfig(onboarded({ enabled: false }), 'youtube').active, false);
});

test('custom presets: save from effective config and resolve', () => {
  let s = U.setOverride(onboarded(), 'youtube', 'toggles', 'hideComments', false);
  const eff = U.getEffectiveConfig(s, 'youtube');
  const preset = U.presetFromEffective(eff, 'Deep Work', 'mine');
  s.customPresets['custom-deep-work'] = preset;
  s.websitePresets.youtube = 'custom-deep-work';
  s.siteOverrides = {};
  const now = U.getEffectiveConfig(s, 'youtube');
  assert.equal(now.presetName, 'Deep Work');
  assert.equal(now.toggles.hideComments, false);
  assert.equal(now.modified, false);
  assert.ok(U.listPresets(s, 'youtube').some(p => p.id === 'custom-deep-work' && p.type === 'custom'));
});

test('migration keeps v0.1 choices as overrides on Default', () => {
  const v01 = {
    passwordHash: 'a'.repeat(64),
    onboardingComplete: true,
    enabled: true,
    sessionTimeout: 10,
    toggles: { hideComments: true, hideRecommendedFeed: false, hideNotificationsIcon: true },
    shorts: { redirectShorts: true, blockShortsCompletely: true },
    timeLimit: { enabled: true, dailyMinutes: 30, useCalendarDay: false, lockBehavior: 'hard', countdownMinutes: 5, gracePeriodMinutes: 15 },
  };
  const { settings, migrated } = U.migrateSettings(v01);
  assert.equal(migrated, true);
  assert.equal(settings.schemaVersion, U.SCHEMA_VERSION);
  assert.equal(settings.passwordHash, v01.passwordHash);
  assert.equal(settings.sessionTimeout, 10);
  assert.equal(settings.showMigrationNotice, true);
  const eff = U.getEffectiveConfig(settings, 'youtube');
  assert.equal(eff.presetId, 'default');
  assert.equal(eff.toggles.hideComments, true);
  assert.equal(eff.toggles.hideRecommendedFeed, false);
  assert.equal(eff.toggles.blockShorts, true);
  assert.equal(eff.timeLimit.dailyMinutes, 30);
  assert.equal(eff.timeLimit.resetMode, 'rolling');
  assert.equal(eff.timeLimit.lockBehavior, 'hard');
  assert.ok(!('hideNotificationsIcon' in (settings.siteOverrides.youtube.toggles || {})));
  // Idempotent
  assert.equal(U.migrateSettings(settings).migrated, false);
});

test('migration without a password leaves the extension off', () => {
  const { settings } = U.migrateSettings({ enabled: true, toggles: {} });
  assert.equal(settings.enabled, false);
  assert.equal(settings.onboardingComplete, false);
});

test('time: usage, warning and limit', () => {
  const cfg = limited();
  const t0 = new Date(2026, 0, 5, 10, 0, 0).getTime();
  let st;
  for (let i = 0; i < 54; i++) st = U.addUsage(st, cfg, 60, t0 + i * 60000);
  assert.equal(U.timeStatus(st, cfg, t0).state, 'ok');
  st = U.addUsage(st, cfg, 60, t0);
  assert.equal(U.timeStatus(st, cfg, t0).state, 'warn');
  for (let i = 0; i < 5; i++) st = U.addUsage(st, cfg, 60, t0);
  assert.equal(U.timeStatus(st, cfg, t0).state, 'limit');
});

test('time: a single heartbeat cannot add more than 60s', () => {
  const cfg = limited();
  const st = U.addUsage(undefined, cfg, 99999, Date.now());
  assert.equal(st.seconds, 60);
});

test('time: calendar reset at midnight, rolling after 24h', () => {
  const cal = limited();
  const t0 = new Date(2026, 0, 5, 23, 50).getTime();
  const st = U.addUsage(undefined, cal, 60, t0);
  assert.equal(U.rollPeriod(st, cal.timeLimit, t0 + 5 * 60000).seconds, 60);
  assert.equal(U.rollPeriod(st, cal.timeLimit, t0 + 15 * 60000).seconds, 0);

  const rolling = limited(U.setOverride(onboarded(), 'youtube', 'timeLimit', 'resetMode', 'rolling'));
  const st2 = U.addUsage(undefined, rolling, 60, t0);
  assert.equal(U.rollPeriod(st2, rolling.timeLimit, t0 + 15 * 60000).seconds, 60);
  assert.equal(U.rollPeriod(st2, rolling.timeLimit, t0 + 24 * 3600000).seconds, 0);
});

test('grace: extends today, costs tomorrow, capped per week', () => {
  const cfg = limited();
  const t0 = new Date(2026, 0, 5, 12, 0).getTime();
  let st = { ...U.rollPeriod(undefined, cfg.timeLimit, t0), seconds: 3600 };
  assert.equal(U.timeStatus(st, cfg, t0).state, 'limit');

  let r = U.takeGrace(st, cfg, t0);
  assert.equal(r.ok, true);
  st = r.siteTime;
  assert.equal(U.timeStatus(st, cfg, t0).state, 'ok');
  assert.equal(U.timeStatus(st, cfg, t0).remainingSeconds, 15 * 60);

  // Next day: allowance reduced by 30 min
  const tomorrow = t0 + 24 * 3600000;
  const next = U.rollPeriod(st, cfg.timeLimit, tomorrow);
  assert.equal(next.debtMinutes, 30);
  assert.equal(U.timeStatus(next, cfg, tomorrow).allowanceSeconds, 30 * 60);

  // Weekly cap
  st = r.siteTime;
  assert.equal(U.takeGrace(st, cfg, t0 + 1).ok, false, 'a second open lock screen cannot borrow twice');
  st.seconds += 15 * 60;
  st = U.takeGrace(st, cfg, t0 + 1).siteTime;
  st.seconds += 15 * 60;
  st = U.takeGrace(st, cfg, t0 + 2).siteTime;
  st.seconds += 15 * 60;
  assert.equal(U.takeGrace(st, cfg, t0 + 3).ok, false);
});

test('grace is unavailable when the preset disables it', () => {
  const cfg = limited(U.setOverride(onboarded(), 'youtube', 'interventions', 'enableGrace', false));
  assert.equal(U.takeGrace(undefined, cfg, Date.now()).ok, false);
});

test('findProfileForUrl matches youtube hosts only', () => {
  assert.equal(U.findProfileForUrl('https://www.youtube.com/watch?v=x').id, 'youtube');
  assert.equal(U.findProfileForUrl('https://youtube.com/').id, 'youtube');
  assert.equal(U.findProfileForUrl('https://notyoutube.com/'), null);
  assert.equal(U.findProfileForUrl('https://youtube.com.evil.example/'), null);
});

test('timeStatus reports when the period resets', () => {
  const s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
  const cfg = limited(s);
  const t = new Date(2026, 3, 2, 15, 30).getTime();
  const st = U.timeStatus(U.addUsage(undefined, cfg, 10, t), cfg, t);
  assert.equal(st.resetsAt, new Date(2026, 3, 3, 0, 0).getTime());
  cfg.timeLimit.resetMode = 'rolling';
  assert.equal(U.timeStatus(U.addUsage(undefined, cfg, 10, t), cfg, t).resetsAt, t + 24 * 3600 * 1000);
  assert.equal(U.formatUntil(t + 90 * 60000, t), '1h 30m');
});

test('global lock behavior applies everywhere unless a site changed it', () => {
  let s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
  assert.equal(U.getEffectiveConfig(s, 'youtube').timeLimit.lockBehavior, 'soft'); // built-in default
  s.defaultLockBehavior = 'hard';
  assert.equal(U.getEffectiveConfig(s, 'youtube').timeLimit.lockBehavior, 'hard');
  s = U.setOverride(s, 'reddit', 'timeLimit', 'lockBehavior', 'soft');
  assert.equal(U.getEffectiveConfig(s, 'reddit').timeLimit.lockBehavior, 'soft');
  assert.equal(U.getEffectiveConfig(s, 'reddit').modified, true);
  s = U.setOverride(s, 'reddit', 'timeLimit', 'lockBehavior', 'hard');
  assert.equal(U.getEffectiveConfig(s, 'reddit').modified, false);
});

test('blocked hours: painting, overnight ranges, and when they end', () => {
  const s = onboarded();
  assert.equal(s.schedules.length, 1, 'there is always one schedule');
  assert.equal(s.schedules[0].enabled, false);
  s.schedules[0] = U.paintSchedule(s.schedules[0], [1], 22 * 60 + 30, 8 * 60, true); // Monday night → Tuesday morning
  s.schedules[0].enabled = true;
  const sch = s.schedules[0];
  assert.equal(U.scheduleHours(sch), 9.5);
  const mon2300 = new Date(2026, 10, 30, 23, 0).getTime(); // a Monday
  const tue0759 = new Date(2026, 11, 1, 7, 59).getTime();
  const tue0800 = new Date(2026, 11, 1, 8, 0).getTime();
  const mon2200 = new Date(2026, 10, 30, 22, 0).getTime();
  assert.equal(U.scheduleBlocksSite(s, 'youtube', mon2300), true);
  assert.equal(U.scheduleBlocksSite(s, 'youtube', tue0759), true);
  assert.equal(U.scheduleBlocksSite(s, 'youtube', tue0800), false);
  assert.equal(U.scheduleBlocksSite(s, 'youtube', mon2200), false);
  assert.equal(U.scheduleNextChange(sch, mon2300), tue0800);
  assert.equal(U.siteScheduleNextChange(s, 'youtube', mon2300), tue0800);
  assert.equal(U.scheduleNextChange(sch, mon2200), new Date(2026, 10, 30, 22, 30).getTime());
  assert.equal(U.formatClock(tue0800, mon2300), '8:00 AM tomorrow');

  // Exceptions, switched-off sites, the master switch and the schedule switch
  const withSch = x => ({ ...s, schedules: [{ ...sch, ...x }] });
  assert.equal(U.scheduleBlocksSite(withSch({ scope: { mode: 'except', sites: ['youtube'] } }), 'youtube', mon2300), false);
  assert.equal(U.scheduleBlocksSite({ ...s, siteEnabled: { youtube: false } }, 'youtube', mon2300), false);
  assert.equal(U.scheduleBlocksSite({ ...s, enabled: false }, 'youtube', mon2300), false);
  assert.equal(U.scheduleBlocksSite(withSch({ enabled: false }), 'youtube', mon2300), false);

  // Allowing part of it again
  assert.equal(U.scheduleHours(U.paintSchedule(sch, [2], 6 * 60, 8 * 60, false)), 7.5);
  // A start equal to the end is a whole day.
  assert.equal(U.scheduleHours(U.paintSchedule(onboarded().schedules[0], [0], 0, 0, true)), 24);
});

test('blocked hours: several schedules, each with its own sites', () => {
  const s = onboarded();
  const nights = U.paintSchedule({ ...s.schedules[0], enabled: true }, [0, 1, 2, 3, 4, 5, 6], 22 * 60, 7 * 60, true);
  const work = U.normalizeSchedule({ id: 'work', name: 'Work', enabled: true, scope: { mode: 'only', sites: ['reddit'] } });
  s.schedules = [nights, U.paintSchedule(work, [1, 2, 3, 4, 5], 9 * 60, 17 * 60, true)];
  const mon1000 = new Date(2026, 10, 30, 10, 0).getTime();
  const mon2300 = new Date(2026, 10, 30, 23, 0).getTime();
  assert.equal(U.scheduleBlocksSite(s, 'reddit', mon1000), true, 'Work covers only Reddit');
  assert.equal(U.scheduleBlocksSite(s, 'youtube', mon1000), false);
  assert.equal(U.scheduleBlocksSite(s, 'youtube', mon2300), true, 'Nights covers every site');
  assert.equal(U.scheduleBlocksSite(s, 'reddit', mon2300), true);
  // Reddit's blocked time is the union: Monday 9–5, then 10 PM – 7 AM.
  assert.equal(U.siteScheduleNextChange(s, 'reddit', mon1000), new Date(2026, 10, 30, 17, 0).getTime());
  assert.equal(U.siteScheduleNextChange(s, 'youtube', mon2300), new Date(2026, 11, 1, 7, 0).getTime());
  assert.equal(U.scheduleActive(s, mon1000), true);
  assert.equal(U.scheduleActive(s, mon1000, nights), false);
  // Turned off: an 'only' schedule with no sites covers nothing.
  s.schedules[1].scope.sites = [];
  assert.equal(U.scheduleBlocksSite(s, 'reddit', mon1000), false);
});

test('blocked hours: the 0.2 schedule becomes the first of the list; bad data is repaired', () => {
  const s = U.normalizeSettings({ schedule: { enabled: 'yes', slots: ['1x', null], exceptSites: [3, 'reddit'] } });
  assert.ok(!('schedule' in s));
  assert.equal(s.schedules.length, 1);
  const sch = s.schedules[0];
  assert.equal(sch.name, 'Blocked hours');
  assert.equal(sch.enabled, false);
  assert.equal(sch.slots.length, 7);
  assert.ok(sch.slots.every(r => r.length === 48 && /^[01]+$/.test(r)));
  assert.equal(sch.slots[0][0], '1');
  assert.deepEqual(U.clone(sch.scope), { mode: 'except', sites: ['reddit'] });
  const many = U.normalizeSettings({ schedules: Array.from({ length: 14 }, () => ({ id: 'same' })) });
  assert.equal(many.schedules.length, U.MAX_SCHEDULES);
  assert.equal(new Set(many.schedules.map(x => x.id)).size, U.MAX_SCHEDULES, 'ids made unique');
  assert.equal(U.normalizeSettings({ schedules: [] }).schedules.length, 1);
});

test('lastSevenDays: the week ending today vs the week before', () => {
  const now = new Date(2026, 5, 14, 19, 0).getTime(); // a Sunday
  let h;
  h = U.recordHistory(h, 'youtube', 60, now); // today
  h = U.recordHistory(h, 'youtube', 60, new Date(2026, 5, 8, 12).getTime()); // Monday, 6 days ago
  h = U.recordHistory(h, 'reddit', 60, new Date(2026, 5, 7, 12).getTime()); // last Sunday: the week before
  h = U.recordHistory(h, 'reddit', 30, new Date(2026, 5, 7, 13).getTime());
  assert.deepEqual(U.lastSevenDays(h, now), { total: 120, previousTotal: 90, browserTotal: 0 });
});

test('removing a custom site removes its exception and its presets', () => {
  let { settings: s, site } = U.addCustomSite(U.normalizeSettings({}), 'News', 'news.example.org');
  s.schedules[0].scope.sites = [site.id, 'youtube'];
  s.customPresets = { 'custom-a': { name: 'A', site: site.id, blockList: [] }, 'custom-b': { name: 'B', site: 'youtube', blockList: [] } };
  s = U.removeCustomSite(s, site.id);
  assert.deepEqual(s.schedules[0].scope.sites, ['youtube']);
  assert.deepEqual(Object.keys(s.customPresets), ['custom-b']);
});

test('hide rules that could break out of the stylesheet are dropped', () => {
  const s = U.normalizeSettings({ customRules: {
    youtube: [
      { id: 'a', selector: '#ok', enabled: true },
      { id: 'b', selector: 'x{}*', enabled: true },
      { id: 'c', selector: '   ' },
      { selector: '#no-id' },
    ],
    reddit: 'nonsense',
  } });
  assert.deepEqual(s.customRules, { youtube: [{ id: 'a', selector: '#ok', enabled: true }] });
});

test('every site can be shown in grayscale; Default leaves color alone', () => {
  for (const profile of U.getProfiles(onboarded())) {
    assert.ok(profile.features.grayscale, profile.id);
    assert.equal(U.getEffectiveConfig(onboarded(), profile.id).toggles.grayscale, false, profile.id);
  }
  const s = U.setOverride(onboarded(), 'reddit', 'toggles', 'grayscale', true);
  assert.equal(U.getEffectiveConfig(s, 'reddit').toggles.grayscale, true);
  assert.match(U.getProfile('reddit', s).features.grayscale.css, /^html \{ filter: grayscale\(1\)/);
});

test('visits: a new one starts after 10 minutes without activity', () => {
  assert.equal(U.isNewVisit(undefined, 1000), true);
  assert.equal(U.isNewVisit(0, 10 * 60000), true);
  assert.equal(U.isNewVisit(1000, 1000 + 10 * 60000), false);
  assert.equal(U.isNewVisit(1000, 1001 + 10 * 60000), true);
});

test('daily budget: which sites it counts, and whichever limit runs out first applies', () => {
  const now = new Date(2026, 5, 10, 12).getTime();
  const s = onboarded({ budget: { enabled: true, dailyMinutes: 30, scope: { mode: 'except', sites: ['twitch'] } } });
  assert.equal(U.budgetCovers(s, 'youtube'), true);
  assert.equal(U.budgetCovers(s, 'twitch'), false, 'left out');
  assert.equal(U.budgetCovers({ ...s, budget: { ...s.budget, enabled: false } }, 'youtube'), false);
  assert.equal(U.budgetCovers(U.setOverride(s, 'reddit', 'toggles', 'blockSite', true), 'reddit'), false, 'blocked anyway');
  const only = U.normalizeSettings({ ...s, budget: { ...s.budget, scope: { mode: 'only', sites: ['reddit'] } } });
  assert.equal(U.budgetCovers(only, 'reddit'), true);
  assert.equal(U.budgetCovers(only, 'youtube'), false);

  const budget = U.budgetConfig(s);
  const time = { sites: {} };
  time.sites[U.BUDGET_ID] = U.addUsage(undefined, budget, 60, now);
  for (let i = 0; i < 29; i++) time.sites[U.BUDGET_ID] = U.addUsage(time.sites[U.BUDGET_ID], budget, 60, now);
  let limit = U.limitFor(s, time, 'youtube', now);
  assert.equal(limit.limited, true);
  assert.equal(limit.state, 'limit');
  assert.equal(limit.budget, true);
  assert.equal(limit.limitId, U.BUDGET_ID);
  assert.equal(U.limitFor(s, time, 'twitch', now).limited, false);

  // A site with its own limit that runs out first.
  const own = U.setOverride(U.setOverride(s, 'youtube', 'timeLimit', 'enabled', true), 'youtube', 'timeLimit', 'dailyMinutes', 10);
  const t2 = { sites: { [U.BUDGET_ID]: U.addUsage(undefined, budget, 60, now) } };
  const yt = U.getEffectiveConfig(own, 'youtube');
  t2.sites.youtube = undefined;
  for (let i = 0; i < 10; i++) t2.sites.youtube = U.addUsage(t2.sites.youtube, yt, 60, now);
  limit = U.limitFor(own, t2, 'youtube', now);
  assert.equal(limit.state, 'limit');
  assert.equal(limit.budget, false);
  assert.equal(limit.limitId, 'youtube');
});

test('visit limit: counted per day', () => {
  const now = new Date(2026, 5, 10, 12).getTime();
  const s = U.setOverride(onboarded(), 'reddit', 'interventions', 'maxVisitsPerDay', 2);
  const c = U.getEffectiveConfig(s, 'reddit');
  assert.equal(U.visitStatus(undefined, c, now).full, false);
  const st = { ...U.rollPeriod(undefined, c.timeLimit, now), visits: 2 };
  assert.equal(U.visitStatus(st, c, now).full, true);
  assert.equal(U.visitStatus(st, c, now + 24 * 3600 * 1000).used, 0, 'a new day');
});

test('month summary: every day of the month, compared with the same days of the month before', () => {
  const now = new Date(2026, 2, 10, 20).getTime(); // 10 March 2026
  let h;
  h = U.recordHistory(h, 'youtube', 60, new Date(2026, 2, 1, 9).getTime());
  h = U.recordHistory(h, 'reddit', 30, new Date(2026, 2, 10, 9).getTime());
  h = U.recordHistory(h, 'youtube', 40, new Date(2026, 1, 5, 9).getTime()); // in Feb 1–10: compared
  h = U.recordHistory(h, 'youtube', 50, new Date(2026, 1, 20, 9).getTime()); // after Feb 10: not compared
  const m = U.monthSummary(h, 2026, 2, now);
  assert.equal(m.days.length, 31);
  assert.equal(m.span, 10);
  assert.equal(m.days.filter(d => d.future).length, 21);
  assert.equal(m.total, 90);
  assert.equal(m.previousTotal, 40);
  assert.equal(m.previousHasData, true);
  assert.deepEqual(m.topSites.map(s => s.siteId), ['youtube', 'reddit']);
  // A past month is compared in full, and February is shorter than January.
  const feb = U.monthSummary(h, 2026, 1, now);
  assert.equal(feb.span, 28);
  assert.equal(feb.total, 90);
  // Across a DST change (Europe: 29 March 2026) days are still calendar days.
  assert.deepEqual(U.monthSummary(h, 2026, 2, new Date(2026, 3, 5).getTime()).days.map(d => new Date(d.date).getDate()),
    Array.from({ length: 31 }, (_, i) => i + 1));
});

test('hour grid: averages per weekday and hour, only over days that recorded hours', () => {
  const now = new Date(2026, 5, 14, 23).getTime(); // a Sunday
  let h;
  h = U.recordHistory(h, 'youtube', 60, new Date(2026, 5, 14, 21, 10).getTime()); // Sunday 9 PM
  h = U.recordHistory(h, 'youtube', 20, new Date(2026, 5, 7, 21, 10).getTime()); // last Sunday 9 PM
  h = U.recordHistory(h, 'reddit', 30, new Date(2026, 5, 8, 8, 0).getTime()); // Monday 8 AM
  delete h.days[U.localDateKey(new Date(2026, 5, 8).getTime())].hours; // a day from before 0.3
  const g = U.hourGrid(h, 28, now);
  assert.equal(g.days[0], 2);
  assert.equal(g.avg[0][21], 40);
  assert.equal(g.days[1], 0, 'the old Monday is skipped');
  assert.equal(g.avg[1][8], 0);
  assert.equal(g.max, 40);
  assert.equal(g.since, new Date(2026, 5, 7).getTime());
});

test('a hard budget takes precedence over an exhausted soft site limit', () => {
  const settings = U.normalizeSettings({ enabled: true, onboardingComplete: true, budget: { enabled: true, dailyMinutes: 1, lockBehavior: 'hard' },
    siteOverrides: { youtube: { timeLimit: { enabled: true, dailyMinutes: 1 } } } });
  const now = Date.now();
  const used = { ...U.rollPeriod(undefined, U.DEFAULT_TIME_LIMIT, now), seconds: 60 };
  const time = { sites: { youtube: used, [U.BUDGET_ID]: { ...used } } };
  assert.equal(U.limitFor(settings, time, 'youtube', now).lockBehavior, 'hard');
  settings.budget.lockBehavior = 'soft';
  used.softDismissedUntil = now + 1000;
  assert.equal(U.limitFor(settings, time, 'youtube', now).limitId, U.BUDGET_ID);
});

test('grace debt expires after the following period even if the browser was closed', () => {
  const now = new Date(2026, 5, 3, 12).getTime();
  for (const resetMode of ['calendar', 'rolling']) {
    const tl = { ...U.DEFAULT_TIME_LIMIT, resetMode };
    const used = { ...U.rollPeriod(undefined, tl, now), pendingDebtMinutes: 30 };
    assert.equal(U.rollPeriod(used, tl, now + 3 * 86400000).debtMinutes, 0);
  }
});

test('next schedule change visits both copies of the fall-back hour', () => {
  const original = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const schedule = U.paintSchedule(U.normalizeSchedule({}), [0], 90, 120, true);
    assert.equal(U.scheduleNextChange(schedule, Date.parse('2026-11-01T01:45:00-04:00')), Date.parse('2026-11-01T01:00:00-05:00'));
    assert.equal(U.scheduleNextChange(schedule, Date.parse('2026-11-01T01:15:00-05:00')), Date.parse('2026-11-01T01:30:00-05:00'));
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('content filter settings: defaults, and what an imported file can hold', () => {
  const d = U.normalizeSettings({}).contentFilter;
  assert.equal(d.explicit, true);
  assert.deepEqual(d.safeSearch, { google: true, bing: true, duckduckgo: true, youtube: false });
  const cf = U.normalizeSettings({ contentFilter: {
    explicit: 'yes', safeSearch: { google: false, other: true },
    accounts: { youtube: ['@A', 'a', 'bad name'], reddit: 'r/x' },
    words: ['x'.repeat(300), '', 'ok'], blockedDomains: ['example.com', 'nope'], allowedDomains: null,
  } }).contentFilter;
  assert.equal(cf.explicit, true); // not a boolean: the default
  assert.deepEqual(cf.safeSearch, { google: false, bing: true, duckduckgo: true, youtube: false });
  assert.deepEqual(cf.accounts, { youtube: ['a'] });
  assert.deepEqual(cf.words.map(w => w.length), [100, 2]);
  assert.deepEqual(cf.blockedDomains, ['example.com']);
  assert.deepEqual(cf.allowedDomains, []);
});

test('safeSearchUrl and domainListed', () => {
  const all = { google: true, bing: true, duckduckgo: true };
  assert.equal(U.safeSearchUrl('https://www.google.co.uk/search?q=x&safe=off', all), 'https://www.google.co.uk/search?q=x&safe=active');
  assert.equal(U.safeSearchUrl('https://www.google.com/maps?q=x', all), null);
  assert.equal(U.safeSearchUrl('https://notgoogle.com/search?q=x', all), null);
  assert.equal(U.safeSearchUrl('https://www.bing.com/images/search?q=x', all), 'https://www.bing.com/images/search?q=x&adlt=strict');
  assert.equal(U.safeSearchUrl('https://duckduckgo.com/?q=x&kp=1', all), null);
  assert.equal(U.safeSearchUrl('https://www.google.com/search?q=x', { ...all, google: false }), null);
  const set = new Set(['example.com']);
  assert.equal(U.domainListed('a.b.example.com', set), true);
  assert.equal(U.domainListed('example.com.evil.test', set), false);
  assert.equal(U.domainListed('notexample.com', set), false);
});

test('blocked accounts and words on managed sites', () => {
  const s = U.normalizeSettings({ enabled: true, onboardingComplete: true, contentFilter: { accounts: { youtube: ['mr.beast'] }, words: ['giveaway', 'c++'] } });
  const yt = U.getProfile('youtube');
  assert.equal(U.accountForUrl(s, yt, 'https://www.youtube.com/@Mr.Beast/videos'), 'mr.beast');
  assert.equal(U.accountForUrl(s, yt, '/@mr.beast'), 'mr.beast'); // a link on the page
  assert.equal(U.accountForUrl(s, yt, 'https://www.youtube.com/@mrxbeast'), null); // the dot is literal
  assert.equal(U.accountForUrl(s, yt, 'https://www.youtube.com/@mr.beast2'), null);
  assert.match(U.accountCss(s, yt), /a\[href="\/@mr\.beast" i\]/);
  const off = U.normalizeSettings({ ...s, enabled: false });
  assert.equal(U.accountForUrl(off, yt, 'https://www.youtube.com/@mr.beast'), null);
  assert.equal(U.accountCss(off, yt), '');
  const words = U.blockedWordsPattern(s);
  assert.ok(words.test('Huge GIVEAWAY today'));
  assert.ok(!words.test('giveaways')); // whole words only
  assert.ok(words.test('Learn C++ fast'));
  assert.equal(U.blockedWordsPattern(off), null);
});

test('unlock delay and recovery hash are normalized; a reset waits 24 hours', () => {
  const d = U.normalizeSettings({});
  assert.equal(d.unlockDelayMinutes, 0);
  assert.equal(d.recoveryHash, null);
  assert.equal(U.normalizeSettings({ unlockDelayMinutes: 7 }).unlockDelayMinutes, 0); // not one of the choices
  assert.equal(U.normalizeSettings({ unlockDelayMinutes: 30 }).unlockDelayMinutes, 30);
  assert.equal(U.normalizeSettings({ recoveryHash: 42 }).recoveryHash, null);

  const t0 = Date.UTC(2026, 11, 7, 12);
  const H = 3600000;
  assert.deepEqual(U.resetStatus(null, d, t0), { state: 'none' });
  assert.equal(U.resetStatus({ startedAt: t0 }, d, t0 + 23 * H).state, 'waiting');
  assert.equal(U.resetStatus({ startedAt: t0 }, d, t0 + 24 * H).state, 'ready');
  // A clock set back before the start doesn't count toward the wait.
  assert.equal(U.resetStatus({ startedAt: t0 }, d, t0 - H).readyAt, t0 - H + 24 * H);
});

test('the lock timeout is a sensible number of minutes, else 5', () => {
  // A zero or missing timeout would lock settings the moment they open.
  for (const bad of [null, 0, -3, 'abc', undefined, 99999]) assert.equal(U.normalizeSettings({ sessionTimeout: bad }).sessionTimeout, 5, String(bad));
  assert.equal(U.normalizeSettings({ sessionTimeout: 15 }).sessionTimeout, 15);
  assert.equal(U.normalizeSettings({ sessionTimeout: '30' }).sessionTimeout, 30);
});

test('importing settings never brings a recovery code or replaces the password', () => {
  const s = U.normalizeSettings({ onboardingComplete: true, passwordHash: 'mine', recoveryHash: 'my-code' });
  const after = U.applyChange(s, { type: 'import', settings: { passwordHash: 'theirs', recoveryHash: 'their-code', unlockDelayMinutes: 5 } });
  assert.equal(after.passwordHash, 'mine');
  assert.equal(after.recoveryHash, 'my-code');
  assert.equal(after.unlockDelayMinutes, 5);
});

test('wrong tries: free for 5, then 30 s doubling to 15 minutes', () => {
  assert.deepEqual([0, 4, 5, 6, 7, 9, 10, 50].map(U.failWaitMs), [0, 0, 30000, 60000, 120000, 480000, 900000, 900000]);
});

// ── The administrator's copy of the settings ───────────────

const ADMIN_HASH = `pbkdf2$600000$${'a'.repeat(32)}$${'b'.repeat(64)}`;
const exported = (extra = {}) => JSON.stringify({ kairosSettings: 1, ...U.normalizeSettings({ enabled: true, ...extra }), passwordHash: undefined });
const strict = { siteOverrides: { youtube: { timeLimit: { enabled: true, dailyMinutes: 30, lockBehavior: 'hard' } } }, contentFilter: { blockedDomains: ['example.com'] } };
const limit = s => U.getEffectiveConfig(s, 'youtube').timeLimit;

test('an erased Kairos starts from the administrator’s copy of the settings', () => {
  const managed = { passwordHash: ADMIN_HASH, settings: exported({ ...strict, enabled: false }) };
  const s = U.withManaged(U.normalizeSettings({}), managed);
  assert.equal(s.passwordHash, ADMIN_HASH);
  assert.equal(s.onboardingComplete && s.enabled, true); // on, whatever the copy says
  assert.equal(limit(s).dailyMinutes, 30);
  assert.deepEqual(s.contentFilter.blockedDomains, ['example.com']);
  assert.deepEqual(U.withManaged(s, managed), s); // settled
});

test('the copy is used once: later changes stay until the administrator changes it', () => {
  const managed = { passwordHash: ADMIN_HASH, settings: exported(strict) };
  let s = U.withManaged(onboarded(), managed);
  assert.equal(limit(s).dailyMinutes, 30);
  s = U.setOverride(s, 'youtube', 'timeLimit', 'dailyMinutes', 60);
  assert.equal(limit(U.withManaged(s, managed)).dailyMinutes, 60);
  const changed = { ...managed, settings: exported({ siteOverrides: { youtube: { timeLimit: { enabled: true, dailyMinutes: 10 } } } }) };
  assert.equal(limit(U.withManaged(s, changed)).dailyMinutes, 10);
  assert.equal(U.withManaged(s, { passwordHash: ADMIN_HASH }).managedCopy, null);
  // An import keeps the mark, so the copy doesn't come back by itself.
  assert.equal(U.applyChange(s, { type: 'import', settings: U.normalizeSettings({}) }).managedCopy, s.managedCopy);
});

test('a locked copy is the least Kairos may do', () => {
  const managed = { passwordHash: ADMIN_HASH, settings: exported(strict), settingsLocked: 1 };
  const s = U.withManaged(onboarded(), managed);
  assert.deepEqual(U.belowManaged(s, managed), []);
  const stricter = U.setOverride(s, 'youtube', 'timeLimit', 'dailyMinutes', 20);
  assert.equal(limit(U.withManaged(stricter, managed)).dailyMinutes, 20);
  // Loosened by replacing Kairos's files, with the right mark: put back.
  for (const looser of [U.setOverride(s, 'youtube', 'timeLimit', 'dailyMinutes', 90), { ...s, enabled: false }, U.normalizeSettings({ onboardingComplete: true, managedCopy: s.managedCopy })]) {
    assert.ok(U.belowManaged(looser, managed).length);
    const back = U.withManaged(looser, managed);
    assert.equal(back.enabled, true);
    assert.equal(limit(back).dailyMinutes, 30);
  }
  assert.deepEqual(U.belowManaged({ ...s, enabled: false }, { ...managed, settingsLocked: 0 }), []);
});

test('a locked copy tightens only what is looser, and keeps everything else', () => {
  const day = 86400000;
  const week = d => { const x = new Date(Date.now() - d * day); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const copy = U.normalizeSettings({
    enabled: true, onboardingComplete: true, unlockDelayMinutes: 5,
    siteOverrides: {
      youtube: { timeLimit: { enabled: true, dailyMinutes: 60, stepMinutes: 10, goalMinutes: 30, stepFrom: week(8), lockBehavior: 'hard' }, interventions: { enableGrace: false } },
      reddit: { timeLimit: { enabled: true, dailyMinutes: 20, gracePeriodMinutes: 5 }, interventions: { maxVisitsPerDay: 5, entryPauseSeconds: 10, askIntent: true, maxGracePerWeek: 1 } },
    },
    customSites: [{ id: 'site-kick-com', name: 'Kick', hosts: ['kick.com'] }],
    customRules: { youtube: [{ id: 'r1', label: 'x', selector: '#x', enabled: true }] },
    budget: { enabled: true, dailyMinutes: 90, lockBehavior: 'hard', scope: { mode: 'only', sites: ['reddit', 'site-kick-com'] } },
    schedules: [{ id: 's1', name: 'Night', enabled: true, slots: Array(7).fill('1'.repeat(12)), scope: { mode: 'except', sites: [] } }],
    contentFilter: { explicit: true, safeSearch: { google: true }, words: ['casino'], blockedDomains: ['bet.example'], accounts: { reddit: ['bad'] }, allowOnly: { youtube: ['good', 'fine'] } },
  });
  const mine = {
    enabled: true, onboardingComplete: true,
    customPresets: { mine: { name: 'Mine', site: 'snapchat', blockList: ['blockSpotlight'] } }, websitePresets: { snapchat: 'mine' },
    customSites: [{ id: 'site-own', name: 'Own', hosts: ['own.example'] }, { id: 'site-other', name: 'Kick again', hosts: ['kick.com'] }],
    siteOverrides: { youtube: { timeLimit: { enabled: true, dailyMinutes: 55, stepMinutes: 5, stepFrom: week(0) } }, reddit: { timeLimit: { enabled: true, dailyMinutes: 10 } } },
    siteEnabled: { tiktok: false },
    schedules: [{ id: 's1', name: 'Work', enabled: true, slots: Array(7).fill('0'.repeat(20) + '1111'), scope: { mode: 'only', sites: ['reddit'] } }],
    contentFilter: { explicit: false, words: ['mine'], blockedDomains: ['own-block.example'], allowedDomains: ['bet.example'], allowOnly: { youtube: ['good', 'loose'] } },
    reminders: { words: [{ text: 'Go outside' }] },
  };
  const loose = U.normalizeSettings(mine);
  assert.ok(U.loosenings(copy, loose).length > 10);
  const s = U.tightenTo(copy, loose);
  assert.deepEqual(U.loosenings(copy, s), []);
  assert.deepEqual(U.tightenTo(copy, s), s); // settled
  assert.deepEqual(U.loosenings(loose, s).filter(x => !/resets|removing Kick/.test(x)), [], 'nothing of theirs got looser');
  // Theirs stays.
  assert.equal(s.customPresets.mine.name, 'Mine');
  assert.equal(s.websitePresets.snapchat, 'mine');
  assert.equal(s.customSites.find(x => x.id === 'site-own').name, 'Own');
  assert.deepEqual(s.contentFilter.words, ['casino', 'mine']);
  assert.deepEqual(s.contentFilter.blockedDomains, ['bet.example', 'own-block.example']);
  assert.deepEqual(s.contentFilter.allowOnly.youtube, ['good']);
  assert.equal(s.reminders.words[0].text, 'Go outside');
  assert.deepEqual(s.schedules.map(x => x.name), ['Night', 'Work']);
  assert.equal(U.getEffectiveConfig(s, 'reddit').timeLimit.dailyMinutes, 10);
  assert.equal(limit(s).dailyMinutes, 50);
  // With nothing of its own, it becomes at least the copy.
  assert.deepEqual(U.loosenings(copy, U.tightenTo(copy, onboarded())), []);
  assert.deepEqual(U.tightenTo(copy, copy), copy);
});

test('a locked copy: an update’s new switch, or a gradual limit going down, erases nothing', () => {
  // The preset was saved before the update added hideMoreSpotlights, on by default.
  const managed = { passwordHash: ADMIN_HASH, settings: exported({}), settingsLocked: 1 };
  let s = U.withManaged(U.normalizeSettings({}), managed);
  const on = U.getEffectiveConfig(s, 'snapchat').toggles;
  s = U.applyChange(s, { type: 'savePreset', site: 'snapchat', id: 'custom-1', preset: { name: 'Mine', blockList: Object.keys(on).filter(k => on[k] && k !== 'hideMoreSpotlights') } });
  s = U.normalizeSettings(U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'casino.example' }));
  assert.ok(U.belowManaged(s, managed).length);
  const after = U.withManaged(s, managed);
  assert.deepEqual(U.belowManaged(after, managed), []);
  assert.equal(U.getEffectiveConfig(after, 'snapchat').toggles.hideMoreSpotlights, true);
  assert.equal(Object.values(after.customPresets)[0].name, 'Mine');
  assert.deepEqual(after.contentFilter.blockedDomains, ['casino.example']);
});

test('a password from before the administrator’s doesn’t keep protection off', () => {
  const managed = { passwordHash: ADMIN_HASH };
  const s = U.withManaged(onboarded({ enabled: false, passwordHash: 'theirs', sessionTimeout: 15 }), managed);
  assert.equal(s.enabled, true);
  assert.equal(s.sessionTimeout, 15);
  assert.equal(U.withManaged({ ...s, enabled: false }, managed).enabled, false); // turned off with the administrator's
});

test('a copy that can’t be read, or comes without a password, is ignored', () => {
  const fresh = U.normalizeSettings({});
  for (const settings of ['', 'nonsense', '{}', '[1]', '{"kairosSettings":1,"customSites":3}', 7]) {
    const s = U.withManaged(fresh, { passwordHash: ADMIN_HASH, settings, settingsLocked: 1 });
    assert.equal(s.managedCopy, null);
    assert.equal(s.enabled, true);
  }
  assert.equal(U.withManaged(fresh, { settings: exported(strict) }).onboardingComplete, false);
});

test('borrowing well past the limit gives the full minutes from now', () => {
  const cfg = limited(onboarded());
  const t0 = Date.now();
  const st = { ...U.rollPeriod(undefined, cfg.timeLimit, t0), seconds: 3600 + 40 * 60 };
  const r = U.takeGrace(st, cfg, t0);
  assert.equal(U.timeStatus(r.siteTime, cfg, t0).remainingSeconds, 15 * 60);
  assert.equal(r.siteTime.pendingDebtMinutes, 30);
});

test('a limit no longer than its warning warns halfway, not on opening', () => {
  const cfg = limited(onboarded());
  cfg.timeLimit.dailyMinutes = 4;
  const t0 = Date.now();
  const at = seconds => U.timeStatus({ ...U.rollPeriod(undefined, cfg.timeLimit, t0), seconds }, cfg, t0).state;
  assert.equal(at(1), 'ok');
  assert.equal(at(125), 'warn');
});

test('the same text is kept once in your own words', () => {
  assert.deepEqual(U.parseWordsText('One — A\nTwo\nOne').map(w => w.text), ['One', 'Two']);
});
