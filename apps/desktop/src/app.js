// Kairos Locker's window: a few short screens (Stage D, 4.1). Plain ES module,
// no framework. Every change goes through the Rust commands in gui.rs, which
// ask for the administrator password themselves.

import S from './strings/en.js';

const invoke = window.__TAURI__?.core?.invoke ?? demoInvoke;

const $screen = document.getElementById('screen');
const $actions = document.getElementById('actions');
const $steps = document.getElementById('steps');

const ui = {
  overview: null,
  screen: 'loading',
  browsers: new Set(),
  protections: new Set(),
  dns: null, // the family-safe DNS service, or null (off by default)
  password: '', // Kairos's new password, until it's hashed on Continue
  passwordAgain: '',
  passwordHash: null, // null keeps the one already set
  settings: null, // a new copy of Kairos's settings; null keeps the one already set, '' takes it away
  settingsLocked: true, // Kairos may not be looser than the copy; on by default (owner's decision)
  guard: true, // on by default (owner's decision)
  guardFirstRun: 5, // minutes a new browser gets for its welcome pages
  devtools: true, // turned off unless they choose otherwise (owner's decision, 2026-12-30)
  report: null,
  error: null,
  details: null,
  open: [], // locked browsers still open after locking in
  closing: false,
  update: null, // the update check's last answer: { newer } or { error }
};

// ── DOM helpers ──────────────────────────────────────────

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
  return node;
}

function button(label, onclick, kind = '') {
  return el('button', { type: 'button', class: `btn ${kind}`.trim(), onclick }, label);
}

function link(label, url) {
  return el('a', {
    href: url,
    onclick: e => {
      e.preventDefault();
      invoke('open_link', { url }).catch(() => {});
    },
  }, label);
}

function show(step, content, actions = []) {
  $steps.replaceChildren(...S.steps.map((name, i) => el('li', {
    class: i === step ? 'current' : i < step ? 'past' : '',
    'aria-current': i === step ? 'step' : false,
  }, name)));
  $steps.hidden = step < 0;
  $screen.replaceChildren(...[].concat(content).filter(c => c != null && c !== false));
  $actions.replaceChildren(...actions.filter(Boolean));
  $screen.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

const go = screen => { ui.screen = screen; render(); };

// ── Family-safe DNS (opt-in, off by default) ─────────────

const DNS_DEFAULT = 'cloudflare';

/** The switch; turning it on shows the services and the trade-offs. */
function dnsSection() {
  // The gentler service first; it's the one the switch starts with.
  const services = Object.entries(ui.overview.dns).sort(([a], [b]) => (b === DNS_DEFAULT) - (a === DNS_DEFAULT));
  const more = el('div', { hidden: !ui.dns }, [
    el('fieldset', {}, [
      el('legend', { class: 'small' }, S.dns.choose),
      ...services.map(([id, s]) => el('label', { class: 'choice service' }, [
        el('input', { type: 'radio', name: 'dns', value: id, checked: ui.dns === id, onchange: () => { ui.dns = id; } }),
        el('span', {}, [
          s.name,
          el('span', { class: 'muted small block' }, [s.blocks, ' ', link(S.dns.privacy, s.privacy)]),
        ]),
      ])),
    ]),
    el('ul', { class: 'plain small muted' }, S.dns.tradeoffs.map(t => el('li', {}, t))),
    ui.overview.dnsComputer ? null : el('p', { class: 'note small' }, S.dns.browsersOnly),
  ]);
  const box = el('input', {
    type: 'checkbox', id: 'dns', checked: Boolean(ui.dns),
    onchange: () => {
      ui.dns = box.checked ? DNS_DEFAULT : null;
      more.querySelectorAll('input').forEach(i => { i.checked = i.value === ui.dns; });
      more.hidden = !box.checked;
    },
  });
  return el('div', { class: 'rows' }, el('div', { class: 'row' }, [
    box,
    el('div', { class: 'row-main dns' }, [
      el('label', { for: 'dns' }, S.dns.label),
      el('span', { class: 'muted small block' }, ui.overview.dnsComputer ? S.dns.note : S.dns.noteBrowsers),
      more,
    ]),
  ]));
}

// ── Kairos's password in the locked browsers ─────────────

// The hash can be read on this computer, so nothing that's quickly guessed.
const PASSWORD_MIN = 8;
const COMMON = /^(pass(word|wort)?|qwert[yz]\w*|asdf\w*|abc|letmein|welcome|admin(istrator)?|iloveyou|kairos(locker)?|football|baseball|monkey|dragon|sunshine|princess|trustno|computer|internet|superman|batman)$/;
const easyPassword = pw => !/\D/.test(pw) || new Set(pw).size < 4
  || COMMON.test(pw.toLowerCase().replace(/[^a-z]+$|^[^a-z]+/g, ''));

const passwordSet = () => Boolean(ui.overview.status?.locked?.selection.password);

/** What's missing, or null. An existing password may be left as it is. */
function passwordProblem() {
  if (!ui.password && !ui.passwordAgain && (ui.passwordHash || passwordSet())) return null;
  if (ui.password.length < PASSWORD_MIN) return S.password.short(PASSWORD_MIN);
  if (easyPassword(ui.password)) return S.password.easy;
  return ui.password === ui.passwordAgain ? null : S.password.mismatch;
}

function passwordSection(update) {
  const field = (id, label, key) => el('label', { class: 'field', for: id }, [
    el('span', { class: 'small' }, label),
    el('input', {
      type: 'password', id, autocomplete: 'new-password', value: ui[key],
      oninput: e => { ui[key] = e.target.value; update(); },
    }),
  ]);
  return el('div', { class: 'rows' }, el('div', { class: 'row column' }, [
    el('p', { class: 'muted small' }, passwordSet() ? S.password.keep : S.password.note),
    field('pw', S.password.first, 'password'),
    field('pw2', S.password.again, 'passwordAgain'),
  ]));
}

// ── A copy of Kairos's settings, kept with the password ──

const settingsSet = () => Boolean(ui.overview.status?.locked?.selection.settings);
const settingsKept = () => (ui.settings === null ? settingsSet() : ui.settings !== '');

function settingsSection() {
  const state = el('p', { class: 'small', role: 'status' });
  const lock = el('input', {
    type: 'checkbox', id: 'settings-lock', checked: ui.settingsLocked,
    onchange: () => { ui.settingsLocked = lock.checked; },
  });
  const lockRow = el('div', { class: 'row' }, [lock, el('div', { class: 'row-main' }, [
    el('label', { for: 'settings-lock' }, S.settings.lock),
    el('span', { class: 'muted small block' }, S.settings.lockNote),
  ])]);
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    try {
      ui.settings = await invoke('check_settings', { text: chosen.size > 1e6 ? 'x' : await chosen.text() });
      paint(S.settings.chosen(chosen.name));
    } catch (err) {
      paint();
      state.className = 'small error';
      state.textContent = err?.message ?? String(err);
    }
  } });
  const choose = button('', () => file.click());
  const stop = button(S.settings.stop, () => {
    // Nothing set yet: just forget the file. Otherwise the copy goes when this is applied.
    ui.settings = settingsSet() ? '' : null;
    ui.settingsLocked = lock.checked = true; // the default, if a file is chosen after all
    paint();
  });
  const paint = (message) => {
    const kept = settingsKept();
    state.className = 'small';
    state.textContent = message ?? (ui.settings ? S.settings.ready : kept ? S.settings.kept : ui.settings === '' ? S.settings.stopped : S.settings.none);
    choose.textContent = kept ? S.settings.replace : S.settings.choose;
    stop.hidden = !kept;
    lockRow.hidden = !kept;
  };
  paint();
  return el('div', { class: 'rows' }, [
    el('div', { class: 'row column' }, [
      el('p', { class: 'muted small' }, S.settings.note),
      el('p', { class: 'muted small' }, S.settings.how),
      state, file,
      el('div', { class: 'choices' }, [choose, stop]),
    ]),
    lockRow,
  ]);
}

// ── The guard ────────────────────────────────────────────

function guardSection() {
  if (!ui.overview.guardAvailable) return [];
  const time = el('select', { id: 'guard-first-run', disabled: !ui.guard, onchange: e => { ui.guardFirstRun = Number(e.target.value); } },
    [0, 2, 5, 10].map(m => el('option', { value: m, selected: m === ui.guardFirstRun }, S.guard.firstRunTime(m))));
  return [
    el('h2', {}, S.guard.title),
    el('div', { class: 'rows' }, el('div', { class: 'row' }, [
      el('input', { type: 'checkbox', id: 'guard', checked: ui.guard, onchange: e => { ui.guard = e.target.checked; time.disabled = !ui.guard; } }),
      el('div', { class: 'row-main' }, [
        el('label', { for: 'guard' }, S.guard.label),
        el('span', { class: 'muted small block' }, S.guard.note),
        el('span', { class: 'muted small block' }, S.guard.light),
        el('div', { class: 'sub-setting' }, [el('label', { for: 'guard-first-run' }, S.guard.firstRun), time]),
        el('span', { class: 'muted small block' }, S.guard.firstRunNote),
      ]),
    ])),
  ];
}

// ── Update check (opt-in, off by default) ────────────────

/** The switch, its explanation and the last answer, updated in place. */
function updateSection() {
  const answer = el('div', { class: 'small', role: 'status' });
  const paint = () => {
    const u = ui.update;
    answer.replaceChildren(...(!ui.overview.updateCheck || !u ? []
      : u.error ? [S.update.failed]
        : u.newer ? [S.update.newer(u.newer), ' ', link(S.update.get, S.links.releasesUrl)]
          : [S.update.current]));
  };
  const box = el('input', {
    type: 'checkbox', id: 'update-check', checked: ui.overview.updateCheck,
    onchange: async () => {
      const on = box.checked;
      try {
        await invoke('set_update_check', { on });
      } catch {
        box.checked = !on;
        answer.replaceChildren(S.update.notSaved);
        return;
      }
      ui.overview.updateCheck = on;
      ui.update = null;
      paint();
      if (on) checkUpdate();
    },
  });
  ui.paintUpdate = paint;
  paint();
  return el('div', { class: 'rows' }, el('div', { class: 'row' }, [
    box,
    el('div', { class: 'row-main' }, [
      el('label', { for: 'update-check' }, S.update.label),
      el('span', { class: 'muted small block' }, S.update.note),
      answer,
    ]),
  ]));
}

async function checkUpdate() {
  try {
    ui.update = { newer: await invoke('check_update') };
  } catch {
    ui.update = { error: true };
  }
  ui.paintUpdate?.();
}

// ── Data ─────────────────────────────────────────────────

const os = () => ui.overview?.status?.os ?? 'linux';
const info = id => ui.overview.browserInfo[id];
const names = ids => listText(ids.map(id => info(id).name));

function listText(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function selection() {
  const protections = [...ui.protections].filter(p => p !== 'devtools');
  if (ui.devtools) protections.push('devtools');
  return { browsers: [...ui.browsers], protections, dns: ui.dns, password: ui.passwordHash, settings: ui.settings, settings_locked: ui.settingsLocked && settingsKept(), guard: ui.guard && ui.overview.guardAvailable, guard_first_run: ui.guardFirstRun };
}

/** Protections that apply to the chosen browsers. */
function protectionsShown() {
  const families = new Set([...ui.browsers].map(b => info(b).family));
  return ui.overview.protections.filter(p => !p.family || families.has(p.family));
}

async function load() {
  ui.overview = await invoke('overview');
  const found = new Set(ui.overview.browsers.map(b => b.coveredBy).filter(Boolean));
  const locked = ui.overview.status?.locked;
  if (locked) {
    ui.browsers = new Set(locked.selection.browsers);
    ui.protections = new Set(locked.selection.protections);
    ui.devtools = locked.selection.protections.includes('devtools');
    ui.dns = locked.selection.dns ?? null;
    // Without a copy yet, a first one gets the default.
    ui.settingsLocked = !locked.selection.settings || Boolean(locked.selection.settings_locked);
    // A setup from before the guard existed gets the default.
    ui.guard = locked.selection.guard || !locked.selection.password;
    ui.guardFirstRun = locked.selection.guard_first_run ?? 5;
  } else {
    ui.browsers = found;
    ui.protections = new Set(ui.overview.protections.map(p => p.id).filter(id => id !== 'devtools'));
    ui.devtools = true;
    ui.dns = null;
  }
  const managed = ui.overview.status?.managedBy;
  ui.screen = ui.overview.statusError ? 'error' : locked ? 'status' : managed ? 'managed' : 'welcome';
  ui.error = ui.overview.statusError ? `${S.error.status} ${ui.overview.statusError}` : null;
  render();
  if (ui.overview.updateCheck) checkUpdate();
}

// ── Screens ──────────────────────────────────────────────

const screens = {
  loading() {
    show(-1, el('p', { class: 'muted' }, 'Loading…'));
  },

  welcome() {
    const other = ui.overview.status?.otherPolicies ?? [];
    const what = el('details', {}, [el('summary', {}, S.welcome.what), el('p', {}, S.welcome.whatBody)]);
    show(0, [
      el('h1', {}, S.welcome.title),
      el('p', { class: 'lead' }, S.welcome.body),
      el('p', {}, S.welcome.password),
      what,
      other.length ? el('p', { class: 'note' }, S.welcome.other(listText(other))) : null,
    ], [el('span', { class: 'spacer' }), button(S.welcome.start, () => go('accounts'), 'primary')]);
  },

  /** An organization's computer: only the exact settings, to pass on. */
  managed() {
    const pre = el('pre', { class: 'code' }, ui.details ?? '…');
    const sel = { browsers: [...ui.browsers], protections: [...ui.protections], dns: null, password: null, guard: false };
    if (!sel.browsers.length) sel.browsers = Object.keys(ui.overview.browserInfo);
    if (!ui.details) {
      invoke('details', { selection: sel }).then(t => { ui.details = t; pre.textContent = t; }, e => { pre.textContent = String(e); });
    }
    show(-1, [
      el('h1', {}, S.managed.title),
      el('p', { class: 'lead' }, S.managed.body),
      el('p', {}, S.managed.give),
      pre,
    ], [link(S.links.guide, S.links.guideUrl), el('span', { class: 'spacer' }), button(S.close, quit, 'primary')]);
  },

  accounts() {
    const accounts = ui.overview.accounts;
    const admins = accounts.filter(a => a.admin && !a.current);
    const list = accounts.length
      ? el('ul', { class: 'rows' }, accounts.map(a => el('li', { class: 'row' }, [
        el('span', { class: 'row-main' }, [a.name, a.current ? el('span', { class: 'muted' }, ` (${S.accounts.you})`) : null]),
        el('span', { class: a.admin ? 'tag accent' : 'tag' }, a.admin ? S.accounts.admin : S.accounts.standard),
      ])))
      : el('p', { class: 'muted' }, S.accounts.none);
    show(1, [
      el('h1', {}, S.accounts.title),
      el('p', { class: 'lead' }, S.accounts.body),
      list,
      ...admins.map(a => el('p', { class: 'note' }, S.accounts.adminWarning(a.name))),
      admins.length ? el('p', { class: 'muted small' }, S.accounts.howTo[os()] ?? S.accounts.howTo.linux) : null,
    ], [button(S.back, () => go('welcome')), el('span', { class: 'spacer' }), button(S.continue, () => go('browsers'), 'primary')]);
  },

  browsers() {
    const found = ui.overview.browsers;
    const foundNames = id => found.filter(f => f.coveredBy === id);
    const hint = el('span', { class: 'muted small', id: 'continue-hint' }, S.browsers.pickOne);
    const next = button(S.continue, () => go('protections'), 'primary');
    const update = () => { next.disabled = !ui.browsers.size; hint.hidden = !next.disabled; };
    next.setAttribute('aria-describedby', 'continue-hint');
    const rows = Object.keys(ui.overview.browserInfo).map(id => {
      const here = foundNames(id);
      const notes = here.map(f => f.note).filter(Boolean);
      const box = el('input', {
        type: 'checkbox', id: `b-${id}`, checked: ui.browsers.has(id),
        onchange: e => { e.target.checked ? ui.browsers.add(id) : ui.browsers.delete(id); update(); },
      });
      return el('li', { class: 'row' }, [
        box,
        el('label', { for: `b-${id}`, class: 'row-main' }, [
          el('span', {}, here.length ? listText(here.map(f => f.name)) : info(id).name),
          el('span', { class: 'muted small block' }, here.length ? S.browsers.found : `${S.browsers.notFound}. ${S.browsers.notFoundHint}`),
          ...notes.map(n => el('span', { class: 'note-inline small block' }, n)),
        ]),
      ]);
    });
    const uncovered = found.filter(f => !f.coveredBy);
    show(2, [
      el('h1', {}, S.browsers.title),
      el('p', { class: 'lead' }, S.browsers.body),
      el('ul', { class: 'rows' }, rows),
      uncovered.length ? el('section', { class: 'card' }, [
        el('h2', {}, S.browsers.notCovered),
        el('p', { class: 'muted' }, S.browsers.notCoveredBody),
        el('ul', { class: 'plain' }, uncovered.map(f => el('li', {}, f.name))),
      ]) : null,
    ], [button(S.back, () => go('accounts')), el('span', { class: 'spacer' }), hint, next]);
    update();
  },

  protections() {
    const hint = el('span', { class: 'muted small', id: 'continue-hint' });
    const next = button(S.continue, async () => {
      if (ui.password) {
        next.disabled = true;
        try { ui.passwordHash = await KairosCrypto.hashPassword(ui.password); } catch (err) { return fail(err); }
        ui.password = ui.passwordAgain = '';
      }
      ui.details = null;
      go('review');
    }, 'primary');
    const update = () => {
      const problem = passwordProblem();
      next.disabled = Boolean(problem);
      hint.hidden = !problem;
      hint.textContent = problem ?? '';
    };
    next.setAttribute('aria-describedby', 'continue-hint');
    const rows = protectionsShown().map(p => {
      if (p.id === 'devtools') {
        const radio = (value, label) => el('label', { class: 'choice' }, [
          el('input', {
            type: 'radio', name: 'devtools', checked: ui.devtools === value,
            onchange: () => { ui.devtools = value; update(); },
          }),
          label,
        ]);
        return el('li', { class: 'row column' }, [
          el('fieldset', {}, [
            el('legend', {}, S.protections.devtoolsQuestion),
            el('p', { class: 'muted small' }, p.note),
            el('div', { class: 'choices' }, [radio(true, S.protections.devtoolsYes), radio(false, S.protections.devtoolsNo)]),
          ]),
        ]);
      }
      const box = el('input', {
        type: 'checkbox', id: `p-${p.id}`, checked: p.required || ui.protections.has(p.id), disabled: p.required,
        onchange: e => (e.target.checked ? ui.protections.add(p.id) : ui.protections.delete(p.id)),
      });
      return el('li', { class: 'row' }, [
        box,
        el('label', { for: `p-${p.id}`, class: 'row-main' }, [
          el('span', {}, p.label),
          p.required ? el('span', { class: 'muted small block' }, S.protections.always) : null,
          p.family ? el('span', { class: 'muted small block' }, S.protections.only(p.family)) : null,
        ]),
      ]);
    });
    show(3, [
      el('h1', {}, S.protections.title),
      el('p', { class: 'lead' }, S.protections.body),
      el('ul', { class: 'rows' }, rows),
      el('h2', {}, S.password.title),
      passwordSection(update),
      el('h2', {}, S.settings.title),
      settingsSection(),
      ...guardSection(),
      el('h2', {}, S.dns.title),
      dnsSection(),
      el('h2', {}, S.update.title),
      updateSection(),
    ], [button(S.back, () => go('browsers')), el('span', { class: 'spacer' }), hint, next]);
    update();
  },

  review() {
    const sel = selection();
    const shown = new Map(protectionsShown().map(p => [p.id, p]));
    const groups = sel.browsers.map(b => {
      const fam = info(b).family;
      const labels = [...shown.values()]
        .filter(p => sel.protections.includes(p.id) && (!p.family || p.family === fam))
        .map(p => p.label);
      return el('li', {}, [el('strong', {}, info(b).name), el('ul', { class: 'checks' }, labels.map(l => el('li', {}, l)))]);
    });
    if (sel.password || passwordSet()) {
      groups.push(el('li', {}, [
        el('strong', {}, S.password.title),
        el('ul', { class: 'checks' }, el('li', {}, sel.password ? S.password.review : S.password.reviewKept)),
      ]));
    }
    if (settingsKept()) {
      groups.push(el('li', {}, [
        el('strong', {}, S.settings.title),
        el('ul', { class: 'checks' }, [
          el('li', {}, sel.settings ? S.settings.review : S.settings.reviewKept),
          sel.settings_locked ? el('li', {}, S.settings.reviewLocked) : null,
        ]),
      ]));
    }
    if (sel.guard) {
      groups.push(el('li', {}, [el('strong', {}, S.guard.title), el('ul', { class: 'checks' }, [el('li', {}, S.guard.review), el('li', {}, S.guard.firstRunReview(sel.guard_first_run))])]));
    }
    if (sel.dns) {
      groups.push(el('li', {}, [
        el('strong', {}, S.dns.title),
        el('ul', { class: 'checks' }, el('li', {}, (ui.overview.dnsComputer ? S.dns.reviewComputer : S.dns.reviewBrowsers)(ui.overview.dns[sel.dns].name))),
      ]));
    }
    const pre = el('pre', { class: 'code' }, ui.details ?? '…');
    const details = el('details', {
      ontoggle: async e => {
        if (!e.target.open || ui.details) return;
        try { ui.details = await invoke('details', { selection: sel }); } catch (err) { ui.details = String(err); }
        pre.textContent = ui.details;
      },
    }, [el('summary', {}, S.review.details), pre]);
    show(4, [
      el('h1', {}, S.review.title),
      el('p', { class: 'lead' }, S.review.body),
      el('ul', { class: 'groups' }, groups),
      el('p', { class: 'muted' }, S.review.managed),
      details,
      el('p', { class: 'muted small' }, S.review.note[os()] ?? S.review.note.linux),
    ], [
      button(S.back, () => go('protections')),
      el('span', { class: 'spacer' }),
      button(S.review.apply, () => run('apply', sel), 'primary'),
    ]);
  },

  working() {
    show(-1, [
      el('div', { class: 'working' }, [el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('h1', {}, ui.workingTitle)]),
      el('p', { class: 'muted' }, S.working.password),
    ]);
  },

  done() {
    const r = ui.report;
    show(5, [
      el('h1', {}, S.done.title),
      el('ul', { class: 'checks big' }, selection().browsers.map(b => el('li', {}, info(b).name))),
      restartSection(),
      el('p', { class: 'muted' }, S.done.check),
      warnings(r),
      leftAlone(r),
      el('h2', {}, S.done.next),
      el('ol', { class: 'next' }, S.done.steps.map((t, i) => el('li', {}, i === 2 ? [t, ' ', link(S.links.router, S.links.routerUrl)] : i === 0 && settingsKept() ? S.done.stepCopyKept : t))),
    ], [link(S.links.guide, S.links.guideUrl), el('span', { class: 'spacer' }), button(S.close, quit, 'primary')]);
  },

  status() {
    const l = ui.overview.status.locked;
    const date = new Date(l.appliedAt * 1000).toLocaleDateString(undefined, { dateStyle: 'long' });
    const labels = new Map(ui.overview.protections.map(p => [p.id, p.label]));
    const chromium = l.selection.browsers.filter(b => info(b).family === 'chromium');
    show(-1, [
      el('h1', {}, S.status.title),
      el('p', { class: 'muted' }, [S.status.since(date), l.lockerVersion !== ui.overview.status.version ? ` ${S.status.olderVersion(l.lockerVersion)}` : '']),
      el('ul', { class: 'rows' }, l.browsers.map(b => el('li', { class: 'row' }, [
        el('span', { class: 'row-main' }, [
          el('span', {}, b.name),
          b.changed.length ? el('span', { class: 'note-inline small block' }, `${S.status.changed}: ${b.changed.join('; ')}`) : null,
        ]),
        el('span', { class: b.changed.length ? 'tag accent' : 'tag' }, b.changed.length ? S.status.changed : S.status.locked),
      ])).concat(l.dns ? el('li', { class: 'row' }, [
        el('span', { class: 'row-main' }, [
          el('span', {}, S.dns.title),
          el('span', { class: 'muted small block' }, (l.dns.computer ? S.dns.reviewComputer : S.dns.reviewBrowsers)(l.dns.name)),
        ]),
        el('span', { class: l.dns.changed.length ? 'tag accent' : 'tag' }, l.dns.changed.length ? S.status.changed : S.dns.on),
      ]) : []).concat(l.selection.password ? el('li', { class: 'row' }, [
        el('span', { class: 'row-main' }, [
          el('span', {}, S.settings.title),
          el('span', { class: 'muted small block' }, !l.selection.settings ? S.settings.statusNone : l.selection.settings_locked ? S.settings.reviewLocked : S.settings.reviewKept),
        ]),
        el('span', { class: 'tag' }, !l.selection.settings ? S.settings.notKept : l.selection.settings_locked ? S.status.locked : S.settings.on),
      ]) : []).concat(l.selection.guard ? el('li', { class: 'row' }, [
        el('span', { class: 'row-main' }, [el('span', {}, S.guard.title), el('span', { class: 'muted small block' }, S.guard.review), el('span', { class: 'muted small block' }, S.guard.firstRunReview(l.selection.guard_first_run ?? 5))]),
        el('span', { class: l.guardRunning === false ? 'tag accent' : 'tag' }, l.guardRunning === false ? S.guard.stopped : S.dns.on),
      ]) : [])),
      el('h2', {}, S.status.protections),
      el('ul', { class: 'checks' }, l.selection.protections.map(id => el('li', {}, labels.get(id) ?? id))),
      el('h2', {}, S.update.title),
      el('p', { class: 'muted small' }, [S.update.version(ui.overview.status.version), ' ', link(S.update.look, S.links.releasesUrl)]),
      updateSection(),
      el('h2', {}, S.undo.title),
      el('p', { class: 'muted' }, S.undo.body),
      l.selection.browsers.includes('firefox') ? el('p', { class: 'muted' }, S.undo.firefox) : null,
      chromium.length ? el('p', { class: 'note' }, S.undo.chromium(names(chromium))) : null,
      ui.overview.status.log ? el('details', {}, [el('summary', {}, S.status.log), el('pre', { class: 'code' }, ui.overview.status.log)]) : null,
    ], [
      button(S.undo.confirm, () => run('remove'), 'danger'),
      el('span', { class: 'spacer' }),
      button(S.status.change, () => go('browsers')),
    ]);
  },

  undone() {
    show(-1, [
      el('h1', {}, ui.report?.stillLocked?.length ? S.undo.partTitle : S.undo.doneTitle),
      el('p', { class: 'lead' }, S.undo.restartNow),
      warnings(ui.report),
      leftAlone(ui.report),
    ], [el('span', { class: 'spacer' }), button(S.close, quit, 'primary')]);
  },

  failed() {
    const f = ui.failed;
    const t = S.failed[f.command];
    show(-1, [
      el('h1', {}, f.cancelled ? t.cancelledTitle : t.title),
      el('p', { class: 'lead' }, f.cancelled ? S.failed.cancelled : f.message),
    ], [
      button(S.back, () => go(f.back)),
      el('span', { class: 'spacer' }),
      button(S.tryAgain, () => run(f.command, f.sel), f.command === 'remove' ? 'danger' : 'primary'),
    ]);
  },

  error() {
    show(-1, [
      el('h1', {}, S.error.title),
      el('p', { class: 'error' }, ui.error),
    ], [
      button(S.back, () => { ui.error = null; go(ui.backTo ?? (ui.overview?.status?.locked ? 'status' : 'welcome')); }),
      el('span', { class: 'spacer' }),
      button(S.tryAgain, () => { ui.error = null; go('loading'); load().catch(fail); }, 'primary'),
    ]);
  },
};

/** The browsers to restart, with a button that closes them. */
function restartSection() {
  const box = el('div', { role: 'status', class: 'restart' });
  const paint = (left) => {
    const list = ui.open;
    if (!list.length) {
      box.replaceChildren(el('p', { class: 'lead' }, S.done.reopen));
      return;
    }
    const b = button(ui.closing ? S.done.closing : S.done.closeNow, async () => {
      ui.closing = true;
      paint();
      const asked = ui.open;
      ui.open = await invoke('close_browsers', { browsers: asked }).catch(() => asked);
      ui.closing = false;
      paint(true);
    });
    b.disabled = ui.closing;
    box.replaceChildren(
      el('p', { class: 'lead' }, S.done.restart),
      left ? el('p', { class: 'note' }, S.done.stillOpen(names(list))) : el('p', {}, S.done.open(names(list))),
      b,
    );
  };
  paint();
  return box;
}

function warnings(r) {
  return r?.warnings?.length ? el('div', { class: 'note' }, r.warnings.map(w => el('p', {}, w))) : null;
}

function leftAlone(r) {
  if (!r?.leftAlone?.length) return null;
  return el('div', { class: 'note' }, [el('p', {}, S.done.leftAlone), el('ul', { class: 'plain small' }, r.leftAlone.map(x => el('li', {}, x)))]);
}

async function run(command, sel) {
  ui.workingTitle = command === 'apply' ? S.working.apply : S.working.remove;
  const back = ui.screen;
  go('working');
  try {
    ui.report = await invoke(command, command === 'apply' ? { selection: sel } : {});
    ui.open = command === 'apply' ? await invoke('open_browsers', { browsers: sel.browsers }).catch(() => []) : [];
    go(command === 'apply' ? 'done' : 'undone');
  } catch (err) {
    // gui.rs fails with { cancelled, message }; anything else is unexpected.
    ui.failed = {
      command, sel, back,
      cancelled: Boolean(err?.cancelled),
      message: err?.message ?? String(err),
    };
    go('failed');
  }
}

function quit() {
  invoke('quit').catch(() => window.close());
}

function fail(err) {
  ui.error = String(err);
  go('error');
}

function render() {
  screens[ui.screen]();
}

render();
load().catch(fail);

// ── Demo data, when the page is opened outside the app (for design work) ──

async function demoInvoke(cmd) {
  const locked = location.hash === '#locked';
  const managed = location.hash === '#managed';
  const protections = [
    { id: 'install', required: true, label: 'Kairos can’t be removed or turned off' },
    { id: 'private', label: 'No private windows' },
    { id: 'devtools', label: 'No developer tools', ask: true, note: 'Developer tools let someone edit Kairos’s stored settings directly. Blocking them also stops anyone using them to learn web development on this computer.' },
    { id: 'profiles', label: 'No guest mode or new profiles', family: 'chromium' },
    { id: 'firefoxExtras', label: 'No Troubleshoot Mode, about:config or profile manager', family: 'firefox' },
  ];
  if (cmd === 'overview') {
    return {
      status: {
        os: 'linux', version: '0.1.0', admin: false, otherPolicies: [], managedBy: managed ? 'domain' : null,
        log: locked ? '2026-12-26 21:05 UTC  Kairos Locker 0.1.0  locked Kairos in\n    changed: /etc/firefox/policies/policies.json: DisablePrivateBrowsing\n' : '',
        locked: locked ? {
          appliedAt: 1797465600, lockerVersion: '0.1.0',
          selection: { browsers: ['chrome', 'firefox'], protections: ['install', 'private', 'devtools', 'profiles', 'firefoxExtras'], guard: true, guard_first_run: 2, password: 'x' },
          guardRunning: false,
          browsers: [{ browser: 'chrome', name: 'Chrome', changed: [] }, { browser: 'firefox', name: 'Firefox', changed: [] }],
        } : null,
      },
      browsers: [
        { name: 'Chrome', coveredBy: 'chrome' }, { name: 'Firefox', coveredBy: 'firefox' },
        { name: 'Vivaldi', coveredBy: null, note: 'Not covered.' },
      ],
      accounts: [{ name: 'parent', admin: true, current: true }, { name: 'sam', admin: false, current: false }],
      protections,
      browserInfo: {
        chrome: { name: 'Chrome', family: 'chromium' }, edge: { name: 'Edge', family: 'chromium' },
        brave: { name: 'Brave', family: 'chromium' }, firefox: { name: 'Firefox', family: 'firefox' },
      },
      dns: {
        cleanbrowsing: { name: 'CleanBrowsing Family Filter', blocks: 'Stricter.', privacy: 'https://cleanbrowsing.org/privacy' },
        cloudflare: { name: 'Cloudflare for Families', blocks: 'Blocks adult sites and malware.', privacy: 'https://developers.cloudflare.com/' },
      },
      dnsComputer: true,
      guardAvailable: true,
      updateCheck: false,
    };
  }
  if (cmd === 'check_settings') return '{}';
  if (cmd === 'check_update') return '0.2.0';
  if (cmd === 'open_browsers') return ['chrome', 'firefox'];
  if (cmd === 'close_browsers') { await new Promise(r => setTimeout(r, 800)); return ['firefox']; }
  if (cmd === 'details') return '/etc/opt/chrome/policies/managed/kairos.json\n{ … }';
  if (cmd === 'apply' || cmd === 'remove') {
    await new Promise(r => setTimeout(r, 800));
    if (location.hash === '#cancel') throw { cancelled: true, message: 'cancelled' };
    return { changed: ['…'], already: [], leftAlone: [] };
  }
  return null;
}
