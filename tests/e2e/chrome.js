#!/usr/bin/env node
/**
 * End-to-end smoke test of the Chrome / Edge build in a real (headless)
 * Chrome for Testing, over the Chrome DevTools Protocol. No dependencies.
 *
 *   npm run build -- --target chrome                 # builds dist/chrome
 *   CHROME=/path/to/chrome-for-testing npm run e2e:chrome
 *
 * Branded Chrome (137+) ignores --load-extension; Chrome for Testing honors it:
 *   npx @puppeteer/browsers install chrome@stable
 * Uses a throwaway profile in the system temp folder.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '../..');
const EXT = path.join(ROOT, 'dist/chrome');
const PORT = 9800 + Math.floor(Math.random() * 500);
const chromeBin = process.env.CHROME;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ' — ' + detail : ''}`);
};

if (!chromeBin) {
  console.error('Set CHROME to a Chrome for Testing binary (npx @puppeteer/browsers install chrome@stable).');
  process.exit(2);
}
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error('Build first: npm run build -- --target chrome');
  process.exit(2);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kairos-e2e-chrome-'));
const chrome = spawn(chromeBin, [
  '--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,1000', 'about:blank',
], { stdio: 'ignore' });

// ── CDP ────────────────────────────────────────────────────

let ws;
let nextId = 1;
const pending = new Map();

function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}

async function connect() {
  let url;
  for (let i = 0; i < 80 && !url; i++) {
    try { url = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(250); }
  }
  ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`));
      else p.resolve(m.result);
    }
  };
}

const targets = async () => (await send('Target.getTargets')).targetInfos;

/** A page target we can drive: { targetId, sessionId }. */
async function openPage(url) {
  const { targetId } = await send('Target.createTarget', { url });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  return { targetId, sessionId };
}

async function evaluate(page, expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, page.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
  return r.result.value;
}

async function waitFor(page, expression, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await evaluate(page, expression); if (last) return last; } catch { /* page navigating */ }
    await sleep(150);
  }
  return last;
}

async function urlOf(page) {
  return (await send('Target.getTargetInfo', { targetId: page.targetId })).targetInfo.url;
}

async function navigate(page, url) {
  await send('Page.navigate', { url }, page.sessionId).catch(() => {});
}

async function expectUrl(page, re, ms = 10000) {
  let now = '';
  for (let end = Date.now() + ms; Date.now() < end && !re.test(now); await sleep(150)) now = await urlOf(page);
  return now;
}

// ── Test ───────────────────────────────────────────────────

async function main() {
  await connect();

  // The extension's service worker starts, and settings open on install.
  let sw;
  for (let i = 0; i < 40 && !sw; i++) {
    sw = (await targets()).find(t => t.type === 'service_worker' && /^chrome-extension:\/\/[a-p]{32}\/sw\.js$/.test(t.url));
    if (!sw) await sleep(250);
  }
  check('extension loads (service worker running)', !!sw, JSON.stringify((await targets()).map(t => t.url)));
  if (!sw) return;
  const BASE = sw.url.replace(/sw\.js$/, '');

  let settingsTab;
  for (let i = 0; i < 40 && !settingsTab; i++) {
    settingsTab = (await targets()).find(t => t.type === 'page' && t.url.startsWith(BASE + 'src/settings/settings.html'));
    if (!settingsTab) await sleep(250);
  }
  check('settings open on install', !!settingsTab);
  const ext = await openPage(BASE + 'src/settings/settings.html');
  const getS = `chrome.storage.local.get('kairos_settings').then(r => r.kairos_settings)`;
  const setS = body => evaluate(ext, `chrome.storage.local.get('kairos_settings').then(r => { const s = r.kairos_settings; ${body}; return chrome.storage.local.set({ kairos_settings: s }); })`);

  // First run: password, introduction.
  check('first run asks for a password', await waitFor(ext, `!document.getElementById('setup-screen').hidden`));
  await evaluate(ext, `(() => {
    document.getElementById('setup-password').value = 'grace123';
    document.getElementById('setup-confirm').value = 'grace123';
    document.getElementById('setup-form').requestSubmit(); return true; })()`);
  check('introduction opens', await waitFor(ext, `document.getElementById('tour-dialog').open`));
  check('introduction opens without a focus ring on its buttons', await evaluate(ext, `document.activeElement.id === 'tour-dialog' && !document.querySelector('#tour-dialog button:focus-visible')`));
  await evaluate(ext, `(() => { const n = document.getElementById('tour-next'); n.click(); n.click(); document.getElementById('tour-analytics').checked = true; n.click(); n.click(); return true; })()`);
  const s = await waitFor(ext, `${getS}.then(s => s.tourComplete && s)`);
  check('protection on, password hashed', !!s && s.enabled && /^pbkdf2\$/.test(s.passwordHash));

  await evaluate(ext, `document.getElementById('tab-general').focus(); true`);
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 }, ext.sessionId);
  }
  check('keyboard selects and focuses Content filtering', await evaluate(ext, `document.activeElement.id === 'tab-filter' && !document.getElementById('panel-filter').hidden`));

  for (const id of ['general', 'filter', 'schedule', 'insights', 'youtube', 'custom-sites']) {
    await evaluate(ext, `document.getElementById('tab-${id}').click(); true`);
    check(`settings: ${id} panel renders`, await waitFor(ext, `(() => { const p = document.getElementById('panel-${id}'); return !!p && !p.hidden && p.children.length > 0; })()`));
  }

  // A settings change through the change pipeline, and the background's answer to a message.
  await evaluate(ext, `document.getElementById('tab-youtube').click(); true`);
  const usage = await waitFor(ext, `(() => { const p = [...document.querySelectorAll('#panel-youtube .usage p')][0]; return p && /^Today:/.test(p.textContent) && p.textContent; })()`);
  check('settings get answers from the background (getStatus)', !!usage, usage);

  // Flipping a switch must not scroll the page back to the top. Chrome and Edge
  // return stored settings with their keys sorted, which made the settings page
  // mistake its own save for an outside change and re-render at the top.
  const click = async (expr) => {
    const p = await evaluate(ext, `(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 }, ext.sessionId);
    }
  };
  await evaluate(ext, `document.getElementById('tab-linkedin').click(); true`);
  await sleep(300);
  await evaluate(ext, 'window.scrollTo(0, 900); true');
  const linkedinY = [];
  for (let n = 0; n < 3; n++) {
    await click(`[...document.querySelectorAll('#panel-linkedin label.switch')].filter(n => { const r = n.getBoundingClientRect(); return r.top > 60 && r.bottom < innerHeight - 60; })[${n}]`);
    await sleep(800);
    linkedinY.push(await evaluate(ext, 'window.scrollY'));
  }
  check('settings: LinkedIn keeps its scroll position over three switches', linkedinY.every(y => y === 900), linkedinY.join(', '));

  // A switch near the middle of a long panel: the YouTube panel's, then General's weekly summary.
  for (const [id, pick] of [['youtube', `[...document.querySelectorAll('#panel-youtube label.switch')][12]`], ['general', `document.getElementById('weekly-report').closest('label')`]]) {
    await evaluate(ext, `document.getElementById('tab-${id}').click(); true`);
    await sleep(300);
    const at = await evaluate(ext, `(() => {
      const sw = ${pick};
      sw.scrollIntoView({ block: 'center' });
      return { scrollY: window.scrollY }; })()`);
    await click(pick);
    await sleep(1500);
    const after = await evaluate(ext, 'window.scrollY');
    check(`settings: ${id} keeps its scroll position after a switch`, at.scrollY > 0 && Math.abs(after - at.scrollY) < 5, `${at.scrollY} → ${after}`);
  }

  // Navigation rules (redirects happen before any request).
  const web = await openPage('about:blank');
  const nav = async (url, re, name) => { await navigate(web, url); const now = await expectUrl(web, re); check(name, re.test(now), now); };
  await nav('https://www.tiktok.com/', /blocked\.html\?reason=foryou&site=tiktok/, 'TikTok For You is blocked');
  await nav('https://www.youtube.com/shorts/abc123', /youtube\.com\/watch\?v=abc123/, 'YouTube Shorts open in the normal player by Default');
  await nav('https://www.instagram.com/reel/Cabc123/', /instagram\.com\/p\/Cabc123\//, 'Instagram reel opens as a post');
  await nav('https://www.reddit.com/r/popular/', /reason=popular&site=reddit/, 'Reddit r/popular is blocked');
  check('blocked page renders', /blocked/i.test(await waitFor(web, `document.getElementById('title') && document.getElementById('title').textContent`) || ''));
  const listed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/blocklist/explicit-rules.json'), 'utf8'))[0].condition.requestDomains[0];
  await nav(`https://${listed}/`, /blocked\.html\?reason=explicit/, 'Block Explicit Content: a listed site shows the blocked page');
  await nav('https://www.google.com/search?q=kairos', /google\.com\/search\?q=kairos&safe=active/, 'safe search: Google gets safe=active');

  // "Go back" without loadReplace (Firefox-only): the blocked page steps back over the blocked site.
  await nav(BASE + 'src/debug/debug.html', /debug\.html$/, 'a page to go back to');
  await nav('https://www.tiktok.com/', /reason=foryou&site=tiktok/, 'TikTok blocked again');
  await waitFor(web, `!!document.getElementById('back-btn')`);
  await evaluate(web, `document.getElementById('back-btn').click(); true`);
  const back = await expectUrl(web, /debug\.html$/);
  await sleep(3500); // and stays there once the 3 s of "keep going back" are over
  const settled = await urlOf(web);
  check('Go back returns to the page before the blocked site, and stays', /debug\.html$/.test(back) && settled === back, `${back} → ${settled}`);

  // Hiding on a live page (content scripts).
  await nav('https://www.youtube.com/results?search_query=chrome', /youtube\.com\/results/, 'YouTube search opens');
  const style = await waitFor(web, `(() => { const s = document.getElementById('kairos-hide'); return s && s.textContent.length; })()`, 15000);
  check('content scripts hide things on the live page', style > 100, style);

  // Use a stable target so the picker check also works on signed-out layouts.
  if (!await waitFor(web, '!!document.body', 30000)) throw new Error('YouTube document did not finish loading');
  await evaluate(web, `(() => {
    const target = document.createElement('button');
    target.id = 'kairos-edge-picker-target';
    target.textContent = 'Picker test';
    target.style.cssText = 'position:fixed;top:100px;left:40px;z-index:2147483645';
    document.body.append(target);
    return true;
  })()`);
  await evaluate(ext, `browser.tabs.query({url:'*://www.youtube.com/*'}).then(([tab]) =>
    browser.scripting.executeScript({ target: {tabId: tab.id}, files: ['/src/content/picker.js'] })).then(() => true)`);
  const point = await evaluate(web, `(() => { const r = document.getElementById('kairos-edge-picker-target').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 }, web.sessionId);
  }
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, web.sessionId);
  }
  check('the picker saves and hides the selected element', !!await waitFor(web,
    `getComputedStyle(document.getElementById('kairos-edge-picker-target')).display === 'none'`));

  // Pause before opening: messages from the page to the background and back (grantPass).
  await setS(`s.siteOverrides.pinterest = { interventions: { entryPauseSeconds: 5 } }`);
  await nav('https://www.pinterest.com/search/pins/?q=pause', /reason=pause&site=pinterest/, 'pause before opening: a new visit pauses first');
  const ready = await waitFor(web, `(() => { const b = document.getElementById('continue-btn'); return b && !b.disabled && b.textContent; })()`, 9000);
  check('pause page: Continue after the countdown', ready === 'Continue to Pinterest', ready);
  await evaluate(web, `document.getElementById('continue-btn').click(); true`);
  const after = await expectUrl(web, /pinterest\.com\/search/);
  check('pause page: Continue opens the site', /pinterest\.com\/search\/pins\/\?q=pause/.test(after), after);

  await evaluate(ext, `location.reload(); true`);
  await waitFor(ext, `!document.getElementById('settings-screen').hidden`);
  await evaluate(ext, `(() => { document.getElementById('tab-youtube').click();
    const row = [...document.querySelectorAll('#panel-youtube .toggle-row')].find(r => /^Comments/.test(r.querySelector('label').textContent));
    const input = row.querySelector('input[type=checkbox]'); input.checked = true; input.dispatchEvent(new Event('change')); return true; })()`);
  check('unlocked edits apply immediately', !!await waitFor(ext, `${getS}.then(s => s.siteOverrides.youtube?.toggles.hideComments === true)`));

  // Exercise the phone grid with browser-generated touch events.
  await send('Page.bringToFront', {}, ext.sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, ext.sessionId);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true }, ext.sessionId);
  const cells = await evaluate(ext, `(() => {
    document.getElementById('tab-schedule').click();
    const row = [...document.querySelectorAll('.cell[data-day="1"]')].slice(3, 6);
    row[0].scrollIntoView({block:'center', inline:'nearest'});
    return row.map(c => { const r = c.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2}; });
  })()`);
  const touch = (type, point) => send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] }, ext.sessionId);
  const storedSlots = `${getS}.then(s => s.schedules[0].slots[1].slice(3, 6))`;
  const before = await evaluate(ext, storedSlots);
  await touch('touchStart', cells[0]);
  await touch('touchCancel');
  check('phone grid discards a cancelled touch', await evaluate(ext, storedSlots) === before &&
    await evaluate(ext, `document.querySelector('.cell[data-day="1"][data-slot="3"]').classList.contains('blocked')`) === (before[0] === '1'));
  await touch('touchStart', cells[0]);
  for (const cell of cells.slice(1)) await touch('touchMove', cell);
  await touch('touchEnd');
  const expected = (before[0] === '1' ? '0' : '1').repeat(3);
  check('phone grid saves a drag across three half-hour cells',
    !!await waitFor(ext, `${storedSlots}.then(slots => slots === ${JSON.stringify(expected)})`));

  // Popup and debug report.
  const popup = await openPage(BASE + 'src/popup/popup.html');
  check('popup renders', (await waitFor(popup, `document.getElementById('status-badge').textContent === 'On' && 'On'`)) === 'On');
  const debug = await openPage(BASE + 'src/debug/debug.html');
  check('debug report renders', await waitFor(debug, `document.getElementById('effective').textContent.length > 100`));
  await send('Target.closeTarget', { targetId: ext.targetId });
  const reopened = await openPage(BASE + 'src/settings/settings.html');
  check('reopening settings immediately requires the password', !!await waitFor(reopened,
    `!document.getElementById('lock-screen').hidden && document.getElementById('settings-screen').hidden`));
}

main()
  .catch((e) => { console.error('e2e error:', e.message); results.push(false); })
  .finally(() => {
    const failed = results.filter(r => !r).length;
    console.log(`\n${results.length - failed} passed, ${failed} failed`);
    try { ws && ws.close(); } catch { /* ignore */ }
    chrome.kill();
    setTimeout(() => { fs.rmSync(profile, { recursive: true, force: true }); process.exit(failed ? 1 : 0); }, 500);
  });
