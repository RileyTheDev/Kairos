/**
 * "+ Add a site": the list of added sites, adding one, removing one.
 */

import { $, el, showError } from './dom.js';
import { state, commit } from './store.js';
import { selectTab, renderAll } from './main.js';

const U = globalThis.Kairos;

export function renderCustomSites() {
  const { settings } = state;
  const list = $('custom-site-list');
  list.textContent = '';
  if (!settings.customSites.length) {
    list.append(el('p', { class: 'muted', text: 'No sites added yet.' }));
    return;
  }
  for (const site of settings.customSites) {
    const c = U.getEffectiveConfig(settings, site.id);
    const status = !c.active ? 'Off' : c.toggles.blockSite ? 'Blocked'
      : c.timeLimit.enabled ? `${c.timeLimit.dailyMinutes} min/day` : c.presetName;
    list.append(el('div', { class: 'row toggle-row site-row' }, [
      el('div', { class: 'grow' }, [el('strong', { text: site.name }), el('code', { class: 'block', text: site.hosts.join(', ') })]),
      el('span', { class: 'muted small', text: status }),
      el('button', { class: 'btn', text: 'Settings', onclick: () => selectTab(site.id) }),
    ]));
  }
}

// permissions.request must run straight from the user's click, before any await.
$('add-site-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = $('add-site-error');
  err.hidden = true;
  const host = U.normalizeHost($('add-site-domain').value);
  const name = $('add-site-name').value || host;
  let result;
  try {
    if (!host) throw new Error('That doesn’t look like a website address.');
    result = U.addCustomSite(state.settings, name, host); // validates (duplicates, built-in sites)
  } catch (ex) {
    return showError(err, ex.message);
  }
  browser.permissions.request({ origins: [`*://${host}/*`, `*://*.${host}/*`] }).then(async (granted) => {
    if (!granted) return showError(err, 'Kairos needs access to the site to manage it.');
    await commit({ type: 'addSite', name, host }, `Added ${result.site.name}`);
    $('add-site-form').reset();
    state.activeTab = result.site.id;
    renderAll();
  });
});

export async function removeSite(profile) {
  if (!confirm(`Stop managing ${profile.name}? Its rules and settings will be deleted.`)) return;
  await commit({ type: 'removeSite', site: profile.id }, `${profile.name} removed`);
  state.activeTab = 'custom-sites';
  renderAll();
}
