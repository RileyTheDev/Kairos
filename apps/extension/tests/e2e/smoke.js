#!/usr/bin/env node
/**
 * End-to-end smoke test in a real (headless) Firefox, via WebDriver BiDi.
 *
 *   npm run e2e                       # extension pages + navigation rules
 *   npm run e2e -- --picker           # also live checks: element picker and soft lock on YouTube, "Go back" on Reddit
 *   npm run e2e -- --live URL [URL…]  # also report which selectors match on live pages
 *   E2E_UA=android npm run e2e -- --live https://m.youtube.com/ …
 *                                     # as Firefox for Android: sites serve their mobile pages
 *
 * Uses a throwaway profile in the system temp folder. Release Firefox can't
 * install unsigned add-ons permanently, but BiDi's webExtension.install loads
 * it temporarily. MOZ_REMOTE_ALLOW_SYSTEM_ACCESS is set only for this child
 * Firefox so the test can drive moz-extension:// pages.
 *
 * Navigation checks need no network: the background redirects before the
 * request is sent. --live pages do need network and are visited signed out.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '../..');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).browser_specific_settings.gecko.id;
const UUID = '7a1e2c00-0000-4000-8000-e6b04a000000';
const BASE = `moz-extension://${UUID}/`;
const PORT = 9300 + Math.floor(Math.random() * 500);
const args = process.argv.slice(2);
const live = args.includes('--live') ? args.slice(args.indexOf('--live') + 1) : [];
const firefoxBin = process.env.FIREFOX || 'firefox';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ' — ' + detail : ''}`);
};

// ── Firefox ────────────────────────────────────────────────

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kairos-e2e-'));
fs.writeFileSync(path.join(profile, 'user.js'), [
  `user_pref("extensions.webextensions.uuids", ${JSON.stringify(JSON.stringify({ [ID]: UUID }))});`,
  'user_pref("browser.startup.page", 0);',
  'user_pref("browser.shell.checkDefaultBrowser", false);',
  'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
  'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
  'user_pref("browser.aboutwelcome.enabled", false);',
  ...(process.env.E2E_UA === 'android'
    ? ['user_pref("general.useragent.override", "Mozilla/5.0 (Android 14; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0");']
    : []),
].join('\n'));

const ff = spawn(firefoxBin, ['--headless', '--no-remote', '--profile', profile, '--width', '1280', '--height', '1000', '--remote-debugging-port', String(PORT)], {
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  stdio: 'ignore',
});

async function cleanup() {
  try { ff.kill(); } catch { /* already gone */ }
  await new Promise(r => (ff.exitCode !== null ? r() : ff.once('exit', r)));
  fs.rmSync(profile, { recursive: true, force: true });
}

// ── BiDi ───────────────────────────────────────────────────

let ws;
let nextId = 1;
const pending = new Map();
const pageErrors = [];

function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}

async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      ws = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      break;
    } catch {
      await sleep(250);
    }
  }
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(`${p.method}: ${m.message}`));
      else p.resolve(m.result);
    } else if (m.method === 'log.entryAdded' && m.params.level === 'error' && JSON.stringify(m.params).includes('moz-extension://')) {
      pageErrors.push(m.params.text);
    }
  };
}

async function evaluate(context, expression) {
  const r = await send('script.evaluate', { expression, target: { context }, awaitPromise: true, resultOwnership: 'none' });
  if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
  return r.result && 'value' in r.result ? r.result.value : undefined;
}

/** Poll an expression until it is truthy (or time runs out); returns its last value. */
async function waitFor(context, expression, ms = 8000) {
  let v;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    v = await evaluate(context, expression).catch(() => undefined);
    if (v) return v;
  }
  return v;
}

/** Save a screenshot when E2E_SHOTS=<folder> is set (web tabs only). */
async function shot(context, name) {
  if (!process.env.E2E_SHOTS) return;
  const clip = { type: 'box', x: await evaluate(context, 'scrollX'), y: await evaluate(context, 'scrollY'), width: 1280, height: 800 };
  const r = await send('browsingContext.captureScreenshot', { context, clip });
  fs.mkdirSync(process.env.E2E_SHOTS, { recursive: true });
  fs.writeFileSync(path.join(process.env.E2E_SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
}

async function urlOf(context) {
  const t = await send('browsingContext.getTree', { root: context });
  return t.contexts[0].url;
}

// ── Test ───────────────────────────────────────────────────

(async () => {
  await connect();
  await send('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
  await send('session.subscribe', { events: ['log.entryAdded'] });

  const inst = await send('webExtension.install', { extensionData: { type: 'path', path: path.resolve(process.env.E2E_XPI || ROOT) } });
  check('extension installs', inst.extension === ID);
  await sleep(1500);

  const tree = await send('browsingContext.getTree', {});
  const extTab = tree.contexts.find(c => c.url.startsWith(BASE));
  check('settings open on install', !!extTab);
  if (!extTab) throw new Error('no settings tab');
  const ext = extTab.context;
  const web = (await send('browsingContext.create', { type: 'tab' })).context;
  const extPage = async (p) => { await evaluate(ext, `location.href = ${JSON.stringify(BASE + p)}`).catch(() => {}); await sleep(1200); };

  // First run
  check('first run asks for a password', await waitFor(ext, `!document.getElementById('setup-screen').hidden`));
  await evaluate(ext, `(() => {
    document.getElementById('setup-password').value = 'grace123';
    document.getElementById('setup-confirm').value = 'grace123';
    document.getElementById('setup-form').requestSubmit();
  })()`);
  check('introduction opens', await waitFor(ext, `document.getElementById('tour-dialog').open`));
  await evaluate(ext, `(() => { const n = document.getElementById('tour-next'); n.click(); n.click();
    document.getElementById('tour-analytics').checked = true; n.click(); n.click(); })()`);
  await waitFor(ext, `browser.storage.local.get('kairos_settings').then(r => r.kairos_settings.tourComplete)`);
  const s = JSON.parse(await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => JSON.stringify(r.kairos_settings))`));
  check('protection on, tour done, history opted in', s.enabled && s.tourComplete && s.analytics.enabled);
  check('password stored as PBKDF2', /^pbkdf2\$210000\$/.test(s.passwordHash));

  for (const id of ['general', 'filter', 'schedule', 'insights', 'youtube', 'facebook', 'tiktok', 'custom-sites', 'about']) {
    await evaluate(ext, `document.getElementById('tab-${id}').click()`);
    await sleep(300);
    check(`settings: ${id} panel renders`, await evaluate(ext, `(() => { const p = document.getElementById('panel-${id}'); return !!p && !p.hidden && p.children.length > 0; })()`));
    await shot(ext, `settings-${id}`);
  }

  // Blocked hours: quick fills add to each other (nights 66.5 h + weekdays 9–5 40 h).
  await evaluate(ext, `document.getElementById('tab-schedule').click(); document.querySelector('[data-fill="nights"]').click(); true`);
  await sleep(600);
  await evaluate(ext, `document.querySelector('[data-fill="workday"]').click(); true`);
  const total = await waitFor(ext, `/^106\\.5 hours/.test(document.getElementById('schedule-total').textContent) && document.getElementById('schedule-total').textContent`);
  check('blocked hours: quick fills add up', !!total, await evaluate(ext, `document.getElementById('schedule-total').textContent`));
  // A second schedule, from the "+ New schedule" chip.
  await evaluate(ext, `(() => { window.prompt = () => 'Work'; [...document.querySelectorAll('#schedule-chips .chip')].find(c => c.classList.contains('add')).click(); return true; })()`);
  const chips = await waitFor(ext, `(() => { const c = [...document.querySelectorAll('#schedule-chips .chip:not(.add)')].map(x => x.textContent); return c.length === 2 && c.join(','); })()`);
  check('blocked hours: a second schedule can be added', chips === 'Blocked hours,Work', chips);
  await shot(ext, 'settings-schedules');
  const mondayCell = `document.querySelector('.cell[data-day="1"][data-slot="12"]')`;
  const point = JSON.parse(await evaluate(ext, `(() => { const c = ${mondayCell}; c.scrollIntoView({block:'center'});
    const r = c.getBoundingClientRect(); return JSON.stringify({x:Math.floor(r.x+r.width/2), y:Math.floor(r.y+r.height/2)}); })()`));
  const drag = actions => send('input.performActions', { context: ext, actions: [{ type: 'pointer', id: 'schedule-mouse', actions }] });
  await evaluate(ext, `${mondayCell}.addEventListener('pointerdown', e => window.testPointer = e.pointerId, {once:true}); true`);
  await drag([{ type: 'pointerMove', ...point }, { type: 'pointerDown', button: 0 }]);
  check('schedule previews a held cell', await evaluate(ext, `${mondayCell}.classList.contains('blocked')`));
  await evaluate(ext, `${mondayCell}.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:window.testPointer})); true`);
  await drag([{ type: 'pointerUp', button: 0 }]);
  check('cancelling a schedule stroke restores the cell', await evaluate(ext, `!${mondayCell}.classList.contains('blocked')`));
  await drag([{ type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
  check('the next completed stroke saves normally', !!await waitFor(ext, `browser.storage.local.get('kairos_settings').then(r => r.kairos_settings.schedules[1].slots[1][12] === '1')`));
  await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.schedules.forEach(x => { x.enabled = false; }); return browser.storage.local.set({ kairos_settings: s }); })`);

  const getS = `browser.storage.local.get('kairos_settings').then(r => r.kairos_settings)`;
  await evaluate(ext, `(() => { document.getElementById('tab-youtube').click();
    const row = [...document.querySelectorAll('#panel-youtube .toggle-row')].find(r => /^Comments/.test(r.querySelector('label').textContent));
    const input = row.querySelector('input[type=checkbox]'); input.checked = true; input.dispatchEvent(new Event('change')); return true; })()`);
  check('unlocked edits apply immediately', !!await waitFor(ext, `${getS}.then(s => s.siteOverrides.youtube?.toggles.hideComments === true)`));

  // Time in the browser, and on other websites: off until chosen.
  check('time on other websites is off', await evaluate(ext, `${getS}.then(s => s.analytics.websites === 'off') && document.getElementById('track-list').childElementCount === 0`));
  await evaluate(ext, `(() => { document.getElementById('tab-general').click(); const s = document.getElementById('track-websites'); s.value = 'listed'; s.dispatchEvent(new Event('change')); return true; })()`);
  await waitFor(ext, `!!document.querySelector('#track-list form')`);
  await evaluate(ext, `(() => { document.querySelector('#track-list input').value = 'https://www.example.org/page'; document.querySelector('#track-list form').requestSubmit(); return true; })()`);
  check('a chosen website is listed', !!await waitFor(ext, `${getS}.then(s => s.analytics.websites === 'listed' && s.analytics.websiteList.join() === 'example.org') && /example\.org/.test(document.querySelector('#track-list li')?.textContent || '')`));
  const recorded = await evaluate(ext, `(async () => {
    const before = await browser.storage.local.get('kairos_history');
    const h = structuredClone(before.kairos_history || { days: {} });
    const U = globalThis.Kairos;
    U.recordHistory(h, 'youtube', 60, Date.now());
    U.recordBrowserTime(h, 7200, Date.now(), 'example.org', 1800);
    await browser.storage.local.set({ kairos_history: h });
    document.getElementById('tab-insights').click();
    for (let i = 0; i < 50 && !/2h/.test(document.getElementById('panel-insights').textContent); i++) await new Promise(r => setTimeout(r, 100));
    const text = document.getElementById('panel-insights').textContent;
    [...document.querySelectorAll('#panel-insights .seg-btn')][1].click();
    const month = document.getElementById('panel-insights').textContent;
    [...document.querySelectorAll('#panel-insights .seg-btn')][0].click();
    return /2h( 0m)? this week/.test(text) && /example\.org/.test(text) && /Of 2h( 0m)? in the browser/.test(month) ? 'yes' : text.slice(0, 900) + ' | ' + month.slice(0, 200);
  })()`);
  check('Insights shows time in the browser and the website', recorded === 'yes', recorded);

  // Concurrent page edits share a storage lock with the background picker.
  const other = (await send('browsingContext.create', { type: 'tab' })).context;
  await send('browsingContext.navigate', { context: other, url: BASE + 'src/settings/settings.html', wait: 'complete' });
  await waitFor(other, `!document.getElementById('settings-screen').hidden`);
  const edit = (context, values) => evaluate(context, `import('./store.js').then(m => m.commit({ type: 'set', values: ${JSON.stringify(values)} }))`);
  await Promise.all([edit(ext, { 'analytics.weeklyGoalMinutes': 123 }), edit(other, { 'analytics.weeklyReport': false })]);
  check('simultaneous settings tabs keep both edits', await evaluate(ext, `${getS}.then(s => s.analytics.weeklyGoalMinutes === 123 && !s.analytics.weeklyReport)`));
  await send('browsingContext.close', { context: other });
  check('closing one settings tab immediately locks the other', !!await waitFor(ext, `!document.getElementById('lock-screen').hidden`));
  await evaluate(ext, `document.getElementById('lock-password').value = 'grace123'; document.getElementById('lock-form').requestSubmit(); true`);
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);

  // Navigation rules
  const expectNav = async (url, re, name) => {
    await send('browsingContext.navigate', { context: web, url, wait: 'none' }).catch(() => {});
    let now = '';
    for (let i = 0; i < 100 && !re.test(now); i++) { await sleep(200); now = await urlOf(web); }
    check(name, re.test(now), now);
  };
  await expectNav('https://www.tiktok.com/', /blocked\.html\?reason=foryou&site=tiktok/, 'TikTok For You is blocked');
  await expectNav('https://www.instagram.com/explore/', /reason=explore&site=instagram/, 'Instagram Explore is blocked');
  await expectNav('https://www.instagram.com/reel/Cabc123/', /instagram\.com\/p\/Cabc123\//, 'Instagram reel opens as a post');
  await expectNav('https://www.youtube.com/shorts/abc123', /youtube\.com\/watch\?v=abc123/, 'YouTube Shorts open in the normal player by Default');
  await expectNav('https://www.reddit.com/r/popular/', /reason=popular&site=reddit/, 'Reddit r/popular is blocked');
  await expectNav('https://www.facebook.com/watch/', /reason=watch&site=facebook/, 'Facebook Watch feed is blocked');
  check('blocked page: title and a way back to the site', /Watch|video/i.test(await waitFor(web, `document.getElementById('title').textContent`))
    && await evaluate(web, `!document.getElementById('return-link').hidden && /Return to Facebook/.test(document.getElementById('return-link').textContent)`));
  check('blocked page has no settings link', await evaluate(web, `!document.getElementById('settings-btn')`));

  // Content filtering: the browser blocks a listed site before it loads; Kairos shows its page.
  const listed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/blocklist/explicit-rules.json'), 'utf8'))[0].condition.requestDomains[0];
  await expectNav(`https://${listed}/`, /blocked\.html\?reason=explicit/, 'Block Explicit Content: a listed site shows the blocked page');
  check('explicit blocked page: plain title, no address', (await waitFor(web, `document.getElementById('title').textContent`)) === 'This site is blocked'
    && !(await evaluate(web, 'document.body.textContent')).includes(listed));
  await expectNav('https://www.google.com/search?q=kairos', /google\.com\/search\?q=kairos&safe=active/, 'safe search: Google gets safe=active');

  // Blocked accounts: added in Content filtering, the channel's pages are blocked.
  await evaluate(ext, `document.getElementById('tab-filter').click(); true`);
  await waitFor(ext, `!!document.querySelector('#panel-filter [data-list="accounts"] input')`);
  await evaluate(ext, `(() => { const box = document.querySelector('#panel-filter [data-list="accounts"]');
    box.querySelector('input').value = 'https://www.youtube.com/@Some.Channel/videos';
    box.querySelector('form').requestSubmit(); return true; })()`);
  check('content filtering: an account added from its address', !!await waitFor(ext, `browser.storage.local.get('kairos_settings').then(r => (r.kairos_settings.contentFilter.accounts.youtube || []).includes('some.channel'))`));
  check('content filtering: the account is listed', !!await waitFor(ext, `[...document.querySelectorAll('#panel-filter .filter-entries li')].some(li => li.textContent.includes('some.channel'))`));
  await expectNav('https://www.youtube.com/@some.channel', /reason=account&site=youtube/, 'blocked account: the channel page is blocked');
  check('blocked account page title', (await waitFor(web, `document.getElementById('title').textContent`)) === 'This account is blocked on YouTube');

  // Keep the list up to date: a real download from GitHub, from the extension (needs network).
  await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.contentFilter.explicitUpdates = true; return browser.storage.local.set({ kairos_settings: s }); })`);
  const update = await waitFor(ext, `browser.storage.local.get('kairos_blocklist').then(r => r.kairos_blocklist && JSON.stringify({ ok: r.kairos_blocklist.ok, error: r.kairos_blocklist.error, added: r.kairos_blocklist.added?.length, removed: r.kairos_blocklist.removed?.length }))`, 60000);
  check('list update: downloads and compares the latest lists', /"ok":true/.test(update || ''), update);

  // Time limits: Reddit with a 15-minute hard limit, used up.
  const useUp = (site, seconds) => evaluate(ext, `(async () => {
    const U = globalThis.Kairos;
    const st = { ...U.rollPeriod(undefined, { resetMode: 'calendar' }, Date.now()), seconds: ${seconds} };
    const r = await browser.storage.local.get('kairos_time');
    const t = r.kairos_time || { sites: {} };
    t.sites[${JSON.stringify(site)}] = st;
    await browser.storage.local.set({ kairos_time: t });
    return true;
  })()`);
  await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.siteOverrides.reddit = { timeLimit: { enabled: true, dailyMinutes: 15, lockBehavior: 'hard' } };
    s.reminders = { words: [{ id: 'a', text: 'Teach us to number our days, that we may present a heart of wisdom.', ref: 'Psalm 90:12 (BSB)' }, { id: 'b', text: 'Call a friend.', ref: '' }], showOn: { timeUp: true, pause: false, blocked: false } };
    return browser.storage.local.set({ kairos_settings: s }); })`);
  await useUp('reddit', 16 * 60);
  await expectNav('https://www.reddit.com/r/Christianity/', /reason=time&site=reddit/, 'hard lock: Reddit blocked when time is up');
  check('time-up page says when time comes back', /^Back in /.test(await waitFor(web, `document.getElementById('detail').textContent`)));
  const shownWords = await evaluate(web, `document.getElementById('words').hidden ? '' : document.getElementById('words-text').textContent`);
  check('time-up page shows one of your own words', ['Teach us to number our days, that we may present a heart of wisdom.', 'Call a friend.'].includes(shownWords), shownWords);
  await shot(web, 'time-up');
  await useUp('reddit', 0);
  check('blocked page offers return after another tab resets time', !!await waitFor(web, `document.getElementById('title').textContent.includes('available again')`));

  // Blocked hours: all day, every day → every managed site is blocked; Bluesky excepted.
  await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.schedules[0] = { ...s.schedules[0], enabled: true, slots: Array.from({ length: 7 }, () => '1'.repeat(48)), scope: { mode: 'except', sites: ['bluesky'] } }; return browser.storage.local.set({ kairos_settings: s }); })`);
  await expectNav('https://www.youtube.com/results?search_query=x', /reason=schedule&site=youtube/, 'blocked hours: YouTube search is blocked');
  check('blocked hours page title', /^YouTube is blocked/.test(await waitFor(web, `document.getElementById('title').textContent`)));
  await shot(web, 'schedule');
  await expectNav('https://bsky.app/search?q=x', /bsky\.app\/search/, 'blocked hours: an excepted site is left alone');
  // A schedule that covers only Reddit blocks Reddit and leaves YouTube alone.
  await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.schedules[0].enabled = false;
    s.schedules[1] = { ...s.schedules[1], enabled: true, slots: Array.from({ length: 7 }, () => '1'.repeat(48)), scope: { mode: 'only', sites: ['reddit'] } };
    return browser.storage.local.set({ kairos_settings: s }); })`);
  await expectNav('https://www.reddit.com/r/linux/', /reason=schedule&site=reddit/, 'blocked hours: a schedule for only Reddit blocks Reddit');
  await expectNav('https://www.youtube.com/results?search_query=x', /youtube\.com\/results/, '… and leaves YouTube alone');
  await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.schedules.forEach(x => { x.enabled = false; }); return browser.storage.local.set({ kairos_settings: s }); })`);

  // Pause before opening: a 5-second pause on Pinterest (not opened yet in this run), then Continue opens it; moving on within the visit doesn't pause.
  const setS = body => evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; ${body}; return browser.storage.local.set({ kairos_settings: s }); })`);
  await setS(`s.siteOverrides.pinterest = { interventions: { entryPauseSeconds: 5 } }`);
  await expectNav('https://www.pinterest.com/search/pins/?q=pause', /reason=pause&site=pinterest/, 'pause before opening: a new visit pauses first');
  const pauseBtn = await waitFor(web, `(() => { const b = document.getElementById('continue-btn'); return !b.hidden && b.disabled && b.textContent; })()`);
  check('pause page: Continue waits for the countdown', /^Continue in \d s$/.test(pauseBtn || ''), pauseBtn);
  await shot(web, 'pause');
  const ready5 = await waitFor(web, `(() => { const b = document.getElementById('continue-btn'); return !b.disabled && b.textContent; })()`, 9000);
  check('pause page: then Continue is offered', ready5 === 'Continue to Pinterest', ready5);
  await evaluate(web, `document.getElementById('continue-btn').click(); true`);
  let afterPause = '';
  for (let i = 0; i < 50 && !/pinterest\.com\/search/.test(afterPause); i++) { await sleep(200); afterPause = await urlOf(web); }
  check('pause page: Continue opens the site', /pinterest\.com\/search\/pins\/\?q=pause/.test(afterPause), afterPause);
  await expectNav('https://www.pinterest.com/search/pins/?q=again', /pinterest\.com\/search\/pins\/\?q=again/, 'pause before opening: not again within the visit');
  await setS(`delete s.siteOverrides.pinterest`);

  // Daily budget (hard, 1 minute) used up: every site it covers is blocked.
  // Leave Pinterest first: its tab would count toward the budget and could
  // write the time store back over the "used up" written here.
  await send('browsingContext.navigate', { context: web, url: 'data:text/html,<p>between', wait: 'complete' }).catch(() => {});
  await setS(`s.budget = { enabled: true, dailyMinutes: 1, lockBehavior: 'hard', scope: { mode: 'except', sites: [] } }`);
  await useUp('__budget', 61);
  await expectNav('https://www.youtube.com/results?search_query=budget', /reason=budget&site=youtube/, 'daily budget: used up, YouTube is blocked');
  check('daily budget: blocked page title', (await waitFor(web, `document.getElementById('title').textContent`)) === 'Today’s time is up');
  await extPage('src/popup/popup.html');
  const budgetLine = await waitFor(ext, `!document.getElementById('budget').hidden && document.getElementById('budget-time').textContent`);
  check('popup shows the daily budget', /^Used up/.test(budgetLine || ''), budgetLine);
  await setS(`s.budget.enabled = false`);

  // Grayscale: a root filter on the live page.
  await setS(`s.siteOverrides.youtube = { toggles: { grayscale: true } }`);
  await expectNav('https://www.youtube.com/results?search_query=gray', /youtube\.com\/results/, 'grayscale: YouTube opens');
  const filter = await waitFor(web, `(() => { const f = getComputedStyle(document.documentElement).filter; return f !== 'none' && f; })()`, 10000);
  check('grayscale: the page is shown in grayscale', /grayscale\(1\)/.test(filter || ''), filter);
  // hide.js holds the first paint until its CSS is in; the hold must not outlive that.
  const shown = await waitFor(web, `!document.getElementById('kairos-hold') && document.getElementById('kairos-hide') && getComputedStyle(document.documentElement).opacity === '1'`, 2000);
  check('first paint hold: released once the hiding CSS is in', shown === true, shown);
  await setS(`delete s.siteOverrides.youtube`);

  // Insights: three weeks of seeded history (each day: YouTube at 9 PM, 10–50 minutes).
  await evaluate(ext, `(async () => {
    const U = globalThis.Kairos;
    const days = {};
    for (let i = 0; i < 21; i++) {
      const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
      const secs = ((i % 5) + 1) * 600;
      const hours = new Array(24).fill(0); hours[21] = secs;
      days[U.localDateKey(d.getTime())] = { sites: { youtube: secs }, hours, graces: 0, blocks: 0 };
    }
    await browser.storage.local.set({ kairos_history: { days } });
    return true;
  })()`);
  await extPage('src/settings/settings.html#insights');
  await waitFor(ext, `!!document.querySelector('#panel-insights .hour-grid')`);
  const ninePm = await evaluate(ext, `JSON.stringify([...[...document.querySelectorAll('#panel-insights .hour-table tbody tr')][21].cells].map(c => c.textContent))`);
  const nine = JSON.parse(ninePm);
  check('insights: the hour grid shows 9 PM on every day', nine[0] === '9 PM' && nine.slice(1).length === 7 && nine.slice(1).every(v => Number(v) >= 10), ninePm);
  await evaluate(ext, `document.querySelector('#panel-insights .plot').closest('.card').scrollIntoView(); true`);
  await shot(ext, 'insights-week');
  await evaluate(ext, `document.querySelector('#panel-insights .hour-grid').scrollIntoView(); true`);
  await shot(ext, 'insights-hours');
  await evaluate(ext, `[...document.querySelectorAll('#panel-insights .seg-btn')].find(b => b.textContent === 'Month').click(); true`);
  const todayRow = await waitFor(ext, `(() => { const cal = document.querySelector('#panel-insights .calendar'); const rows = cal ? [...cal.closest('.card').querySelectorAll('tbody tr')] : []; return rows.length && rows.at(-1).cells[1].textContent; })()`);
  const calCells = await evaluate(ext, `document.querySelectorAll('#panel-insights .cal-day:not(.blank)').length`);
  const daysInMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
  check('insights: the month view has a square for every day', calCells === daysInMonth, calCells);
  check('insights: today in the month table matches the history (10 min)', todayRow === '10', todayRow);
  await evaluate(ext, `window.scrollTo(0, 0); true`);
  await shot(ext, 'insights-month');

  await extPage('src/settings/settings.html#general');
  const wordRows = await waitFor(ext, `document.querySelectorAll('#words-card .word-row').length`);
  check('settings: your own words are listed', wordRows === 2, wordRows);
  await evaluate(ext, `document.getElementById('tab-general').click(); document.getElementById('words-card').scrollIntoView(); true`);
  await shot(ext, 'settings-words');

  await extPage('src/popup/popup.html');
  check('popup renders', (await waitFor(ext, `document.getElementById('status-badge').textContent === 'On' && 'On'`)) === 'On');
  await extPage('src/debug/debug.html');
  check('debug report renders', await evaluate(ext, `document.getElementById('effective').textContent.length > 100`));

  // Optional: element picker and soft-lock overlay on live YouTube (needs network)
  if (args.includes('--picker')) {
    await send('browsingContext.navigate', { context: web, url: 'https://www.youtube.com/results?search_query=psalm+90', wait: 'complete' }).catch(() => {});
    // Exercise the picker independently of YouTube's signed-out layout or consent UI.
    await evaluate(web, `(() => {
      const outer = document.createElement('div');
      outer.style.cssText = 'position:fixed;left:40px;top:120px;z-index:2147483645';
      const inner = document.createElement('div');
      const target = document.createElement('button');
      target.id = 'kairos-picker-target';
      target.textContent = 'Picker test';
      inner.append(target); outer.append(inner); document.body.append(outer);
      return true;
    })()`);
    const injected = await evaluate(ext, `browser.tabs.query({ url: '*://www.youtube.com/*' })
      .then(t => browser.scripting.executeScript({ target: { tabId: t[0].id }, files: ['/src/content/picker.js'] })).then(() => true)`).catch(e => e.message);
    check('picker injects', injected === true, injected);
    await sleep(300);
    const r = JSON.parse(await evaluate(web, `JSON.stringify(document.querySelector('#kairos-picker-target').getBoundingClientRect())`));
    const x = Math.round(r.x + r.width / 2);
    const y = Math.round(r.y + r.height / 2);
    await send('input.performActions', { context: web, actions: [{ type: 'pointer', id: 'mouse', actions: [
      { type: 'pointerMove', x, y }, { type: 'pause', duration: 200 },
      { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
    ] }] });
    await sleep(500);
    // Larger twice, then Smaller twice, comes back to the element clicked.
    await evaluate(web, `document.elementFromPoint(${x}, ${y}).setAttribute('data-kairos-clicked', ''); true`);
    // From the label, Tab focuses Larger. Enter must activate that button.
    const resize = ['\uE004', '\uE007', '\uE015'].flatMap(value => [{ type: 'keyDown', value }, { type: 'keyUp', value }]);
    await send('input.performActions', { context: web, actions: [{ type: 'key', id: 'kb', actions: resize }] });
    check('picker: activating Larger with Enter keeps the picker open without saving',
      await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => !(r.kairos_settings.customRules.youtube || []).length)`));
    const arrows = ['\uE013', '\uE013', '\uE015', '\uE015'].flatMap(k => [{ type: 'keyDown', value: k }, { type: 'keyUp', value: k }]);
    await send('input.performActions', { context: web, actions: [{ type: 'key', id: 'kb', actions: arrows }] });
    // Keys typed into the picker must not reach the page's own shortcuts.
    await evaluate(web, `window.__kairosKeys = []; document.addEventListener('keydown', e => window.__kairosKeys.push(e.key)); true`);
    const keys = [...'Logo'].flatMap(c => [{ type: 'keyDown', value: c }, { type: 'keyUp', value: c }]);
    await send('input.performActions', { context: web, actions: [{ type: 'key', id: 'kb', actions: [...keys, { type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    const rule = await waitFor(ext, `browser.storage.local.get('kairos_settings').then(r => { const l = (r.kairos_settings.customRules || {}).youtube; return l && l.length && JSON.stringify(l[0]); })`);
    check('picker saves a rule for the site', !!rule, rule);
    const leaked = await evaluate(web, `JSON.stringify(window.__kairosKeys || [])`);
    check('picker: typed keys don\'t reach the page', leaked === '[]', leaked);
    const selector = rule ? JSON.parse(rule).selector : 'nothing';
    const hidden = await waitFor(web, `(() => { const els = [...document.querySelectorAll(${JSON.stringify(selector)})]; return els.length > 0 && els.every(e => getComputedStyle(e).display === 'none'); })()`);
    check('the picked element is hidden', !!hidden, selector);
    check('picker: Larger, Larger, Smaller, Smaller returns to the element clicked', !!(await evaluate(web, `!!document.querySelector(${JSON.stringify(selector)} + '[data-kairos-clicked]')`).catch(() => false)), selector);

    // Soft lock: YouTube with a 60-minute soft limit, used up → overlay.
    await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.siteOverrides.youtube = { ...(s.siteOverrides.youtube || {}), timeLimit: { enabled: true } }; return browser.storage.local.set({ kairos_settings: s }); })`);
    await useUp('youtube', 61 * 60);
    await send('browsingContext.navigate', { context: web, url: 'https://www.youtube.com/', wait: 'complete' }).catch(() => {});
    check('soft lock: reminder overlay appears', !!(await waitFor(web, `!!document.querySelector('kairos-ui')`, 20000)));
    await sleep(500);
    await shot(web, 'soft-lock');

    // "Go back" leaves a blocked site in one click, past every page of it in the tab's history.
    // (Reddit's time limit from the hard-lock check above is removed first.)
    await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; delete s.siteOverrides.reddit; return browser.storage.local.set({ kairos_settings: s }); })`);
    await send('browsingContext.navigate', { context: web, url: 'data:text/html,<title>start</title>start', wait: 'complete' });
    for (const u of ['https://www.reddit.com/r/firefox/', 'https://www.reddit.com/r/linux/']) {
      await send('browsingContext.navigate', { context: web, url: u, wait: 'complete' }).catch(() => {});
      await sleep(1500);
    }
    check('Reddit pages open normally first', /reddit\.com\/r\/linux/.test(await urlOf(web)), await urlOf(web));
    await evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; s.siteOverrides.reddit = { toggles: { blockSite: true } }; return browser.storage.local.set({ kairos_settings: s }); })`);
    let blockedUrl = '';
    for (let i = 0; i < 40 && !/reason=site&site=reddit/.test(blockedUrl); i++) { await sleep(250); blockedUrl = await urlOf(web); }
    check('an open page of a site that gets blocked is blocked', /reason=site&site=reddit/.test(blockedUrl), blockedUrl);
    await waitFor(web, `!document.getElementById('back-btn').hidden`);
    await evaluate(web, `document.getElementById('back-btn').click()`).catch(() => {});
    let back = '';
    for (let i = 0; i < 40 && !back.startsWith('data:'); i++) { await sleep(250); back = await urlOf(web); }
    check('blocked page: one "Go back" leaves the blocked site', back.startsWith('data:'), back);

    // Blocked hours begin with YouTube open: the page before the blocked one is
    // blocked too. "Go back" steps over it and stays there (it used to bounce
    // between two blocked pages for good).
    const blockedHours = on => evaluate(ext, `browser.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings;
      s.schedules[0] = { ...s.schedules[0], enabled: ${on}, slots: Array.from({ length: 7 }, () => '1'.repeat(48)), scope: { mode: 'except', sites: [] } };
      return browser.storage.local.set({ kairos_settings: s }); })`);
    await send('browsingContext.navigate', { context: web, url: 'data:text/html,<title>before</title>before', wait: 'complete' });
    for (const u of ['https://www.youtube.com/', 'https://www.youtube.com/results?search_query=kairos']) {
      await send('browsingContext.navigate', { context: web, url: u, wait: 'complete' }).catch(() => {});
    }
    await sleep(1500);
    await blockedHours(true);
    let hoursUrl = '';
    for (let i = 0; i < 40 && !/reason=schedule&site=youtube/.test(hoursUrl); i++) { await sleep(250); hoursUrl = await urlOf(web); }
    check('blocked hours: an open YouTube tab is blocked', /reason=schedule&site=youtube/.test(hoursUrl), hoursUrl);
    await waitFor(web, `!document.getElementById('back-btn').hidden`);
    await evaluate(web, `document.getElementById('back-btn').click()`).catch(() => {});
    await sleep(4000); // past the 3 s that going back may take
    const left = await urlOf(web);
    await sleep(1500);
    check('blocked hours: one "Go back" leaves YouTube, and stays', left.startsWith('data:') && await urlOf(web) === left, left);
    await blockedHours(false);
  }

  // ── Stage 2: wait before settings open, recovery code, the 24-hour reset ──
  const S = `browser.storage.local.get('kairos_settings').then(r => r.kairos_settings)`;
  const unlockWith = async (pw) => {
    await waitFor(ext, `!document.getElementById('lock-screen').hidden`);
    await evaluate(ext, `document.getElementById('lock-password').value = ${JSON.stringify(pw)}; document.getElementById('lock-form').requestSubmit(); true`);
  };
  const lockNow = async () => { await evaluate(ext, `document.getElementById('lock-now-btn').click(); true`); await waitFor(ext, `!document.getElementById('lock-screen').hidden`); };
  await extPage('src/settings/settings.html#general');
  if (await evaluate(ext, `!document.getElementById('lock-screen').hidden`)) await unlockWith('grace123');
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);
  const pickDelay = v => evaluate(ext, `(() => { const s = document.getElementById('unlock-delay'); s.value = '${v}'; s.dispatchEvent(new Event('change')); return true; })()`);
  await pickDelay(1);
  check('unlock delay: the first time, a dialog explains it', !!await waitFor(ext, `document.getElementById('delay-dialog').open`));
  check('unlock delay: nothing changes before confirming', (await evaluate(ext, `${S}.then(s => s.unlockDelayMinutes)`)) === 0);
  await evaluate(ext, `document.getElementById('delay-confirm').click(); true`);
  check('unlock delay: confirmed, 1 minute', !!await waitFor(ext, `${S}.then(s => s.unlockDelayMinutes === 1 && s.unlockDelayWarned)`));
  await pickDelay(5);
  await sleep(500);
  check('unlock delay: no dialog the second time', await evaluate(ext, `!document.getElementById('delay-dialog').open`) && !!await waitFor(ext, `${S}.then(s => s.unlockDelayMinutes === 5)`));
  await pickDelay(1);
  await waitFor(ext, `${S}.then(s => s.unlockDelayMinutes === 1)`);
  await lockNow();
  await unlockWith('grace123');
  check('unlock delay: the password opens a waiting screen', /^Settings open in (1:00|0:5\d)$/.test(await waitFor(ext, `!document.getElementById('wait-screen').hidden && document.getElementById('wait-title').textContent`) || ''));
  await evaluate(ext, `document.getElementById('wait-cancel').click(); true`);
  check('unlock delay: Never mind goes back to the lock screen', !!await waitFor(ext, `!document.getElementById('lock-screen').hidden`));
  await unlockWith('grace123');
  await sleep(30000);
  check('unlock delay: still waiting after 30 s', await evaluate(ext, `!document.getElementById('wait-screen').hidden && document.getElementById('settings-screen').hidden`));
  check('unlock delay: settings open when the minute is up', !!await waitFor(ext, `!document.getElementById('settings-screen').hidden`, 40000));
  await pickDelay(0);
  await waitFor(ext, `${S}.then(s => s.unlockDelayMinutes === 0)`);

  // Lock Kairos in: status, and the policy file made for this computer.
  check('lock-in: a temporary add-on isn\'t locked in', /can’t be removed/.test(await evaluate(ext, `document.getElementById('lockin-status').textContent`) || ''));
  await evaluate(ext, `window.__dl = []; HTMLAnchorElement.prototype.click = function () {
    if (this.download) fetch(this.href).then(r => r.text()).then(t => window.__dl.push([this.download, t]));
  }; document.getElementById('lockin-open').click(); true`);
  await waitFor(ext, `document.getElementById('lockin-dialog').open`);
  check('lock-in: four browsers, all chosen', await evaluate(ext, `[...document.querySelectorAll('#lockin-browsers input')].map(i => i.value + i.checked).join() === 'chrometrue,edgetrue,bravetrue,firefoxtrue'`));
  check('lock-in: this computer\'s system is chosen', await evaluate(ext, `document.querySelector('input[name="lockin-os"]:checked')?.value === ${JSON.stringify({ linux: 'linux', darwin: 'mac', win32: 'windows' }[process.platform])}`));
  await evaluate(ext, `document.getElementById('lockin-download').click(); true`);
  check('lock-in: developer tools must be decided', /developer tools/.test(await waitFor(ext, `!document.getElementById('lockin-error').hidden && document.getElementById('lockin-error').textContent`) || '') && await evaluate(ext, `window.__dl.length === 0`));
  await evaluate(ext, `document.querySelector('input[name="lockin-devtools"][value="no"]').click();
    document.querySelector('input[name="lockin-os"][value="windows"]').click(); document.getElementById('lockin-download').click(); true`);
  const reg = JSON.parse(await waitFor(ext, `window.__dl.length === 1 && JSON.stringify(window.__dl[0])`) || 'null');
  check('lock-in: Windows gets a .reg with Kairos force-installed in every browser', reg?.[0] === 'kairos-lock-in.reg'
    && /Chrome\\ExtensionInstallForcelist\]\r\n"1"="jfgfnaajlfliffbgoonabobnpghkkknp;/.test(reg[1]) && reg[1].includes('ExtensionSettings\\kairos@rileyeldridge.com]'), reg?.[0]);
  check('lock-in: "Keep developer tools" leaves them out', !!reg && !reg[1].includes('DeveloperTools'));
  check('lock-in: Windows offers the undo file', await evaluate(ext, `!document.getElementById('lockin-undo').hidden`));
  await evaluate(ext, `document.querySelector('#lockin-browsers input[value="edge"]').click();
    document.querySelector('input[name="lockin-os"][value="mac"]').click(); document.getElementById('lockin-download').click(); true`);
  const profile = JSON.parse(await waitFor(ext, `window.__dl.length === 2 && JSON.stringify(window.__dl[1])`) || 'null');
  check('lock-in: macOS gets a profile without the browsers left out', profile?.[0] === 'kairos-lock-in.mobileconfig'
    && profile[1].includes('<string>com.google.Chrome</string>') && !profile[1].includes('com.microsoft.Edge'), profile?.[0]);
  check('lock-in: no undo file outside Windows', await evaluate(ext, `document.getElementById('lockin-undo').hidden`));
  await evaluate(ext, `document.getElementById('lockin-cancel').click(); true`);

  // Recovery code: create it, then use it from the lock screen.
  await evaluate(ext, `document.getElementById('recovery-create').click(); true`);
  const code = await waitFor(ext, `document.getElementById('code-dialog').open && document.getElementById('code-value').textContent`);
  check('recovery code: shown in groups of five', /^[A-Z2-9]{5}(-[A-Z2-9]{5}){4}$/.test(code || ''), code);
  check('recovery code: "Use this code" waits for the checkbox', await evaluate(ext, `document.getElementById('code-done').disabled`));
  await evaluate(ext, `(() => { const c = document.getElementById('code-saved'); c.checked = true; c.dispatchEvent(new Event('change')); document.getElementById('code-done').click(); return true; })()`);
  check('recovery code: stored only as a hash', !!await waitFor(ext, `${S}.then(s => (s.recoveryHash || '').startsWith('pbkdf2$') && !JSON.stringify(s).includes(${JSON.stringify(code)}))`));
  await lockNow();
  await evaluate(ext, `document.getElementById('forgot-btn').click(); true`);
  check("Can't get in?: offers the recovery code", !!await waitFor(ext, `document.getElementById('recover-dialog').open && !document.getElementById('recover-code-option').hidden`));
  await evaluate(ext, `document.getElementById('recover-use-code').click();
    document.getElementById('recover-code').value = ${JSON.stringify(' ' + (code || '').toLowerCase().replace(/-/g, ' '))};
    document.getElementById('recover-new').value = 'grace456'; document.getElementById('recover-confirm').value = 'grace456';
    document.getElementById('recover-code-form').requestSubmit(); true`);
  check('recovery code: sets a new password, typed loosely', /Password changed/.test(await waitFor(ext, `!document.getElementById('recover-dialog').open && document.getElementById('lock-error').textContent`) || ''));
  check('recovery code: works once', !!await waitFor(ext, `${S}.then(s => s.recoveryHash === null)`));
  await unlockWith('grace456');
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);
  await evaluate(ext, `document.getElementById('pw-current').value = 'grace456'; document.getElementById('pw-new').value = 'grace123'; document.getElementById('pw-confirm').value = 'grace123'; document.getElementById('password-form').requestSubmit(); true`);
  await sleep(1500);

  // The 24-hour reset.
  await lockNow();
  await evaluate(ext, `document.getElementById('forgot-btn').click(); true`);
  await waitFor(ext, `document.getElementById('recover-dialog').open`);
  check("Can't get in?: no recovery code option without a code", await evaluate(ext, `document.getElementById('recover-code-option').hidden`));
  await evaluate(ext, `document.getElementById('recover-start-reset').click(); true`);
  check('reset: the lock screen says a reset is waiting', /A reset was started/.test(await waitFor(ext, `!document.getElementById('lock-reset').hidden && document.getElementById('lock-reset-text').textContent`) || ''));
  check('reset: it can’t be finished yet', await evaluate(ext, `document.getElementById('lock-reset-finish').hidden`));
  check('reset: settings are untouched', await evaluate(ext, `${S}.then(s => !!s.passwordHash && s.enabled)`));
  check('reset: refused without the password before the wait is over', await evaluate(ext, `import('./store.js').then(m => m.commit({ type: 'reset' }, null)).then(() => false, () => true)`));
  await evaluate(ext, `browser.storage.local.set({ kairos_reset: { startedAt: Date.now() - 25 * 3600000 } })`);
  check('reset: after 24 hours it can be finished', !!await waitFor(ext, `!document.getElementById('lock-reset-finish').hidden`));
  await extPage('src/popup/popup.html');
  check('reset: the toolbar popup says so', /reset was started/.test(await waitFor(ext, `!document.getElementById('reset-pending').hidden && document.getElementById('reset-pending-text').textContent`) || ''));
  await extPage('src/settings/settings.html');
  await waitFor(ext, `!document.getElementById('lock-reset').hidden`);
  await evaluate(ext, `document.getElementById('lock-reset-cancel').click(); true`);
  check('reset: cancelled from the lock screen', !!await waitFor(ext, `document.getElementById('lock-reset').hidden && browser.storage.local.get('kairos_reset').then(r => !r.kairos_reset)`));
  await unlockWith('grace123');
  check('the original password works again', !!await waitFor(ext, `!document.getElementById('settings-screen').hidden`));

  // ── Approved ideas: ask why, only these channels, gradual limits, commitment ──
  await setS(`s.siteOverrides.twitch = { interventions: { askIntent: true } }`);
  await expectNav('https://www.twitch.tv/kairos_test_channel', /reason=pause&site=twitch/, 'ask why: a new visit stops at the pause page, even without a pause');
  check('ask why: the question is shown and Continue waits for an answer', !!await waitFor(web, `!document.getElementById('intent').hidden && document.getElementById('continue-btn').disabled`));
  await evaluate(web, `(() => { const i = document.getElementById('intent-input'); i.value = 'Watch the stream I planned'; i.dispatchEvent(new Event('input')); document.getElementById('continue-btn').click(); return true; })()`);
  let afterAsk = '';
  for (let i = 0; i < 50 && !/twitch\.tv\/kairos_test_channel/.test(afterAsk); i++) { await sleep(200); afterAsk = await urlOf(web); }
  check('ask why: Continue opens the site', /twitch\.tv\/kairos_test_channel/.test(afterAsk), afterAsk);
  check('ask why: the answer is kept for the visit, in session storage only', !!await waitFor(ext, `browser.storage.session.get('kairos_intents').then(r => r.kairos_intents?.twitch?.text === 'Watch the stream I planned')`)
    && await evaluate(ext, `browser.storage.local.get(null).then(r => !JSON.stringify(r).includes('stream I planned'))`));
  await setS(`delete s.siteOverrides.twitch`);

  await setS(`s.contentFilter.allowOnly = { youtube: ['bibleproject'] }`);
  await expectNav('https://www.youtube.com/@someoneelse', /reason=allowonly&site=youtube/, 'only these channels: another channel is blocked');
  check('only these channels: blocked page title', /Only your chosen channels on YouTube/.test(await waitFor(web, `document.getElementById('title').textContent`) || ''));
  await expectNav('https://www.youtube.com/@BibleProject', /youtube\.com\/@BibleProject/, 'only these channels: an allowed channel opens');
  await setS(`s.contentFilter.allowOnly = {}`);

  await extPage('src/settings/settings.html#youtube');
  if (await evaluate(ext, `!document.getElementById('lock-screen').hidden`)) await unlockWith('grace123');
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);
  await evaluate(ext, `import('./store.js').then(m => m.commit({ type: 'override', site: 'youtube', group: 'timeLimit', key: 'enabled', value: true })).then(() => import('./store.js')).then(m => m.commit({ type: 'gradual', site: 'youtube', step: 10, goal: 20, start: 60 }))`);
  await evaluate(ext, `location.reload()`).catch(() => {});
  await sleep(1500);
  const gradualText = await waitFor(ext, `[...document.querySelectorAll('#panel-youtube .muted.small.block')].map(e => e.textContent).find(t => t.startsWith('Today:'))`);
  check('gradual limit: the site page says what comes next', /^Today: 60 minutes\. 50 from .+, down 10 each week to 20\.$/.test(gradualText || ''), gradualText + ' / ' + await evaluate(ext, `${S}.then(s => JSON.stringify(s.siteOverrides.youtube))`));

  await evaluate(ext, `window.confirm = () => true; (() => { const d = document.getElementById('commit-date'); d.value = d.min; document.getElementById('commit-btn').click(); return true; })()`);
  check('commitment: kept until the chosen day', !!await waitFor(ext, `${S}.then(s => s.commitUntil > Date.now() + 3600000)`));
  check('commitment: loosening is refused, even unlocked', (await evaluate(ext, `import('./store.js').then(m => m.commit({ type: 'master', value: false }))`)) === false
    && await evaluate(ext, `${S}.then(s => s.enabled)`));
  check('commitment: more time is refused too', (await evaluate(ext, `import('./store.js').then(m => m.commit({ type: 'gradual', site: 'youtube', step: 0, start: 90 }))`)) === false);
  check('commitment: tightening still works', (await evaluate(ext, `import('./store.js').then(m => m.commit({ type: 'filterAdd', list: 'words', value: 'gossip' }))`)) === true);
  check('commitment: the page says so', /Kept until the end of/.test(await waitFor(ext, `document.getElementById('commit-status').textContent`) || ''));
  // Test cleanup only: no way to end a commitment early from the page.
  await setS(`s.commitUntil = null; delete s.siteOverrides.youtube; s.contentFilter.words = []`);

  // Wrong passwords: after five in a row, a wait.
  await lockNow();
  for (let i = 0; i < 5; i++) {
    await evaluate(ext, `document.getElementById('lock-password').value = 'wrong${'$'}{i}'; document.getElementById('lock-form').requestSubmit(); true`);
    await waitFor(ext, `!document.getElementById('lock-button').disabled && !document.getElementById('lock-error').hidden`);
    await sleep(300);
  }
  check('wrong passwords: the fifth starts a wait', /Too many wrong tries\. Try again in 0:(30|29|28)/.test(await evaluate(ext, `document.getElementById('lock-error').textContent`)));
  await evaluate(ext, `document.getElementById('lock-password').value = 'grace123'; document.getElementById('lock-form').requestSubmit(); true`);
  await sleep(1500);
  check('wrong passwords: even the right one waits', await evaluate(ext, `document.getElementById('settings-screen').hidden && /Too many/.test(document.getElementById('lock-error').textContent)`));
  await evaluate(ext, `browser.storage.local.remove('kairos_fails')`);
  await unlockWith('grace123');
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);

  // A site's "Reset today's time" button gives the time back.
  await setS(`s.siteOverrides.reddit = { timeLimit: { enabled: true, dailyMinutes: 15, lockBehavior: 'hard' } }`);
  await useUp('reddit', 16 * 60);
  await extPage('src/settings/settings.html#reddit');
  const resetBtn = `[...document.querySelectorAll('#panel-reddit button')].find(b => b.textContent === "Reset today's time")`;
  check('reset today’s time: the button is there', !!await waitFor(ext, `!!${resetBtn}`));
  await evaluate(ext, `${resetBtn}.click(); true`);
  check('reset today’s time: the time is back', !!await waitFor(ext, `browser.storage.local.get('kairos_time').then(r => (r.kairos_time?.sites?.reddit?.seconds || 0) === 0)`));
  await setS(`delete s.siteOverrides.reddit`);

  // "Erase everything" during a commitment: refused, and the page stays where it is.
  await setS(`s.commitUntil = Date.now() + 86400000`);
  await extPage('src/settings/settings.html#general');
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);
  await evaluate(ext, `import('./lock.js').then(m => m.resetEverything()); true`);
  await sleep(1000);
  check('erase everything: refused during a commitment, no setup screen', await evaluate(ext, `document.getElementById('setup-screen').hidden && !document.getElementById('settings-screen').hidden`)
    && await evaluate(ext, `${S}.then(s => !!s.passwordHash && s.onboardingComplete)`));
  await setS(`s.commitUntil = null`);

  // Phone width (Firefox for Android): no page scrolls sideways. Each page is
  // loaded in a 390 px iframe (BiDi can't resize privileged pages; media
  // queries follow the iframe's width).
  await extPage('src/debug/debug.html');
  for (const [page, scrollTo] of [['settings/settings.html#general'], ['settings/settings.html#schedule', '#schedule-grid'], ['settings/settings.html#insights', '.hour-grid'], ['settings/settings.html#youtube'], ['popup/popup.html'], ['pages/blocked.html?reason=time&site=youtube']]) {
    await evaluate(ext, `new Promise(res => {
      document.body.replaceChildren();
      document.body.style.cssText = 'margin:0;padding:0;max-width:none;background:#333';
      const f = document.createElement('iframe');
      f.style.cssText = 'width:390px;height:844px;border:0;display:block';
      f.onload = () => setTimeout(() => { if (${JSON.stringify(page)}.startsWith('popup')) f.contentDocument.documentElement.classList.add('mobile'); const t = ${JSON.stringify(scrollTo || '')} && f.contentDocument.querySelector(${JSON.stringify(scrollTo || 'x')}); if (t) t.scrollIntoView({ block: 'center' }); window.scrollTo(0, 0); setTimeout(res, 200, true); }, 900);
      f.src = ${JSON.stringify(BASE + 'src/')} + ${JSON.stringify(page)};
      document.body.append(f);
    })`);
    const over = await evaluate(ext, `(() => { const w = document.querySelector('iframe').contentWindow, d = w.document;
      const culprits = [...d.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > w.innerWidth + 1 && !e.closest('[hidden], dialog:not([open]), details:not([open]), .grid-scroll')).slice(0, 4).map(e => e.tagName.toLowerCase() + '.' + [...e.classList].join('.') + (e.id ? '#' + e.id : ''));
      return JSON.stringify([d.documentElement.scrollWidth, w.innerWidth, culprits]); })()`);
    const [sw, iw, culprits] = JSON.parse(over);
    check(`phone width: ${page} fits without scrolling sideways`, sw <= iw, `${sw}px wide in ${iw}px: ${culprits.join(', ')}`);
    await evaluate(ext, `window.scrollTo(0, 0); true`);
    const r = process.env.E2E_SHOTS && await send('browsingContext.captureScreenshot', { context: ext, clip: { type: 'box', x: 0, y: 0, width: 390, height: 844 } }).catch(() => null);
    if (r) fs.writeFileSync(path.join(process.env.E2E_SHOTS, 'phone-' + page.replace(/^\w+\//, '').replace(/\W+/g, '-') + '.png'), Buffer.from(r.data, 'base64'));
  }

  // Optional: live selector report
  for (const url of live) {
    await send('browsingContext.navigate', { context: web, url, wait: 'complete' }).catch(() => {});
    await sleep(7000);
    const state = await evaluate(web, `JSON.stringify({ page: document.documentElement.getAttribute('data-kairos-page'), textHidden: document.querySelectorAll('[data-kairos-hidden]').length })`).catch(e => e.message);
    // Each "Feed hidden" notice: does its element exist, and can the text be seen?
    // E2E_LIVE_PREP: a script to run on the page first (e.g. switch the site to dark mode).
    if (process.env.E2E_LIVE_PREP) { await evaluate(web, process.env.E2E_LIVE_PREP).catch(() => {}); await sleep(1000); }
    // The page can't read our stylesheet object (it's the extension's), so parse the text.
    const notices = await evaluate(web, `JSON.stringify([...(document.getElementById('kairos-hide')?.textContent || '').matchAll(/([^{}]+)\\{[^}]*Feed hidden/g)]
      .map(m => ({ selectorText: m[1].trim() }))
      .map(r => {
        const [, base, pseudo] = r.selectorText.match(/^(.*?)(::?(?:before|after))$/) || [];
        const el = base && document.querySelector(base);
        if (!el) return { rule: r.selectorText, element: false };
        const cs = getComputedStyle(el, pseudo);
        const box = el.getBoundingClientRect();
        let bg = el, c;
        while (bg && ((c = getComputedStyle(bg).backgroundColor) === 'rgba(0, 0, 0, 0)' || c === 'transparent')) bg = bg.parentElement;
        return { rule: r.selectorText, element: true, content: cs.content, display: cs.display, color: cs.color, background: c || 'none', elDisplay: getComputedStyle(el).display, box: [Math.round(box.width), Math.round(box.height)] };
      }))`).catch(e => e.message);
    if (process.env.E2E_SHOTS) {
      const r = await send('browsingContext.captureScreenshot', { context: web }).catch(() => null);
      if (r) fs.writeFileSync(path.join(process.env.E2E_SHOTS, 'live-' + url.replace(/\W+/g, '-').slice(0, 60) + '.png'), Buffer.from(r.data, 'base64'));
    }
    await extPage('src/debug/debug.html');
    await evaluate(ext, `document.getElementById('enabled-only').checked = false; document.getElementById('check-btn').click()`);
    await sleep(2500);
    const report = await evaluate(ext, `document.getElementById('selector-results').innerText`);
    console.log(`\n── ${url}  ${state}`);
    console.log(`  notices: ${notices}`);
    // E2E_LIVE_PROBE: an expression whose value is printed, for looking around a page.
    if (process.env.E2E_LIVE_PROBE) console.log('  probe: ' + await evaluate(web, process.env.E2E_LIVE_PROBE).catch(e => e.message));
    for (const line of report.split('\n')) if (/\t[1-9]\d*$|\tinvalid$|·/.test(line)) console.log('  ' + line);
  }

  // Last, because it erases everything: a reset finished from the lock screen
  // after its 24-hour wait takes the usage data and the reset request with it.
  await extPage('src/settings/settings.html#general');
  if (await evaluate(ext, `!document.getElementById('lock-screen').hidden`)) await unlockWith('grace123');
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);
  await useUp('reddit', 60);
  await lockNow();
  await evaluate(ext, `browser.storage.local.set({ kairos_reset: { startedAt: Date.now() - 25 * 3600000 } })`);
  await waitFor(ext, `!document.getElementById('lock-reset-finish').hidden`);
  await evaluate(ext, `window.confirm = () => true; document.getElementById('lock-reset-finish').click(); true`);
  check('reset finished: the setup screen', !!await waitFor(ext, `!document.getElementById('setup-screen').hidden`));
  check('reset finished: settings, usage time and the reset request are gone', !!await waitFor(ext,
    `browser.storage.local.get(null).then(r => !r.kairos_settings?.passwordHash && !r.kairos_time && !r.kairos_reset)`));

  if (pageErrors.length) console.log('\nErrors logged by extension pages:\n' + pageErrors.join('\n'));
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  await cleanup();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('e2e error:', e.message);
  cleanup().then(() => process.exit(1));
});
