/**
 * The General panel: protection, default lock, words, Insights options,
 * security, import/export and reset — plus the notice bar and About.
 */

import { $, el, download, pickJson, toast, setSelect, keepDrafts } from './dom.js';
import { state, passwordManaged, commit, readReset, cancelReset } from './store.js';
import { renderAll } from './main.js';
import { renderWords } from './words.js';
import { renderBudget } from './budget.js';
import { listEditor } from './filter.js';
import { resetEverything } from './lock.js';
import { startTour } from './tour.js';
import { renderLockinStatus } from './lockin-dialog.js';

const U = globalThis.Kairos;
const C = globalThis.KairosCrypto;
const { STORAGE_KEYS } = U;

export async function renderNotice() {
  const { settings } = state;
  const reset = U.resetStatus(await readReset(), settings, Date.now());
  const n = $('notice');
  n.textContent = '';
  if (reset.state !== 'none') {
    // Started from the lock screen, perhaps by someone else: say so first.
    n.append(el('span', { text: `A reset was started from the lock screen. ${reset.state === 'ready' ? 'Its 24-hour wait is over: anyone can now erase Kairos from there.' : `Kairos can be erased from the lock screen after ${new Date(reset.readyAt).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.`}` }));
    n.append(el('button', {
      class: 'link-btn', text: 'Cancel the reset',
      onclick: async () => { await cancelReset(); renderNotice(); },
    }));
    n.hidden = false;
  } else if (settings.showMigrationNotice) {
    n.append(el('span', { text: 'Settings were upgraded to presets. Earlier switch choices were kept as changes on top of Default.' }));
    n.append(el('button', {
      class: 'link-btn', text: 'Got it',
      onclick: async () => { await commit({ type: 'set', values: { showMigrationNotice: false } }, null); renderNotice(); },
    }));
    n.hidden = false;
  } else if (!settings.enabled) {
    n.append(el('span', { text: 'Protection is off — no site is being filtered.' }));
    n.append(el('button', {
      class: 'link-btn', text: 'Turn on',
      onclick: async () => { await commit({ type: 'master', value: true }, 'Protection on'); renderAll(); },
    }));
    n.hidden = false;
  } else {
    n.hidden = true;
  }
}

export function renderGeneral() {
  const { settings } = state;
  $('master-enabled').checked = settings.enabled;
  $('default-lock').value = settings.defaultLockBehavior || 'preset';

  const custom = U.getProfiles(settings).filter(p => settings.websitePresets[p.id] || settings.siteOverrides[p.id]);
  $('override-sites').hidden = !custom.length;
  $('override-sites-text').textContent = custom.length
    ? `${custom.map(p => p.name).join(', ')} ${custom.length === 1 ? 'has' : 'have'} ${custom.length === 1 ? 'its' : 'their'} own preset or changes.`
    : '';

  setSelect($('session-timeout'), settings.sessionTimeout, `${settings.sessionTimeout} minutes`);
  setSelect($('unlock-delay'), settings.unlockDelayMinutes, `${settings.unlockDelayMinutes} minutes`);
  renderCommitment();
  $('recovery-status').textContent = settings.recoveryHash
    ? 'Set. It can choose a new password once, from the lock screen.'
    : 'Optional: a code that can set a new password if you forget it.';
  $('recovery-create').textContent = settings.recoveryHash ? 'Make a new code' : 'Create a recovery code';
  $('recovery-remove').hidden = !settings.recoveryHash;
  const managed = passwordManaged();
  $('password-managed').hidden = !managed;
  $('settings-managed').hidden = !managed || !settings.managedCopy;
  $('settings-managed').textContent = U.settingsLocked(state.managed)
    ? 'Kairos Locker keeps a copy of these settings. Here you can make Kairos stricter than that copy, but not looser.'
    : 'Kairos Locker keeps a copy of these settings, used if Kairos’s data is erased. Changes you make here aren’t added to it.';
  $('recovery-row').hidden = managed;
  $('password-form').hidden = managed;
  $('reset-note').textContent = `Erase all settings, presets and usage data${managed && settings.managedCopy ? '. The password stays, and settings go back to Kairos Locker’s copy.' : managed ? '. The password stays.' : ' and your password.'}`;
  renderLockinStatus();

  renderWords();
  renderBudget();

  $('analytics-enabled').checked = settings.analytics.enabled;
  $('analytics-options').hidden = !settings.analytics.enabled;
  $('weekly-report').checked = settings.analytics.weeklyReport;
  $('weekly-goal').value = String(settings.analytics.weeklyGoalMinutes || 0);
  $('track-websites').value = settings.analytics.websites;
  renderTrackList();
}

/** The websites to record time on, while only chosen ones are. */
function renderTrackList() {
  const box = $('track-list');
  const { websites, websiteList: values } = state.settings.analytics;
  const restore = keepDrafts(box);
  box.textContent = '';
  if (websites !== 'listed') return;
  box.append(listEditor({
    list: 'websiteList', values, placeholder: 'example.com', label: 'Website to record time on',
    empty: 'None yet, so nothing is recorded. Add a website; its subdomains count too.',
    redraw: renderTrackList,
    change: (type, value, message) => {
      const host = U.normalizeHost(value);
      if (!host) throw new Error('That doesn’t look like a website address.');
      const next = values.filter(v => v !== host);
      if (type === 'filterAdd') next.push(host);
      return commit({ type: 'set', values: { 'analytics.websiteList': next } }, message);
    },
  }));
  restore();
}

export function renderAbout() {
  $('version').textContent = 'v' + browser.runtime.getManifest().version;
}

async function setAnalytics(key, value, message) {
  await commit({ type: 'set', values: { [`analytics.${key}`]: value } }, message);
  renderGeneral();
}
$('analytics-enabled').addEventListener('change', async (e) => {
  if (!e.target.checked) {
    const del = confirm('Stop keeping usage history.\n\nAlso delete the history kept so far? (Cancel keeps it.)');
    if (del) await browser.storage.local.remove(STORAGE_KEYS.HISTORY);
  }
  setAnalytics('enabled', e.target.checked, e.target.checked ? 'Usage history on — only in this browser' : 'Usage history off');
});
$('track-websites').addEventListener('change', async (e) => {
  const { value } = e.target;
  const forget = value === 'off' && confirm('Stop recording time on other websites.\n\nAlso delete the websites recorded so far? (Cancel keeps them.)');
  await setAnalytics('websites', value, { off: 'Other websites aren’t recorded', listed: 'Only websites you choose are recorded', all: 'Every website is recorded — only in this browser' }[value]);
  if (forget) await browser.runtime.sendMessage({ type: 'forgetWebsites' });
});
$('weekly-report').addEventListener('change', e => setAnalytics('weeklyReport', e.target.checked));
$('weekly-goal').addEventListener('change', (e) => {
  const v = Math.max(0, Math.min(10080, Math.round(Number(e.target.value)) || 0));
  setAnalytics('weeklyGoalMinutes', v);
});
$('replay-tour-btn').addEventListener('click', () => startTour());

$('master-enabled').addEventListener('change', async (e) => {
  await commit({ type: 'master', value: e.target.checked }, e.target.checked ? 'Protection on' : 'Protection off');
  renderAll();
});

$('default-lock').addEventListener('change', async (e) => {
  await commit({ type: 'set', values: { defaultLockBehavior: e.target.value } });
  renderAll();
});

$('override-sites-btn').addEventListener('click', async () => {
  if (!confirm('Put every site back on Default, discarding each site’s own preset and changes? (Your own hide rules and saved presets are kept.)')) return;
  await commit({ type: 'resetSites' }, 'Every site is back on Default');
  renderAll();
});

$('session-timeout').addEventListener('change', async (e) => {
  await commit({ type: 'set', values: { sessionTimeout: parseInt(e.target.value, 10) || 5 } });
});

// ── Wait before settings open ──────────────────────────────

const minutesText = m => (m === 60 ? '1 hour' : `${m} minute${m === 1 ? '' : 's'}`);

$('unlock-delay').addEventListener('change', async (e) => {
  const minutes = parseInt(e.target.value, 10) || 0;
  if (minutes > 0 && !state.settings.unlockDelayWarned) {
    // The first time: explain it, and only then turn it on.
    $('delay-dialog-minutes').textContent = minutesText(minutes);
    $('delay-dialog').dataset.minutes = String(minutes);
    $('delay-dialog').showModal();
    $('delay-dialog').focus();
    return;
  }
  await commit({ type: 'set', values: { unlockDelayMinutes: minutes } }, minutes ? `Settings open after ${minutesText(minutes)}` : 'No wait');
  renderGeneral();
});

$('delay-cancel').addEventListener('click', () => $('delay-dialog').close());
// Closed any way (Cancel, Escape) without confirming: show the setting as it is.
$('delay-dialog').addEventListener('close', () => renderGeneral());

$('delay-confirm').addEventListener('click', async () => {
  const minutes = parseInt($('delay-dialog').dataset.minutes, 10) || 0;
  $('delay-dialog').close();
  await commit({ type: 'set', values: { unlockDelayMinutes: minutes, unlockDelayWarned: true } }, `Settings open after ${minutesText(minutes)}`);
  renderGeneral();
});

// ── Commitment: nothing can be loosened until a date ───────

const dayKey = ts => U.localDateKey(ts);
const longDate = ts => new Date(ts).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
/** The end of a chosen day: the start of the next one, local time. */
const endOfDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d + 1).getTime(); };

function renderCommitment() {
  const now = Date.now();
  const until = U.committed(state.settings, now) ? state.settings.commitUntil : null;
  const input = $('commit-date');
  // From tomorrow (or the current end) to a year ahead.
  input.min = dayKey(until ? until - 1 : now + 86400000);
  input.max = dayKey(now + U.MAX_COMMIT_DAYS * 86400000);
  if (!input.value || input.value < input.min) input.value = input.min;
  $('commit-status').textContent = until
    ? `Kept until the end of ${longDate(until - 1)}. Until then nothing can be loosened, even with the password; it can only be made stricter. Pick a later date to extend it.`
    : 'Optional: until a date you choose, nothing can be loosened, even with the password.';
  $('commit-btn').textContent = until ? 'Extend' : 'Commit';
}

$('commit-btn').addEventListener('click', async () => {
  if (!state.settings.enabled) return toast('Turn protection on first: a commitment keeps what’s on.');
  const key = $('commit-date').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return toast('Pick a date');
  const until = endOfDay(key);
  const now = Date.now();
  if (until <= now + 3600000 || until > now + (U.MAX_COMMIT_DAYS + 1) * 86400000) return toast('Pick a date from tomorrow to a year from now');
  if (U.committed(state.settings, now) && until <= state.settings.commitUntil) return toast('Pick a later date to extend it');
  if (!confirm(`Keep your settings until the end of ${longDate(until - 1)}?\n\nUntil then nothing can be turned off, unblocked or given more time, even with the password. Only stricter changes will be possible.\n\nIf you forget the password meanwhile, the recovery code and the 24-hour reset still work.`)) return;
  await commit({ type: 'set', values: { commitUntil: until } }, `Kept until ${longDate(until - 1)}`);
  renderGeneral();
});

// ── Recovery code (opt-in) ─────────────────────────────────

let newCode = null;

$('recovery-create').addEventListener('click', () => {
  newCode = C.recoveryCode();
  $('code-value').textContent = newCode;
  $('code-saved').checked = false;
  $('code-done').disabled = true;
  $('code-dialog').showModal();
  $('code-dialog').focus();
});

$('code-saved').addEventListener('change', (e) => { $('code-done').disabled = !e.target.checked; });
$('code-copy').addEventListener('click', () => navigator.clipboard.writeText(newCode).then(() => toast('Copied'), () => toast('Copy it by hand')));
$('code-download').addEventListener('click', () => download('kairos-recovery-code.txt',
  `Kairos recovery code\n\n${newCode}\n\nOn the Kairos lock screen: Can’t get in? → Enter recovery code. It sets a new password, once.\n`));
$('code-print').addEventListener('click', () => {
  const w = window.open('', '_blank', 'width=600,height=400');
  if (!w) return toast('Allow pop-ups to print, or copy the code instead');
  w.document.title = 'Kairos recovery code';
  const h = w.document.createElement('h1');
  h.textContent = 'Kairos recovery code';
  const p = w.document.createElement('p');
  p.style.cssText = 'font: 600 20px monospace; letter-spacing: 0.06em';
  p.textContent = newCode;
  const note = w.document.createElement('p');
  note.textContent = 'On the Kairos lock screen: Can’t get in? → Enter recovery code. It sets a new password, once.';
  w.document.body.append(h, p, note);
  w.print();
});
$('code-cancel').addEventListener('click', () => { newCode = null; $('code-dialog').close(); });
$('code-done').addEventListener('click', async () => {
  const hash = await C.hashPassword(C.normalizeRecoveryCode(newCode));
  newCode = null;
  $('code-dialog').close();
  await commit({ type: 'set', values: { recoveryHash: hash } }, 'Recovery code saved');
  renderGeneral();
});

$('recovery-remove').addEventListener('click', async () => {
  if (!confirm('Remove the recovery code? It will no longer work.')) return;
  await commit({ type: 'set', values: { recoveryHash: null } }, 'Recovery code removed');
  renderGeneral();
});

// ── Import / export / reset ────────────────────────────────

$('export-settings-btn').addEventListener('click', () => {
  const data = U.clone(state.settings);
  delete data.passwordHash;
  delete data.recoveryHash;
  delete data.managedCopy;
  download('kairos-settings.json', { kairosSettings: 1, ...data });
});

$('import-settings-btn').addEventListener('click', async () => {
  const data = await pickJson();
  if (!data) return;
  let imported;
  try {
    imported = U.readSettingsBackup(data);
  } catch (error) {
    return toast(error.message);
  }
  if (!confirm('Replace your current settings with this file? Your password stays the same.')) return;
  await commit({ type: 'import', settings: imported }, 'Settings imported');
  renderAll();
});

$('reset-all-btn').addEventListener('click', async () => {
  if (!confirm(passwordManaged()
    ? 'Erase all Kairos settings, presets and usage data? The password stays.'
    : 'Erase all Kairos settings, presets, usage data and your password?')) return;
  await resetEverything();
});
