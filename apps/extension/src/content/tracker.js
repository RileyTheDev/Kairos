/**
 * Kairos — time tracking & interventions (all supported sites)
 *
 * Counts time only while you are actually on the page — the tab is visible
 * and its window has focus — or while it is playing sound (a video or
 * audio that isn't paused or muted). Reports it to the background,
 * and shows the soft-lock overlay / low-time toast when told to.
 * (Hard locks are enforced by the background redirecting the tab.)
 */

'use strict';

(async function () {
  const U = globalThis.Kairos;
  const initial = await browser.storage.local.get(U.STORAGE_KEYS.SETTINGS);
  const profile = U.findProfileForUrl(location.href, U.normalizeSettings(initial[U.STORAGE_KEYS.SETTINGS]));
  if (!profile) return;

  const TICK_MS = 5000;
  const REPORT_EVERY_MS = 15000;

  let pendingSeconds = 0;
  let lastTick = Date.now();
  let counting = isCounting(); // the state since lastTick
  let lastReport = 0;
  let toastShown = false;
  let overlayHost = null;

  // ── Tracking ─────────────────────────────────────────────

  /**
   * Credit the time since the last tick if the page was counting during it,
   * then look again. Called on a timer and on every visibility / focus
   * change, so time is counted right up to the moment the user leaves.
   */
  function tick() {
    const now = Date.now();
    const elapsed = (now - lastTick) / 1000;
    lastTick = now;
    if (counting) {
      // Cap: a suspended/throttled timer must not count a long gap.
      pendingSeconds += Math.min(elapsed, TICK_MS / 1000 * 2);
    }
    counting = isCounting();
    const due = now - lastReport >= REPORT_EVERY_MS;
    if (due && (counting || pendingSeconds >= 1)) report();
  }

  /** On the page right now: visible and focused, or playing sound. */
  function isCounting() {
    if (document.visibilityState === 'visible' && document.hasFocus()) return true;
    return isPlayingSound();
  }

  function isPlayingSound() {
    for (const m of document.querySelectorAll('video, audio')) {
      if (!m.paused && !m.ended && !m.muted && m.volume > 0 && m.readyState > 2) return true;
    }
    return false;
  }

  async function report() {
    const seconds = Math.round(pendingSeconds);
    pendingSeconds -= seconds;
    lastReport = Date.now();
    try {
      const status = await browser.runtime.sendMessage({ type: 'heartbeat', siteId: profile.id, seconds });
      if (status) react(status);
    } catch {
      // Background restarting; the seconds are lost, which errs in the user's favor.
    }
  }

  // Count up to the moment the user leaves, and not a moment after.
  document.addEventListener('visibilitychange', () => {
    tick();
    if (document.visibilityState === 'hidden' && pendingSeconds >= 1) report();
  });
  window.addEventListener('blur', tick);
  window.addEventListener('focus', tick);
  // Media starting or stopping changes whether a background tab counts.
  for (const type of ['play', 'pause', 'ended', 'volumechange']) document.addEventListener(type, tick, true);

  setInterval(tick, TICK_MS);
  report();
  enforce();

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[U.STORAGE_KEYS.SETTINGS]) enforce();
    if (changes[U.STORAGE_KEYS.TIME] || changes[U.STORAGE_KEYS.SETTINGS]) refreshStatus();
  });

  // Ask the background to apply site blocks / hard locks to this already-open
  // tab (navigation-time checks only catch new page loads).
  function enforce() {
    browser.runtime.sendMessage({ type: 'checkTab' }).catch(() => {});
  }

  async function refreshStatus() {
    try {
      const res = await browser.runtime.sendMessage({ type: 'getStatus', siteId: profile.id });
      if (res && res.config.active && res.limit && res.limit.limited) react(res.limit);
      else removeOverlay();
    } catch { /* ignore */ }
  }

  // ── Reactions ────────────────────────────────────────────

  function react(status) {
    if (status.state === 'limit' && status.lockBehavior === 'soft' && !status.softDismissed) {
      showOverlay(status);
      return;
    }
    removeOverlay();
    // Once per stretch of low time: again after borrowing time, or tomorrow.
    if (status.state !== 'warn') toastShown = false;
    if (status.state === 'warn' && !toastShown) {
      toastShown = true;
      const mins = Math.max(1, Math.ceil(status.remainingSeconds / 60));
      showToast(status.budget ? `About ${mins} min of today's budget left.` : `About ${mins} min of ${profile.name} left today.`);
    }
  }

  function pauseMedia() {
    document.querySelectorAll('video, audio').forEach(m => { try { m.pause(); } catch { /* ignore */ } });
  }

  // ── UI (shadow DOM so the page's CSS can't interfere) ─────

  // Mirrors packages/brand/theme.css (page CSS can't reach into the shadow root).
  const FONT = "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const CSS = `
    :host { all: initial; }
    .backdrop {
      position: fixed; inset: 0; z-index: 2147483647;
      background: rgba(11, 11, 11, 0.96);
      backdrop-filter: blur(8px);
      display: flex; align-items: center; justify-content: center;
      font-family: ${FONT}; color: #ededed; -webkit-font-smoothing: antialiased;
    }
    .card { width: 100%; max-width: 380px; padding: 32px; text-align: center; }
    .motto { font: 600 11px ${FONT}; color: #757575; letter-spacing: 0.16em; text-transform: uppercase; margin: 0 0 14px; }
    h1 { font: 650 26px/1.25 ${FONT}; letter-spacing: -0.02em; margin: 0; color: #ededed; }
    .detail { color: #a0a0a0; margin: 10px 0 0; font-size: 15px; }
    blockquote { margin: 28px 0 0; padding: 0 0 0 14px; border-left: 2px solid #363636; text-align: left;
      font: 15px/1.6 ${FONT}; color: #a0a0a0; }
    cite { display: block; margin-top: 6px; font: normal 12px ${FONT}; color: #757575; }
    .actions { display: flex; flex-direction: column; gap: 10px; margin-top: 32px; }
    button {
      font: 500 14px ${FONT}; padding: 11px 18px; border-radius: 8px; cursor: pointer;
      border: 1px solid #232323; background: #1b1b1b; color: #ededed;
    }
    button:hover { border-color: #363636; }
    button:focus-visible { outline: 2px solid #e0707e; outline-offset: 2px; }
    button.primary { background: #ededed; border-color: #ededed; color: #0b0b0b; font-weight: 600; }
    button.primary:hover { background: #ffffff; border-color: #ffffff; }
    .small { font-size: 12px; color: #757575; margin: 0; }
    .intent {
      position: fixed; left: 16px; bottom: 16px; z-index: 2147483646; max-width: min(360px, calc(100vw - 32px));
      display: flex; align-items: center; gap: 10px;
      background: #131313; border: 1px solid #232323; color: #ededed; border-radius: 999px;
      padding: 6px 6px 6px 14px; font: 13px ${FONT}; box-shadow: 0 4px 16px rgba(0,0,0,0.35);
    }
    .intent span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .intent b { font-weight: 600; color: #a8a8a8; }
    .intent button { padding: 2px 9px; border-radius: 999px; font-size: 13px; line-height: 1.4; }
    .toast {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483647;
      background: #131313; border: 1px solid #232323; border-left: 3px solid #9b2335; color: #ededed; border-radius: 8px;
      padding: 12px 16px; font: 14px ${FONT};
      box-shadow: 0 8px 24px rgba(0,0,0,0.5);
    }
  `;

  function makeHost() {
    const host = document.createElement('kairos-ui');
    // Inline !important beats any stylesheet, so the user's own hide rules
    // (the element picker needs no password) can't hide the time-up notice.
    for (const [prop, value] of [['display', 'block'], ['visibility', 'visible'], ['opacity', '1']]) host.style.setProperty(prop, value, 'important');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);
    (document.body || document.documentElement).appendChild(host);
    return { host, shadow };
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'text') node.textContent = v;
      else if (k === 'onclick') node.addEventListener('click', v);
      else node.setAttribute(k, v);
    }
    for (const c of children || []) if (c) node.appendChild(c);
    return node;
  }

  let lastWordId = null; // so the next overlay shows a different entry

  async function showOverlay(status) {
    pauseMedia();
    if (overlayHost) return;

    const stored = await browser.storage.local.get(U.STORAGE_KEYS.SETTINGS);
    const settings = U.normalizeSettings(stored[U.STORAGE_KEYS.SETTINGS]);
    const config = U.getEffectiveConfig(settings, profile.id);
    if (overlayHost) return;

    const words = config.interventions.playQuote !== false ? U.pickQuote(settings, 'timeUp', lastWordId) : null;
    if (words) lastWordId = words.id;

    const { host, shadow } = makeHost();
    overlayHost = host;

    const actions = el('div', { class: 'actions' }, [
      status.canGrace ? el('button', {
        class: 'primary',
        text: `Borrow ${status.graceMinutes} more minutes`,
        // Two steps: the user acknowledges the cost before borrowing.
        onclick: async (e) => {
          const btn = e.currentTarget;
          if (!btn.dataset.confirm) {
            btn.dataset.confirm = '1';
            btn.textContent = `Yes, take ${status.graceCost} minutes from tomorrow`;
            return;
          }
          const res = await browser.runtime.sendMessage({ type: 'useGrace', siteId: status.limitId || profile.id });
          if (res && res.ok) removeOverlay();
        },
      }) : null,
      status.canGrace ? el('p', {
        class: 'small',
        text: `Costs ${status.graceCost} minutes from tomorrow · ${status.gracesLeft} left this week`,
      }) : null,
      el('button', {
        text: 'Continue anyway (5 min)',
        onclick: async () => {
          await browser.runtime.sendMessage({ type: 'dismissSoft', siteId: status.limitId || profile.id });
          removeOverlay();
        },
      }),
    ]);

    shadow.appendChild(el('div', { class: 'backdrop', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { class: 'card' }, [
        el('p', { class: 'motto', text: 'Kairos' }),
        el('h1', { text: status.budget ? 'Today’s time is up' : `Your time on ${profile.name} is up` }),
        status.resetsAt ? el('p', { class: 'detail', text: `Back in ${U.formatUntil(status.resetsAt, Date.now())}.` }) : null,
        words ? el('blockquote', { text: words.text }, [words.ref ? el('cite', { text: words.ref }) : null]) : null,
        actions,
      ]),
    ]));

    // Keep media paused while the overlay is up, and move keyboard focus into it.
    document.addEventListener('play', pauseWhileLocked, true);
    const first = shadow.querySelector('button');
    if (first) first.focus();
  }

  function pauseWhileLocked(e) {
    if (overlayHost && e.target && typeof e.target.pause === 'function') e.target.pause();
  }

  function removeOverlay() {
    if (!overlayHost) return;
    overlayHost.remove();
    overlayHost = null;
    document.removeEventListener('play', pauseWhileLocked, true);
  }

  // ── What this visit is for (asked on the pause page) ─────
  if (window === window.top) {
    browser.runtime.sendMessage({ type: 'getIntent', siteId: profile.id }).then((text) => {
      if (typeof text !== 'string' || !text) return;
      const { host, shadow } = makeHost();
      shadow.appendChild(el('div', { class: 'intent', role: 'note' }, [
        el('span', {}, [el('b', { text: 'Here to: ' }), document.createTextNode(text)]),
        el('button', { text: '×', 'aria-label': 'Hide', title: 'Hide', onclick: () => host.remove() }),
      ]));
    }).catch(() => {});
  }

  function showToast(text) {
    const { host, shadow } = makeHost();
    shadow.appendChild(el('div', { class: 'toast', role: 'status', text }));
    setTimeout(() => host.remove(), 8000);
  }
})();
