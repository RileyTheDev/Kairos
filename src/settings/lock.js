/**
 * First-run password, the lock screen, changing the password, and reset.
 */

import { $, showError, toast } from './dom.js';
import { state, load, finishPassword, commit, lockSession } from './store.js';
import { showScreen, showSettings } from './main.js';

const C = globalThis.KairosCrypto;

export function showSetup() {
  showScreen('setup-screen');
  $('setup-password').focus();
}

export function showLock(error) {
  showScreen('lock-screen');
  $('lock-password').value = '';
  $('lock-error').hidden = !error;
  $('lock-error').textContent = error || '';
  $('lock-password').focus();
}

$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('setup-password').value;
  const err = $('setup-error');
  if (pw.length < 4) return showError(err, 'Use at least 4 characters.');
  if (pw !== $('setup-confirm').value) return showError(err, "The passwords don't match.");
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
    const pw = $('lock-password').value;
    const hash = state.settings.passwordHash;
    if (!(await C.verifyPassword(pw, hash))) {
      showError($('lock-error'), 'Incorrect password.');
      $('lock-password').select();
      return;
    }
    const fields = C.needsRehash(hash) ? { passwordHash: await C.hashPassword(pw) } : null;
    if (!await finishPassword(hash, fields, true)) return location.reload();
    showSettings();
  } finally {
    btn.disabled = false;
  }
});

$('forgot-btn').addEventListener('click', async () => {
  if (!confirm('Without the password, the only option is to reset Kairos.\n\nThis erases ALL settings, presets and usage data. Continue?')) return;
  await resetEverything();
});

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
  await commit({ type: 'reset' }, null);
  await load();
  showSetup();
}
