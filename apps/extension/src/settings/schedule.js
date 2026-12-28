/**
 * The Blocked hours panel: one or more named schedules, each with a week
 * grid, a range form, quick fills and the sites it covers.
 */

import { $, el, toggleRow, toast } from './dom.js';
import { state, commit } from './store.js';

const U = globalThis.Kairos;

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // rows: Monday first
let paint = null; // The active pointer and its uncommitted schedule edits.
let focusCell = { day: 1, slot: 0 };
let currentId = null; // the schedule shown

const slotLabel = U.slotLabel;
const schedule = () => state.settings.schedules.find(x => x.id === currentId) || state.settings.schedules[0];

function buildScheduleGrid() {
  const grid = $('schedule-grid');
  if (grid.childElementCount) return;
  grid.append(el('div', { class: 'corner' }));
  for (let h = 0; h < 24; h++) {
    grid.append(el('button', {
      class: 'hour', type: 'button', 'data-hour': String(h), tabindex: '-1',
      title: `Toggle ${slotLabel(h * 2)} – ${slotLabel((h * 2 + 2) % 48)} on every day`,
      text: h % 3 === 0 ? `${h % 12 || 12}${h < 12 ? 'a' : 'p'}` : '',
    }));
  }
  for (const day of DAY_ORDER) {
    grid.append(el('button', { class: 'day', type: 'button', 'data-day': String(day), tabindex: '-1', text: DAY_NAMES[day].slice(0, 3), title: `Toggle all of ${DAY_NAMES[day]}` }));
    for (let slot = 0; slot < U.SLOTS_PER_DAY; slot++) {
      grid.append(el('div', { class: 'cell' + (slot % 2 ? ' half' : ''), role: 'gridcell', 'data-day': String(day), 'data-slot': String(slot), tabindex: '-1' }));
    }
  }

  const cellAt = (x, y) => {
    const n = document.elementFromPoint(x, y);
    return n && n.classList.contains('cell') ? n : null;
  };
  const cellOf = (row, slot) => grid.querySelector(`.cell[data-day="${DAY_ORDER[row]}"][data-slot="${slot}"]`);
  /** Every cell on the straight line between two: a quick drag is only reported at a few points. */
  const cellsBetween = (a, b) => {
    const [r0, s0, r1, s1] = [a, b].flatMap(c => [DAY_ORDER.indexOf(Number(c.dataset.day)), Number(c.dataset.slot)]);
    const steps = Math.max(Math.abs(r1 - r0), Math.abs(s1 - s0), 1);
    return Array.from({ length: steps + 1 }, (_, i) => cellOf(Math.round(r0 + (r1 - r0) * i / steps), Math.round(s0 + (s1 - s0) * i / steps)));
  };
  const setCell = (cell, value) => {
    paint.rows[cell.dataset.day][cell.dataset.slot] = value ? '1' : '0';
    cell.classList.toggle('blocked', value);
  };
  grid.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('.cell');
    if (paint || !cell || e.button !== 0) return;
    e.preventDefault();
    const sch = schedule();
    grid.setPointerCapture(e.pointerId);
    paint = { pointerId: e.pointerId, scheduleId: sch.id, rows: sch.slots.map(r => r.split('')), last: cell, value: sch.slots[cell.dataset.day][cell.dataset.slot] !== '1' };
    setCell(cell, paint.value);
  });
  grid.addEventListener('pointermove', (e) => {
    if (paint?.pointerId !== e.pointerId) return;
    const cell = cellAt(e.clientX, e.clientY);
    if (!cell || cell === paint.last) return;
    for (const c of cellsBetween(paint.last, cell)) setCell(c, paint.value);
    paint.last = cell;
  });
  grid.addEventListener('pointerup', (e) => {
    if (paint?.pointerId !== e.pointerId) return;
    const { rows, scheduleId } = paint;
    paint = null;
    if (schedule().id === scheduleId) saveSlots(rows.map(r => r.join('')));
    else paintGrid();
  });
  const discard = (e) => {
    if (paint?.pointerId !== e.pointerId) return;
    paint = null;
    paintGrid();
  };
  grid.addEventListener('pointercancel', discard);
  grid.addEventListener('lostpointercapture', discard);

  grid.addEventListener('click', (e) => {
    const day = e.target.closest('.day');
    const hour = e.target.closest('.hour');
    if (!day && !hour) return;
    const rows = schedule().slots.map(r => r.split(''));
    if (day) {
      const d = Number(day.dataset.day);
      const value = rows[d].includes('0') ? '1' : '0';
      rows[d] = rows[d].map(() => value);
    } else {
      const a = Number(hour.dataset.hour) * 2;
      const all = rows.every(r => r[a] === '1' && r[a + 1] === '1');
      for (const r of rows) { r[a] = r[a + 1] = all ? '0' : '1'; }
    }
    saveSlots(rows.map(r => r.join('')));
  });

  // Keyboard: arrows move, Space/Enter toggles.
  grid.addEventListener('keydown', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    let row = DAY_ORDER.indexOf(Number(cell.dataset.day));
    let slot = Number(cell.dataset.slot);
    if (e.key === 'ArrowRight') slot = Math.min(47, slot + 1);
    else if (e.key === 'ArrowLeft') slot = Math.max(0, slot - 1);
    else if (e.key === 'ArrowDown') row = Math.min(6, row + 1);
    else if (e.key === 'ArrowUp') row = Math.max(0, row - 1);
    else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      const rows = schedule().slots.map(r => r.split(''));
      rows[cell.dataset.day][slot] = rows[cell.dataset.day][slot] === '1' ? '0' : '1';
      saveSlots(rows.map(r => r.join('')));
      return;
    } else return;
    e.preventDefault();
    focusCell = { day: DAY_ORDER[row], slot };
    paintGrid();
    grid.querySelector(`.cell[data-day="${focusCell.day}"][data-slot="${slot}"]`).focus();
  });
}

const run = async (change, message) => {
  await commit({ ...change, schedule: schedule().id }, message);
  renderSchedule();
};

async function saveSlots(slots, message, enable) {
  await commit({ type: 'scheduleSlots', schedule: schedule().id, slots, enable: !!enable }, message);
  renderSchedule();
}

function paintGrid() {
  const sch = schedule();
  for (const cell of $('schedule-grid').querySelectorAll('.cell')) {
    const day = Number(cell.dataset.day);
    const slot = Number(cell.dataset.slot);
    const blocked = sch.slots[day][slot] === '1';
    cell.classList.toggle('blocked', blocked);
    cell.tabIndex = day === focusCell.day && slot === focusCell.slot ? 0 : -1;
    cell.setAttribute('aria-label', `${DAY_NAMES[day]} ${slotLabel(slot)}, ${blocked ? 'blocked' : 'allowed'}`);
  }
}

function renderChips() {
  const { schedules } = state.settings;
  const bar = $('schedule-chips');
  bar.textContent = '';
  for (const sch of schedules) {
    bar.append(el('button', {
      type: 'button', role: 'tab', class: 'chip' + (sch.enabled ? ' on' : ''),
      'aria-selected': String(sch.id === schedule().id),
      title: sch.enabled ? 'On' : 'Off',
      onclick: () => { currentId = sch.id; renderSchedule(); },
    }, [el('span', { class: 'dot' + (sch.enabled ? ' on' : '') }), el('span', { text: sch.name })]));
  }
  if (schedules.length < U.MAX_SCHEDULES) {
    bar.append(el('button', { type: 'button', class: 'chip add', text: '+ New schedule', onclick: addSchedule }));
  }
}

async function addSchedule() {
  const name = (prompt('Name the new schedule (e.g. “Work”, “Weekends”):', '') || '').trim();
  if (!name) return;
  const id = 's' + Date.now().toString(36);
  await commit({ type: 'scheduleAdd', schedule: id, name }, `Added “${name}”`);
  currentId = id;
  renderSchedule();
}

$('schedule-rename').addEventListener('click', async () => {
  const name = (prompt('Rename this schedule:', schedule().name) || '').trim();
  if (name && name !== schedule().name) await run({ type: 'scheduleRename', name }, 'Renamed');
});

$('schedule-delete').addEventListener('click', async () => {
  const sch = schedule();
  const only = state.settings.schedules.length === 1;
  if (!confirm(only ? `Clear “${sch.name}”? It is the only schedule, so it is emptied and turned off.` : `Delete the schedule “${sch.name}”?`)) return;
  await commit({ type: 'scheduleDelete', schedule: sch.id }, only ? 'Cleared' : 'Deleted');
  currentId = null;
  renderSchedule();
});

$('schedule-scope').addEventListener('change', async (e) => {
  await run({ type: 'scheduleScope', mode: e.target.value }, e.target.value === 'only' ? 'Now choose the sites below' : 'Covers every site again');
});

export function renderSchedule() {
  const { settings } = state;
  buildScheduleGrid();
  renderChips();
  const sch = schedule();
  currentId = sch.id;
  $('schedule-name').textContent = sch.name;
  $('schedule-delete').textContent = settings.schedules.length > 1 ? 'Delete schedule' : 'Clear schedule';
  $('schedule-scope').value = sch.scope.mode;
  $('schedule-enabled').checked = sch.enabled;
  $('panel-schedule').classList.toggle('schedule-off', !sch.enabled);
  paintGrid();

  const hours = U.scheduleHours(sch);
  $('schedule-total').textContent = hours ? `${hours % 1 ? hours.toFixed(1) : hours} hours a week marked.` : 'No hours marked.';
  renderStatus();

  const list = $('schedule-sites');
  list.textContent = '';
  for (const p of U.getProfiles(settings)) {
    list.append(toggleRow(p.name, settings.siteEnabled[p.id] === false ? 'Off for this site, so not blocked.' : null,
      U.scheduleCovers(sch, p.id),
      on => run({ type: 'scheduleSite', site: p.id, value: on }, on ? `${p.name} blocked during these hours` : `${p.name} left out`)));
  }
}

/** "Blocking now, until …": the only part that changes with the time. */
function renderStatus() {
  const { settings } = state;
  const sch = schedule();
  const status = $('schedule-status');
  status.textContent = U.scheduleStatusText(settings, Date.now(), sch);
  status.classList.toggle('active', sch.enabled && settings.enabled && U.scheduleActive(settings, Date.now(), sch));
}

$('schedule-enabled').addEventListener('change', async (e) => {
  await run({ type: 'scheduleEnabled', value: e.target.checked }, `${schedule().name} ${e.target.checked ? 'on' : 'off'}`);
});

const toMinutes = (v) => { const [h, m] = String(v).split(':').map(Number); return h * 60 + (m || 0); };

$('schedule-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const blocked = e.submitter ? e.submitter.dataset.paint === '1' : true;
  const days = [...$('schedule-form').querySelectorAll('.days input:checked')].map(i => Number(i.value));
  if (!days.length) { toast('Pick at least one day'); return; }
  const from = toMinutes($('schedule-from').value);
  const to = toMinutes($('schedule-to').value);
  // The same start and end is the whole day (paintSchedule spills over into the next).
  const sch = U.paintSchedule(schedule(), days, from, to, blocked);
  await saveSlots(sch.slots, blocked ? 'Hours blocked' : 'Hours allowed');
});

document.querySelectorAll('[data-fill]').forEach(b => b.addEventListener('click', async () => {
  const kind = b.dataset.fill;
  if (kind === 'clear' && !confirm('Clear every blocked hour?')) return;
  // Quick fills add to what's marked; "Clear all" starts over.
  let sch = kind === 'clear'
    ? { ...schedule(), slots: U.emptySlots() }
    : schedule();
  if (kind === 'nights') sch = U.paintSchedule(sch, [0, 1, 2, 3, 4, 5, 6], 22 * 60 + 30, 8 * 60, true);
  // Sunday–Thursday nights, into Monday–Friday mornings.
  if (kind === 'school-nights') sch = U.paintSchedule(sch, [0, 1, 2, 3, 4], 22 * 60, 7 * 60, true);
  if (kind === 'workday') sch = U.paintSchedule(sch, [1, 2, 3, 4, 5], 9 * 60, 17 * 60, true);
  if (kind === 'sundays') sch = U.paintSchedule(sch, [0], 0, 0, true);
  await saveSlots(sch.slots, kind === 'clear' ? 'Cleared' : 'Hours added', kind !== 'clear');
}));

// Keep the status line current while the page is open (only the line: a full
// redraw would take keyboard focus away and repaint a drag in progress).
setInterval(() => { if (state.activeTab === 'schedule' && state.settings) renderStatus(); }, 60000);
