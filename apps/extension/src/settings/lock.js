/**
 * First-run password, the lock screen, the wait before settings open,
 * "Can't get in?" (recovery code, the 24-hour reset), changing the password.
 */

import { $, showError, toast } from './dom.js';
import { state, passwordManaged, load, finishPassword, commit, lockSession, recoverPassword, readReset, startReset, cancelReset, tryWait, recordTry } from './store.js';
import { showScreen, showSettings } from './main.js';
import { isLockedIn } from './lockin-dialog.js';

const U = globalThis.Kairos;
const C = globalThis.KairosCrypto;

/** "Too many tries" with the time left, or null when a try is allowed. */
async function tooMany() {
  const ms = await tryWait();
  if (!ms) return null;
  const s = Math.ceil(ms / 1000);
  return `Too many wrong tries. Try again in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.`;
}

export function showSetup() {
  showScreen('setup-screen');
  $('setup-password').focus();
}

/**
 * The lock screen. `error` goes under the password field; `idle` says
 * settings locked themselves while the page was open (in the subtitle).
 */
export function showLock(error, { idle = false, good = false } = {}) {
  stopWait();
  showScreen('lock-screen');
  $('lock-subtitle').textContent = idle
    ? 'Locked after a while without use. Enter your password to continue.'
    : 'Enter your password to change settings.';
  $('lock-password').value = '';
  $('lock-error').hidden = !error;
  $('lock-error').textContent = error || '';
  $('lock-error').className = good ? 'muted small' : 'error';
  $('lock-password').focus();
  renderLockReset();
}

$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('setup-password').value;
  const err = $('setup-error');
  if (pw.length < 4) return showError(err, 'Use at least 4 characters.');
  if (pw !== $('setup-confirm').value) return showError(err, "The passwords don't match.");
  // Brave takes up to half a minute to say whether Kairos Locker already set a password: that one counts.
  const btn = $('setup-button');
  btn.disabled = true;
  btn.textContent = 'One moment…';
  await U.readManaged(browser, undefined, 60 * 1000);
  btn.disabled = false;
  btn.textContent = 'Create password';
  const fields = { passwordHash: await C.hashPassword(pw), onboardingComplete: true, enabled: $('setup-enable').checked };
  if (!await finishPassword(null, fields, true)) return location.reload();
  showSettings(); // starts the introduction tour
  if (state.settings.tourComplete) toast(fields.enabled ? 'Kairos is on.' : 'Password created. Protection is off — turn it on in General.');
});

$('lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('lock-button');
  btn.disabled = true;
  try {
    await load();
    const wait = await tooMany();
    if (wait) return showError($('lock-error'), wait);
    const pw = $('lock-password').value;
    const hash = state.settings.passwordHash;
    const ok = await C.verifyPassword(pw, hash);
    await recordTry(ok);
    if (!ok) {
      showError($('lock-error'), (await tooMany()) || 'Incorrect password.');
      $('lock-password').select();
      return;
    }
    const fields = C.needsRehash(hash) && !passwordManaged() ? { passwordHash: await C.hashPassword(pw) } : null;
    const minutes = state.settings.unlockDelayMinutes || 0;
    if (minutes > 0) return startWait(minutes, hash, fields);
    if (!await finishPassword(hash, fields, true)) return location.reload();
    showSettings();
  } finally {
    btn.disabled = false;
  }
});

// ── The wait before settings open ──────────────────────────
// Counted in this page with performance.now(), which changing the
// computer's clock doesn't move. Closing or reloading the page starts over.

let waitTimer = null;

function stopWait() {
  clearInterval(waitTimer);
  waitTimer = null;
}

function startWait(minutes, hash, fields) {
  showScreen('wait-screen');
  const words = state.settings.reminders.words;
  const w = words.length ? words[Math.floor(Math.random() * words.length)] : null;
  $('wait-words').hidden = !w;
  if (w) {
    $('wait-words-text').textContent = w.text;
    $('wait-words-ref').textContent = w.ref || '';
  }
  const end = performance.now() + minutes * 60000;
  const tick = async () => {
    const left = Math.max(0, Math.ceil((end - performance.now()) / 1000));
    $('wait-title').textContent = `Settings open in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (left > 0) return;
    stopWait();
    // The password may have been changed meanwhile (another device, a recovery code): then it no longer counts.
    if (!await finishPassword(hash, fields, true)) return showLock('Enter the password again.');
    showSettings();
  };
  stopWait();
  waitTimer = setInterval(tick, 250);
  tick();
  $('wait-cancel').focus();
}

$('wait-cancel').addEventListener('click', () => showLock());

// ── A reset without the password ───────────────────────────

const when = ts => `${new Date(ts).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} at ${new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;

export async function renderLockReset() {
  const status = U.resetStatus(await readReset(), state.settings, Date.now());
  $('lock-reset').hidden = status.state === 'none';
  if (status.state === 'none') return;
  $('lock-reset-text').textContent = status.state === 'ready'
    ? 'The 24-hour wait for the reset is over. You can erase everything now, or cancel the reset.'
    : `A reset was started. Kairos will let you erase everything after ${when(status.readyAt)}. Until then, nothing changes.`;
  $('lock-reset-finish').hidden = status.state !== 'ready';
}

$('lock-reset-cancel').addEventListener('click', async () => {
  await cancelReset();
  toast('The reset was cancelled');
  renderLockReset();
});

$('lock-reset-finish').addEventListener('click', async () => {
  if (!confirm('Erase all Kairos settings, presets, usage data and the password?')) return;
  await resetEverything();
});

// ── Can't get in? ──────────────────────────────────────────

$('forgot-btn').addEventListener('click', async () => {
  await load();
  const pending = U.resetStatus(await readReset(), state.settings, Date.now()).state !== 'none';
  $('recover-choose').hidden = false;
  $('recover-code-form').hidden = true;
  $('recover-code-option').hidden = !state.settings.recoveryHash;
  $('recover-start-reset').hidden = pending || passwordManaged();
  $('recover-reset-title').textContent = passwordManaged() ? 'Ask this computer’s administrator' : 'Reset Kairos';
  $('recover-reset-text').textContent = passwordManaged()
    ? 'They set this password with Kairos Locker, and can change it there.'
    : pending
    ? 'A reset is already waiting; see the lock screen.'
    : 'Kairos erases all its settings, presets and history 24 hours from now. Until then everything stays as it is, and the reset can be cancelled from this page.';
  if (await isLockedIn()) {
    $('recover-lockin-note').textContent = 'Kairos is locked in on this browser: only this computer’s administrator can remove it.';
  }
  $('recover-dialog').showModal();
  $('recover-dialog').focus();
});

$('recover-close').addEventListener('click', () => $('recover-dialog').close());

$('recover-start-reset').addEventListener('click', async () => {
  await startReset();
  $('recover-dialog').close();
  renderLockReset();
});

$('recover-use-code').addEventListener('click', () => {
  $('recover-choose').hidden = true;
  $('recover-code-form').hidden = false;
  $('recover-error').hidden = true;
  $('recover-code').focus();
});

$('recover-code-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('recover-error');
  const pw = $('recover-new').value;
  if (pw.length < 4) return showError(err, 'Use at least 4 characters for the password.');
  if (pw !== $('recover-confirm').value) return showError(err, "The passwords don't match.");
  const wait = await tooMany();
  if (wait) return showError(err, wait);
  const ok = await recoverPassword(C.normalizeRecoveryCode($('recover-code').value), await C.hashPassword(pw));
  await recordTry(ok);
  if (!ok) return showError(err, (await tooMany()) || 'That recovery code isn’t right.');
  e.target.reset();
  $('recover-dialog').close();
  showLock('Password changed. Enter the new password to unlock.', { good: true });
});

// ── In settings ────────────────────────────────────────────

$('lock-now-btn').addEventListener('click', async () => {
  await lockSession();
  showLock();
});

$('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('pw-error');
  err.hidden = true;
  const hash = state.settings.passwordHash;
  if (!(await C.verifyPassword($('pw-current').value, hash))) {
    return showError(err, 'Current password is incorrect.');
  }
  const pw = $('pw-new').value;
  if (pw.length < 4) return showError(err, 'Use at least 4 characters.');
  if (pw !== $('pw-confirm').value) return showError(err, "The new passwords don't match.");
  if (!await finishPassword(hash, { passwordHash: await C.hashPassword(pw) }, false)) return location.reload();
  toast('Password changed');
  e.target.reset();
});

export async function resetEverything() {
  // Refused during a commitment (the page is redrawn and says why): stay put.
  if (!await commit({ type: 'reset' }, null)) return;
  await load();
  if (passwordManaged()) return location.reload(); // the password stays
  showSetup();
}
