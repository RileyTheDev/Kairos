/**
 * Kairos Background (event page)
 *
 * Responsibilities:
 *  - settings migration (v0.1 → v0.2)
 *  - navigation rules: blocked hours, whole-site blocks, Shorts/Reels/Explore redirects & blocks, hard time locks
 *  - per-site time tracking, warnings, grace periods
 *  - opt-in local usage history (managed sites, time in the browser, and
 *    websites by name if chosen) and the weekly report notification
 *  - content scripts for the user's custom sites
 *  - rules added from the element picker
 *  - content filtering: the explicit-content blocklist, the user's own
 *    blocked and allowed sites, safe search and YouTube Restricted Mode
 *
 * Loaded (see manifest.json) after core.js, changes.js and the profiles.
 */

'use strict';

const U = globalThis.Kairos;
const { STORAGE_KEYS } = U;
const NOTIFY = { TIME: 'kairos-time', WEEKLY: 'kairos-weekly', RESET: 'kairos-reset' };
const SOFT_SNOOZE_MS = 5 * 60 * 1000;

// ── Storage helpers ────────────────────────────────────────

let settingsCache = null;

async function loadSettings() {
  if (settingsCache) return settingsCache;
  const result = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
  settingsCache = U.normalizeSettings(result[STORAGE_KEYS.SETTINGS]);
  return settingsCache;
}

async function saveSettings(settings) {
  settingsCache = U.normalizeSettings(settings);
  await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settingsCache });
}

// Writes to one storage key are serialized so concurrent messages from
// several tabs can't overwrite each other.
const queues = {};
function updateKey(key, fallback, mutator, area = browser.storage.local) {
  const run = (queues[key] || Promise.resolve()).then(async () => {
    const r = await area.get(key);
    const value = r[key] || fallback();
    const result = await mutator(value);
    await area.set({ [key]: value });
    return result;
  });
  queues[key] = run.catch(() => {});
  return run;
}

// Per-browser-session state: survives the background being unloaded, gone
// when the browser restarts.
const sessionArea = browser.storage.session;
// { siteId: lastActiveAt } — the last navigation or heartbeat on each site.
const updateVisits = mutator => updateKey(STORAGE_KEYS.VISITS, () => ({}), mutator, sessionArea);
// { tabId: { siteId, url, issuedAt, seconds } } — pause pages shown.
const updatePauses = mutator => updateKey(STORAGE_KEYS.PAUSES, () => ({}), mutator, sessionArea);
// { siteId: { text, visitAt } } — what each site's current visit is for.
const updateIntents = mutator => updateKey(STORAGE_KEYS.INTENTS, () => ({}), mutator, sessionArea);

const updateTime = mutator => updateKey(STORAGE_KEYS.TIME, () => ({ sites: {} }), (t) => {
  t.sites = t.sites || {};
  return mutator(t);
});
const updateHistory = mutator => updateKey(STORAGE_KEYS.HISTORY, () => ({ days: {} }), mutator);
const updateSettings = mutator => updateKey(STORAGE_KEYS.SETTINGS, () => U.normalizeSettings({}), mutator);

async function loadTime() {
  const result = await browser.storage.local.get(STORAGE_KEYS.TIME);
  const t = result[STORAGE_KEYS.TIME];
  return t && t.sites ? t : { sites: {} };
}

async function isSessionUnlocked() {
  const [settings, result] = await Promise.all([loadSettings(), sessionArea.get(STORAGE_KEYS.SESSION)]);
  const session = result[STORAGE_KEYS.SESSION];
  // Unlocked with another password (Kairos Locker's has replaced it) doesn't count.
  if (!session || !session.unlocked || (session.passwordHash || null) !== (settings.passwordHash || null)) return false;
  return Date.now() - session.timestamp < (settings.sessionTimeout || 5) * 60 * 1000;
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[STORAGE_KEYS.SETTINGS]) return;
  const before = settingsCache;
  settingsCache = U.normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
  if (!before || JSON.stringify(before.customSites) !== JSON.stringify(settingsCache.customSites)) {
    syncCustomSiteScripts();
  }
  const { oldValue } = changes[STORAGE_KEYS.SETTINGS];
  syncFilterRules();
  if (before && JSON.stringify(before.analytics) !== JSON.stringify(settingsCache.analytics)) { lookAgain(); lookOften().catch(() => {}); }
  if (oldValue && filterKey(U.normalizeSettings(oldValue)) !== filterKey(settingsCache)) syncFilter();
  if (!before || !before.contentFilter.explicitUpdates) updateBlocklist();
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEYS.BLOCKLIST]) syncFilterRules();
  // Kairos Locker changed the password, or settings were erased: put it (back) in place.
  const settings = area === 'local' && changes[STORAGE_KEYS.SETTINGS];
  if (area === 'managed') checkIn().catch(() => {});
  if (area === 'managed' || (settings && settings.newValue?.passwordHash !== settings.oldValue?.passwordHash)) {
    ready.then(() => U.withSettingsLock(syncManaged)).catch(e => console.error('[Kairos] Managed password:', e));
  }
});

// ── Migration ──────────────────────────────────────────────

async function migrateIfNeeded() {
  const result = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
  const saved = result[STORAGE_KEYS.SETTINGS];
  if (!saved) return;
  if (saved.schemaVersion === U.SCHEMA_VERSION) {
    if ('pending' in saved || 'loosenDelayMinutes' in saved) {
      await browser.alarms.clear('kairos-pending');
      await saveSettings(U.normalizeSettings(saved));
    }
    return;
  }
  const { settings, migrated } = U.migrateSettings(saved);
  if (migrated) {
    await saveSettings(settings);
    await browser.storage.local.remove(STORAGE_KEYS.TIME); // old format
    console.log('[Kairos] Migrated settings to schema v' + U.SCHEMA_VERSION);
  }
}

/** Puts the administrator's password and settings (Kairos Locker's) in place, if there are any. */
async function syncManaged() {
  const managed = await U.readManaged(browser, () => U.withSettingsLock(syncManaged).catch(e => console.error('[Kairos] Managed password:', e)));
  if (!U.managedPassword(managed)) return;
  const saved = (await browser.storage.local.get(STORAGE_KEYS.SETTINGS))[STORAGE_KEYS.SETTINGS];
  const settings = U.normalizeSettings(saved);
  const next = U.withManaged(settings, managed);
  if (JSON.stringify(next) !== JSON.stringify(settings)) await saveSettings(next);
  if (next.passwordHash !== settings.passwordHash) await sessionArea.remove(STORAGE_KEYS.SESSION);
  // A reset without the password would only bring this password back.
  await browser.storage.local.remove(STORAGE_KEYS.RESET);
}

const ready = U.withSettingsLock(async () => { await migrateIfNeeded(); await syncManaged(); })
  .catch(e => console.error('[Kairos] Migration failed:', e));

// ── Kairos Locker's guard ──────────────────────────────────
// The guard closes a locked browser that runs without Kairos, so say it's
// here: once each time the browser starts, on this computer only, and only
// when Kairos Locker asked for it. A miss is tried again, then again each time
// the background wakes.

const GUARD_TOLD = 'kairosGuardTold';

// The guard warns after 15 seconds without word, so the tries come quickly.
async function checkIn(waits = [1000, 2000, 5000, 10000, 20000]) {
  const managed = await U.readManaged(browser, () => checkIn().catch(() => {}));
  if (!managed.guard || (await sessionArea.get(GUARD_TOLD))[GUARD_TOLD]) return;
  if (await U.tellGuard(managed, fetch)) await sessionArea.set({ [GUARD_TOLD]: true });
  else if (waits.length) setTimeout(() => checkIn(waits.slice(1)).catch(() => {}), waits[0]);
}

// Listening for this is what starts the background with the browser.
browser.runtime.onStartup.addListener(() => {});
checkIn().catch(() => {});

browser.runtime.onInstalled.addListener(async (details) => {
  await ready;
  if (details.reason !== 'install') return;
  // Set up already by Kairos Locker: nothing to ask.
  if (!U.managedPassword(await U.readManaged(browser, undefined, 60 * 1000))) browser.runtime.openOptionsPage();
});

// ── Navigation enforcement ─────────────────────────────────

// Firefox can load a page in place of the tab's current history entry
// (loadReplace). Chrome and Edge reject the unknown property; there the
// blocked page's own "Go back" steps over the blocked site's pages instead.
const CAN_LOAD_REPLACE = typeof browser.runtime.getBrowserInfo === 'function';

function openInTab(tabId, url, replace = false) {
  return browser.tabs.update(tabId, CAN_LOAD_REPLACE ? { url, loadReplace: replace } : { url })
    .catch(() => {}); // the tab may have closed meanwhile
}

// The blocked page's "Go back" steps back through the tab's history. When the
// page it steps back to is blocked too, opening the blocked page for it would
// cancel the step back and add a new entry after the current one: going back
// from there reaches the same blocked page and the same blocked site again,
// over and over. So while a tab is going back (the blocked page says so just
// before each step), a page that would be blocked is stepped over instead.
const GOING_BACK_MS = 3000;
const goingBack = new Map(); // tabId → until when

function isGoingBack(tabId) {
  if ((goingBack.get(tabId) || 0) > Date.now()) return true;
  goingBack.delete(tabId);
  return false;
}

/**
 * Step back past a page that would be blocked; if the tab can't, block it as
 * usual. The time going back may take isn't extended here, only by a blocked
 * page on the way: stepping over can't go on by itself for longer than that.
 */
function stepOver(tabId, blockedUrl) {
  const back = typeof browser.tabs.goBack === 'function' ? browser.tabs.goBack(tabId) : Promise.reject();
  return back.catch(() => {
    goingBack.delete(tabId);
    return openInTab(tabId, blockedUrl);
  });
}

function blockedPageUrl(reason, siteId, returnUrl) {
  const params = new URLSearchParams({ reason, site: siteId });
  if (returnUrl) params.set('return', returnUrl);
  return browser.runtime.getURL('src/pages/blocked.html') + '?' + params.toString();
}

/**
 * Decide what should happen to `url` in `tabId`, and do it. Returns the decision.
 * `replace`: the tab is already showing `url` (not just starting to load it),
 * so the blocked page takes the place of that history entry instead of being
 * added after it — otherwise Back would land on the blocked site again.
 * `entry` (a boolean or a promise of one): arriving from outside the site.
 */
async function enforce(tabId, url, replace = false, navigation = false, entry = false) {
  await ready;
  const settings = await loadSettings();
  const profile = U.findProfileForUrl(url, settings);
  if (!profile) return null;
  const config = U.getEffectiveConfig(settings, profile.id);
  if (!config) return null;
  // A site switched off is left alone, except for Content filtering's accounts.
  const accountReason = U.accountBlockReason(settings, profile, url);
  if (!config.active) {
    if (!accountReason) return null;
    openInTab(tabId, blockedPageUrl(accountReason, profile.id, null), replace);
    return { action: 'block', reason: accountReason };
  }

  // Blocked hours come first: nothing else applies while they're on.
  let decision = U.scheduleBlocksSite(settings, profile.id, Date.now())
    ? { action: 'block', reason: 'schedule' }
    : U.matchNavigation(url, config, profile, { entry: await entry });
  // A blocked account's own pages (Content filtering).
  if (!decision && accountReason) decision = { action: 'block', reason: accountReason };
  const redirect = decision && decision.action === 'redirect' ? decision : null;
  if (redirect) decision = null;

  // Hard time lock: the site's own limit, or the daily budget, whichever ran out.
  if (!decision) {
    const limit = U.limitFor(settings, await loadTime(), profile.id, Date.now());
    if (limit.limited && limit.state === 'limit' && limit.lockBehavior === 'hard') {
      decision = { action: 'block', reason: limit.budget ? 'budget' : 'time' };
    }
  }

  // Opening the site (not reloading a tab already on it): a new visit may pause first.
  if (!decision && navigation) decision = await startVisit(tabId, url, profile, config);

  if (!decision) decision = redirect;
  if (!decision) return null;
  if (decision.action === 'block') {
    const comeBack = ['time', 'budget', 'schedule', 'pause', 'visits'].includes(decision.reason);
    const blockedUrl = blockedPageUrl(decision.reason, profile.id, comeBack ? url : null);
    // Passing by on the way back isn't an attempt to open the site: not counted.
    if (navigation && !replace && isGoingBack(tabId)) { stepOver(tabId, blockedUrl); return decision; }
    openInTab(tabId, blockedUrl, replace);
    if (settings.analytics.enabled && decision.reason !== 'pause') updateHistory(h => { U.recordHistory(h, profile.id, 0, Date.now(), { block: true }); });
  } else if (decision.action === 'redirect') {
    openInTab(tabId, decision.url, replace);
  }
  return decision;
}

function onNavigation(details, replace) {
  if (details.frameId !== 0 || !/^https?:/.test(details.url)) return;
  enforceSafeSearch(details.tabId, details.url, replace);
  // Read the tab now, before the load commits. In-app navigation (history
  // updates) never counts as arriving.
  const entry = replace ? false : isEntry(details.tabId, details.url);
  enforce(details.tabId, details.url, replace, true, entry);
}

/**
 * Is this page load arriving at the site from outside it? Until the load
 * commits, the tab still shows its previous page: a new tab, another site or
 * one of our pages means arriving; a page on the same site (a reload, a link
 * clicked inside it) does not. Without the "tabs" permission, a page on a
 * site we have no access to reports no URL, which is outside too.
 */
async function isEntry(tabId, url) {
  let prev;
  try {
    prev = (await browser.tabs.get(tabId)).url;
  } catch {
    return true;
  }
  if (!prev || !/^https?:/.test(prev)) return true;
  const settings = await loadSettings();
  const here = U.findProfileForUrl(url, settings);
  const before = U.findProfileForUrl(prev, settings);
  return !here || !before || here.id !== before.id;
}

// ── Content filtering ──────────────────────────────────────
// The blocklists are declarativeNetRequest rules, so the browser blocks a
// listed site (and its images and video on other sites) before any of it
// loads. A blocked page shows the browser's own error, so when a top-level
// load fails on a site Kairos lists, the tab is sent to Kairos's blocked
// page instead. Another extension may have blocked it; the lookup makes
// sure it was one of ours.

const EXPLICIT_RULESET = 'explicit';
const RULE = { YOUTUBE: 1, ALLOW: 2, BLOCK: 3, UNLISTED: 4, EMBEDS: 5, EMBEDS_NOCOOKIE: 6 };
// Which rule wins, highest first: the user's Always allow, the user's own
// blocked sites, sites taken off the list upstream (opt-in updates), then
// the bundled list and sites added upstream.
const PRIORITY = { ALLOW: 4, BLOCK: 3, UNLISTED: 2, LIST: 1 };
const FILTER_TYPES = ['main_frame', 'sub_frame', 'image', 'media'];
const DNR = browser.declarativeNetRequest;

// Rules for downloaded additions to the list start here (one per PER_RULE domains).
const UPDATE_RULE_BASE = 100;
const PER_RULE = 1000;

// The differences are against the list of one version of Kairos; after an
// update they no longer apply until the next check (made right away).
const VERSION = browser.runtime.getManifest ? browser.runtime.getManifest().version : '';

/** The downloaded differences from the bundled list, while updates are on. */
async function blocklistUpdate(settings) {
  if (!settings.contentFilter.explicitUpdates) return null;
  const r = await browser.storage.local.get(STORAGE_KEYS.BLOCKLIST);
  const u = r[STORAGE_KEYS.BLOCKLIST];
  return u && u.version === VERSION && Array.isArray(u.added) && Array.isArray(u.removed) ? u : null;
}

function wantedFilterRules(settings, update) {
  const cf = settings.contentFilter;
  const on = U.filterActive(settings);
  const rules = [];
  if (on && cf.explicit && update) {
    if (update.removed.length) {
      // Taken off the list upstream since this version of Kairos was built.
      rules.push({ id: RULE.UNLISTED, priority: PRIORITY.UNLISTED, action: { type: 'allow' }, condition: { requestDomains: update.removed, resourceTypes: FILTER_TYPES } });
    }
    for (let i = 0; i < update.added.length; i += PER_RULE) {
      rules.push({ id: UPDATE_RULE_BASE + i / PER_RULE, priority: PRIORITY.LIST, action: { type: 'block' }, condition: { requestDomains: update.added.slice(i, i + PER_RULE), resourceTypes: FILTER_TYPES } });
    }
  }
  if (on && cf.safeSearch.youtube) {
    rules.push({
      id: RULE.YOUTUBE, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'YouTube-Restrict', operation: 'set', value: 'Strict' }] },
      condition: { requestDomains: ['youtube.com', 'youtube-nocookie.com'], resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest'] },
    });
  }
  if (on && cf.allowedDomains.length) {
    rules.push({ id: RULE.ALLOW, priority: PRIORITY.ALLOW, action: { type: 'allow' }, condition: { requestDomains: cf.allowedDomains, resourceTypes: FILTER_TYPES } });
  }
  if (on && cf.blockedDomains.length) {
    rules.push({ id: RULE.BLOCK, priority: PRIORITY.BLOCK, action: { type: 'block' }, condition: { requestDomains: cf.blockedDomains, resourceTypes: FILTER_TYPES } });
  }
  // YouTube, only these channels: a video embedded in another website can't
  // be checked, so embeds are blocked while it's on.
  if (U.allowOnlyList(settings, 'youtube')) {
    rules.push({ id: RULE.EMBEDS, priority: PRIORITY.BLOCK, action: { type: 'block' }, condition: { urlFilter: '||youtube.com/embed/', resourceTypes: ['sub_frame'] } });
    rules.push({ id: RULE.EMBEDS_NOCOOKIE, priority: PRIORITY.BLOCK, action: { type: 'block' }, condition: { urlFilter: '||youtube-nocookie.com/embed/', resourceTypes: ['sub_frame'] } });
  }
  return { explicit: on && cf.explicit, rules };
}

/**
 * Close off tabs already open on a website Kairos blocks: the browser's rules
 * only stop new loads. getFrame reads a tab's address without access to the site.
 */
async function closeFilteredTabs() {
  const settings = await loadSettings();
  if (!U.filterActive(settings)) return;
  await Promise.all((await browser.tabs.query({})).map(async (tab) => {
    const frame = await browser.webNavigation.getFrame({ tabId: tab.id, frameId: 0 }).catch(() => null);
    if (!frame || !/^https?:/.test(frame.url)) return;
    const reason = await filterReason(settings, frame.url);
    if (reason) openInTab(tab.id, blockedPageUrl(reason, '', null), true);
  }));
}

/** What decides which websites are blocked: when it changes, open tabs are checked too. */
const filterKey = s => JSON.stringify([U.filterActive(s), s.contentFilter.explicit, s.contentFilter.blockedDomains, s.contentFilter.allowedDomains]);

let filterSync = Promise.resolve();
let appliedFilter = null;
function syncFilterRules() {
  filterSync = filterSync.then(applyFilterRules, applyFilterRules);
  return filterSync;
}

/** Put the rules in force, then close off tabs already on a blocked website. */
async function syncFilter() {
  settingsCache = null; // the popup's change may not have been announced here yet
  await syncFilterRules();
  await closeFilteredTabs().catch(() => {});
  return { ok: true };
}

async function applyFilterRules() {
  if (!DNR) return;
  try {
    await ready;
    const settings = await loadSettings();
    const wanted = wantedFilterRules(settings, await blocklistUpdate(settings));
    const key = JSON.stringify(wanted);
    if (key === appliedFilter) return;
    const enabled = await DNR.getEnabledRulesets();
    if (wanted.explicit !== enabled.includes(EXPLICIT_RULESET)) {
      await DNR.updateEnabledRulesets(wanted.explicit ? { enableRulesetIds: [EXPLICIT_RULESET] } : { disableRulesetIds: [EXPLICIT_RULESET] });
    }
    const existing = (await DNR.getDynamicRules()).map(r => r.id);
    await DNR.updateDynamicRules({ removeRuleIds: existing, addRules: wanted.rules });
    appliedFilter = key;
  } catch (e) {
    appliedFilter = null;
    console.warn('[Kairos] Could not update content filtering rules:', e);
  }
}

ready.then(syncFilterRules);

// The bundled list as a Set, read only when it's needed (a blocked load to
// check, an update to compare).
let explicitDomains = null;
function loadExplicitDomains() {
  if (!explicitDomains) {
    explicitDomains = fetch(browser.runtime.getURL('src/blocklist/explicit-rules.json'))
      .then(r => r.json())
      .then(rules => new Set(rules.flatMap(r => r.condition.requestDomains)))
      .catch((e) => { explicitDomains = null; throw e; });
  }
  return explicitDomains;
}

/** Why Kairos blocks `url`, if it does: 'domain' (the user's own list), 'explicit' (the bundled list) or null. */
async function filterReason(settings, url) {
  if (!U.filterActive(settings)) return null;
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  const cf = settings.contentFilter;
  if (U.domainListed(host, new Set(cf.allowedDomains))) return null;
  if (U.domainListed(host, new Set(cf.blockedDomains))) return 'domain';
  if (!cf.explicit) return null;
  const update = await blocklistUpdate(settings);
  if (update && U.domainListed(host, new Set(update.added))) return 'explicit';
  if (update && U.domainListed(host, new Set(update.removed))) return null;
  if (U.domainListed(host, await loadExplicitDomains())) return 'explicit';
  return null;
}

// ── Keeping the list up to date (opt-in) ───────────────────
// Once a week, the latest versions of the lists the bundled one was built
// from are downloaded, processed the same way (U.compactDomains) and
// compared with the bundled list. Only the differences are kept, as dynamic
// rules. Plain GET requests to GitHub; nothing about the user is sent.

const UPDATE_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
// After a check that didn't work: try again after this long, not on every wake.
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;
const MAX_DIFFERENCE = 50000;
let updating = null;

function updateBlocklist(force = false) {
  if (!updating) updating = runBlocklistUpdate(force).finally(() => { updating = null; });
  return updating;
}

async function runBlocklistUpdate(force) {
  await ready;
  const settings = await loadSettings();
  if (!settings.contentFilter.explicitUpdates || !settings.contentFilter.explicit) return { ok: false, error: 'off' };
  const key = STORAGE_KEYS.BLOCKLIST;
  const previous = (await browser.storage.local.get(key))[key] || {};
  const now = Date.now();
  if (!force && previous.checkedAt) {
    // A good check for this version lasts a week. A failed one waits a few
    // hours before the next try, whatever version it was for: the
    // background wakes many times an hour.
    const since = now - previous.checkedAt;
    if (previous.ok && previous.version === VERSION && since < UPDATE_EVERY_MS) return { ok: true, skipped: true };
    if (!previous.ok && previous.attemptVersion === VERSION && since >= 0 && since < RETRY_AFTER_MS) return { ok: false, skipped: true };
  }
  let result;
  try {
    const all = [];
    for (const src of U.EXPLICIT_SOURCES) {
      const res = await fetch(src.raw('HEAD'), { cache: 'no-store', credentials: 'omit' });
      if (!res.ok) throw new Error(`${src.name}: HTTP ${res.status}`);
      const list = U.parseDomainList(await res.text());
      if (list.length < U.MIN_SOURCE_DOMAINS) throw new Error(`${src.name} was incomplete.`);
      for (const d of list) all.push(d);
    }
    const { domains } = U.compactDomains(all);
    const bundled = await loadExplicitDomains();
    if (domains.length < bundled.size / 2) throw new Error('The downloaded list was much shorter than expected.');
    const latest = new Set(domains);
    const added = domains.filter(d => !bundled.has(d));
    const removed = [...bundled].filter(d => !latest.has(d));
    if (added.length > MAX_DIFFERENCE || removed.length > MAX_DIFFERENCE) throw new Error('The downloaded list changed too much to use; update Kairos instead.');
    result = { checkedAt: now, version: VERSION, ok: true, count: domains.length, added, removed };
  } catch (e) {
    // Keep the last good differences (used only if they're for this version).
    result = { ...previous, checkedAt: now, attemptVersion: VERSION, ok: false, error: e.message || 'The download failed.' };
  }
  await browser.storage.local.set({ [key]: result });
  return { ok: result.ok, error: result.error };
}

ready.then(() => updateBlocklist());
ensureAlarm('kairos-blocklist', 24 * 60);
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'kairos-blocklist') updateBlocklist();
});

browser.webNavigation.onErrorOccurred.addListener(async (details) => {
  if (details.frameId !== 0 || !/^https?:/.test(details.url)) return;
  await ready;
  const settings = await loadSettings();
  const reason = await filterReason(settings, details.url).catch(() => null);
  if (!reason) return;
  openInTab(details.tabId, blockedPageUrl(reason, '', null), true);
  if (settings.analytics.enabled) updateHistory(h => { U.recordHistory(h, '', 0, Date.now(), { block: true }); });
});

async function enforceSafeSearch(tabId, url, replace) {
  await ready;
  const settings = await loadSettings();
  if (!U.filterActive(settings)) return;
  const safe = U.safeSearchUrl(url, settings.contentFilter.safeSearch);
  if (safe) openInTab(tabId, safe, replace);
}

// ── Visits: a pause before opening a site ──────────────────
// A visit starts when a site is opened after 10 minutes without activity on
// it (U.isNewVisit). With a pause set, the new visit first shows the pause
// page; its Continue button asks for a pass, which is only granted once the
// pause has really elapsed (so editing the page can't skip it).

async function startVisit(tabId, url, profile, config) {
  const now = Date.now();
  const pause = config.interventions.entryPauseSeconds || 0;
  const maxVisits = config.interventions.maxVisitsPerDay || 0;
  return updateVisits(async (visits) => {
    if (!U.isNewVisit(visits[profile.id], now)) {
      visits[profile.id] = now;
      return null;
    }
    if (maxVisits && U.visitStatus((await loadTime()).sites[profile.id], config, now).full) {
      return { action: 'block', reason: 'visits' };
    }
    if (pause > 0 || config.interventions.askIntent) {
      await updatePauses(p => { p[tabId] = { siteId: profile.id, url, issuedAt: now, seconds: pause }; });
      return { action: 'block', reason: 'pause' };
    }
    if (!await beginVisit(visits, profile.id, config, now)) return { action: 'block', reason: 'visits' };
    return null;
  });
}

/** Caller holds the visits queue through the daily count and the session update. */
async function beginVisit(visits, siteId, config, now) {
  if (U.isNewVisit(visits[siteId], now) && config.interventions.maxVisitsPerDay) {
    const allowed = await updateTime(time => {
      const st = U.rollPeriod(time.sites[siteId], config.timeLimit, now);
      if (st.visits >= config.interventions.maxVisitsPerDay) return false;
      st.visits++;
      time.sites[siteId] = st;
      return true;
    });
    if (!allowed) return false;
  }
  visits[siteId] = now;
  return true;
}

/** The pause page's Continue: start the visit if the pause has elapsed. */
async function grantPass(tab, siteId, intent) {
  if (!tab) return { ok: false };
  const now = Date.now();
  const rec = await updatePauses((p) => {
    const r = p[tab.id];
    if (!r || r.siteId !== siteId) return null;
    if (now - r.issuedAt < r.seconds * 1000) return { early: true, waitMs: r.seconds * 1000 - (now - r.issuedAt) };
    delete p[tab.id];
    return r;
  });
  if (!rec) return { ok: false };
  if (rec.early) return { ok: false, waitMs: rec.waitMs };
  const config = U.getEffectiveConfig(await loadSettings(), siteId);
  if (!config || !await updateVisits(visits => beginVisit(visits, siteId, config, now))) return { ok: false };
  // What the visit is for: kept for this visit only, in session storage.
  const text = config.interventions.askIntent && typeof intent === 'string' ? intent.trim().slice(0, U.MAX_INTENT) : '';
  await setIntent(siteId, text ? { text, visitAt: now } : null);
  return { ok: true, url: rec.url };
}

// ── What this visit is for (the pause page's question) ─────

function setIntent(siteId, value) {
  return updateIntents((all) => {
    if (value) all[siteId] = value;
    else delete all[siteId];
  });
}

/** Only a tab on the site itself is told what the visit is for. */
async function intentForTab(tab, siteId) {
  if (!tab) return null;
  const profile = U.findProfileForUrl(tab.url, await loadSettings());
  return profile && profile.id === siteId ? getIntent(siteId) : null;
}

/** The answer for the visit still going on, or null (and it's forgotten once the visit is over). */
async function getIntent(siteId) {
  const all = (await sessionArea.get(STORAGE_KEYS.INTENTS))[STORAGE_KEYS.INTENTS] || {};
  const rec = all[siteId];
  if (!rec) return null;
  const visits = (await sessionArea.get(STORAGE_KEYS.VISITS))[STORAGE_KEYS.VISITS] || {};
  const config = U.getEffectiveConfig(await loadSettings(), siteId);
  if (!config || !config.interventions.askIntent || U.isNewVisit(visits[siteId], Date.now())) {
    await setIntent(siteId, null);
    return null;
  }
  return rec.text;
}

// Forget pause pages of closed tabs.
browser.tabs.onRemoved && browser.tabs.onRemoved.addListener((tabId) => {
  goingBack.delete(tabId);
  updatePauses((p) => { delete p[tabId]; });
  return U.withSettingsLock(async () => {
    const key = STORAGE_KEYS.SESSION;
    const session = (await sessionArea.get(key))[key];
    if (session?.tabs?.includes(tabId)) await sessionArea.remove(key);
  });
});

browser.webNavigation.onBeforeNavigate.addListener(d => onNavigation(d, false));
// Going back ends where a page opens: a web page, or the start of a new tab.
// (A blocked page passed on the way says so again before its own step back.)
browser.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId === 0 && !d.url.startsWith(browser.runtime.getURL(''))) goingBack.delete(d.tabId);
});
// Single-page apps only fire history updates for in-app navigation; by then
// the new URL already has its own history entry.
browser.webNavigation.onHistoryStateUpdated.addListener(d => onNavigation(d, true));

// ── Time tracking ──────────────────────────────────────────

// Notifications are optional: Firefox for Android has no notifications API.
// Every use is guarded — a missing API at the top level would stop this
// script before it registers its other listeners.
function notify(id, title, message) {
  if (!browser.notifications) return;
  browser.notifications.create(id, {
    type: 'basic',
    iconUrl: browser.runtime.getURL('icons/icon96.png'),
    title,
    message,
  }).catch(e => console.warn('[Kairos] Notification failed:', e));
}

// Several tabs of one site can count at once (music in one, browsing in
// another). A site never gains more seconds than wall-clock time since the
// last seconds it was credited, so overlapping time counts once. The last
// credit times live in session storage: Chrome stops an idle service worker
// after ~30 s, and in-memory times would let the next reports count twice.
// { id: lastCreditedAt } for sites and the budget.
const updateCredited = mutator => updateKey(STORAGE_KEYS.CREDITED, () => ({}), mutator, sessionArea);

/** Seconds to credit to each id for one report, wall-clock capped. */
function creditSeconds(ids, seconds, now, most = 60) {
  seconds = Math.max(0, Math.min(Number(seconds) || 0, most));
  if (!seconds || !ids.length) return Promise.resolve(ids.map(() => 0));
  return updateCredited((last) => ids.map((id) => {
    const credit = last[id] === undefined ? seconds : Math.min(seconds, Math.max(0, (now - last[id]) / 1000));
    if (credit > 0) last[id] = now;
    return credit;
  }));
}

async function handleHeartbeat(siteId, reported, tab) {
  await ready;
  const settings = await loadSettings();
  const config = U.getEffectiveConfig(settings, siteId);
  if (!config || !config.active) return { state: 'ok', tracking: false };
  // Blocked hours that began while the page was open: normally the
  // once-a-minute alarm sees to it, but Chrome's alarms can stall after the
  // computer's clock has been moved.
  if (tab && U.scheduleBlocksSite(settings, siteId, Date.now())) {
    enforce(tab.id, tab.url, true);
    return { state: 'ok', limited: false, tracking: false };
  }

  const now = Date.now();
  if (reported > 0) await updateVisits(visits => {
    if (visits[siteId]) visits[siteId] = now;
  });
  const inBudget = U.budgetCovers(settings, siteId);
  // The budget counts wall-clock time: two of its sites open at once count once.
  const [seconds, budgetSeconds = 0] = await creditSeconds(inBudget ? [siteId, U.BUDGET_ID] : [siteId], reported, now);
  if (settings.analytics.enabled && seconds > 0) {
    const [browserSeconds] = await creditSeconds([BROWSER_ID], reported, now);
    updateHistory(h => {
      U.recordHistory(h, siteId, seconds, now);
      U.recordBrowserTime(h, browserSeconds, now);
    });
  }
  if (!config.timeLimit.enabled && !inBudget) return { state: 'ok', limited: false, tracking: false };
  const budget = U.budgetConfig(settings);

  const { limit, warn } = await updateTime((time) => {
    const warn = [];
    const count = (id, cfg, secs) => {
      const st = U.addUsage(time.sites[id], cfg, secs, now);
      if (U.timeStatus(st, cfg, now).state === 'warn' && !st.warned) {
        st.warned = true;
        warn.push(id);
      }
      time.sites[id] = st;
    };
    if (config.timeLimit.enabled) count(siteId, config, seconds);
    if (inBudget) count(U.BUDGET_ID, budget, budgetSeconds);
    return { limit: U.limitFor(settings, time, siteId, now), warn };
  });

  if (warn.includes(siteId)) {
    const mins = Math.max(1, Math.ceil(U.timeStatus((await loadTime()).sites[siteId], config, now).remainingSeconds / 60));
    notify(NOTIFY.TIME, 'Time running out', `About ${mins} minute${mins === 1 ? '' : 's'} of ${config.siteName} left today.`);
  }
  if (warn.includes(U.BUDGET_ID)) {
    const mins = Math.max(1, Math.ceil(U.timeStatus((await loadTime()).sites[U.BUDGET_ID], budget, now).remainingSeconds / 60));
    notify(NOTIFY.TIME, 'Time running out', `About ${mins} minute${mins === 1 ? '' : 's'} of today's budget left.`);
  }

  if (limit.state === 'limit' && limit.lockBehavior === 'hard' && tab) {
    openInTab(tab.id, blockedPageUrl(limit.budget ? 'budget' : 'time', siteId, tab.url), true);
  }

  return { ...limit, tracking: true };
}

// ── Time in the browser (part of usage history) ────────────
// No page has to report it: the background looks whenever something changes
// (another window or tab, the person leaving or coming back) and once a
// minute, and counts the time since the last look if the browser was being
// used then. That's when one of its windows has focus and the computer isn't
// idle or locked; a video counts as use. Managed sites count a little more
// (music in a background tab), so their reports add to it as well, and
// creditSeconds keeps the same minute from counting twice.

const BROWSER_ID = '@browser';
const IDLE_SECONDS = 5 * 60;
// Looks come a minute apart. A longer gap means the computer slept.
const MOST_BETWEEN_LOOKS = 90;

/** Is the browser being used right now, and on which website, if that's recorded? */
async function lookAtBrowser(settings) {
  const off = { on: false, host: null, win: null };
  const win = await browser.windows.getLastFocused().catch(() => null);
  if (!win || !win.focused) return off;
  const [tab] = await browser.tabs.query({ active: true, windowId: win.id });
  const idle = browser.idle ? await browser.idle.queryState(IDLE_SECONDS) : 'active';
  if (idle === 'locked' || (idle === 'idle' && !(tab && tab.audible))) return off;
  if (!tab || tab.incognito || settings.analytics.websites === 'off') return { on: true, host: null, win: win.id };
  // getFrame reads a tab's address without access to the site.
  const frame = await browser.webNavigation.getFrame({ tabId: tab.id, frameId: 0 }).catch(() => null);
  return { on: true, host: U.websiteToRecord(settings, frame && frame.url), win: win.id };
}

/**
 * `focused`: the window the browser just said has focus (-1: none of them; a
 * query right then can still say otherwise). `idle`: the person's state just
 * changed. Neither: the once-a-minute look, or another tab or page.
 */
async function countBrowserTime({ focused, idle } = {}) {
  if (!browser.windows) return; // Firefox for Android
  await ready;
  const settings = await loadSettings();
  await updateKey(STORAGE_KEYS.BROWSER, () => ({}), async (last) => {
    const now = Date.now();
    const next = settings.analytics.enabled && focused !== -1 ? await lookAtBrowser(settings) : { on: false, host: null, win: null };
    let seconds = last.on ? Math.max(0, Math.min((now - last.at) / 1000, MOST_BETWEEN_LOOKS)) : 0;
    // Chrome doesn't always say when its windows lose focus. Found out only
    // now, by looking or because the same window has it again, it happened at
    // some time since the last look: count half, which is right on average.
    const unsaid = next.on ? focused !== undefined && focused === last.win : focused !== -1 && !idle;
    if (unsaid) seconds /= 2;
    if (settings.analytics.enabled && seconds > 0) {
      const [credit] = await creditSeconds([BROWSER_ID], seconds, now, MOST_BETWEEN_LOOKS);
      const host = settings.analytics.websites === 'off' ? null : last.host;
      if (credit > 0 || host) await updateHistory((h) => { U.recordBrowserTime(h, credit, now, host, seconds); });
    }
    Object.assign(last, next, { at: now });
  }, sessionArea);
}
const SETTLED = 500;
// Chrome doesn't always say when it loses focus (on Linux never), so there look
// twice as often: its shortest alarm.
const LOOK = 'kairos-look';
async function lookOften() {
  if (!CAN_LOAD_REPLACE && (await loadSettings()).analytics.enabled) await ensureAlarm(LOOK, 0.5);
  else await browser.alarms.clear(LOOK);
}
const lookAgain = why => countBrowserTime(why).catch(e => console.warn('[Kairos] Time in the browser:', e));

if (browser.windows) {
  browser.windows.onFocusChanged.addListener(async (id) => {
    await lookAgain({ focused: id });
    // Coming back to it, Chrome on Windows can say "no window" last.
    if (id === -1) setTimeout(lookAgain, SETTLED);
  });
  if (browser.idle) {
    browser.idle.setDetectionInterval(IDLE_SECONDS);
    browser.idle.onStateChanged.addListener(() => lookAgain({ idle: true }));
  }
  // Which tab is open matters only while websites are recorded.
  const lookAtTab = async () => {
    if ((await loadSettings()).analytics.websites !== 'off') await lookAgain();
  };
  browser.tabs.onActivated.addListener(lookAtTab);
  browser.webNavigation.onCommitted.addListener((d) => { if (d.frameId === 0) lookAtTab(); });
  browser.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'kairos-schedule' || alarm.name === LOOK) return lookAgain(); });
  ready.then(lookOften).catch(() => {});
  lookAgain();
}

/** Forget the websites recorded so far; the totals stay. */
async function forgetWebsites() {
  if (!(await isSessionUnlocked())) return { ok: false, error: 'locked' };
  await updateHistory((h) => { U.forgetWebsites(h); });
  return { ok: true };
}

/** The config that a limit id refers to: a site's, or the budget's. */
function limitConfig(settings, id) {
  return id === U.BUDGET_ID ? U.budgetConfig(settings) : U.getEffectiveConfig(settings, id);
}

/**
 * A site's status: `status` is its own time limit (or the budget's, for
 * BUDGET_ID); `limit` is what actually limits it now (its own limit or the
 * budget); `visits` its visits today.
 */
async function getStatus(siteId) {
  await ready;
  const settings = await loadSettings();
  const config = limitConfig(settings, siteId);
  if (!config) return null;
  const time = await loadTime();
  const now = Date.now();
  return {
    config,
    status: U.timeStatus(time.sites[siteId], config, now),
    limit: siteId === U.BUDGET_ID ? null : U.limitFor(settings, time, siteId, now),
    visits: siteId === U.BUDGET_ID ? null : U.visitStatus(time.sites[siteId], config, now),
  };
}

async function useGrace(siteId) {
  const settings = await loadSettings();
  const config = limitConfig(settings, siteId);
  if (!config) return { ok: false };
  const res = await updateTime((time) => {
    const { siteTime, ok } = U.takeGrace(time.sites[siteId], config, Date.now());
    if (ok) time.sites[siteId] = siteTime;
    return { ok };
  });
  if (res.ok && settings.analytics.enabled) updateHistory(h => { U.recordHistory(h, siteId, 0, Date.now(), { grace: true }); });
  return res;
}

async function dismissSoft(siteId) {
  const settings = await loadSettings();
  const config = limitConfig(settings, siteId);
  if (!config || config.timeLimit.lockBehavior !== 'soft') return { ok: false };
  return updateTime((time) => {
    const st = U.rollPeriod(time.sites[siteId], config.timeLimit, Date.now());
    st.softDismissedUntil = Date.now() + SOFT_SNOOZE_MS;
    time.sites[siteId] = st;
    return { ok: true };
  });
}

async function resetTime(siteId) {
  if (!(await isSessionUnlocked())) return { ok: false, error: 'locked' };
  if (U.committed(await loadSettings(), Date.now())) return { ok: false, error: 'committed' };
  // More time today is less strict than the administrator's locked copy.
  if (U.settingsLocked(await U.readManaged(browser))) return { ok: false, error: 'managed' };
  await updateTime((time) => { delete time.sites[siteId]; });
  return { ok: true };
}

/**
 * A content script found that its page belongs to a blocked account, or,
 * with allowOnly, to an account that isn't allowed (account null: none found).
 */
async function blockAccountPage(tab, siteId, account, allowOnly) {
  if (!tab) return { ok: false };
  await ready;
  const settings = await loadSettings();
  const profile = U.findProfileForUrl(tab.url, settings);
  if (!profile || profile.id !== siteId || !U.filterActive(settings)) return { ok: false };
  if (allowOnly) {
    const allowed = profile.accounts && profile.accounts.allowOnly ? U.allowOnlyList(settings, siteId) : null;
    if (!allowed || (account && allowed.includes(account))) return { ok: false };
    openInTab(tab.id, blockedPageUrl('allowonly', siteId, null), true);
    return { ok: true };
  }
  // Only for a name really on the user's list, on the site the tab is on.
  if (!(settings.contentFilter.accounts[siteId] || []).includes(account)) return { ok: false };
  openInTab(tab.id, blockedPageUrl('account', siteId, null), true);
  return { ok: true };
}

// ── User rules from the element picker ─────────────────────

async function addRuleFromPicker(url, selector, label) {
  await ready;
  const settings = await loadSettings();
  const profile = U.findProfileForUrl(url, settings);
  if (!profile) return { ok: false, error: 'This site isn’t managed by Kairos yet.' };
  try {
    const rule = await U.withSettingsLock(() => updateSettings((s) => {
      const { settings: next, rule } = U.addCustomRule(U.normalizeSettings(s), profile.id, label, selector);
      Object.keys(s).forEach(k => delete s[k]);
      Object.assign(s, next);
      return rule;
    }));
    settingsCache = null;
    return { ok: true, rule, siteName: profile.name };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// ── Custom sites: register content scripts dynamically ─────

const CUSTOM_SCRIPT_ID = 'kairos-custom-sites';
// Root-relative: Firefox resolves script paths against the calling page.
const CUSTOM_SCRIPT_FILES = [
  '/src/shared/compat.js',
  '/src/shared/core.js',
  '/src/content/hide.js',
  '/src/content/text-hide.js',
  '/src/content/tracker.js',
];

/**
 * Finish the toolbar's "Manage this site" once the browser has granted access
 * to it. Called by the popup, and by the grant itself: Chrome closes the popup
 * when it asks. Whichever comes first does it; the other finds nothing pending.
 */
const PENDING_SITE_MS = 5 * 60 * 1000;
let addingSite = Promise.resolve();
function addPendingSite() {
  addingSite = addingSite.then(finishPendingSite, finishPendingSite);
  return addingSite;
}

async function finishPendingSite() {
  await ready;
  const key = STORAGE_KEYS.PENDING_SITE;
  const pending = (await sessionArea.get(key))[key];
  if (!pending || !(Date.now() - pending.at < PENDING_SITE_MS)) return { ok: true };
  if (!await browser.permissions.contains({ origins: [`*://${pending.host}/*`] })) return { ok: false };
  await sessionArea.remove(key);
  try {
    const name = pending.host.split('.').slice(0, -1).join('.') || pending.host;
    await U.withSettingsLock(async () => {
      settingsCache = null;
      const settings = await loadSettings();
      if (!settings.onboardingComplete) return;
      await saveSettings(U.addCustomSite(settings, name.charAt(0).toUpperCase() + name.slice(1), pending.host).settings);
    });
  } catch (e) {
    return { ok: false, error: e.message };
  }
  await syncCustomSiteScripts();
  await browser.tabs.reload(pending.tabId).catch(() => {});
  return { ok: true };
}

let registration = Promise.resolve();
function syncCustomSiteScripts() {
  registration = registration.then(registerCustomSites, registerCustomSites);
  return registration;
}

async function registerCustomSites() {
  if (!browser.scripting || !browser.scripting.registerContentScripts) return;
  try {
    const settings = await loadSettings();
    const patterns = [];
    for (const site of settings.customSites || []) {
      for (const host of site.hosts) patterns.push(`*://${host}/*`, `*://*.${host}/*`);
    }
    const granted = [];
    for (const p of patterns) {
      if (await browser.permissions.contains({ origins: [p] })) granted.push(p);
    }
    const existing = await browser.scripting.getRegisteredContentScripts({ ids: [CUSTOM_SCRIPT_ID] });
    // Already registered for exactly these sites (the usual case on a wake): leave it.
    if (existing.length && granted.length && JSON.stringify([...existing[0].matches || []].sort()) === JSON.stringify([...granted].sort())) return;
    if (existing.length) await browser.scripting.unregisterContentScripts({ ids: [CUSTOM_SCRIPT_ID] });
    if (!granted.length) return;
    await browser.scripting.registerContentScripts([{
      id: CUSTOM_SCRIPT_ID,
      matches: granted,
      js: CUSTOM_SCRIPT_FILES,
      runAt: 'document_start',
    }]);
  } catch (e) {
    console.warn('[Kairos] Could not register custom site scripts:', e);
  }
}

ready.then(syncCustomSiteScripts);
if (browser.permissions && browser.permissions.onAdded) {
  browser.permissions.onAdded.addListener(syncCustomSiteScripts);
  browser.permissions.onAdded.addListener(addPendingSite);
  browser.permissions.onRemoved.addListener(syncCustomSiteScripts);
}

// ── Alarms ─────────────────────────────────────────────────
// This script runs again every time Firefox wakes the background, and
// alarms.create replaces an alarm of the same name — which would push it back
// a full period on every wake. So only create an alarm that isn't there yet.

async function ensureAlarm(name, periodInMinutes) {
  const existing = await browser.alarms.get(name).catch(() => null);
  if (!existing || existing.periodInMinutes !== periodInMinutes) browser.alarms.create(name, { periodInMinutes });
}

// Hourly: the weekly report (spec §6.2.3: Sunday evening) and the end of a
// reset's 24-hour wait. (Named kairos-weekly through 0.6.)
ensureAlarm('kairos-hourly', 60);
browser.alarms.clear('kairos-weekly').catch(() => {});
// Blocked hours: once a minute, close off tabs that were already open when
// the blocked time began (navigation checks only see new page loads). Time in
// the browser is counted then too.
ensureAlarm('kairos-schedule', 1);

browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'kairos-schedule') return;
  await ready;
  const settings = await loadSettings();
  if (!U.scheduleActive(settings, Date.now())) return;
  const tabs = await browser.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  for (const tab of tabs) {
    if (!tab.url) continue;
    const profile = U.findProfileForUrl(tab.url, settings);
    if (profile && U.scheduleBlocksSite(settings, profile.id, Date.now())) enforce(tab.id, tab.url, true);
  }
});

browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'kairos-hourly') return;
  await ready;
  const settings = await loadSettings();
  if (!settings.enabled || !settings.analytics.enabled || !settings.analytics.weeklyReport) return;
  const now = new Date();
  if (now.getDay() !== 0 || now.getHours() < 18) return;
  const weekKey = U.localDateKey(U.weekStart(now.getTime()));

  // Weeks end on Sunday: the 7 days ending today are the whole week.
  const summary = await updateHistory((h) => {
    if (h.lastWeeklyReport === weekKey) return null;
    h.lastWeeklyReport = weekKey;
    return U.lastSevenDays(h, now.getTime());
  });
  if (!summary) return;

  const total = U.formatMinutes(summary.total);
  let change = '';
  if (summary.previousTotal > 0) {
    const pct = Math.round(((summary.total - summary.previousTotal) / summary.previousTotal) * 100);
    change = pct === 0 ? ' — the same as the week before.'
      : pct < 0 ? ` — ${Math.abs(pct)}% less than the week before.` : ` — ${pct}% more than the week before.`;
  }
  const inAll = summary.browserTotal >= 60 ? ` ${U.formatMinutes(summary.browserTotal)} in the browser altogether.` : '';
  notify(NOTIFY.WEEKLY, 'Weekly summary', `${total} on managed sites in the last 7 days${change || '.'}${inAll}`);
});

// A reset started from the lock screen: say when its 24-hour wait is over
// (checked with the hourly alarm).
browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'kairos-hourly') return;
  await ready;
  const key = STORAGE_KEYS.RESET;
  const request = (await browser.storage.local.get(key))[key];
  if (!request || request.notified) return;
  if (U.resetStatus(request, await loadSettings(), Date.now()).state !== 'ready') return;
  await browser.storage.local.set({ [key]: { ...request, notified: true } });
  notify(NOTIFY.RESET, 'Kairos can be reset now', 'The 24-hour wait for the reset started on the lock screen is over. Cancel it there if you didn’t mean to.');
});

if (browser.notifications && browser.notifications.onClicked) {
  browser.notifications.onClicked.addListener((id) => {
    if (id === NOTIFY.RESET) browser.runtime.openOptionsPage();
    if (id === NOTIFY.WEEKLY) {
      browser.tabs.create({ url: browser.runtime.getURL('src/settings/settings.html#insights') });
    }
  });
}

// ── Messages ───────────────────────────────────────────────

browser.runtime.onMessage.addListener((message, sender) => {
  if (!message || typeof message.type !== 'string') return undefined;
  switch (message.type) {
    case 'heartbeat':
      return handleHeartbeat(message.siteId, message.seconds, sender.tab);
    case 'goingBack':
      // Only the blocked page steps back.
      if (sender.tab && (sender.url || '').startsWith(browser.runtime.getURL('src/pages/blocked.html'))) {
        goingBack.set(sender.tab.id, Date.now() + GOING_BACK_MS);
      }
      return Promise.resolve(true);
    case 'checkTab':
      return sender.tab ? enforce(sender.tab.id, sender.tab.url, true) : Promise.resolve(null);
    case 'syncCustomSites':
      return syncCustomSiteScripts();
    case 'addPendingSite':
      return addPendingSite();
    case 'syncFilter':
      return syncFilter();
    case 'getStatus':
      return getStatus(message.siteId);
    case 'useGrace':
      return useGrace(message.siteId);
    case 'dismissSoft':
      return dismissSoft(message.siteId);
    case 'forgetWebsites':
      return forgetWebsites();
    case 'resetTime':
      return resetTime(message.siteId);
    case 'grantPass':
      return grantPass(sender.tab, message.siteId, message.intent);
    case 'getIntent':
      return intentForTab(sender.tab, message.siteId);
    case 'updateBlocklist':
      return updateBlocklist(true);
    case 'blockAccount':
      return blockAccountPage(sender.tab, message.siteId, message.account, message.allowOnly === true);
    case 'addRule':
      return addRuleFromPicker(sender.tab ? sender.tab.url : message.url, message.selector, message.label);
    default:
      return undefined;
  }
});
