/**
 * Kairos settings — entry module.
 *
 * Screens: setup (first run) → lock → settings. Every change is saved
 * immediately; content scripts pick it up via storage.onChanged. Site panels
 * are generated from the registered profiles.
 *
 * Modules: dom (helpers) · store (state, commit, session) · lock · general ·
 * filter · schedule · site-panel · presets-io · custom-sites · tour · insights.
 */

import { $, el } from './dom.js';
import { state, load, joinSession, sessionValid, refreshSession, whenRefused } from './store.js';
import { showSetup, showLock, renderLockReset } from './lock.js';
import { renderGeneral, renderNotice, renderAbout } from './general.js';
import { renderSchedule } from './schedule.js';
import { renderSitePanel } from './site-panel.js';
import { renderCustomSites } from './custom-sites.js';
import { renderInsights } from './insights-panel.js';
import { renderFilter } from './filter.js';
import { startTour } from './tour.js';

const U = globalThis.Kairos;
const C = globalThis.KairosCrypto;
const { STORAGE_KEYS } = U;

// ── Screens ────────────────────────────────────────────────

export function showScreen(id) {
  if (id !== 'settings-screen') {
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  }
  for (const s of ['setup-screen', 'lock-screen', 'wait-screen', 'settings-screen']) $(s).hidden = s !== id;
}

export function showSettings() {
  showScreen('settings-screen');
  renderAll();
  if (!state.settings.tourComplete && !$('tour-dialog').open && $('setup-screen').hidden) startTour();
}

// Any interaction keeps the session alive (throttled).
let lastTouch = 0;
async function touchSession() {
  if ($('settings-screen').hidden || Date.now() - lastTouch < 15000) return;
  lastTouch = Date.now();
  if (!await refreshSession()) showLock();
}
['pointerdown', 'keydown', 'input'].forEach(ev => document.addEventListener(ev, touchSession, true));

setInterval(async () => {
  if (!$('settings-screen').hidden && !(await sessionValid())) showLock(null, { idle: true });
}, 10000);

// ── Tabs ───────────────────────────────────────────────────

function tabs() {
  return [
    { group: 'General' },
    { id: 'general', label: 'General' },
    { id: 'filter', label: 'Content filtering' },
    { id: 'schedule', label: 'Blocked hours' },
    { id: 'insights', label: 'Insights' },
    { id: 'about', label: 'About' },
    { group: 'Sites' },
    ...U.getProfiles(state.settings).map(p => ({ id: p.id, label: p.name, site: true })),
    { id: 'custom-sites', label: '+ Add a site' },
  ];
}

function siteState(siteId) {
  const c = U.getEffectiveConfig(state.settings, siteId);
  if (!c || !c.active) return '';
  return c.toggles.blockSite ? 'blocked' : 'on';
}

export function renderTabs() {
  const bar = $('tab-bar');
  bar.textContent = '';
  for (const t of tabs()) {
    if (t.group) {
      bar.append(el('div', { class: 'nav-group', text: t.group }));
      continue;
    }
    const st = t.site ? siteState(t.id) : null;
    const b = el('button', {
      class: 'tab', role: 'tab', id: `tab-${t.id}`,
      'aria-selected': String(t.id === state.activeTab), 'aria-controls': `panel-${t.id}`,
    }, [
      t.site ? el('span', { class: 'dot ' + st, title: { on: 'Active', blocked: 'Blocked', '': 'Off' }[st] }) : null,
      el('span', { class: 'label', text: t.label }),
    ]);
    b.addEventListener('click', () => selectTab(t.id));
    bar.appendChild(b);
  }
}

// Arrow keys move between sections (tablist pattern).
const narrow = matchMedia('(max-width: 760px)');
const orient = () => $('tab-bar').setAttribute('aria-orientation', narrow.matches ? 'horizontal' : 'vertical');
narrow.addEventListener('change', orient);
orient();

$('tab-bar').addEventListener('keydown', (e) => {
  // Up/Down in the sidebar; Left/Right too, for the strip on narrow screens.
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const list = [...$('tab-bar').querySelectorAll('.tab')];
  const i = list.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
    : (i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
  list[next].focus();
  list[next].click();
});

let shownTab = null;

export function selectTab(id) {
  const changed = shownTab !== id;
  shownTab = id;
  state.activeTab = id;
  for (const t of tabs()) {
    if (t.group) continue;
    const panel = $(`panel-${t.id}`);
    if (panel) panel.hidden = t.id !== id;
    const btn = $(`tab-${t.id}`);
    if (btn) {
      btn.setAttribute('aria-selected', String(t.id === id));
      btn.tabIndex = t.id === id ? 0 : -1;
      if (t.id === id) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // the narrow strip
    }
  }
  if (id === 'insights') renderInsights();
  if (id === 'general' && changed) renderGeneral(); // its "sites with their own changes" line follows edits made elsewhere
  if (changed) window.scrollTo(0, 0); // a re-render of the same panel keeps its place
  try { history.replaceState(null, '', '#' + id); } catch { /* not important */ }
}

// ── Render ─────────────────────────────────────────────────

export function renderAll() {
  // Drop panels of custom sites that no longer exist.
  const ids = new Set(U.getProfiles(state.settings).map(p => `panel-${p.id}`));
  document.querySelectorAll('section.site-panel').forEach((n) => { if (!ids.has(n.id)) n.remove(); });
  renderTabs();
  for (const p of U.getProfiles(state.settings)) renderSitePanel(p);
  renderGeneral();
  renderFilter();
  renderSchedule();
  renderCustomSites();
  renderAbout();
  renderNotice();
  selectTab(tabs().some(t => t.id === state.activeTab) ? state.activeTab : 'general');
}

/** Re-render every site panel (e.g. after a change that affects all of them). */
export function renderSitePanels() {
  for (const p of U.getProfiles(state.settings)) renderSitePanel(p);
}

// ── Start ──────────────────────────────────────────────────

async function init() {
  await load();
  const hashTab = location.hash.slice(1);
  if (hashTab) state.activeTab = hashTab;
  if (!state.settings.onboardingComplete || !C.isValidHash(state.settings.passwordHash)) {
    showSetup();
  } else if (await joinSession()) {
    showSettings();
  } else {
    showLock();
  }
}

/**
 * JSON with object keys sorted. Chrome and Edge hand settings back from
 * storage with their keys in alphabetical order, so a plain JSON.stringify
 * comparison saw our own save as a change made elsewhere.
 */
function canonical(value) {
  return JSON.stringify(value, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]))
    : v));
}

// Keep in sync if settings change elsewhere (the popup's "Turn on", rules saved by the picker).
browser.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'local' && changes[STORAGE_KEYS.RESET]) {
    if (!$('lock-screen').hidden) renderLockReset();
    if (!$('settings-screen').hidden) renderNotice();
  }
  if (area === 'session' && changes[STORAGE_KEYS.SESSION] && !changes[STORAGE_KEYS.SESSION].newValue?.unlocked && !$('settings-screen').hidden) showLock();
  if (area !== 'local' || !changes[STORAGE_KEYS.SETTINGS]) return;
  const incoming = U.withManaged(U.normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue), state.managed);
  if (canonical(incoming) === canonical(state.settings)) return;
  state.settings = incoming;
  if (!state.settings.onboardingComplete) return showSetup();
  if (!$('setup-screen').hidden) return location.reload(); // Kairos Locker set the password after all
  if (!$('settings-screen').hidden) renderAll();
});

whenRefused(() => renderAll());

init();
