/**
 * Kairos — settings changes
 *
 * Unlocked edits apply immediately through applyChange.
 *
 * Change types:
 *   { type: 'set', values: { 'dotted.path': value, … } }   plain values (words, Insights, lock timeout…)
 *   { type: 'master', value }                               protection on/off
 *   { type: 'override', site, group, key, value }           a switch, time-limit or grace value on a site
 *   { type: 'siteEnabled', site, value }
 *   { type: 'preset', site, presetId }                      switch preset (drops the site's changes)
 *   { type: 'discardOverrides', site }
 *   { type: 'resetSites' }                                  every site back to Default
 *   { type: 'savePreset', site, id, preset }                save/update a preset and use it on the site
 *   { type: 'addPreset', id, preset }                       imported preset
 *   { type: 'deletePreset', id }
 *   { type: 'addRule', site, label, selector } / { type: 'ruleEnabled', site, id, value } / { type: 'removeRule', site, id }
 *   { type: 'addSite', name, host } / { type: 'removeSite', site }
 *   Blocked hours (`schedule` is a schedule id):
 *   { type: 'scheduleEnabled', schedule, value } / { type: 'scheduleSlots', schedule, slots, enable }
 *   { type: 'scheduleSite', schedule, site, value }      value: the schedule covers the site
 *   { type: 'scheduleScope', schedule, mode }            'except' (all but listed) / 'only' (listed); clears the list
 *   { type: 'scheduleAdd', schedule, name } / { type: 'scheduleRename', schedule, name } / { type: 'scheduleDelete', schedule }
 *   Content filtering (`list`: 'words' | 'blockedDomains' | 'allowedDomains' | 'accounts', which also takes `site`):
 *   { type: 'filterAdd', list, value, site } / { type: 'filterRemove', list, value, site }
 *   { type: 'import', settings }                            replace everything but the password
 *   { type: 'reset' }                                       erase everything
 *   { type: 'resetTime', site }                             today's time on a site back to zero (background)
 *
 * Classic script: adds to globalThis.Kairos. Load after core.js.
 */

'use strict';

(function (U) {
  // Extension pages and the background share an origin. Hold its lock across
  // the entire storage read, edit and write.
  function withSettingsLock(work) {
    return navigator.locks.request('kairos-settings', work);
  }

  // ── Applying ────────────────────────────────────────────

  function setPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    for (const k of keys.slice(0, -1)) {
      if (!o[k] || typeof o[k] !== 'object') o[k] = {};
      o = o[k];
    }
    o[keys[keys.length - 1]] = value;
  }

  function findSchedule(s, change) {
    const sch = (s.schedules || []).find(x => x.id === change.schedule);
    if (!sch) throw new Error('No such schedule');
    return sch;
  }

  /** The settings after `change`. Never mutates `settings`. */
  function applyChange(settings, change) {
    const s = U.clone(settings);
    const site = change.site;
    switch (change.type) {
      case 'set':
        for (const [path, value] of Object.entries(change.values || {})) setPath(s, path, value);
        break;
      case 'master':
        s.enabled = !!change.value;
        break;
      case 'override':
        return U.setOverride(s, site, change.group, change.key, change.value);
      case 'siteEnabled':
        if (change.value) delete s.siteEnabled[site];
        else s.siteEnabled[site] = false;
        break;
      case 'preset':
        s.websitePresets[site] = change.presetId;
        delete s.siteOverrides[site];
        break;
      case 'discardOverrides':
        delete s.siteOverrides[site];
        break;
      case 'resetSites':
        s.websitePresets = {};
        s.siteOverrides = {};
        break;
      case 'savePreset':
        s.customPresets[change.id] = U.sanitizePreset(change.preset);
        s.websitePresets[site] = change.id;
        delete s.siteOverrides[site];
        break;
      case 'addPreset':
        s.customPresets[change.id] = U.sanitizePreset(change.preset);
        break;
      case 'deletePreset':
        delete s.customPresets[change.id];
        // Sites using it go back to Default; their changes were relative to this preset.
        for (const [id, presetId] of Object.entries(s.websitePresets)) {
          if (presetId !== change.id) continue;
          delete s.websitePresets[id];
          delete s.siteOverrides[id];
        }
        break;
      case 'addRule':
        return U.addCustomRule(s, site, change.label, change.selector).settings;
      case 'ruleEnabled': {
        const rule = ((s.customRules || {})[site] || []).find(r => r.id === change.id);
        if (rule) rule.enabled = !!change.value;
        break;
      }
      case 'removeRule': {
        const list = ((s.customRules || {})[site] || []).filter(r => r.id !== change.id);
        if (list.length) s.customRules[site] = list;
        else if (s.customRules) delete s.customRules[site];
        break;
      }
      case 'addSite':
        return U.addCustomSite(s, change.name, change.host).settings;
      case 'removeSite':
        return U.removeCustomSite(s, site);
      case 'scheduleEnabled':
        findSchedule(s, change).enabled = !!change.value;
        break;
      case 'scheduleSlots': {
        const sch = findSchedule(s, change);
        sch.slots = change.slots.slice();
        if (change.enable) sch.enabled = true;
        break;
      }
      case 'scheduleSite': {
        const sch = findSchedule(s, change);
        sch.scope.sites = sch.scope.sites.filter(id => id !== site);
        // Listed means covered in 'only' mode, left out in 'except' mode.
        if (!!change.value === (sch.scope.mode === 'only')) sch.scope.sites.push(site);
        break;
      }
      case 'scheduleScope': {
        const sch = findSchedule(s, change);
        if (sch.scope.mode !== change.mode) sch.scope = { mode: change.mode === 'only' ? 'only' : 'except', sites: [] };
        break;
      }
      case 'scheduleAdd':
        if (s.schedules.length >= U.MAX_SCHEDULES) throw new Error(`At most ${U.MAX_SCHEDULES} schedules.`);
        if (s.schedules.some(x => x.id === change.schedule)) break;
        s.schedules.push(U.normalizeSchedule({ id: change.schedule, name: change.name }));
        break;
      case 'scheduleRename':
        findSchedule(s, change).name = String(change.name || '').trim().slice(0, 40) || 'Blocked hours';
        break;
      case 'scheduleDelete':
        s.schedules = s.schedules.filter(x => x.id !== change.schedule);
        if (!s.schedules.length) s.schedules = U.normalizeSchedules([]);
        break;
      case 'filterAdd':
      case 'filterRemove': {
        if (!U.FILTER_LISTS.includes(change.list)) throw new Error('Unknown list: ' + change.list);
        const cf = s.contentFilter;
        const isAccounts = change.list === 'accounts';
        if (isAccounts && !U.getProfile(site, s)) throw new Error('No such site');
        const value = isAccounts ? U.normalizeAccountName(change.value)
          : change.list === 'words' ? U.normalizeFilterWord(change.value)
            : U.normalizeHost(change.value);
        if (!value) throw new Error(isAccounts ? 'That doesn’t look like an account name.' : change.list === 'words' ? 'Type a word or phrase.' : 'That doesn’t look like a website address.');
        const list = isAccounts ? (cf.accounts[site] || []) : cf[change.list];
        const next = list.filter(v => v !== value);
        if (change.type === 'filterAdd') {
          if (next.length >= U.MAX_FILTER_ENTRIES) throw new Error(`At most ${U.MAX_FILTER_ENTRIES} entries.`);
          next.push(value);
        }
        if (!isAccounts) cf[change.list] = next;
        else if (next.length) cf.accounts[site] = next;
        else delete cf.accounts[site];
        break;
      }
      case 'import': {
        const imported = U.normalizeSettings(change.settings);
        imported.customPresets = Object.fromEntries(
          Object.entries(imported.customPresets || {}).map(([id, p]) => [id, U.sanitizePreset(p)]));
        imported.passwordHash = s.passwordHash;
        imported.recoveryHash = s.recoveryHash; // never from a file
        imported.onboardingComplete = true;
        imported.tourComplete = true;
        return imported;
      }
      case 'reset':
        return U.normalizeSettings({});
      case 'resetTime':
        break; // the time store is changed in changeEffects
      default:
        throw new Error('Unknown change: ' + change.type);
    }
    return s;
  }

  // ── Side effects outside the settings object ────────────

  /** Run after a change is applied, from any extension context. */
  async function changeEffects(change, before, api = globalThis.browser) {
    if (change.type === 'removeSite' || change.type === 'reset' || change.type === 'import') {
      const after = applyChange(before, change);
      const origins = sites => sites.flatMap(site => site.hosts.flatMap(h => [`*://${h}/*`, `*://*.${h}/*`]));
      const retained = new Set(origins(after.customSites));
      const removed = origins(before.customSites).filter(origin => !retained.has(origin));
      if (removed.length) await api.permissions.remove({ origins: removed });
    }
    if (change.type === 'reset') {
      const K = U.STORAGE_KEYS;
      await api.storage.local.remove([K.TIME, K.SESSION, K.HISTORY, K.BLOCKLIST, K.RESET]);
      if (api.storage.session) {
        await api.storage.session.remove(K.SESSION);
        await api.storage.session.set({ mm_visits: {}, mm_pauses: {}, mm_credited: {} });
      }
    }
    // 'resetTime' changes the time store, which only the background writes:
    // the settings page asks it to, the background applies it.
  }

  Object.assign(U, { withSettingsLock, applyChange, changeEffects });
})(globalThis.Kairos);
