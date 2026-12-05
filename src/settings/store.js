/**
 * Settings state, storage and the session lock.
 *
 * Every change made in the UI goes through commit(change): see
 * src/shared/changes.js for the change types.
 */

import { toast } from './dom.js';

const U = globalThis.Kairos;
const { STORAGE_KEYS } = U;

export const state = {
  settings: null,
  activeTab: 'general',
};

export async function load() {
  const r = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
  const saved = r[STORAGE_KEYS.SETTINGS];
  // The background migrates on startup, but don't depend on its timing.
  state.settings = saved && saved.schemaVersion !== U.SCHEMA_VERSION
    ? U.migrateSettings(saved).settings
    : U.normalizeSettings(saved);
  return state.settings;
}

/** Write settings as they are (setup, password). Everything else uses commit(). */
async function save(next, message = 'Saved') {
  state.settings = U.normalizeSettings(next);
  await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: state.settings });
  if (message) toast(message);
}

export async function commit(change, message = 'Saved') {
  return U.withSettingsLock(async () => {
    const before = await load();
    const recovery = change.type === 'reset';
    if (!recovery && !(await sessionValid())) {
      location.reload();
      throw new Error('Unlock settings to save changes.');
    }
    await save(U.applyChange(before, change), message);
    await U.changeEffects(change, before);
    if (change.type === 'resetTime') {
      const r = await browser.runtime.sendMessage({ type: 'resetTime', siteId: change.site }).catch(() => null);
      if (!r?.ok) toast('Could not reset — unlock again.');
    }
  });
}

export async function finishPassword(expectedHash, fields, unlock) {
  return U.withSettingsLock(async () => {
    const current = await load();
    if (current.passwordHash !== expectedHash) return false;
    if (!unlock && !(await sessionValid())) return false;
    if (fields) await save({ ...current, ...fields }, null);
    if (unlock) await writeSession(true);
    return true;
  });
}

// ── Session ────────────────────────────────────────────────

export async function sessionValid() {
  const r = await browser.storage.session.get(STORAGE_KEYS.SESSION);
  const s = r[STORAGE_KEYS.SESSION];
  return !!(s && s.unlocked && Date.now() - s.timestamp < state.settings.sessionTimeout * 60000);
}

const currentTab = browser.tabs.getCurrent();

async function writeSession(unlocked) {
  if (!unlocked) return browser.storage.session.remove(STORAGE_KEYS.SESSION);
  const tab = await currentTab;
  const tabs = [tab.id];
  await browser.storage.session.set({ [STORAGE_KEYS.SESSION]: { unlocked: true, timestamp: Date.now(), tabs } });
}

// Remember every settings tab admitted to the shared session. Opening another
// settings tab leaves the inactivity deadline alone.
export function joinSession() {
  return U.withSettingsLock(async () => {
    const tab = await currentTab;
    const key = STORAGE_KEYS.SESSION;
    const session = (await browser.storage.session.get(key))[key];
    if (!session?.unlocked || Date.now() - session.timestamp >= state.settings.sessionTimeout * 60000) return false;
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
    if (!session?.unlocked || Date.now() - session.timestamp >= state.settings.sessionTimeout * 60000) return false;
    await browser.storage.session.set({ [key]: { ...session, timestamp: Date.now() } });
    return true;
  });
}
