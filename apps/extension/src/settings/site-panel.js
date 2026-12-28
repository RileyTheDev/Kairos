/**
 * One panel per site: header, access, preset, feature switches, the user's
 * own rules, the time limit, and (custom sites) removal.
 */

import { $, el, switchEl, toggleRow, numberRow, selectRow, toast, keepDrafts } from './dom.js';
import { state, commit } from './store.js';
import { renderTabs, renderAll } from './main.js';
import { saveAsPreset, exportPreset, importPreset } from './presets-io.js';
import { removeSite } from './custom-sites.js';

const U = globalThis.Kairos;

export function renderSitePanel(profile) {
  const { settings } = state;
  const panelId = `panel-${profile.id}`;
  let panel = $(panelId);
  const scroll = panel ? panel.scrollTop : 0;
  if (!panel) {
    panel = el('section', { id: panelId, class: 'panel site-panel', role: 'tabpanel', hidden: '' });
    panel.hidden = state.activeTab !== profile.id;
    $('panels').insertBefore(panel, $('panel-custom-sites'));
  }
  const restore = keepDrafts(panel);
  panel.textContent = '';

  const config = U.getEffectiveConfig(settings, profile.id);
  const siteOn = settings.siteEnabled[profile.id] !== false;

  // Header
  panel.append(el('div', { class: 'card' }, [
    el('div', { class: 'row' }, [
      el('div', {}, [
        el('h2', { text: profile.name }),
        el('p', { class: 'muted', text: (profile.hosts || []).join(', ') }),
      ]),
      switchEl(siteOn, async (on) => {
        await commit({ type: 'siteEnabled', site: profile.id, value: on }, `${profile.name} ${on ? 'on' : 'off'}`);
        renderSitePanel(profile);
        renderTabs();
      }, `Filter ${profile.name}`),
    ]),
    !settings.enabled ? el('p', { class: 'warn small', text: 'Protection is off in General, so nothing is applied right now.' }) : null,
  ]));

  // Host access (custom sites, or if the user revoked it in Firefox)
  const access = el('div', { class: 'card access', hidden: '' });
  panel.append(access);
  const origins = profile.hosts.flatMap(h => [`*://${h}/*`, `*://*.${h}/*`]);
  browser.permissions.contains({ origins }).then((ok) => {
    if (ok) return;
    access.append(
      el('h3', { text: 'Kairos can’t reach this site' }),
      el('p', { class: 'muted', text: `The browser hasn’t given Kairos access to ${profile.hosts[0]}, so nothing here is applied yet.` }),
      el('button', {
        class: 'btn btn-primary', text: 'Allow access',
        onclick: () => {
          browser.permissions.request({ origins }).then((granted) => {
            if (granted) { toast('Access granted — reload the site’s tabs.'); access.hidden = true; }
          });
        },
      }),
    );
    access.hidden = false;
  }).catch(() => {});

  panel.append(presetCard(profile, config));

  // Features by category
  const byCat = {};
  for (const [key, f] of Object.entries(profile.features)) (byCat[f.category] = byCat[f.category] || []).push([key, f]);
  for (const cat of profile.categories) {
    const items = byCat[cat.id];
    if (!items) continue;
    panel.append(el('div', { class: 'card' }, [
      el('h3', { text: cat.label }),
      cat === profile.categories[0] ? el('p', { class: 'muted small card-note', text: 'Switched on means hidden (or enforced).' }) : null,
      ...items.map(([key, f]) => toggleRow(f.label, f.description, config.toggles[key], async (on) => {
        await commit({ type: 'override', site: profile.id, group: 'toggles', key, value: on });
        renderSitePanel(profile);
        if (key === 'blockSite') renderTabs();
      })),
    ]));
  }

  panel.append(rulesCard(profile));
  panel.append(openingCard(profile, config));
  panel.append(timeCard(profile, config));

  if (profile.custom) {
    panel.append(el('div', { class: 'card danger-zone' }, [
      el('h3', { text: 'Remove this site' }),
      el('p', { class: 'muted', text: `Stop managing ${profile.name}: its rules and time limit are deleted.` }),
      el('button', { class: 'btn btn-danger', text: `Remove ${profile.name}`, onclick: () => removeSite(profile) }),
    ]));
  }

  restore();
  panel.scrollTop = scroll;
}

function presetCard(profile, config) {
  const { settings } = state;
  const presets = U.listPresets(settings, profile.id);
  const select = el('select', { class: 'select', 'aria-label': 'Preset' });
  const builtin = el('optgroup', { label: 'Built-in' });
  const custom = el('optgroup', { label: 'Your presets' });
  for (const p of presets) {
    (p.type === 'builtin' ? builtin : custom).append(el('option', { value: p.id, text: p.name }));
  }
  select.append(builtin);
  if (custom.children.length) select.append(custom);
  select.value = config.presetId;
  select.addEventListener('change', async () => {
    if (config.modified && !confirm('Switching presets discards your changes to the current one. Continue?')) {
      select.value = config.presetId;
      return;
    }
    await commit({ type: 'preset', site: profile.id, presetId: select.value }, `Preset: ${select.selectedOptions[0].textContent}`);
    renderSitePanel(profile);
  });

  const current = presets.find(p => p.id === config.presetId);
  const isCustom = current && current.type === 'custom';

  const actions = el('div', { class: 'btn-row' }, [
    config.modified ? el('button', {
      class: 'btn', text: 'Discard changes',
      onclick: async () => {
        await commit({ type: 'discardOverrides', site: profile.id }, 'Changes discarded');
        renderSitePanel(profile);
      },
    }) : null,
    isCustom && config.modified ? el('button', {
      class: 'btn', text: 'Update preset',
      onclick: async () => {
        const preset = U.presetFromEffective(config, current.name, current.description);
        await commit({ type: 'savePreset', site: profile.id, id: config.presetId, preset }, `Updated "${current.name}"`);
        renderSitePanel(profile);
      },
    }) : null,
    el('button', { class: 'btn', text: 'Save as new preset', onclick: () => saveAsPreset(profile, config) }),
    isCustom ? el('button', {
      class: 'btn btn-danger', text: 'Delete preset',
      onclick: async () => {
        if (!confirm(`Delete the preset "${current.name}"?`)) return;
        await commit({ type: 'deletePreset', id: config.presetId }, 'Preset deleted');
        renderAll();
      },
    }) : null,
    el('button', { class: 'btn', text: 'Export', title: 'Download this configuration as a preset file', onclick: () => exportPreset(config) }),
    el('button', { class: 'btn', text: 'Import…', onclick: () => importPreset(profile) }),
  ]);

  return el('div', { class: 'card' }, [
    el('h3', { text: 'Preset' }),
    el('div', { class: 'preset-line' }, [
      select,
      config.modified ? el('span', { class: 'badge', text: 'modified' }) : null,
    ]),
    el('p', { class: 'muted', text: current ? current.description : '' }),
    !isCustom && !Object.keys(settings.customPresets || {}).length
      ? el('p', { class: 'muted small', text: 'Change any switch below, then “Save as new preset” to keep your own setup.' }) : null,
    actions,
  ]);
}

/** Before the site opens: a pause, and a daily visit limit. */
function openingCard(profile, config) {
  const iv = config.interventions;
  const set = key => async (value) => {
    await commit({ type: 'override', site: profile.id, group: 'interventions', key, value: Number(value) });
    renderSitePanel(profile);
  };
  return el('div', { class: 'card' }, [
    el('h3', { text: 'Opening the site' }),
    el('p', { class: 'muted small card-note', text: 'A visit starts when you open the site after 10 minutes away from it.' }),
    selectRow('Pause before opening', iv.entryPauseSeconds || 0,
      U.ENTRY_PAUSES.map(s => [s, s ? `${s} seconds` : 'Off']), set('entryPauseSeconds'),
      'A short wait, then “Continue”, at the start of each visit.'),
    toggleRow('Ask what I’m here to do', 'Before each visit. Your answer stays in a corner of the site until you leave, and isn’t kept after.',
      !!iv.askIntent, async (on) => {
        await commit({ type: 'override', site: profile.id, group: 'interventions', key: 'askIntent', value: on });
        renderSitePanel(profile);
      }),
    selectRow('Visits per day', iv.maxVisitsPerDay || 0,
      [[0, 'No limit'], ...[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map(n => [n, String(n)])], set('maxVisitsPerDay'),
      'After that many visits, the site is blocked until tomorrow.'),
  ]);
}

function timeCard(profile, config) {
  const tl = config.timeLimit;
  const iv = config.interventions;
  const set = (group, key) => async (value) => {
    await commit({ type: 'override', site: profile.id, group, key, value });
    renderSitePanel(profile);
  };

  // Today's time is only counted for a site with a time limit; without one,
  // the usage history (if it's on) has it.
  const usage = el('p', { class: 'muted small', text: '' });
  if (tl.enabled) {
    usage.textContent = 'Loading usage…';
    browser.runtime.sendMessage({ type: 'getStatus', siteId: profile.id }).then((res) => {
      if (!res) return;
      const s = res.status;
      usage.textContent = `Today: ${U.formatMinutes(s.usedSeconds)} used of ${U.formatMinutes(s.allowanceSeconds)}.`;
    }).catch(() => { usage.textContent = ''; });
  } else if (state.settings.analytics.enabled) {
    browser.storage.local.get(U.STORAGE_KEYS.HISTORY).then((r) => {
      const today = U.historyDays(r[U.STORAGE_KEYS.HISTORY], 1, Date.now())[0];
      usage.textContent = `Today: ${U.formatMinutes(today.sites[profile.id] || 0)}.`;
    }).catch(() => {});
  }
  // The time store also holds today's visits (a visit limit counts them).
  const counted = tl.enabled || iv.maxVisitsPerDay > 0;

  const body = [
    el('h3', { text: 'Daily time limit' }),
    toggleRow('Limit my time on ' + profile.name, 'Counted while the site is the tab in front of you, or while it plays sound.', tl.enabled, set('timeLimit', 'enabled')),
  ];
  if (tl.enabled) {
    const gradual = tl.stepMinutes > 0;
    const regrade = (step, goal, start) => async () => {
      await commit({ type: 'gradual', site: profile.id, step, goal, start });
      renderSitePanel(profile);
    };
    const nextText = !gradual ? ''
      : tl.nextStepAt
        ? `Today: ${tl.dailyMinutes} minutes. ${Math.max(tl.goalMinutes, tl.dailyMinutes - tl.stepMinutes)} from ${new Date(tl.nextStepAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}, down ${tl.stepMinutes} each week to ${tl.goalMinutes}.`
        : `Today: ${tl.dailyMinutes} minutes, the goal.`;
    body.push(
      // With a gradual limit, a new amount starts the steps again from today.
      numberRow(gradual ? 'Minutes per day (today)' : 'Minutes per day', tl.dailyMinutes, 1, 1440,
        gradual ? v => regrade(tl.stepMinutes, Math.min(tl.goalMinutes, v), v)() : set('timeLimit', 'dailyMinutes')),
      selectRow('Lower it each week', tl.stepMinutes || 0,
        U.GRADUAL_STEPS.map(n => [n, n ? `By ${n} minutes` : 'No']),
        v => regrade(Number(v), gradual ? tl.goalMinutes : Math.min(30, tl.dailyMinutes))(),
        nextText || 'A limit that shrinks a little every week until it reaches your goal.'),
      gradual ? numberRow('Until it reaches (minutes)', tl.goalMinutes, 1, tl.dailyMinutes, v => regrade(tl.stepMinutes, v)()) : null,
      selectRow('When time runs out', tl.lockBehavior, [
        ['soft', 'Soft — show a reminder I can dismiss'],
        ['hard', 'Hard — block the site'],
      ], set('timeLimit', 'lockBehavior')),
      selectRow('Day resets', tl.resetMode, [
        ['calendar', 'At midnight'],
        ['rolling', '24 hours after first use'],
      ], set('timeLimit', 'resetMode')),
      numberRow('Warn me when this many minutes are left', tl.warningMinutes, 0, 60, set('timeLimit', 'warningMinutes')),
      toggleRow('Allow borrowing grace time', `Borrowed minutes cost ${iv.graceCostMultiplier}× from the next day; at most ${iv.maxGracePerWeek} times a week.`, iv.enableGrace, set('interventions', 'enableGrace')),
      iv.enableGrace ? numberRow('Grace period (minutes)', tl.gracePeriodMinutes, 1, 120, set('timeLimit', 'gracePeriodMinutes')) : null,
      state.settings.reminders.words.length
        ? toggleRow('Show your own words', 'From General → Your own words, where you chose to show them.', iv.playQuote !== false, set('interventions', 'playQuote'))
        : null,
    );
  }
  if (counted || state.settings.analytics.enabled) body.push(el('div', { class: 'row usage' }, [
    usage,
    counted ? el('button', {
      class: 'btn', text: tl.enabled ? "Reset today's time" : "Reset today's visits",
      onclick: async () => {
        await commit({ type: 'resetTime', site: profile.id }, tl.enabled ? 'Time reset' : 'Visits reset');
        renderSitePanel(profile);
      },
    }) : null,
  ]));
  return el('div', { class: 'card' }, body);
}

// ── The user's own hide rules ──────────────────────────────

function rulesCard(profile) {
  const rules = (state.settings.customRules && state.settings.customRules[profile.id]) || [];
  const run = async (change, message) => {
    await commit(change, message);
    renderSitePanel(profile);
  };

  const list = rules.map(rule => el('div', { class: 'row toggle-row rule-row' }, [
    el('div', { class: 'grow' }, [el('span', { text: rule.label }), el('code', { class: 'block', text: rule.selector })]),
    switchEl(rule.enabled !== false, on => run({ type: 'ruleEnabled', site: profile.id, id: rule.id, value: on }), `Hide ${rule.label}`),
    el('button', {
      class: 'btn', text: 'Remove', title: 'Remove this rule',
      onclick: () => run({ type: 'removeRule', site: profile.id, id: rule.id }, 'Rule removed'),
    }),
  ]));

  const label = el('input', { type: 'text', 'data-draft': 'rule-name', placeholder: 'Name, e.g. “Trending box”', maxlength: '80', 'aria-label': 'Rule name' });
  const selector = el('input', { type: 'text', 'data-draft': 'rule-selector', placeholder: 'CSS selector, e.g. #trending', 'aria-label': 'CSS selector', required: '' });
  const err = el('p', { class: 'error', hidden: '' });
  const form = el('form', { class: 'add-rule' }, [label, selector, el('button', { type: 'submit', class: 'btn', text: 'Add rule' })]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      U.addCustomRule(state.settings, profile.id, label.value, selector.value); // throws on bad input
      document.createDocumentFragment().querySelector(selector.value.trim()); // throws if invalid CSS
      const change = { type: 'addRule', site: profile.id, label: label.value, selector: selector.value };
      label.value = selector.value = '';
      await run(change, 'Rule added');
    } catch (ex) {
      err.textContent = ex instanceof DOMException ? 'That isn’t a valid CSS selector.' : ex.message;
      err.hidden = false;
    }
  });

  return el('div', { class: 'card' }, [
    el('h3', { text: 'Your rules' }),
    el('p', { class: 'muted small', text: rules.length
      ? 'Hide rules added for this site. Switched on means hidden.'
      : 'Nothing yet. The easiest way to add one: open this site, click the Kairos toolbar button, and choose “Hide an element on this page”.' }),
    ...list,
    form,
    err,
  ]);
}
