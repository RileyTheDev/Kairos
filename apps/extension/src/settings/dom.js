/**
 * Small DOM helpers shared by the settings modules.
 */

export const $ = id => document.getElementById(id);

/** el('div', { class, text, onclick, style, …attributes }, [children]) — null/undefined/false attributes are skipped. */
export function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k === 'onclick') node.addEventListener('click', v);
    else node.setAttribute(k, v);
  }
  for (const c of children || []) if (c) node.append(c);
  return node;
}

/**
 * Before a card is redrawn: remember what's half-typed in it (fields marked
 * `data-draft`), which one has the cursor, and which lists are open
 * (`details[data-draft]`). Returns a function that puts it all back.
 */
export function keepDrafts(container) {
  const drafts = [...container.querySelectorAll('[data-draft]')].map(n => ({
    key: n.dataset.draft,
    open: n.open,
    value: n.value,
    focused: n === document.activeElement,
    selection: n === document.activeElement ? [n.selectionStart, n.selectionEnd] : null,
  }));
  return () => {
    for (const d of drafts) {
      const n = container.querySelector(`[data-draft="${CSS.escape(d.key)}"]`);
      if (!n) continue;
      if (n.tagName === 'DETAILS') { n.open = d.open; continue; }
      if (d.value) n.value = d.value;
      if (d.focused) {
        n.focus({ preventScroll: true });
        n.setSelectionRange(...d.selection);
      }
    }
  };
}

/** Choose `value`, adding it to the list if it isn't there (an edited settings file). */
export function setSelect(select, value, text = String(value)) {
  if (![...select.options].some(o => o.value === String(value))) select.append(el('option', { value: String(value), text }));
  select.value = String(value);
}

let uid = 0;

export function switchEl(checked, onChange, label) {
  const input = el('input', { type: 'checkbox', id: `sw-${++uid}`, 'aria-label': label || null });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, [input, el('span')]);
}

export function toggleRow(label, description, checked, onChange) {
  const sw = switchEl(checked, onChange, label);
  return el('div', { class: 'row toggle-row' }, [
    el('label', { for: sw.firstChild.id }, [
      el('span', { text: label }),
      description ? el('span', { class: 'muted small block', text: description }) : null,
    ]),
    sw,
  ]);
}

export function numberRow(label, value, min, max, onChange) {
  const input = el('input', { type: 'number', min: String(min), max: String(max), step: '1', class: 'num', id: `num-${++uid}` });
  input.value = String(value);
  input.addEventListener('change', () => {
    const v = Math.round(Number(input.value));
    if (!Number.isFinite(v) || v < min || v > max) { input.value = String(value); return toast(`Enter a number from ${min} to ${max}.`); }
    onChange(v);
  });
  return el('div', { class: 'row toggle-row' }, [el('label', { for: input.id, text: label }), input]);
}

export function selectRow(label, value, options, onChange, description) {
  const select = el('select', { class: 'select', id: `sel-${++uid}` });
  for (const [v, text] of options) select.append(el('option', { value: String(v), text }));
  setSelect(select, value);
  select.addEventListener('change', () => onChange(select.value));
  return el('div', { class: 'row toggle-row' }, [
    el('label', { for: select.id }, [
      el('span', { text: label }),
      description ? el('span', { class: 'muted small block', text: description }) : null,
    ]),
    select,
  ]);
}

export function showError(node, message) {
  node.className = 'error';
  node.textContent = message;
  node.hidden = false;
}

let toastTimer = null;
export function toast(message) {
  const t = $('toast');
  // An open dialog covers the rest of the page: show it in there, until the dialog closes.
  const dialog = document.querySelector('dialog[open]');
  if (dialog && t.parentElement !== dialog) {
    dialog.append(t);
    dialog.addEventListener('close', () => document.body.append(t), { once: true });
  }
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

export function download(filename, data) {
  const url = URL.createObjectURL(new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)],
    { type: typeof data === 'string' ? 'text/plain' : 'application/json' }));
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ask for a file; resolves with its text (or null). */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      resolve(file ? await file.text() : null);
    });
    input.click();
  });
}

export async function pickJson() {
  const text = await pickFile('application/json,.json');
  if (text === null) return null;
  try { return JSON.parse(text); } catch { toast('That file is not valid JSON.'); return null; }
}
