'use strict';

/**
 * Runs src/background/background.js against a fake WebExtension API and
 * drives it the way Firefox would: navigations, heartbeats, messages,
 * alarms. Each test gets a fresh background (fresh module + fake browser).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const U = require('./load');

const SRC = fs.readFileSync(path.join(__dirname, '../../src/background/background.js'), 'utf8');
const flush = () => new Promise(r => setTimeout(r, 20));
// Objects made inside the VM have other prototypes; compare as plain data.
const plain = x => JSON.parse(JSON.stringify(x));

function event() {
  const listeners = [];
  return {
    listeners,
    addListener: f => listeners.push(f),
    fire: (...args) => listeners.map(f => f(...args)),
  };
}

function fakeBrowser(initial, managed) {
  const store = JSON.parse(JSON.stringify(initial || {}));
  const session = {};
  const onChanged = event();
  // What the person is doing: the focused window and tab, and whether they've left.
  const use = { focused: true, tab: { id: 1, audible: false, incognito: false }, idle: 'active' };
  const calls = { use, updates: [], notifications: [], registered: null, created: [], alarms: {}, alarmCreates: [], tabUrls: {}, rulesets: [], dynamicRules: [] };
  const browser = {
    storage: {
      local: {
        async get(k) {
          if (k === null) return JSON.parse(JSON.stringify(store));
          const o = {};
          for (const key of [].concat(k)) if (key in store) o[key] = JSON.parse(JSON.stringify(store[key]));
          return o;
        },
        async set(o) {
          const changes = {};
          for (const [k, v] of Object.entries(o)) {
            changes[k] = { oldValue: store[k], newValue: JSON.parse(JSON.stringify(v)) };
            store[k] = JSON.parse(JSON.stringify(v));
          }
          onChanged.fire(changes, 'local');
        },
        async remove(keys) { for (const k of [].concat(keys)) delete store[k]; },
      },
      onChanged,
      managed: { async get() { await calls.managedWait; if (!managed) throw new Error('No managed storage'); return JSON.parse(JSON.stringify(managed)); } },
      session: {
        async remove(keys) { for (const k of [].concat(keys)) delete session[k]; },
        async get(k) { return { [k]: JSON.parse(JSON.stringify(session[k] === undefined ? null : session[k])) || undefined }; },
        async set(o) { for (const [k, v] of Object.entries(o)) session[k] = JSON.parse(JSON.stringify(v)); },
      },
    },
    runtime: {
      getURL: p => 'moz-extension://id/' + p,
      getManifest: () => ({ version: '9.9.9' }),
      getBrowserInfo: async () => ({ name: 'Firefox' }),
      onInstalled: event(),
      onStartup: event(),
      onMessage: event(),
      openOptionsPage() {},
    },
    webNavigation: { onBeforeNavigate: event(), onCommitted: event(), onHistoryStateUpdated: event(), onErrorOccurred: event(), getFrame: async ({ tabId }) => (calls.tabUrls[tabId] ? { url: calls.tabUrls[tabId] } : null) },
    declarativeNetRequest: {
      async getEnabledRulesets() { return calls.rulesets.slice(); },
      async updateEnabledRulesets({ enableRulesetIds = [], disableRulesetIds = [] }) {
        calls.rulesets = [...new Set([...calls.rulesets, ...enableRulesetIds])].filter(id => !disableRulesetIds.includes(id));
      },
      async getDynamicRules() { return JSON.parse(JSON.stringify(calls.dynamicRules)); },
      async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
        calls.dynamicRules = [...calls.dynamicRules.filter(r => !removeRuleIds.includes(r.id)), ...JSON.parse(JSON.stringify(addRules))];
      },
    },
    tabs: {
      reload: async (id) => { (calls.reloads = calls.reloads || []).push(id); },
      update: (id, props) => { calls.updates.push({ id, ...props }); return Promise.resolve(); },
      // calls.canGoBack = false: nothing earlier in the tab's history.
      goBack: (id) => { (calls.backs = calls.backs || []).push(id); return calls.canGoBack === false ? Promise.reject(new Error('no')) : Promise.resolve(); },
      create: (props) => { calls.created.push(props); return Promise.resolve(); },
      // What each tab shows before a navigation commits; unknown tabs are blank.
      get: async id => ({ id, url: calls.tabUrls[id] }),
      onActivated: event(),
      query: async q => q.active ? [use.tab] : Object.keys(calls.tabUrls).map(id => ({ id: Number(id), url: calls.tabUrls[id] })),
      onRemoved: event(),
    },
    windows: { getLastFocused: async () => ({ id: 1, focused: use.focused }), onFocusChanged: event() },
    idle: { queryState: async () => use.idle, setDetectionInterval() {}, onStateChanged: event() },
    notifications: {
      create: (id, opts) => { calls.notifications.push({ id, ...opts }); return Promise.resolve(id); },
      onClicked: event(),
    },
    alarms: {
      async get(name) { return calls.alarms[name]; },
      create(name, info) { calls.alarms[name] = { name, ...info }; calls.alarmCreates.push(name); },
      async clear(name) { delete calls.alarms[name]; return true; },
      onAlarm: event(),
    },
    permissions: { contains: async () => true, remove: async () => true, onAdded: event(), onRemoved: event() },
    scripting: {
      executeScript: async () => [],
      getRegisteredContentScripts: async () => (calls.registered ? [{ id: 'kairos-custom-sites' }] : []),
      unregisterContentScripts: async () => { calls.registered = null; },
      registerContentScripts: async (s) => { calls.registered = s; },
    },
  };
  return { browser, store, session, calls };
}

/**
 * A fresh background. With `clock`, the background sees a fake time that the
 * test moves forward (clock.advance(ms)); otherwise it sees the real Date.
 */
function boot(initial, { clock, fake: existing } = {}) {
  const fake = existing || fakeBrowser(initial);
  let BgDate = Date;
  if (clock) {
    const RealDate = Date;
    BgDate = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [clock.now])); }
      static now() { return clock.now; }
    };
  }
  const context = vm.createContext({
    browser: fake.browser, console: { log() {}, warn() {}, error: console.error },
    setTimeout, clearTimeout, URL, URLSearchParams, Date: BgDate, Promise, JSON, Math, Map, Set,
    // The bundled blocklist, as the extension reads it from its package;
    // other URLs answer from fake.remote (url → text), or 404.
    fetch: async (url) => {
      if (url.includes('explicit-rules.json')) return { ok: true, json: async () => [{ id: 1, condition: { requestDomains: ['explicit.example', 'adult.test'] } }] };
      fake.fetched = (fake.fetched || []).concat(url);
      const text = (fake.remote || {})[url];
      return text === undefined ? { ok: false, status: 404 } : { ok: true, text: async () => text };
    },
    globalThis: undefined,
  });
  context.globalThis = context;
  context.Kairos = U;
  vm.runInContext(SRC, context, { filename: 'background.js' });
  const msg = (message, sender = {}) => fake.browser.runtime.onMessage.listeners[0](message, sender);
  const navigate = (url, tabId = 7) => fake.browser.webNavigation.onBeforeNavigate.fire({ url, tabId, frameId: 0 });
  const fail = (url, tabId = 7) => fake.browser.webNavigation.onErrorOccurred.fire({ url, tabId, frameId: 0, error: 'net::ERR_BLOCKED_BY_CLIENT' });
  return { ...fake, msg, navigate, fail };
}

/** A clock fixed at noon today, so a test that moves it forward never crosses midnight. */
function noonClock() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return { now: d.getTime(), advance(ms) { this.now += ms; } };
}

const on = (extra = {}) => ({
  [U.STORAGE_KEYS.SETTINGS]: U.normalizeSettings({ enabled: true, onboardingComplete: true, ...extra }),
});

test('guard: checks in once per browser start, only when Kairos Locker asks', async () => {
  const url = 'http://127.0.0.1:47631/kairos';
  const fake = fakeBrowser(on(), { guard: 47631 });
  fake.remote = { [url]: '' };
  boot(null, { fake });
  await flush();
  boot(null, { fake }); // the background woke again
  await flush();
  assert.deepEqual(fake.fetched.filter(u => u.includes('127.0.0.1')), [url]);
  for (const managed of [undefined, {}, { guard: 'x' }, { guard: 80 }]) {
    const other = fakeBrowser(on(), managed);
    boot(null, { fake: other });
    await flush();
    assert.ok(!(other.fetched || []).some(u => u.includes('127.0.0.1')));
  }
});

test('does nothing until the user turns it on', async () => {
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: U.normalizeSettings({}) });
  bg.navigate('https://www.youtube.com/shorts/abc');
  await flush();
  assert.equal(bg.calls.updates.length, 0);
});

test('Shorts redirect and TikTok For You block on navigation', async () => {
  const bg = boot(on({ siteOverrides: { youtube: { toggles: { blockShorts: false, redirectShorts: true } } } }));
  bg.navigate('https://www.youtube.com/shorts/abc');
  bg.navigate('https://www.tiktok.com/', 8);
  bg.navigate('https://example.com/', 9);
  await flush();
  assert.deepEqual(bg.calls.updates.find(u => u.id === 7), { id: 7, url: 'https://www.youtube.com/watch?v=abc', loadReplace: false });
  assert.match(bg.calls.updates.find(u => u.id === 8).url, /blocked\.html\?reason=foryou&site=tiktok$/);
  assert.equal(bg.calls.updates.length, 2);
});

test('subframes and non-http URLs are ignored', async () => {
  const bg = boot(on());
  bg.browser.webNavigation.onBeforeNavigate.fire({ url: 'https://www.tiktok.com/', tabId: 1, frameId: 3 });
  bg.navigate('about:blank');
  await flush();
  assert.equal(bg.calls.updates.length, 0);
});

test('heartbeats count time, warn once, and hard-lock at the limit', async () => {
  const timeLimit = { enabled: true, dailyMinutes: 15, lockBehavior: 'hard', warningMinutes: 5 };
  let s = U.normalizeSettings({ enabled: true, onboardingComplete: true, siteOverrides: { reddit: { timeLimit } } });
  const clock = noonClock();
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: s }, { clock });
  const tab = { id: 3, url: 'https://www.reddit.com/r/x/' };
  const beat = async (seconds) => { clock.advance(seconds * 1000); return bg.msg({ type: 'heartbeat', siteId: 'reddit', seconds }, { tab }); };
  // 15 min/day, warning at 5 min left, hard lock.
  for (let i = 0; i < 10; i++) await beat(60);
  let st = await beat(30);
  assert.equal(st.state, 'warn');
  assert.equal(bg.calls.notifications.length, 1);
  for (let i = 0; i < 6; i++) st = await beat(60);
  assert.equal(st.state, 'limit');
  assert.equal(bg.calls.notifications.length, 1, 'warned only once');
  assert.match(bg.calls.updates.at(-1).url, /reason=time&site=reddit&return=/);
  assert.equal(bg.calls.updates.at(-1).loadReplace, true, 'the open page is replaced, not stacked on');
  // New navigation to the site is blocked too.
  bg.navigate('https://www.reddit.com/r/other/', 4);
  await flush();
  assert.equal(bg.calls.updates.at(-1).id, 4);
  assert.match(bg.calls.updates.at(-1).url, /reason=time/);
});

test('usage history is recorded only when the user opted in', async () => {
  const bg = boot(on());
  await bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 40 }, { tab: { id: 1, url: 'https://www.youtube.com/' } });
  await flush();
  assert.equal(bg.store[U.STORAGE_KEYS.HISTORY], undefined);

  const bg2 = boot(on({ analytics: { enabled: true } }));
  await bg2.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 40 }, { tab: { id: 1, url: 'https://www.youtube.com/' } });
  bg2.navigate('https://www.instagram.com/explore/');
  await flush();
  const day = bg2.store[U.STORAGE_KEYS.HISTORY].days[U.localDateKey(Date.now())];
  assert.equal(day.sites.youtube, 40);
  assert.equal(day.blocks, 1);
});

/** A background with usage history on, a clock, and `minute()`: the once-a-minute look. */
async function browsing(analytics = {}) {
  const clock = noonClock();
  const bg = boot(on({ analytics: { enabled: true, ...analytics } }), { clock });
  await flush();
  const today = () => (bg.store[U.STORAGE_KEYS.HISTORY] || { days: {} }).days[U.localDateKey(clock.now)] || {};
  const pass = async (seconds, look = () => bg.browser.alarms.onAlarm.fire({ name: 'kairos-schedule' })) => { clock.advance(seconds * 1000); look(); await flush(); };
  return { bg, clock, today, pass, use: bg.calls.use };
}

test('time in the browser counts while it is in use, and only then', async () => {
  const { bg, today, pass, use } = await browsing();
  await pass(60);
  await pass(60);
  assert.equal(today().browser, 120);
  assert.equal(today().web, undefined, 'websites are opt-in');
  // Switched to another program 20 seconds later, and back after 5 minutes.
  use.focused = false;
  await pass(20, () => bg.browser.windows.onFocusChanged.fire(-1));
  assert.equal(today().browser, 140);
  for (let i = 0; i < 4; i++) await pass(60);
  use.focused = true;
  await pass(60, () => bg.browser.windows.onFocusChanged.fire(1));
  assert.equal(today().browser, 140);
  // Left the computer: the wait up to here counts, the rest doesn't, except with a video playing.
  use.idle = 'idle';
  await pass(60, () => bg.browser.idle.onStateChanged.fire('idle'));
  await pass(60);
  assert.equal(today().browser, 200);
  use.tab.audible = true;
  await pass(60);
  await pass(60);
  assert.equal(today().browser, 260);
  use.idle = 'locked';
  await pass(1, () => bg.browser.idle.onStateChanged.fire('locked'));
  await pass(60);
  assert.equal(today().browser, 261);
});

test('time in the browser: leaving it without being told counts half of the wait', async () => {
  const { bg, today, pass, use } = await browsing(); // Chrome on Linux
  use.focused = false;
  await pass(60);
  assert.equal(today().browser, 30);
  use.focused = true;
  await pass(20, () => bg.browser.windows.onFocusChanged.fire(1));
  await pass(60);
  assert.equal(today().browser, 90);
  // Away and back between two looks: the same window gets focus again.
  await pass(40, () => bg.browser.windows.onFocusChanged.fire(1));
  assert.equal(today().browser, 110);
  // Another of the browser's windows: never left.
  await pass(40, () => bg.browser.windows.onFocusChanged.fire(2));
  assert.equal(today().browser, 150);
  // Chrome on Windows can say "no window" last when coming back.
  use.focused = false;
  await pass(10, () => bg.browser.windows.onFocusChanged.fire(-1));
  await pass(10);
  use.focused = true;
  bg.browser.windows.onFocusChanged.fire(1);
  bg.browser.windows.onFocusChanged.fire(-1);
  await new Promise(resolve => setTimeout(resolve, 600));
  await pass(30);
  assert.equal(today().browser, 190);
});

test('time in the browser: sleep is not counted, nor is a minute twice', async () => {
  const { bg, clock, today, pass } = await browsing();
  await pass(8 * 3600 / 4); // 2 hours asleep
  assert.equal(today().browser, 90);
  // A managed site reports the same minute too.
  const beat = () => bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, { tab: { id: 1, url: 'https://www.youtube.com/' } });
  for (let i = 0; i < 4; i++) { clock.advance(15000); await beat(); }
  await pass(0);
  assert.equal(today().browser, 150);
  assert.equal(today().sites.youtube, 60);
  // Music in a background tab: another program is in front, but the site's time counts.
  bg.calls.use.focused = false;
  await pass(0);
  clock.advance(15000);
  await beat();
  await flush();
  assert.equal(today().browser, 165);
});

test('time in the browser is not kept with history off', async () => {
  const { bg, today, pass } = await browsing({ enabled: false });
  await pass(60);
  assert.deepEqual(today(), {});
  assert.equal(bg.store[U.STORAGE_KEYS.HISTORY], undefined);
});

test('time on other websites, by name, only when chosen', async () => {
  const { bg, today, pass, use } = await browsing({ websites: 'all' });
  const go = async (url, seconds) => {
    bg.calls.tabUrls[1] = url;
    await pass(0, () => bg.browser.webNavigation.onCommitted.fire({ tabId: 1, frameId: 0, url }));
    if (seconds) await pass(seconds);
  };
  await go('https://www.example.com/a?secret=1', 60);
  await go('https://docs.example.org/x', 30);
  await go('https://www.youtube.com/', 60); // managed: its own page reports it
  await go('about:blank', 30);
  use.tab.incognito = true;
  await go('https://private.example/', 60);
  assert.deepEqual(plain(today().web), { 'example.com': 60, 'docs.example.org': 30 });
  assert.equal(today().browser, 240);
  use.tab.incognito = false;
  await pass(0);

  const only = await browsing({ websites: 'listed', websiteList: ['example.org'] });
  for (const url of ['https://www.example.com/', 'https://docs.example.org/x']) {
    only.bg.calls.tabUrls[1] = url;
    await only.pass(0, () => only.bg.browser.tabs.onActivated.fire({ tabId: 1 }));
    await only.pass(60);
  }
  assert.deepEqual(plain(only.today().web), { 'example.org': 60 });

  // Forgetting them needs an unlocked settings page, and keeps the totals.
  assert.equal((await bg.msg({ type: 'forgetWebsites' })).ok, false);
  bg.session[U.STORAGE_KEYS.SESSION] = { unlocked: true, timestamp: Date.now() + 86400000, tabs: [7] };
  assert.equal((await bg.msg({ type: 'forgetWebsites' })).ok, true);
  assert.equal(today().web, undefined);
  assert.equal(today().browser, 240);
});

test('element picker rules are saved without a password, and only for managed sites', async () => {
  const bg = boot(on());
  const ok = await bg.msg({ type: 'addRule', selector: '#trending', label: 'Trending' }, { tab: { id: 1, url: 'https://www.youtube.com/' } });
  assert.equal(ok.ok, true);
  assert.equal(bg.store[U.STORAGE_KEYS.SETTINGS].customRules.youtube[0].selector, '#trending');
  const no = await bg.msg({ type: 'addRule', selector: '#x', label: 'x' }, { tab: { id: 1, url: 'https://example.com/' } });
  assert.equal(no.ok, false);
});

test('resetTime requires an unlocked settings session', async () => {
  const bg = boot(on());
  assert.deepEqual(plain(await bg.msg({ type: 'resetTime', siteId: 'youtube' })), { ok: false, error: 'locked' });
  bg.session[U.STORAGE_KEYS.SESSION] = { unlocked: true, timestamp: Date.now(), tabs: [7] };
  assert.deepEqual(plain(await bg.msg({ type: 'resetTime', siteId: 'youtube' })), { ok: true });
});

test('settings access expires after five idle minutes and ignores unrelated tab closures', async () => {
  const clock = noonClock();
  const bg = boot(on(), { clock });
  const key = U.STORAGE_KEYS.SESSION;
  bg.session[key] = { unlocked: true, timestamp: clock.now, tabs: [7] };
  await Promise.all(bg.browser.tabs.onRemoved.fire(8));
  clock.advance(299999);
  const reset = () => bg.msg({ type: 'resetTime', siteId: 'youtube' });
  assert.equal((await reset()).ok, true);
  clock.advance(1);
  assert.equal((await reset()).ok, false);
  await Promise.all(bg.browser.tabs.onRemoved.fire(7));
  assert.equal(bg.session[key], undefined);
});

test('custom sites get content scripts and can be blocked', async () => {
  let s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
  s = U.addCustomSite(s, 'Kick', 'kick.com').settings;
  s = U.setOverride(s, 'site-kick-com', 'toggles', 'blockSite', true);
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: s });
  await flush();
  assert.deepEqual(plain(bg.calls.registered[0].matches), ['*://kick.com/*', '*://*.kick.com/*']);
  assert.ok(bg.calls.registered[0].js.includes('/src/content/hide.js'));
  bg.navigate('https://kick.com/somebody');
  await flush();
  assert.match(bg.calls.updates[0].url, /reason=site&site=site-kick-com/);
});

test('checkTab enforces blocks on a tab that was already open', async () => {
  let s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
  s = U.setOverride(s, 'linkedin', 'toggles', 'blockSite', true);
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: s });
  const res = await bg.msg({ type: 'checkTab' }, { tab: { id: 5, url: 'https://www.linkedin.com/feed/' } });
  assert.deepEqual(plain(res), { action: 'block', reason: 'site' });
  assert.equal(bg.calls.updates[0].id, 5);
});

test('weekly report fires once on Sunday evening, only with history on', async () => {
  const RealDate = Date;
  const sunday = new RealDate(2026, 5, 14, 19, 0, 0).getTime(); // a Sunday, 7pm
  global.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [sunday])); }
    static now() { return sunday; }
  };
  try {
    const bg = boot(on({ analytics: { enabled: true, weeklyReport: true } }));
    bg.store[U.STORAGE_KEYS.HISTORY] = U.recordHistory(undefined, 'youtube', 60, sunday);
    const fire = () => Promise.all(bg.browser.alarms.onAlarm.fire({ name: 'kairos-hourly' }));
    await fire();
    await fire();
    const weekly = bg.calls.notifications.filter(n => n.id === 'kairos-weekly');
    assert.equal(weekly.length, 1);
    assert.match(weekly[0].message, /^1 min on managed sites in the last 7 days\.$/);

    const off = boot(on({ analytics: { enabled: false } }));
    await Promise.all(off.browser.alarms.onAlarm.fire({ name: 'kairos-hourly' }));
    assert.equal(off.calls.notifications.length, 0);
  } finally {
    global.Date = RealDate;
  }
});

test('blocked hours block every managed site, before any other rule', async () => {
  const all = Array.from({ length: 7 }, () => '1'.repeat(48));
  const bg = boot(on({ schedules: [{ enabled: true, slots: all, scope: { mode: 'except', sites: ['reddit'] } }] }));
  bg.navigate('https://www.youtube.com/watch?v=x', 1);
  bg.navigate('https://www.reddit.com/r/x/', 2);
  bg.navigate('https://example.com/', 3);
  await flush();
  assert.equal(bg.calls.updates.length, 1);
  assert.equal(bg.calls.updates[0].id, 1);
  assert.match(bg.calls.updates[0].url, /reason=schedule&site=youtube&return=/);
});

test('alarms are created once, not reset every time the background wakes', async () => {
  const first = boot(on());
  await flush();
  assert.deepEqual([...first.calls.alarmCreates].sort(), ['kairos-blocklist', 'kairos-hourly', 'kairos-schedule']);
  // Firefox runs the script again on the next wake; the alarms already exist.
  const again = boot(undefined, { fake: first });
  await flush();
  assert.equal(again.calls.alarmCreates.length, 3, 'no alarm was replaced');
});

test('the hourly alarm replaces the one named kairos-weekly before 0.7', async () => {
  const fake = fakeBrowser(on());
  fake.calls.alarms['kairos-weekly'] = { name: 'kairos-weekly', periodInMinutes: 60 };
  boot(null, { fake });
  await flush();
  assert.deepEqual(Object.keys(fake.calls.alarms).sort(), ['kairos-blocklist', 'kairos-hourly', 'kairos-schedule']);
});

test('two tabs of one site counting at once count the time once', async () => {
  const clock = noonClock();
  const timeLimit = { enabled: true, dailyMinutes: 60 };
  const bg = boot(on({ siteOverrides: { youtube: { timeLimit } } }), { clock });
  const a = { id: 1, url: 'https://www.youtube.com/watch?v=music' };
  const b = { id: 2, url: 'https://www.youtube.com/results?search_query=x' };
  // 45 s of wall time; each tab reports 15 s every 15 s.
  for (let i = 0; i < 3; i++) {
    clock.advance(14000);
    await bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, { tab: a });
    clock.advance(1000);
    await bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, { tab: b });
  }
  const used = bg.store[U.STORAGE_KEYS.TIME].sites.youtube.seconds;
  assert.ok(used >= 45 && used <= 51, `counted ${used} s for 45 s of wall time`);
});

test('a page already open is replaced by the blocked page; a new navigation is not', async () => {
  let s = U.normalizeSettings({ enabled: true, onboardingComplete: true });
  s = U.setOverride(s, 'linkedin', 'toggles', 'blockSite', true);
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: s });
  await bg.msg({ type: 'checkTab' }, { tab: { id: 5, url: 'https://www.linkedin.com/feed/' } });
  bg.navigate('https://www.linkedin.com/in/someone/', 6);
  bg.browser.webNavigation.onHistoryStateUpdated.fire({ url: 'https://www.linkedin.com/jobs/', tabId: 8, frameId: 0 });
  await flush();
  const byTab = Object.fromEntries(bg.calls.updates.map(u => [u.id, u.loadReplace]));
  assert.deepEqual(byTab, { 5: true, 6: false, 8: true });
});

test('going back from a blocked page steps over blocked pages instead of opening another', async () => {
  const all = Array.from({ length: 7 }, () => '1'.repeat(48));
  const bg = boot(on({ schedules: [{ enabled: true, slots: all, scope: { mode: 'except', sites: [] } }] }));
  const blockedPage = { tab: { id: 7 }, url: 'moz-extension://id/src/pages/blocked.html?reason=schedule&site=youtube' };
  await bg.msg({ type: 'goingBack' }, blockedPage);
  // Firefox fires this for the page "Go back" heads to, before it loads.
  bg.navigate('https://www.youtube.com/results?search_query=a');
  await flush();
  assert.deepEqual(bg.calls.backs, [7], 'stepped back one more');
  assert.equal(bg.calls.updates.length, 0, 'no blocked page added after the current one');
  bg.navigate('https://www.youtube.com/', 8);
  await flush();
  assert.equal(bg.calls.updates.length, 1, 'other tabs are blocked as usual');

  // Arriving at a page that opens ends it: the next visit is blocked as usual.
  bg.browser.webNavigation.onCommitted.fire({ url: 'https://example.com/', tabId: 7, frameId: 0 });
  bg.navigate('https://www.youtube.com/');
  await flush();
  assert.deepEqual(bg.calls.backs, [7]);
  assert.match(bg.calls.updates.at(-1).url, /reason=schedule&site=youtube/);
});

test('going back: nowhere further back, or not from the blocked page, means blocked as usual', async () => {
  const all = Array.from({ length: 7 }, () => '1'.repeat(48));
  const clock = noonClock();
  const bg = boot(on({ schedules: [{ enabled: true, slots: all, scope: { mode: 'except', sites: [] } }] }), { clock });
  bg.calls.canGoBack = false;
  await bg.msg({ type: 'goingBack' }, { tab: { id: 7 }, url: 'moz-extension://id/src/pages/blocked.html?reason=schedule&site=youtube' });
  bg.navigate('https://www.youtube.com/');
  await flush();
  assert.deepEqual(bg.calls.backs, [7]);
  assert.equal(bg.calls.updates.length, 1, 'the tab could not go back: blocked page');

  // Only the blocked page can say so; and it lasts only a few seconds.
  bg.calls.canGoBack = true;
  await bg.msg({ type: 'goingBack' }, { tab: { id: 9 }, url: 'https://www.youtube.com/' });
  bg.navigate('https://www.youtube.com/', 9);
  await bg.msg({ type: 'goingBack' }, { tab: { id: 10 }, url: 'moz-extension://id/src/pages/blocked.html?reason=schedule&site=youtube' });
  clock.advance(5000);
  bg.navigate('https://www.youtube.com/', 10);
  await flush();
  assert.deepEqual(bg.calls.backs, [7]);
  assert.deepEqual(bg.calls.updates.map(u => u.id), [7, 9, 10]);
});

test('upgrading cancels old delayed edits and resets without changing active settings', async () => {
  const initial = on();
  Object.assign(initial[U.STORAGE_KEYS.SETTINGS], { loosenDelayMinutes: 60, pending: [{ change: { type: 'reset' }, applyAt: 0 }] });
  const bg = boot(initial);
  await flush();
  const saved = bg.store[U.STORAGE_KEYS.SETTINGS];
  assert.equal(saved.enabled, true);
  assert.equal(saved.onboardingComplete, true);
  assert.ok(!('pending' in saved) && !('loosenDelayMinutes' in saved));
});

test('a pause before opening: only at the start of a visit, and only once it has elapsed', async () => {
  const clock = noonClock();
  const bg = boot(on({ siteOverrides: { reddit: { interventions: { entryPauseSeconds: 10 } } } }), { clock });
  const tab = { id: 7, url: 'moz-extension://id/src/pages/blocked.html' };
  bg.navigate('https://www.reddit.com/r/linux/');
  await flush();
  assert.match(bg.calls.updates[0].url, /reason=pause&site=reddit&return=https%3A%2F%2Fwww\.reddit\.com%2Fr%2Flinux%2F/);
  assert.equal(bg.calls.updates[0].loadReplace, false);

  clock.advance(4000);
  assert.equal((await bg.msg({ type: 'grantPass', siteId: 'reddit' }, { tab })).ok, false, 'too early');
  clock.advance(6000);
  const pass = await bg.msg({ type: 'grantPass', siteId: 'reddit' }, { tab });
  assert.equal(JSON.stringify(pass), JSON.stringify({ ok: true, url: 'https://www.reddit.com/r/linux/' }));
  assert.equal((await bg.msg({ type: 'grantPass', siteId: 'reddit' }, { tab })).ok, false, 'a pass is used once');

  // The visit is under way: moving around, other tabs, a reload — no pause.
  bg.navigate('https://www.reddit.com/r/linux/');
  bg.navigate('https://www.reddit.com/r/firefox/', 8);
  await bg.msg({ type: 'checkTab' }, { tab: { id: 9, url: 'https://www.reddit.com/' } });
  await flush();
  assert.equal(bg.calls.updates.length, 1);

  // Heartbeats keep it going; 10 minutes without activity starts a new visit.
  clock.advance(9 * 60000);
  await bg.msg({ type: 'heartbeat', siteId: 'reddit', seconds: 15 }, { tab: { id: 8, url: 'https://www.reddit.com/r/firefox/' } });
  clock.advance(9 * 60000);
  bg.navigate('https://www.reddit.com/r/linux/');
  await flush();
  assert.equal(bg.calls.updates.length, 1, 'still the same visit');
  clock.advance(11 * 60000);
  bg.navigate('https://www.reddit.com/r/linux/');
  await flush();
  assert.equal(bg.calls.updates.length, 2, 'a new visit pauses again');
  assert.match(bg.calls.updates[1].url, /reason=pause/);

  // Sites without a pause are never paused.
  bg.navigate('https://www.youtube.com/results?search_query=x');
  await flush();
  assert.equal(bg.calls.updates.length, 2);
});

test('a pass is only for the tab that was paused', async () => {
  const clock = noonClock();
  const bg = boot(on({ siteOverrides: { reddit: { interventions: { entryPauseSeconds: 5 } } } }), { clock });
  bg.navigate('https://www.reddit.com/', 7);
  await flush();
  clock.advance(6000);
  assert.equal((await bg.msg({ type: 'grantPass', siteId: 'reddit' }, { tab: { id: 99 } })).ok, false);
  assert.equal((await bg.msg({ type: 'grantPass', siteId: 'youtube' }, { tab: { id: 7 } })).ok, false);
  assert.equal((await bg.msg({ type: 'grantPass', siteId: 'reddit' }, { tab: { id: 7 } })).ok, true);
});

test('daily budget: two of its sites at once count once, and a hard budget blocks them all', async () => {
  const clock = noonClock();
  const bg = boot(on({ budget: { enabled: true, dailyMinutes: 1, lockBehavior: 'hard', scope: { mode: 'except', sites: ['twitch'] } } }), { clock });
  const yt = { id: 1, url: 'https://www.youtube.com/watch?v=x' };
  const rd = { id: 2, url: 'https://www.reddit.com/r/linux/' };
  for (let i = 0; i < 2; i++) {
    clock.advance(15000);
    await bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, { tab: yt });
    await bg.msg({ type: 'heartbeat', siteId: 'reddit', seconds: 15 }, { tab: rd });
  }
  const used = bg.store[U.STORAGE_KEYS.TIME].sites[U.BUDGET_ID].seconds;
  assert.ok(used >= 30 && used <= 32, `30 s of wall time counted as ${used} s`);
  assert.equal(bg.calls.updates.length, 0);

  for (let i = 0; i < 3; i++) {
    clock.advance(15000);
    await bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, { tab: yt });
  }
  assert.match(bg.calls.updates.at(-1).url, /reason=budget&site=youtube/);
  bg.navigate('https://www.reddit.com/', 5);
  bg.navigate('https://www.twitch.tv/', 6);
  await flush();
  assert.ok(bg.calls.updates.some(u => u.id === 5 && /reason=budget&site=reddit/.test(u.url)), 'Reddit shares the budget');
  assert.ok(!bg.calls.updates.some(u => u.id === 6), 'Twitch is left out');
});

test('visit limit: the visit after the last one allowed is blocked', async () => {
  const clock = noonClock();
  const bg = boot(on({ siteOverrides: { reddit: { interventions: { maxVisitsPerDay: 2 } } } }), { clock });
  for (let i = 0; i < 2; i++) {
    bg.navigate('https://www.reddit.com/');
    await flush();
    clock.advance(11 * 60000);
  }
  assert.equal(bg.calls.updates.length, 0, 'two visits allowed');
  assert.equal(bg.store[U.STORAGE_KEYS.TIME].sites.reddit.visits, 2);
  bg.navigate('https://www.reddit.com/');
  await flush();
  assert.match(bg.calls.updates[0].url, /reason=visits&site=reddit/);
});

test('Chrome and Edge: no loadReplace (unknown there); Android: no notifications API, everything else still works', async () => {
  const fake = fakeBrowser(on({ siteOverrides: { reddit: { timeLimit: { enabled: true, dailyMinutes: 1, lockBehavior: 'hard', warningMinutes: 1 } } } }));
  delete fake.browser.runtime.getBrowserInfo; // not Firefox
  delete fake.browser.notifications; // Firefox for Android
  const clock = noonClock();
  const bg = boot(undefined, { clock, fake });
  bg.navigate('https://www.tiktok.com/');
  await flush();
  assert.equal('loadReplace' in bg.calls.updates[0], false);
  assert.match(bg.calls.updates[0].url, /reason=foryou/);
  // The message handler was registered despite the missing API, and the low-time warning is skipped quietly.
  for (let i = 0; i < 5; i++) {
    clock.advance(15000);
    await bg.msg({ type: 'heartbeat', siteId: 'reddit', seconds: 15 }, { tab: { id: 3, url: 'https://www.reddit.com/' } });
  }
  assert.match(bg.calls.updates.at(-1).url, /reason=time&site=reddit/);
});

test('a restarted background (Chrome stops idle service workers) still counts two tabs at once only once', async () => {
  const clock = noonClock();
  const limited = { siteOverrides: { youtube: { timeLimit: { enabled: true, dailyMinutes: 30, lockBehavior: 'soft', warningMinutes: 1 } } } };
  const first = boot(on(limited), { clock });
  const tab = id => ({ tab: { id, url: 'https://www.youtube.com/watch?v=' + id } });
  clock.advance(15000);
  await first.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, tab(1));
  // The worker stops and starts again; the second tab reports for the same 15 s.
  const second = boot(undefined, { clock, fake: first });
  await second.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 15 }, tab(2));
  const used = second.store[U.STORAGE_KEYS.TIME].sites.youtube.seconds;
  assert.ok(used >= 15 && used <= 16, `15 s of wall time counted as ${used} s`);
});

test('simultaneous tabs and pause confirmations count as one visit', async () => {
  for (const pause of [0, 5]) {
    const clock = noonClock();
    const bg = boot(on({ siteOverrides: { reddit: { interventions: { maxVisitsPerDay: 1, entryPauseSeconds: pause } } } }), { clock });
    await bg.msg({ type: 'heartbeat', siteId: 'reddit', seconds: 0 }, { tab: { id: 1 } });
    bg.navigate('https://www.reddit.com/r/linux/', 1);
    bg.navigate('https://www.reddit.com/r/firefox/', 2);
    await flush();
    if (pause) {
      assert.equal(bg.calls.updates.length, 2);
      clock.advance(5000);
      const passes = await Promise.all([1, 2].map(id => bg.msg({ type: 'grantPass', siteId: 'reddit' }, { tab: { id } })));
      assert.ok(passes.every(p => p.ok));
    }
    assert.equal(bg.store[U.STORAGE_KEYS.TIME].sites.reddit.visits, 1);
  }
});

test('overlapping tabs never manufacture extra budget seconds', async () => {
  const clock = noonClock();
  const bg = boot(on({ budget: { enabled: true } }), { clock });
  for (let i = 0; i < 4; i++) {
    clock.advance(15000);
    await Promise.all(['reddit', 'youtube', 'twitch'].map(siteId => bg.msg({ type: 'heartbeat', siteId, seconds: 15 })));
  }
  assert.equal(bg.store[U.STORAGE_KEYS.TIME].sites[U.BUDGET_ID].seconds, 60);
});

test('LinkedIn "open on your profile": only when arriving from outside LinkedIn', async () => {
  const s = U.setOverride(U.normalizeSettings({ enabled: true, onboardingComplete: true }), 'linkedin', 'toggles', 'openProfile', true);
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: s });
  Object.assign(bg.calls.tabUrls, {
    1: 'about:newtab',
    2: 'https://duckduckgo.com/?q=linkedin',
    3: 'https://www.linkedin.com/in/me/', // reload or link inside LinkedIn
    4: 'https://www.youtube.com/', // another managed site
  });
  bg.navigate('https://www.linkedin.com/feed/', 1);
  bg.navigate('https://www.linkedin.com/', 2);
  bg.navigate('https://www.linkedin.com/feed/', 3);
  bg.navigate('https://www.linkedin.com/feed/', 4);
  bg.navigate('https://www.linkedin.com/in/someone-else/', 5); // a shared profile link
  bg.navigate('https://www.linkedin.com/feed/update/urn:li:activity:1/', 6); // a shared post
  bg.browser.webNavigation.onHistoryStateUpdated.fire({ url: 'https://www.linkedin.com/feed/', tabId: 8, frameId: 0 }); // Home inside the app
  await flush();
  const byTab = Object.fromEntries(bg.calls.updates.map(u => [u.id, u.url]));
  assert.deepEqual(byTab, { 1: 'https://www.linkedin.com/in/', 2: 'https://www.linkedin.com/in/', 4: 'https://www.linkedin.com/in/' });
});

// ── Content filtering ──────────────────────────────────────

test('the explicit blocklist is on only while protection is on', async () => {
  const off = boot({ [U.STORAGE_KEYS.SETTINGS]: U.normalizeSettings({ onboardingComplete: true }) });
  await flush();
  assert.deepEqual(plain(off.calls.rulesets), []);

  const bg = boot(on());
  await flush();
  assert.deepEqual(plain(bg.calls.rulesets), ['explicit']);
  assert.deepEqual(plain(bg.calls.dynamicRules), []); // Restricted Mode is off by default; no own lists

  // Switching Block Explicit Content off disables the ruleset.
  const s = U.normalizeSettings({ ...bg.store[U.STORAGE_KEYS.SETTINGS], contentFilter: { explicit: false } });
  await bg.browser.storage.local.set({ [U.STORAGE_KEYS.SETTINGS]: s });
  await flush();
  assert.deepEqual(plain(bg.calls.rulesets), []);
});

test('own blocked and allowed sites and Restricted Mode become dynamic rules', async () => {
  const bg = boot(on({ contentFilter: { blockedDomains: ['casino.test'], allowedDomains: ['adult.test'], safeSearch: { youtube: true } } }));
  await flush();
  const rules = plain(bg.calls.dynamicRules);
  assert.deepEqual(rules.map(r => r.id).sort(), [1, 2, 3]);
  assert.equal(rules.find(r => r.id === 1).action.requestHeaders[0].header, 'YouTube-Restrict');
  assert.deepEqual(rules.find(r => r.id === 2), {
    id: 2, priority: 4, action: { type: 'allow' },
    condition: { requestDomains: ['adult.test'], resourceTypes: ['main_frame', 'sub_frame', 'image', 'media'] },
  });
  assert.deepEqual(rules.find(r => r.id === 3).condition.requestDomains, ['casino.test']);
});

test('a load the blocklist stopped goes to the blocked page; others are left alone', async () => {
  const bg = boot(on({ contentFilter: { blockedDomains: ['casino.test'], allowedDomains: ['adult.test'] } }));
  bg.fail('https://www.explicit.example/video/1', 1);
  bg.fail('https://casino.test/', 2);
  bg.fail('https://adult.test/', 3); // allowed by the user
  bg.fail('https://unreachable.example/', 4); // a network error, not ours
  bg.browser.webNavigation.onErrorOccurred.fire({ url: 'https://explicit.example/', tabId: 5, frameId: 2 }); // a frame
  await flush();
  assert.match(bg.calls.updates.find(u => u.id === 1).url, /blocked\.html\?reason=explicit&site=$/);
  assert.match(bg.calls.updates.find(u => u.id === 2).url, /blocked\.html\?reason=domain&site=$/);
  assert.equal(bg.calls.updates.length, 2);
});

test('nothing is filtered while protection is off', async () => {
  const bg = boot({ [U.STORAGE_KEYS.SETTINGS]: U.normalizeSettings({ onboardingComplete: true }) });
  bg.fail('https://explicit.example/');
  bg.navigate('https://www.google.com/search?q=x', 2);
  await flush();
  assert.equal(bg.calls.updates.length, 0);
});

test('searches get SafeSearch on the engines that are switched on', async () => {
  const bg = boot(on({ contentFilter: { safeSearch: { bing: false } } }));
  bg.navigate('https://www.google.com/search?q=x', 1);
  bg.navigate('https://www.google.com/search?q=x&safe=active', 2);
  bg.navigate('https://www.bing.com/search?q=x', 3);
  bg.navigate('https://duckduckgo.com/?q=x', 4);
  await flush();
  assert.equal(bg.calls.updates.find(u => u.id === 1).url, 'https://www.google.com/search?q=x&safe=active');
  assert.equal(bg.calls.updates.find(u => u.id === 4).url, 'https://duckduckgo.com/?q=x&kp=1');
  assert.equal(bg.calls.updates.length, 2);
});

test('a blocked account’s pages are blocked, even on a site switched off', async () => {
  const bg = boot(on({ siteEnabled: { reddit: false }, contentFilter: { accounts: { youtube: ['somechannel'], reddit: ['gaming'] } } }));
  bg.navigate('https://www.youtube.com/@SomeChannel/videos', 1);
  bg.navigate('https://www.youtube.com/@otherchannel', 2);
  bg.navigate('https://www.reddit.com/r/gaming/comments/abc/x/', 3);
  await flush();
  assert.match(bg.calls.updates.find(u => u.id === 1).url, /reason=account&site=youtube$/);
  assert.match(bg.calls.updates.find(u => u.id === 3).url, /reason=account&site=reddit$/);
  assert.equal(bg.calls.updates.length, 2);
});

test('a page reported as a blocked account’s is blocked only if the account is on the list', async () => {
  const bg = boot(on({ contentFilter: { accounts: { youtube: ['somechannel'] } } }));
  const tab = { id: 4, url: 'https://www.youtube.com/watch?v=abc' };
  assert.deepEqual(plain(await bg.msg({ type: 'blockAccount', siteId: 'youtube', account: 'someoneelse' }, { tab })), { ok: false });
  assert.deepEqual(plain(await bg.msg({ type: 'blockAccount', siteId: 'reddit', account: 'somechannel' }, { tab })), { ok: false });
  assert.deepEqual(plain(await bg.msg({ type: 'blockAccount', siteId: 'youtube', account: 'somechannel' }, { tab })), { ok: true });
  assert.match(bg.calls.updates[0].url, /reason=account&site=youtube$/);
});

test('opt-in list updates keep the differences from the bundled list as rules', async () => {
  const many = n => Array.from({ length: 1200 }, (_, i) => `site${i}-${n}.example`);
  const fake = fakeBrowser(on({ contentFilter: { explicitUpdates: true } }));
  fake.remote = {};
  // Upstream added new.example and dropped adult.test; explicit.example stays.
  fake.remote[U.EXPLICIT_SOURCES[0].raw('HEAD')] = ['explicit.example', 'new.example', ...many('a')].join('\n');
  fake.remote[U.EXPLICIT_SOURCES[1].raw('HEAD')] = many('b').map(d => '0.0.0.0 ' + d).join('\n');
  const bg = boot(null, { fake });
  await flush(); await flush();
  const saved = bg.store[U.STORAGE_KEYS.BLOCKLIST];
  assert.equal(saved.ok, true);
  assert.ok(saved.added.includes('new.example'));
  assert.deepEqual(saved.removed, ['adult.test']);
  await flush();
  const rules = plain(bg.calls.dynamicRules);
  assert.deepEqual(rules.find(r => r.id === 4).condition.requestDomains, ['adult.test']);
  assert.ok(rules.find(r => r.id === 100).condition.requestDomains.includes('new.example'));
  bg.fail('https://new.example/', 1);
  bg.fail('https://adult.test/', 2);
  await flush();
  assert.match(bg.calls.updates.find(u => u.id === 1).url, /reason=explicit/);
  assert.equal(bg.calls.updates.length, 1);
});

test('a failed check is tried again after a few hours, not on every wake', async () => {
  const clock = noonClock();
  const fake = fakeBrowser(on({ contentFilter: { explicitUpdates: true } }));
  const wake = async () => { boot(null, { fake, clock }); await flush(); await flush(); };
  const fetches = () => (fake.fetched || []).length;
  await wake();
  assert.equal(fetches(), 1, 'the first check');
  assert.equal(fake.store[U.STORAGE_KEYS.BLOCKLIST].ok, false);
  await wake();
  assert.equal(fetches(), 1, 'not again on a wake');
  clock.advance(7 * 3600000);
  await wake();
  assert.equal(fetches(), 2, 'again after the wait');
});

test('a failed or suspicious update keeps the bundled list and says why', async () => {
  const fake = fakeBrowser(on({ contentFilter: { explicitUpdates: true } }));
  fake.remote = { [U.EXPLICIT_SOURCES[0].raw('HEAD')]: 'only.example' }; // too short; the other 404s
  const bg = boot(null, { fake });
  await flush(); await flush();
  const saved = bg.store[U.STORAGE_KEYS.BLOCKLIST];
  assert.equal(saved.ok, false);
  assert.match(saved.error, /incomplete/);
  assert.deepEqual(plain(bg.calls.dynamicRules), []);
});

test('no downloads unless updates are switched on', async () => {
  const fake = fakeBrowser(on());
  const bg = boot(null, { fake });
  await flush();
  assert.equal(fake.fetched, undefined);
  assert.equal(bg.store[U.STORAGE_KEYS.BLOCKLIST], undefined);
});

test('a reset started on the lock screen: one notification once its 24-hour wait is over', async () => {
  const H = 3600000;
  const fake = fakeBrowser(on());
  const bg = boot(null, { fake });
  await flush();
  bg.store[U.STORAGE_KEYS.RESET] = { startedAt: Date.now() - 23 * H };
  const fire = () => Promise.all(bg.browser.alarms.onAlarm.fire({ name: 'kairos-hourly' }));
  await fire();
  assert.equal(bg.calls.notifications.filter(n => n.id === 'kairos-reset').length, 0, 'not before the wait is over');
  bg.store[U.STORAGE_KEYS.RESET] = { startedAt: Date.now() - 25 * H };
  await fire();
  await fire();
  assert.equal(bg.calls.notifications.filter(n => n.id === 'kairos-reset').length, 1, 'once');
  assert.equal(bg.store[U.STORAGE_KEYS.RESET].notified, true);
});

test('only these channels: other channels are blocked, by address and by the page’s report', async () => {
  const bg = boot(on({ contentFilter: { allowOnly: { youtube: ['good'] } } }));
  bg.navigate('https://www.youtube.com/@good/videos', 1);
  bg.navigate('https://www.youtube.com/@other', 2);
  await flush();
  assert.equal(bg.calls.updates.filter(u => u.id === 1).length, 0);
  assert.match(bg.calls.updates.find(u => u.id === 2).url, /reason=allowonly&site=youtube/);
  const tab = { id: 3, url: 'https://www.youtube.com/watch?v=x' };
  assert.equal((await bg.msg({ type: 'blockAccount', siteId: 'youtube', account: 'good', allowOnly: true }, { tab })).ok, false);
  assert.equal((await bg.msg({ type: 'blockAccount', siteId: 'youtube', account: 'other', allowOnly: true }, { tab })).ok, true);
  assert.equal((await bg.msg({ type: 'blockAccount', siteId: 'youtube', account: null, allowOnly: true }, { tab })).ok, true, 'no channel found: blocked');
  const plainBg = boot(on());
  assert.equal((await plainBg.msg({ type: 'blockAccount', siteId: 'youtube', account: 'other', allowOnly: true }, { tab })).ok, false, 'only when it’s on');
});

test('ask what the visit is for: the pause page asks even without a pause, and the answer lasts the visit', async () => {
  const clock = noonClock();
  const bg = boot(on({ siteOverrides: { reddit: { interventions: { askIntent: true } } } }), { clock });
  const tab = { id: 7, url: 'moz-extension://id/src/pages/blocked.html' };
  bg.navigate('https://www.reddit.com/r/linux/');
  await flush();
  assert.match(bg.calls.updates[0].url, /reason=pause&site=reddit/);
  const pass = await bg.msg({ type: 'grantPass', siteId: 'reddit', intent: '  Read the release notes  ' }, { tab });
  assert.equal(pass.ok, true);
  const site = { tab: { id: 7, url: 'https://www.reddit.com/r/linux/' } };
  assert.equal(await bg.msg({ type: 'getIntent', siteId: 'reddit' }, site), 'Read the release notes');
  assert.equal(await bg.msg({ type: 'getIntent', siteId: 'youtube' }, site), null);
  clock.advance(11 * 60000); // the visit is over after 10 minutes away
  assert.equal(await bg.msg({ type: 'getIntent', siteId: 'reddit' }, site), null);
  assert.deepEqual(plain(bg.session[U.STORAGE_KEYS.INTENTS]), {}, 'forgotten');
});

test('a commitment: today’s time can’t be reset, even unlocked', async () => {
  const bg = boot(on({ commitUntil: Date.now() + 86400000 }));
  bg.session[U.STORAGE_KEYS.SESSION] = { unlocked: true, timestamp: Date.now(), tabs: [] };
  assert.deepEqual(plain(await bg.msg({ type: 'resetTime', siteId: 'youtube' })), { ok: false, error: 'committed' });
});

test('rule order: Always allow, then your own blocked sites, then sites taken off the list upstream', async () => {
  const fake = fakeBrowser(on({ contentFilter: { explicitUpdates: true, blockedDomains: ['adult.test'], allowedDomains: ['fine.example'] } }));
  fake.store[U.STORAGE_KEYS.BLOCKLIST] = { version: '9.9.9', ok: true, checkedAt: Date.now(), added: [], removed: ['adult.test'] };
  const bg = boot(null, { fake });
  await flush(); await flush();
  const rules = plain(bg.calls.dynamicRules);
  const p = id => rules.find(r => r.id === id).priority;
  assert.ok(p(2) > p(3), 'Always allow beats your own block');
  assert.ok(p(3) > p(4), 'your own block beats a site taken off the list upstream');
});

test('list differences from another version of Kairos are ignored until checked again', async () => {
  const fake = fakeBrowser(on({ contentFilter: { explicitUpdates: true } }));
  fake.store[U.STORAGE_KEYS.BLOCKLIST] = { version: '9.9.8', ok: true, checkedAt: Date.now(), added: ['new.example'], removed: ['adult.test'] };
  const bg = boot(null, { fake });
  await flush(); await flush();
  assert.ok(!plain(bg.calls.dynamicRules).some(r => r.id === 4 || r.id >= 100), 'stale differences not applied');
  assert.ok((fake.fetched || []).length > 0, 'checked again right away, though checked recently');
  bg.fail('https://adult.test/', 2);
  await flush();
  assert.match(bg.calls.updates.find(u => u.id === 2).url, /reason=explicit/, 'the built-in list applies');
});

test('only these channels: YouTube embeds in other websites are blocked while it’s on', async () => {
  const bg = boot(on({ contentFilter: { allowOnly: { youtube: ['good'] } } }));
  await flush(); await flush();
  const rules = plain(bg.calls.dynamicRules);
  assert.equal(rules.find(r => r.id === 5).condition.urlFilter, '||youtube.com/embed/');
  assert.deepEqual(rules.find(r => r.id === 5).condition.resourceTypes, ['sub_frame']);
  assert.ok(rules.find(r => r.id === 6));
  const off = boot(on());
  await flush(); await flush();
  assert.ok(!plain(off.calls.dynamicRules).some(r => r.id === 5));
});

test('what the visit is for is only told to a tab on that site', async () => {
  const clock = noonClock();
  const bg = boot(on({ siteOverrides: { reddit: { interventions: { askIntent: true } } } }), { clock });
  bg.navigate('https://www.reddit.com/');
  await flush();
  await bg.msg({ type: 'grantPass', siteId: 'reddit', intent: 'Check one thread' }, { tab: { id: 7, url: 'moz-extension://id/src/pages/blocked.html' } });
  assert.equal(await bg.msg({ type: 'getIntent', siteId: 'reddit' }, { tab: { id: 8, url: 'https://www.youtube.com/' } }), null);
  assert.equal(await bg.msg({ type: 'getIntent', siteId: 'reddit' }, { tab: { id: 9, url: 'https://old.reddit.com/' } }), 'Check one thread');
});

// ── A password set by the administrator (Kairos Locker) ────

const HASH = `pbkdf2$210000$${'ab'.repeat(16)}$${'cd'.repeat(32)}`;
const S = U.STORAGE_KEYS.SETTINGS;

test('managed password: an erased Kairos comes back set up, locked and on, without the welcome page', async () => {
  const bg = boot(null, { fake: fakeBrowser({}, { passwordHash: HASH }) });
  let opened = 0;
  bg.browser.runtime.openOptionsPage = () => { opened++; };
  bg.browser.runtime.onInstalled.fire({ reason: 'install' });
  await flush();
  assert.equal(bg.store[S].passwordHash, HASH);
  assert.equal(bg.store[S].onboardingComplete, true);
  assert.equal(bg.store[S].enabled, true);
  assert.equal(opened, 0);
  bg.navigate('https://www.tiktok.com/', 8);
  await flush();
  assert.match(bg.calls.updates.find(u => u.id === 8).url, /blocked\.html/);
});

test('managed password: replaces the password, recovery code and waiting reset, and keeps the settings', async () => {
  const saved = { ...on({ enabled: false, passwordHash: HASH.replace('ab', 'ff'), recoveryHash: HASH, sessionTimeout: 15 }), [U.STORAGE_KEYS.RESET]: { startedAt: 1 } };
  const bg = boot(null, { fake: fakeBrowser(saved, { passwordHash: HASH }) });
  await flush();
  assert.equal(bg.store[S].passwordHash, HASH);
  assert.equal(bg.store[S].recoveryHash, null);
  assert.equal(bg.store[S].enabled, true); // turned off with another password, which no longer counts
  assert.equal(bg.store[S].sessionTimeout, 15);
  assert.equal(bg.store[U.STORAGE_KEYS.RESET], undefined);
  // Settings erased or the password swapped while running: put back.
  await bg.browser.storage.local.set({ [S]: U.normalizeSettings({}) });
  await flush();
  assert.equal(bg.store[S].passwordHash, HASH);
  assert.equal(bg.store[S].enabled, true);
});

test('managed password: arriving late, it ends a session opened with another password', async () => {
  const fake = fakeBrowser(on({ enabled: false, passwordHash: 'theirs' }), { passwordHash: HASH });
  let answer;
  fake.calls.managedWait = new Promise((resolve) => { answer = resolve; });
  const bg = boot(null, { fake });
  bg.session[U.STORAGE_KEYS.SESSION] = { unlocked: true, timestamp: Date.now(), tabs: [7], passwordHash: 'theirs' };
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal((await bg.msg({ type: 'resetTime', siteId: 'youtube' })).ok, true);
  answer();
  await flush(); await flush();
  assert.equal(bg.store[S].enabled, true);
  assert.equal(bg.session[U.STORAGE_KEYS.SESSION], undefined);
  // One written back by a page that hadn't noticed.
  bg.session[U.STORAGE_KEYS.SESSION] = { unlocked: true, timestamp: Date.now(), tabs: [7], passwordHash: 'theirs' };
  assert.deepEqual(plain(await bg.msg({ type: 'resetTime', siteId: 'youtube' })), { ok: false, error: 'locked' });
});

test('a locked copy of the settings: today’s time can’t be reset, even unlocked', async () => {
  const settings = JSON.stringify({ kairosSettings: 1, ...U.normalizeSettings({}), passwordHash: undefined });
  for (const settingsLocked of [1, 0]) {
    const bg = boot(null, { fake: fakeBrowser({ [U.STORAGE_KEYS.TIME]: { sites: { youtube: { seconds: 60 } } } }, { passwordHash: HASH, settings, settingsLocked }) });
    await flush();
    bg.session[U.STORAGE_KEYS.SESSION] = { unlocked: true, timestamp: Date.now(), tabs: [7], passwordHash: HASH };
    const res = plain(await bg.msg({ type: 'resetTime', siteId: 'youtube' }));
    assert.deepEqual(res, settingsLocked ? { ok: false, error: 'managed' } : { ok: true });
    await U.changeEffects({ type: 'reset' }, bg.store[S], { ...bg.browser });
    assert.equal(U.STORAGE_KEYS.TIME in bg.store, !!settingsLocked);
  }
});

test('a browser slow to give managed values (Brave): blocks and checks in at once, and catches up later', async () => {
  const url = 'http://127.0.0.1:47631/kairos';
  const slow = (store, managed) => {
    const fake = fakeBrowser(store, managed);
    let answer;
    fake.calls.managedWait = new Promise((resolve) => { answer = resolve; });
    fake.remote = { [url]: '' };
    const bg = boot(null, { fake });
    bg.navigate('https://www.tiktok.com/', 8);
    return { bg, fake, answer };
  };
  const wait = async () => { await new Promise(resolve => setTimeout(resolve, 400)); await flush(); };
  const told = fake => (fake.fetched || []).filter(u => u === url).length;
  // The usual start: the values are known from last time.
  const managed = { passwordHash: HASH, guard: 47631 };
  const a = slow({ ...on({ passwordHash: HASH }), [U.STORAGE_KEYS.MANAGED]: managed }, managed);
  await wait();
  assert.equal(a.bg.calls.updates.length, 1);
  assert.equal(told(a.fake), 1);
  // The very first: they arrive late, and are kept.
  const b = slow(on(), managed);
  await wait();
  assert.equal(b.bg.calls.updates.length, 1);
  assert.equal(told(b.fake), 0);
  b.answer();
  await flush();
  assert.equal(told(b.fake), 1);
  assert.equal(b.bg.store[S].passwordHash, HASH);
  assert.deepEqual(b.bg.store[U.STORAGE_KEYS.MANAGED], managed);
  // Kairos Locker's values were taken away.
  const c = slow({ ...on(), [U.STORAGE_KEYS.MANAGED]: managed }, undefined);
  c.answer();
  await flush();
  assert.deepEqual(c.bg.store[U.STORAGE_KEYS.MANAGED], {});
});

test('managed password: without one, or with a malformed one, nothing changes', async () => {
  for (const managed of [undefined, {}, { passwordHash: 'letmein' }, { passwordHash: 'pbkdf2$1$00$00' }]) {
    const bg = boot(null, { fake: fakeBrowser({}, managed) });
    let opened = 0;
    bg.browser.runtime.openOptionsPage = () => { opened++; };
    bg.browser.runtime.onInstalled.fire({ reason: 'install' });
    await flush();
    assert.equal(bg.store[S], undefined);
    assert.equal(opened, 1);
  }
});

test('blocking a website closes off tabs already on it, once the rule is in force', async () => {
  const bg = boot(on());
  bg.calls.tabUrls[1] = 'https://www.casino.test/table';
  bg.calls.tabUrls[2] = 'https://fine.test/';
  await flush();
  const s = bg.store[U.STORAGE_KEYS.SETTINGS];
  bg.store[U.STORAGE_KEYS.SETTINGS] = plain(U.applyChange(s, { type: 'filterAdd', list: 'blockedDomains', value: 'casino.test' }));
  await bg.msg({ type: 'syncFilter' });
  assert.deepEqual(plain(bg.calls.dynamicRules).flatMap(r => r.condition.requestDomains || []), ['casino.test']);
  assert.equal(bg.calls.updates.length, 1);
  assert.equal(bg.calls.updates[0].id, 1);
  assert.match(bg.calls.updates[0].url, /reason=domain/);
});

test('an unrelated settings change leaves open tabs alone', async () => {
  const bg = boot(on({ contentFilter: { blockedDomains: ['casino.test'] } }));
  bg.calls.tabUrls[1] = 'https://casino.test/';
  await flush();
  const s = U.normalizeSettings(bg.store[U.STORAGE_KEYS.SETTINGS]);
  await bg.browser.storage.local.set({ [U.STORAGE_KEYS.SETTINGS]: { ...s, sessionTimeout: 15 } });
  await flush();
  assert.equal(bg.calls.updates.length, 0);
});

test('"Manage this site": the access grant alone finishes it, once', async () => {
  const bg = boot(on());
  await flush();
  await bg.browser.storage.session.set({ [U.STORAGE_KEYS.PENDING_SITE]: { host: 'gnu.org', tabId: 5, at: Date.now() } });
  bg.browser.permissions.onAdded.fire({ origins: ['*://gnu.org/*'] });
  assert.equal((await bg.msg({ type: 'addPendingSite' })).ok, true); // the popup, still open in Firefox
  await flush();
  assert.deepEqual(plain(bg.store[U.STORAGE_KEYS.SETTINGS].customSites).map(s => s.hosts[0]), ['gnu.org']);
  assert.deepEqual(plain(bg.calls.reloads), [5]);
});

test('"Manage this site": nothing is added without access, or long after', async () => {
  const bg = boot(on());
  await flush();
  bg.browser.permissions.contains = async () => false;
  await bg.browser.storage.session.set({ [U.STORAGE_KEYS.PENDING_SITE]: { host: 'gnu.org', tabId: 5, at: Date.now() } });
  assert.equal((await bg.msg({ type: 'addPendingSite' })).ok, false);
  bg.browser.permissions.contains = async () => true;
  await bg.browser.storage.session.set({ [U.STORAGE_KEYS.PENDING_SITE]: { host: 'gnu.org', tabId: 5, at: Date.now() - 10 * 60000 } });
  await bg.msg({ type: 'addPendingSite' });
  assert.deepEqual(plain(bg.store[U.STORAGE_KEYS.SETTINGS].customSites), []);
});

test('blocked hours that began while a page was open take hold at its next heartbeat', async () => {
  const slots = Array(7).fill('1'.repeat(48));
  const bg = boot(on({ schedules: [{ id: 's1', name: 'All', enabled: true, slots, scope: { mode: 'except', sites: [] } }] }));
  await flush();
  await bg.msg({ type: 'heartbeat', siteId: 'youtube', seconds: 5 }, { tab: { id: 3, url: 'https://www.youtube.com/watch?v=x' } });
  await flush();
  assert.match(bg.calls.updates.find(u => u.id === 3).url, /reason=schedule/);
});

test('only these channels: a channel opened by its id is left to the page to identify', async () => {
  const bg = boot(on({ contentFilter: { allowOnly: { youtube: ['good'] } } }));
  bg.navigate('https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ', 1);
  await flush();
  assert.equal(bg.calls.updates.length, 0);
});
