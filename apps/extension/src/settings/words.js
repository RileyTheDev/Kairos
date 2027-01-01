/**
 * General → Your own words: a list of short texts (with an optional
 * attribution), one picked at random wherever the user chose to show them.
 * Import/export as a text file (one per line, "text — attribution") or JSON.
 */

import { $, el, toast, download, pickFile, keepDrafts } from './dom.js';
import { state, commit } from './store.js';
import { renderSitePanels } from './main.js';

const U = globalThis.Kairos;

const PLACES = [
  ['timeUp', 'When a time limit runs out', 'The reminder overlay and the time-up page.'],
  ['pause', 'On the pause before opening a site', 'If a site has a pause set.'],
  ['blocked', 'On blocked pages', 'Blocked sites, feeds and blocked hours.'],
];

let editingId = null;

async function saveWords(words, message) {
  await commit({ type: 'set', values: { 'reminders.words': U.normalizeWords(words) } }, message);
  renderWords();
  // Site pages show "Show your own words" only when there are words.
  renderSitePanels();
}

export function renderWords() {
  const card = $('words-card');
  const { words, showOn } = state.settings.reminders;
  const editing = editingId && words.find(w => w.id === editingId);
  if (!editing) editingId = null;
  const restore = keepDrafts(card);
  card.textContent = '';

  // One draft per entry, so "Edit" and "Cancel" don't bring back other text.
  const text = el('textarea', { 'data-draft': `text-${editingId}`, rows: '2', maxlength: '400', placeholder: 'A note, a reason, a quote', 'aria-label': 'Text', required: '' });
  const ref = el('input', { 'data-draft': `ref-${editingId}`, type: 'text', maxlength: '80', placeholder: 'Attribution (optional)', 'aria-label': 'Attribution' });
  if (editing) { text.value = editing.text; ref.value = editing.ref; }

  const form = el('form', { class: 'stack wide words-form' }, [
    text,
    el('div', { class: 'row words-form-row' }, [
      ref,
      editing ? el('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: () => { editingId = null; renderWords(); } }) : null,
      el('button', { type: 'submit', class: 'btn btn-primary', text: editing ? 'Save' : 'Add' }),
    ]),
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const entry = { text: text.value, ref: ref.value };
    if (!entry.text.trim()) return;
    if (!editing && words.length >= U.MAX_WORDS) return toast(`At most ${U.MAX_WORDS} entries.`);
    const next = editing ? words.map(w => (w.id === editing.id ? { ...entry, id: w.id } : w)) : [...words, entry];
    if (next.length > U.normalizeWords(next).length) return toast('That text is already there.');
    text.value = ref.value = '';
    editingId = null;
    await saveWords(next, editing ? 'Saved' : 'Added');
  });

  // (A null child would be appended as the text "null": filter them out.)
  card.append(...[
    el('h2', { text: 'Your own words' }),
    el('p', { class: 'muted', text: words.length
      ? 'One is picked at random each time, not the same one twice in a row.'
      : 'Optional: short texts of your own — a note, a reason, a quote. One is picked at random each time.' }),
    words.length ? el('div', { class: 'words-list' }, words.map(w => el('div', { class: 'row toggle-row word-row' + (w.id === editingId ? ' editing' : '') }, [
      el('div', { class: 'grow' }, [
        el('span', { class: 'word-text', text: w.text }),
        w.ref ? el('span', { class: 'muted small block', text: '— ' + w.ref }) : null,
      ]),
      el('button', { class: 'btn', text: 'Edit', onclick: () => { editingId = w.id; renderWords(); $('words-card').querySelector('textarea').focus(); } }),
      el('button', {
        class: 'btn', text: 'Delete', 'aria-label': `Delete “${w.text.slice(0, 40)}”`,
        onclick: () => saveWords(words.filter(x => x.id !== w.id), 'Deleted'),
      }),
    ]))) : null,
    form,
    el('h3', { class: 'words-places', text: 'Show them' }),
    ...PLACES.map(([key, label, desc]) => {
      const id = `words-show-${key}`;
      const input = el('input', { type: 'checkbox', id });
      input.checked = !!showOn[key];
      input.addEventListener('change', async () => {
        await commit({ type: 'set', values: { [`reminders.showOn.${key}`]: input.checked } });
      });
      return el('div', { class: 'row toggle-row' }, [
        el('label', { for: id }, [el('span', { text: label }), el('span', { class: 'muted small block', text: desc })]),
        el('label', { class: 'switch' }, [input, el('span')]),
      ]);
    }),
    el('div', { class: 'btn-row' }, [
      el('button', { class: 'btn', text: 'Import…', title: 'A text file (one per line, “text — attribution”) or an exported JSON file', onclick: importWords }),
      words.length ? el('button', { class: 'btn', text: 'Export', onclick: exportWords }) : null,
    ]),
  ].filter(Boolean));
  restore();
}

function exportWords() {
  download(`kairos-words-${U.localDateKey(Date.now())}.txt`, U.wordsToText(state.settings.reminders.words));
}

async function importWords() {
  const text = await pickFile('.txt,.json,text/plain,application/json');
  if (text === null) return;
  let incoming;
  try {
    const data = JSON.parse(text);
    incoming = U.normalizeWords(Array.isArray(data) ? data : data.words || (data.reminders && data.reminders.words));
  } catch {
    incoming = U.parseWordsText(text);
  }
  if (!incoming.length) return toast('Nothing to import in that file.');
  const have = new Set(state.settings.reminders.words.map(w => w.text));
  const added = incoming.filter(w => !have.has(w.text)).map(({ text: t, ref }) => ({ text: t, ref }));
  const room = U.MAX_WORDS - state.settings.reminders.words.length;
  await saveWords([...state.settings.reminders.words, ...added.slice(0, Math.max(0, room))],
    added.length ? `Imported ${Math.min(added.length, room)}` : 'Already there');
}
