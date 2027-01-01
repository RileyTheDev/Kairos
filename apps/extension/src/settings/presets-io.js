/**
 * Saving the current setup as a preset, and importing/exporting preset files.
 */

import { $, download, pickJson, toast } from './dom.js';
import { state, commit } from './store.js';
import { renderSitePanel } from './site-panel.js';

const U = globalThis.Kairos;

function freeId(name, taken) {
  let id = 'custom-' + U.slugify(name);
  for (let n = 2; taken(id); n++) id = `custom-${U.slugify(name)}-${n}`;
  return id;
}

export function saveAsPreset(profile, config) {
  const dialog = $('preset-dialog');
  $('preset-name').value = '';
  $('preset-desc').value = '';
  dialog.showModal();
  $('preset-dialog-form').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('preset-name').value.trim();
    if (!name) return;
    const id = freeId(name, x => state.settings.customPresets[x] || profile.presets[x]);
    const preset = U.presetFromEffective(config, name, $('preset-desc').value.trim());
    dialog.close();
    await commit({ type: 'savePreset', site: profile.id, id, preset }, `Saved preset "${name}"`);
    renderSitePanel(profile);
  };
}
$('preset-cancel').addEventListener('click', () => $('preset-dialog').close());

export function exportPreset(config) {
  const p = U.presetFromEffective(config, config.presetName + (config.modified ? ' (modified)' : ''), '');
  download(`kairos-preset-${U.slugify(p.name)}.json`, { kairosPreset: 1, ...p });
}

export async function importPreset(profile) {
  const data = await pickJson();
  if (!data) return;
  if (!data.name || !Array.isArray(data.blockList)) return toast("That file isn't a Kairos preset.");
  // Another site's preset names that site's switches; here it would hide nothing.
  if (data.site !== profile.id) {
    const other = data.site && U.getProfile(data.site, state.settings);
    if (other) return toast(`That preset is for ${other.name}.`);
    if (data.blockList.length && !data.blockList.some(k => profile.features[k])) return toast(`That preset isn’t for ${profile.name}.`);
  }
  const preset = U.sanitizePreset({ ...data, site: profile.id });
  const id = freeId(preset.name, x => state.settings.customPresets[x]);
  await commit({ type: 'addPreset', id, preset }, `Imported "${preset.name}"`);
  renderSitePanel(profile);
}
