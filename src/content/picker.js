/**
 * Kairos — element picker
 *
 * Injected on demand from the toolbar popup. Hover to highlight, click (or
 * tap, on a phone) to choose; Larger / Smaller (or ↑/↓) widen or narrow the
 * choice; Enter or "Hide it" saves a rule for this site; Esc cancels. The rule is a CSS selector, so it keeps
 * working after reloads.
 *
 * Saving only ever adds a rule (making things stricter), so it doesn't need
 * the settings password. Removing a rule happens in settings.
 */

'use strict';

(function () {
  if (window.__kairosPicker) return;
  window.__kairosPicker = true;

  const host = document.createElement('kairos-picker');
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .box { position: fixed; pointer-events: none; z-index: 2147483646;
        border: 2px solid #ededed; background: rgba(255, 255, 255, 0.1); border-radius: 3px; transition: all 60ms; }
      .panel { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 2147483647;
        box-sizing: border-box; width: min(594px, 92vw); background: #131313; color: #ededed; border: 1px solid #232323; border-radius: 12px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.6); padding: 14px 16px;
        font: 14px/1.4 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
      .title { font-weight: 650; font-size: 15px; letter-spacing: -0.01em; margin-bottom: 6px; }
      .muted { color: #a0a0a0; font-size: 12px; }
      code { display: block; margin: 8px 0; padding: 6px 8px; background: #1b1b1b; border-radius: 6px;
        font: 12px 'Fira Code', Consolas, monospace; color: #ededed; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      input { width: 100%; box-sizing: border-box; font: inherit; color: #ededed; background: #1b1b1b;
        border: 1px solid #232323; border-radius: 8px; padding: 7px 10px; margin: 6px 0 10px; }
      input:focus { outline: none; border-color: #757575; }
      .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
      .size { margin-right: auto; display: flex; gap: 8px; }
      button { font: inherit; font-size: 13px; padding: 7px 14px; border-radius: 8px; cursor: pointer;
        border: 1px solid #232323; background: #1b1b1b; color: #ededed; }
      button:hover { border-color: #363636; }
      button.primary { background: #ededed; border-color: #ededed; color: #0b0b0b; font-weight: 600; }
      button:disabled { opacity: 0.5; cursor: default; }
      [hidden] { display: none; }
      @media (pointer: coarse) { button { min-height: 44px; padding: 10px 16px; font-size: 14px; } }
      .msg { margin-top: 8px; font-size: 13px; }
      .err { color: #e0707e; }
    </style>
    <div class="box" hidden></div>
    <div class="panel">
      <div class="title">Hide an element</div>
      <div class="muted" id="hint">Click or tap the thing you want gone. Esc to cancel.</div>
      <code id="sel" hidden></code>
      <div id="form" hidden>
        <input id="label" placeholder="Name it (e.g. “Sidebar suggestions”)" maxlength="80">
      </div>
      <div class="row">
        <span class="size" id="size" hidden>
          <button id="larger" title="Select the area around it (↑)">Larger</button>
          <button id="smaller" title="Select a smaller area inside it (↓)">Smaller</button>
        </span>
        <button id="cancel">Cancel</button>
        <button id="save" class="primary" disabled>Hide it</button>
      </div>
      <div class="msg" id="msg" hidden></div>
    </div>`;
  document.documentElement.appendChild(host);

  const $ = id => shadow.getElementById(id);
  const box = shadow.querySelector('.box');
  let hovered = null;
  let chosen = null;
  let widened = []; // the elements "Larger" came from, so "Smaller" can go back
  const touch = matchMedia('(pointer: coarse)').matches;

  // ── Selector generation ──────────────────────────────────

  const STABLE_ATTRS = ['data-testid', 'data-test-id', 'data-e2e', 'data-pagelet', 'aria-label', 'role', 'name'];
  const looksGenerated = s => /\d{3,}|^[a-z]{1,3}\d|[A-Z0-9]{6,}|^x[a-z0-9]{5,}$|__|--[a-z0-9]{5,}/.test(s);
  const esc = s => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));
  // Saved rules can't contain braces (they become a style sheet), and values
  // with backslashes or line breaks are skipped rather than escaped.
  const usable = s => !looksGenerated(s) && !/[{}\\\n\r\f]/.test(s);

  function part(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id && usable(el.id)) return `${tag}#${esc(el.id)}`;
    for (const attr of STABLE_ATTRS) {
      const v = el.getAttribute(attr);
      if (v && v.length <= 60 && usable(v)) return `${tag}[${attr}="${v.replace(/"/g, '\\"')}"]`;
    }
    const classes = Array.from(el.classList).filter(usable).slice(0, 2);
    if (classes.length) return tag + classes.map(c => '.' + esc(c)).join('');
    return tag;
  }

  function unique(sel) {
    try { return document.querySelectorAll(sel).length; } catch { return Infinity; }
  }

  /** Shortest selector (up to 5 levels) that matches the element, preferring few matches. */
  function selectorFor(el) {
    let sel = part(el);
    let node = el;
    for (let depth = 0; depth < 5 && unique(sel) > 1 && node.parentElement && node.parentElement !== document.body; depth++) {
      node = node.parentElement;
      sel = `${part(node)} > ${sel}`;
    }
    if (unique(sel) > 1) {
      // Fall back to position among siblings for the target itself.
      const parent = el.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter(c => c.tagName === el.tagName);
        if (sameTag.length > 1) sel = `${sel}:nth-of-type(${sameTag.indexOf(el) + 1})`;
      }
    }
    return sel;
  }

  // ── UI ───────────────────────────────────────────────────

  function frame(el) {
    if (!el) { box.hidden = true; return; }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    box.hidden = false;
  }

  function choose(el) {
    chosen = el;
    frame(el);
    const sel = selectorFor(el);
    const count = unique(sel);
    $('sel').textContent = sel;
    $('sel').title = sel;
    $('sel').hidden = false;
    $('hint').textContent = `Matches ${count} element${count === 1 ? '' : 's'} on this page.`;
    $('form').hidden = false;
    $('size').hidden = false;
    $('larger').disabled = !canWiden();
    $('smaller').disabled = !widened.length && !el.firstElementChild;
    $('save').disabled = false;
    // On a phone, focusing would open the keyboard over the page.
    if (!touch) $('label').focus();
  }

  const canWiden = () => !!(chosen && chosen.parentElement && chosen.parentElement !== document.body && chosen.parentElement !== document.documentElement);
  function larger() {
    if (!canWiden()) return;
    widened.push(chosen);
    choose(chosen.parentElement);
  }
  function smaller() {
    if (!chosen) return;
    const back = widened.pop();
    const next = back && chosen.contains(back) ? back : chosen.firstElementChild;
    if (next) choose(next);
  }

  const isOurs = el => el === host || host.contains(el);

  function onMove(e) {
    if (chosen) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || isOurs(el)) return;
    hovered = el;
    frame(el);
  }

  function onClick(e) {
    if (e.composedPath().includes(host)) return;
    e.preventDefault();
    e.stopPropagation();
    // A tap (no hover on a phone) or, after a choice, a click elsewhere picks the element under it.
    const el = document.elementFromPoint(e.clientX, e.clientY) || hovered;
    if (el && !isOurs(el)) { widened = []; choose(el); }
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); cleanup(); return; }
    // Let a focused button handle Enter through its native click action.
    if (e.composedPath().includes(host) && shadow.activeElement?.tagName === 'BUTTON') return;
    if (!chosen) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault(); larger();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault(); smaller();
    } else if (e.key === 'Enter') {
      e.preventDefault(); save();
    }
  }

  async function save() {
    if (!chosen || $('save').disabled) return;
    $('save').disabled = true;
    const selector = $('sel').textContent;
    const res = await browser.runtime.sendMessage({ type: 'addRule', selector, label: $('label').value.trim() }).catch(e => ({ ok: false, error: e.message }));
    const msg = $('msg');
    msg.hidden = false;
    if (res && res.ok) {
      msg.className = 'msg';
      msg.textContent = `Hidden on ${res.siteName}. Manage your rules in Kairos settings.`;
      box.hidden = true;
      setTimeout(cleanup, 1600);
    } else {
      msg.className = 'msg err';
      msg.textContent = (res && res.error) || 'Could not save the rule.';
      $('save').disabled = false;
    }
  }

  function cleanup() {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    host.remove();
    window.__kairosPicker = false;
  }

  // Keys typed into the picker stay in the picker. Without this they bubble
  // out to the page with the picker as their target, which isn't a text field
  // to the page, so its shortcuts fire (on YouTube: f, k, / while typing a name).
  for (const type of ['keydown', 'keyup', 'keypress']) shadow.addEventListener(type, e => e.stopPropagation());

  $('cancel').addEventListener('click', cleanup);
  $('larger').addEventListener('click', larger);
  $('smaller').addEventListener('click', smaller);
  $('save').addEventListener('click', save);
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
})();
