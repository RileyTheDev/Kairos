/**
 * Settings state, storage and the session lock.
 *
 * Every change made in the UI goes through commit(change): see
 * packages/core/changes.js for the change types.
 */

import { toast } from './dom.js';

const U = globalThis.Kairos;
const C = globalThis.KairosCrypto;
const { STORAGE_KEYS } = U;

export const state = {
  settings: null,
  managed: {}, // what Kairos Locker set: see withManaged in packages/core/core.js
  activeTab: 'general',
};

export async function load() {
  const r = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
  const saved = r[STORAGE_KEYS.SETTINGS];
  // The background migrates on startup, but don't depend on its timing.
  state.managed = await U.readManaged();
  state.settings = U.withManaged(saved && saved.schemaVersion !== U.SCHEMA_VERSION
    ? U.migrateSettings(saved).settings
    : U.normalizeSettings(saved), state.managed);
  return state.settings;
}

/** This computer's administrator set the password, with Kairos Locker. */
export const passwordManaged = () => !!U.managedPassword(state.managed);

/** Write settings as they are (setup, password). Everything else uses commit(). */
async function save(next, message = 'Saved') {
  state.settings = U.normalizeSettings(next);
  await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: state.settings });
  if (message) toast(message);
}

/** Settings were left as they were (a commitment): main.js redraws the page. */
let onRefused = () => {};
export function whenRefused(fn) { onRefused = fn; }

export async function commit(change, message = 'Saved') {
  return U.withSettingsLock(async () => {
    const before = await load();
    // Without the password, only a reset whose 24-hour wait is over.
    const recovery = change.type === 'reset' && U.resetStatus(await readReset(), before, Date.now()).state === 'ready';
    if (change.type === 'resetTime' && U.committed(before, Date.now())) {
      toast(`Kept until ${new Date(before.commitUntil).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}: today’s time can’t be reset.`);
      return false;
    }
    if (change.type === 'resetTime' && U.settingsLocked(state.managed)) {
      toast('Kept by this computer’s administrator: today’s time can’t be reset.');
      return false;
    }
    if (!recovery && !(await sessionValid())) {
      location.reload();
      throw new Error('Unlock settings to save changes.');
    }
    const after = U.applyChange(before, change);
    // A commitment: nothing can be loosened until it ends (the reset above still can).
    const now = Date.now();
    if (!recovery && U.committed(before, now)) {
      const reasons = U.loosenings(U.normalizeSettings(before), U.normalizeSettings(after), now);
      if (reasons.length) {
        const until = new Date(before.commitUntil).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
        toast(`Kept until ${until}: not ${reasons[0]}.`);
        onRefused();
        return false;
      }
    }
    // The administrator's copy is the least Kairos may do. (After a reset it's put back.)
    if (change.type !== 'reset') {
      const reasons = U.belowManaged(U.normalizeSettings(after), state.managed, now);
      if (reasons.length) {
        toast(`Kept by this computer’s administrator: not ${reasons[0]}.`);
        onRefused();
        return false;
      }
    }
    // Today's time lives in the time store, which only the background writes.
    if (change.type === 'resetTime') {
      const r = await browser.runtime.sendMessage({ type: 'resetTime', siteId: change.site }).catch(() => null);
      if (!r?.ok) toast('Could not reset — unlock again.');
      else if (message) toast(message);
      return !!r?.ok;
    }
    await save(after, message);
    await U.changeEffects(change, before);
    return true;
  });
}

export async function finishPassword(expectedHash, fields, unlock) {
  return U.withSettingsLock(async () => {
    const current = await load();
    if (current.passwordHash !== expectedHash) return false;
    if (!unlock && !(await sessionValid())) return false;
    if (fields?.passwordHash && passwordManaged()) return false;
    if (fields) await save({ ...current, ...fields }, null);
    if (unlock) await writeSession(true);
    else if (fields?.passwordHash) await updateSession({ passwordHash: fields.passwordHash }); // still unlocked, with the new one
    return true;
  });
}

/**
 * A recovery code sets a new password (from the lock screen, no session).
 * The code works once: it's removed with the change.
 */
export function recoverPassword(code, passwordHash) {
  return U.withSettingsLock(async () => {
    const current = await load();
    if (!current.recoveryHash || !code || !(await C.verifyPassword(code, current.recoveryHash))) return false;
    await save({ ...current, passwordHash, recoveryHash: null }, null);
    return true;
  });
}

// ── Wrong tries (STORAGE_KEYS.FAILS) ───────────────────────
// Kept in local storage, so closing the browser doesn't clear the wait.

/** Milliseconds until the next try is allowed (0: now). */
export async function tryWait() {
  const f = (await browser.storage.local.get(STORAGE_KEYS.FAILS))[STORAGE_KEYS.FAILS];
  return f && f.until > Date.now() ? f.until - Date.now() : 0;
}

export async function recordTry(ok) {
  if (ok) return browser.storage.local.remove(STORAGE_KEYS.FAILS);
  const f = (await browser.storage.local.get(STORAGE_KEYS.FAILS))[STORAGE_KEYS.FAILS] || { count: 0 };
  const count = (f.count || 0) + 1;
  await browser.storage.local.set({ [STORAGE_KEYS.FAILS]: { count, until: Date.now() + U.failWaitMs(count) } });
}

// ── A reset without the password (STORAGE_KEYS.RESET) ──────
// Starting and cancelling only make things stricter or leave them as they
// are, so they need no password; finishing waits 24 hours (see commit).

export async function readReset() {
  if (passwordManaged()) return null; // only the administrator's password erases Kairos
  return (await browser.storage.local.get(STORAGE_KEYS.RESET))[STORAGE_KEYS.RESET] || null;
}

export async function startReset() {
  if (passwordManaged() || await readReset()) return;
  await browser.storage.local.set({ [STORAGE_KEYS.RESET]: { startedAt: Date.now() } });
}

export function cancelReset() {
  return browser.storage.local.remove(STORAGE_KEYS.RESET);
}

// ── Session ────────────────────────────────────────────────

export async function sessionValid() {
  const r = await browser.storage.session.get(STORAGE_KEYS.SESSION);
  const s = r[STORAGE_KEYS.SESSION];
  return isOpen(s);
}

/** Unlocked, not too long ago, and with the password that counts now (Kairos Locker's may have replaced it). */
const isOpen = s => !!s?.unlocked && (s.passwordHash || null) === (state.settings.passwordHash || null)
  && Date.now() - s.timestamp < state.settings.sessionTimeout * 60000;

async function updateSession(values) {
  const key = STORAGE_KEYS.SESSION;
  const session = (await browser.storage.session.get(key))[key];
  if (session) await browser.storage.session.set({ [key]: { ...session, ...values } });
}

const currentTab = browser.tabs.getCurrent();

async function writeSession(unlocked) {
  if (!unlocked) return browser.storage.session.remove(STORAGE_KEYS.SESSION);
  const tab = await currentTab;
  const tabs = [tab.id];
  await browser.storage.session.set({ [STORAGE_KEYS.SESSION]: { unlocked: true, timestamp: Date.now(), tabs, passwordHash: state.settings.passwordHash } });
}

// Remember every settings tab admitted to the shared session. Opening another
// settings tab leaves the inactivity deadline alone.
export function joinSession() {
  return U.withSettingsLock(async () => {
    const tab = await currentTab;
    const key = STORAGE_KEYS.SESSION;
    const session = (await browser.storage.session.get(key))[key];
    if (!isOpen(session)) return false;
    if (!tab || session.tabs.includes(tab.id)) return true;
    // A reopened tab can arrive before the browser delivers the close event.
    const alive = await Promise.all(session.tabs.map(id => browser.tabs.get(id).then(() => true, () => false)));
    if (alive.includes(false)) {
      await writeSession(false);
      return false;
    }
    await browser.storage.session.set({ [key]: { ...session, tabs: [...session.tabs, tab.id] } });
    return true;
  });
}

export const lockSession = () => U.withSettingsLock(() => writeSession(false));

export function refreshSession() {
  return U.withSettingsLock(async () => {
    const key = STORAGE_KEYS.SESSION;
    const session = (await browser.storage.session.get(key))[key];
    if (!isOpen(session)) return false;
    await browser.storage.session.set({ [key]: { ...session, timestamp: Date.now() } });
    return true;
  });
}
