/**
 * The General panel: protection, default lock, words, Insights options,
 * security, import/export and reset — plus the notice bar and About.
 */

import { $, el, download, pickJson, toast } from './dom.js';
import { state, commit } from './store.js';
import { renderAll } from './main.js';
import { renderWords } from './words.js';
import { renderBudget } from './budget.js';
import { resetEverything } from './lock.js';
import { startTour } from './tour.js';

const U = globalThis.Kairos;
const { STORAGE_KEYS } = U;

export function renderNotice() {
  const { settings } = state;
  const n = $('notice');
  n.textContent = '';
  if (settings.showMigrationNotice) {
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

  $('session-timeout').value = String(settings.sessionTimeout);

  renderWords();
  renderBudget();

  $('analytics-enabled').checked = settings.analytics.enabled;
  $('analytics-options').hidden = !settings.analytics.enabled;
  $('weekly-report').checked = settings.analytics.weeklyReport;
  $('weekly-goal').value = String(settings.analytics.weeklyGoalMinutes || 0);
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

// ── Import / export / reset ────────────────────────────────

$('export-settings-btn').addEventListener('click', () => {
  const data = U.clone(state.settings);
  delete data.passwordHash;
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
  if (!confirm('Erase all Kairos settings, presets, usage data and your password?')) return;
  await resetEverything();
});
