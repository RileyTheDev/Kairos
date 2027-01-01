#!/usr/bin/env node
/**
 * Kairos Locker against a real computer: lock Kairos in, read the policies from
 * the real browsers, undo, and compare the computer with how it was.
 *
 *   KAIROS_SYSTEM_TEST=1 LOCKER=/path/to/kairos-locker node tests/system.js
 *
 * It CHANGES THIS COMPUTER's browser policies, so it's for a throwaway machine:
 * a container, a virtual machine or a CI runner. Needs administrator rights.
 * CHROME and FIREFOX name the browsers to read; one left out is skipped.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

if (process.env.KAIROS_SYSTEM_TEST !== '1') {
  console.error("This changes the computer's browser policies. On a throwaway machine, set KAIROS_SYSTEM_TEST=1.");
  process.exit(2);
}

const WINDOWS = process.platform === 'win32';
const LOCKER = process.env.LOCKER;
const KAIROS = 'jfgfnaajlfliffbgoonabobnpghkkknp';
const FIREFOX_KAIROS = 'kairos@rileyeldridge.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ' — ' + detail : ''}`);
};
const locker = (...args) => execFileSync(LOCKER, args, { encoding: 'utf8' });

// ── The computer's policies ────────────────────────────────

const FOLDERS = ['/etc/opt/chrome', '/etc/opt/edge', '/etc/brave', '/etc/chromium', '/etc/chromium-browser', '/etc/firefox'];

function snapshot() {
  if (WINDOWS) {
    const file = path.join(os.tmpdir(), `kairos-policies-${process.pid}.reg`);
    execFileSync('reg', ['export', 'HKLM\\SOFTWARE\\Policies', file, '/y'], { stdio: 'ignore' });
    const text = fs.readFileSync(file, 'utf16le');
    fs.unlinkSync(file);
    return text;
  }
  const lines = [];
  const walk = (p) => {
    const st = fs.lstatSync(p, { throwIfNoEntry: false });
    if (!st) return;
    // Files only: undo may leave an empty policy folder, which means nothing.
    if (st.isFile()) lines.push(`${p} ${st.mode.toString(8)} ${st.uid} ${fs.readFileSync(p, 'utf8')}`);
    if (st.isDirectory()) for (const f of fs.readdirSync(p).sort()) walk(path.join(p, f));
  };
  FOLDERS.forEach(walk);
  return lines.join('\n');
}

/** Policies that were there first, which must survive both steps. */
function plant() {
  if (WINDOWS) {
    const add = (key, name, value) => execFileSync('reg', ['add', `HKLM\\SOFTWARE\\Policies\\${key}`, '/v', name, '/d', value, '/f'], { stdio: 'ignore' });
    add('Google\\Chrome', 'HomepageLocation', 'https://example.com/');
    add('Mozilla\\Firefox\\Homepage', 'URL', 'https://example.com/');
    return;
  }
  fs.mkdirSync('/etc/opt/chrome/policies/managed', { recursive: true });
  fs.writeFileSync('/etc/opt/chrome/policies/managed/other.json', '{"HomepageLocation":"https://example.com/"}');
  fs.mkdirSync('/etc/firefox/policies', { recursive: true });
  fs.writeFileSync('/etc/firefox/policies/policies.json', '{"policies":{"Homepage":{"URL":"https://example.com/"}}}');
}

// ── Reading a browser's own policy page ────────────────────

/** All text on a page, shadow roots included. */
const TEXT = `(() => { const t = n => n.nodeType === 3 ? n.data + ' ' : (n.shadowRoot ? t(n.shadowRoot) : '') + [...n.childNodes].map(t).join(''); return t(document.body); })()`;

async function socket(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('no connection')); });
  const pending = new Map();
  let nextId = 1;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new Error(JSON.stringify(m)));
    else p.resolve(m.result);
  };
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function retry(fn, wanted = Boolean, tries = 80) {
  let last;
  for (let i = 0; i < tries; i++, await sleep(250)) {
    try { last = await fn(); if (wanted(last)) return last; } catch (e) { last = String(e); }
  }
  return last;
}

async function withBrowser(command, args, env, read) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kairos-system-'));
  // Under sudo these can still point at the regular user's folders, and Firefox
  // won't run as root in those.
  const home = !WINDOWS && process.getuid() === 0
    ? { HOME: profile, XDG_CONFIG_HOME: undefined, XDG_CACHE_HOME: undefined, XDG_DATA_HOME: undefined, XDG_RUNTIME_DIR: undefined, XAUTHORITY: undefined }
    : {};
  const child = spawn(command, args(profile), { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...home, ...env } });
  let said = '';
  child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
  const exited = new Promise(r => child.once('exit', r));
  try {
    return await read();
  } catch (e) {
    e.stack += `\n--- ${command} (exit code ${child.exitCode}) said:\n${said}`;
    throw e;
  } finally {
    child.kill();
    await Promise.race([exited, sleep(5000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* still held on Windows */ }
  }
}

const chromePolicies = (wanted) => {
  const port = 9800 + Math.floor(Math.random() * 500);
  const args = profile => ['--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run',
    ...(!WINDOWS && process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'];
  return withBrowser(process.env.CHROME, args, {}, async () => {
    const info = await retry(async () => (await fetch(`http://127.0.0.1:${port}/json/version`)).json(), v => v && v.webSocketDebuggerUrl);
    const send = await socket(info.webSocketDebuggerUrl);
    const { targetId } = await send('Target.createTarget', { url: 'chrome://policy' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    return retry(async () => (await send('Runtime.evaluate', { expression: TEXT, returnByValue: true }, sessionId)).result.value, t => t && t.includes(wanted), 40);
  });
};

const firefoxPolicies = (wanted) => {
  const port = 9300 + Math.floor(Math.random() * 500);
  const args = profile => ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', String(port), '--remote-allow-system-access', 'about:blank'];
  return withBrowser(process.env.FIREFOX, args, { MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }, async () => {
    const send = await retry(() => socket(`ws://127.0.0.1:${port}/session`), f => typeof f === 'function');
    if (typeof send !== 'function') throw new Error(`Firefox didn't answer: ${send}`);
    await send('session.new', { capabilities: {} });
    const { context } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.navigate', { context, url: 'about:policies', wait: 'complete' });
    return retry(async () => (await send('script.evaluate', { expression: TEXT, target: { context }, awaitPromise: false })).result.value, t => t && t.includes(wanted), 40);
  });
};

// ── Test ───────────────────────────────────────────────────

(async () => {
  plant();
  const before = snapshot();
  const all = ['--browsers', 'chrome,edge,brave,firefox', '--devtools', 'allow'];
  const file = path.join(os.tmpdir(), `kairos-settings-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ kairosSettings: 1, enabled: true, note: 'x'.repeat(40000) }));
  locker('apply', ...all, '--password-hash', `pbkdf2$600000$${'a'.repeat(32)}$${'b'.repeat(64)}`, '--settings', file);
  fs.unlinkSync(file);
  // Changing something else keeps the settings copy.
  locker('apply', ...all);
  try {
    check('the settings copy stays when something else changes', snapshot().split('xxxxx').length > 8000);
    const { locked } = JSON.parse(locker('status', '--json'));
    check('the copy is the least allowed by default, and stays so', locked.selection.settings_locked === true);
    check('status: every browser locked', locked && locked.browsers.length === 4 && locked.browsers.every(b => !b.changed.length), JSON.stringify(locked));
    if (locked.selection.guard) check('the guard is running', locked.guardRunning === true);
    check('the policies changed', snapshot() !== before);

    if (process.env.CHROME) {
      const page = await chromePolicies('ExtensionSettings');
      for (const word of ['ExtensionSettings', KAIROS, 'IncognitoModeAvailability', 'BrowserGuestModeEnabled', 'HomepageLocation']) {
        check(`chrome://policy has ${word}`, page.includes(word), page.slice(0, 600));
      }
    }
    if (process.env.FIREFOX) {
      const page = await firefoxPolicies('ExtensionSettings');
      for (const word of ['ExtensionSettings', FIREFOX_KAIROS, 'DisablePrivateBrowsing', 'Homepage']) {
        check(`about:policies has ${word}`, page.includes(word), page.slice(0, 600));
      }
    }
  } finally {
    locker('remove');
  }
  check('status: not locked after undo', JSON.parse(locker('status', '--json')).locked === null);
  const after = snapshot();
  check('undo put the computer back exactly', after === before, `\n--- before\n${before}\n--- after\n${after}`);
})().catch((e) => { check('ran to the end', false, e.stack); }).finally(() => {
  const failed = results.filter(ok => !ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
