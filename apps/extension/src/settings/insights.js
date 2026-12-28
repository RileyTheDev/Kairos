/**
 * Kairos — Insights panel (spec §6.2: dashboard and weekly totals).
 * Reads the opt-in local history only; nothing leaves the browser.
 *
 * Exposes globalThis.KairosInsights.render(container, ctx) where ctx is
 * { settings, history, now, onEnable, onDelete, onExport, onOpenSchedule, siteName(id) }.
 *
 * Views: Week (the last 7 days) and Month (a calendar). Both end with
 * "When the time goes", a weekday × hour grid laid out like Blocked hours.
 *
 * Charts are gray: one bar per day (today's brighter), with the sites named
 * in the tooltip and the table. Amounts (calendar, hour grid) use a 5-step
 * gray ramp validated as an ordinal ramp on the card surface (monotone
 * lightness, ΔL ≥ 0.06, the dim end 2.1:1) — see settings.css.
 */

'use strict';

(function () {
  const U = globalThis.Kairos;
  const MAX_SERIES = 4; // sites named in the tooltip and table; the rest are "Other sites"
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function el(tag, attrs, children) {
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

  const minutes = s => Math.round(s / 60);
  const fmt = s => U.formatMinutes(s);
  const SEQ_STEPS = 5;
  const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // View state, kept while the page is open.
  let view = 'week';
  let monthOffset = 0; // 0 = this month, -1 = last month…

  /** Shade 0 (nothing) to SEQ_STEPS for a value against the largest. */
  const shade = (v, max) => (v <= 0 || max <= 0 ? 0 : Math.min(SEQ_STEPS, Math.max(1, Math.ceil((v / max) * SEQ_STEPS))));

  function seqLegend(maxLabel) {
    return el('div', { class: 'seq-legend', 'aria-hidden': 'true' }, [
      el('span', { class: 'muted small', text: 'Less' }),
      ...Array.from({ length: SEQ_STEPS + 1 }, (_, i) => el('i', { class: `seq-key s${i}` })),
      el('span', { class: 'muted small', text: 'More' }),
      maxLabel ? el('span', { class: 'muted small seq-max', text: `(brightest: ${maxLabel})` }) : null,
    ]);
  }

  /** A tooltip inside `box` (position: relative) for a target element. */
  function makeTip(box) {
    const tip = el('div', { class: 'chart-tip', role: 'status', hidden: true });
    box.append(tip);
    return {
      show(target, title, sub) {
        tip.textContent = '';
        tip.append(...[el('strong', { text: title }), sub ? el('div', { class: 'muted', text: sub }) : null].filter(Boolean));
        tip.hidden = false;
        const br = box.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        tip.style.left = Math.min(br.width - tip.offsetWidth, Math.max(0, tr.left - br.left + tr.width / 2 - tip.offsetWidth / 2)) + 'px';
        tip.style.top = Math.max(0, tr.top - br.top - tip.offsetHeight - 8) + 'px';
      },
      hide() { tip.hidden = true; },
    };
  }

  /**
   * Arrow keys move between the cells of a grid (one tab stop), each showing
   * its tooltip on focus. `cells` are in reading order, `cols` per row.
   */
  function rovingGrid(cells, cols, tip, describe) {
    const live = cells.filter(c => c.dataset.cell !== undefined);
    live.forEach((c, i) => { c.tabIndex = i === 0 ? 0 : -1; });
    cells.forEach((c) => {
      if (c.dataset.cell === undefined) return;
      const [title, sub] = describe(c);
      c.setAttribute('aria-label', sub ? `${title}: ${sub}` : title);
      c.addEventListener('pointerenter', () => tip.show(c, title, sub));
      c.addEventListener('pointerleave', () => tip.hide());
      c.addEventListener('focus', () => tip.show(c, title, sub));
      c.addEventListener('blur', () => tip.hide());
      c.addEventListener('keydown', (e) => {
        const i = cells.indexOf(c);
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
        if (!step) return;
        e.preventDefault();
        for (let j = i + step; j >= 0 && j < cells.length; j += step) {
          if (cells[j].dataset.cell !== undefined) {
            c.tabIndex = -1;
            cells[j].tabIndex = 0;
            cells[j].focus();
            return;
          }
        }
      });
    });
  }

  function niceMax(maxMinutes) {
    if (maxMinutes <= 0) return 30;
    const steps = [15, 30, 60, 90, 120, 180, 240, 360, 480, 720, 960, 1440];
    return steps.find(s => s >= maxMinutes) || Math.ceil(maxMinutes / 240) * 240;
  }

  function tickLabel(m) {
    if (m === 0) return '0';
    return m % 60 === 0 ? `${m / 60}h` : `${m}m`;
  }

  // ── Pieces ───────────────────────────────────────────────

  function optInCard(ctx) {
    return el('div', { class: 'card insights-empty' }, [
      el('h2', { text: 'Insights are off' }),
      el('p', { class: 'muted', text: 'With usage history on, this page shows your time in the browser and on each managed site for the last 7 days and compares this week with last week.' }),
      el('p', { class: 'muted small', text: 'Stored only in this browser. Can be exported or deleted at any time.' }),
      el('button', { class: 'btn btn-primary', text: 'Turn on Insights', onclick: ctx.onEnable }),
    ]);
  }

  function heroCard(week, ctx) {
    const goal = (ctx.settings.analytics.weeklyGoalMinutes || 0) * 60;
    const children = [
      el('div', { class: 'stat-label', text: 'This week so far' }),
      el('div', { class: 'hero-figure', text: fmt(week.total) }),
    ];

    if (week.lastWeekSameSpan > 0) {
      const pct = Math.round(((week.total - week.lastWeekSameSpan) / week.lastWeekSameSpan) * 100);
      const down = pct <= 0;
      children.push(el('div', { class: 'delta ' + (down ? 'good' : 'bad') }, [
        pct === 0 ? null : el('span', { 'aria-hidden': 'true', text: down ? '▼ ' : '▲ ' }),
        el('span', { text: pct === 0 ? 'Same as this point last week' : `${Math.abs(pct)}% ${down ? 'less' : 'more'} than this point last week` }),
      ]));
    } else {
      children.push(el('div', { class: 'delta muted', text: 'Nothing to compare with from last week yet.' }));
    }

    if (goal > 0) {
      const ratio = week.total / goal;
      const state = ratio >= 1 ? 'over' : ratio >= 0.8 ? 'near' : 'ok';
      children.push(
        el('div', { class: 'meter-label' }, [
          el('span', { text: `Weekly goal: ${fmt(goal)}` }),
          el('span', { class: 'muted', text: ratio >= 1 ? `${fmt(week.total - goal)} over` : `${fmt(goal - week.total)} left` }),
        ]),
        el('div', {
          class: 'meter ' + state, role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(minutes(goal)),
          'aria-valuenow': String(minutes(week.total)), 'aria-label': 'Weekly goal used',
        }, [el('span', { style: `width:${Math.min(100, ratio * 100)}%` })]),
      );
    }
    return el('div', { class: 'card hero' }, children);
  }

  function statTiles(week, today, days7) {
    const avg = days7.reduce((a, d) => a + d.total, 0) / 7;
    const blocks = week.days.reduce((a, d) => a + d.blocks, 0);
    const tile = (label, value, note) => el('div', { class: 'stat' }, [
      el('div', { class: 'stat-label', text: label }),
      el('div', { class: 'stat-value', text: value }),
      note ? el('div', { class: 'stat-note muted', text: note }) : null,
    ]);
    return el('div', { class: 'stats' }, [
      tile('Today', fmt(today.total)),
      tile('Daily average', fmt(avg), 'last 7 days'),
      tile('Grace borrowed', String(week.graces), 'this week'),
      tile('Blocks', String(blocks), 'this week'),
    ]);
  }

  /** Time using the browser at all, managed sites included. */
  function browserCard(week, days7, ctx) {
    const was = week.browserLastWeekSameSpan;
    const today = days7[days7.length - 1];
    // Days from before this was recorded don't pull the average down.
    const counted = days7.filter(d => d.browser > 0);
    const avg = counted.reduce((a, d) => a + d.browser, 0) / (counted.length || 1);
    const pct = was > 0 ? Math.round(((week.browserTotal - was) / was) * 100) : null;
    const facts = [
      `Today ${fmt(today.browser)}`,
      `${fmt(avg)} a day on average`,
      pct === null ? null : pct === 0 ? 'the same as this point last week' : `${Math.abs(pct)}% ${pct < 0 ? 'less' : 'more'} than this point last week`,
    ].filter(Boolean);
    return dailyChart(days7.map(d => ({ ...d, total: d.browser, sites: { ...d.sites, ...d.web } })), ctx, {
      title: 'Time in the browser',
      lead: [
        el('div', { class: 'stat-value', text: `${fmt(week.browserTotal)} this week` }),
        el('p', { class: 'muted small', text: facts.join(' · ') }),
      ],
      note: 'Every website, while a browser window is in use. It stops when you switch to another program, lock the computer or leave it for 5 minutes.',
      empty: 'No time recorded yet. Counting starts now.',
    });
  }

  /** Stacked columns: last 7 days, top sites + Other. */
  function dailyChart(days7, ctx, { title = 'The last 7 days', lead = [], note = 'Minutes on managed sites each day.', empty: none = 'No time recorded yet.' } = {}) {
    const totals = {};
    for (const d of days7) for (const [s, v] of Object.entries(d.sites)) totals[s] = (totals[s] || 0) + v;
    const ranked = Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([s]) => s);
    // One gray bar per day (the total). The top 4 sites are named in the
    // tooltip and the table; the rest fold into "Other sites".
    const named = ranked.slice(0, MAX_SERIES);
    const hasOther = ranked.length > MAX_SERIES;
    const series = named.map(id => ({ id, name: ctx.siteName(id) }));
    if (hasOther) series.push({ id: '__other', name: 'Other sites' });

    const valueOf = (d, id) => id === '__other'
      ? Object.entries(d.sites).filter(([s]) => !named.includes(s)).reduce((a, [, v]) => a + v, 0)
      : (d.sites[id] || 0);

    const maxMin = niceMax(Math.max(...days7.map(d => d.total)) / 60);
    const ticks = [0, maxMin / 2, maxMin];
    const H = 180;

    const tooltip = el('div', { class: 'chart-tip', role: 'status', hidden: true });
    const plot = el('div', { class: 'plot', style: `height:${H}px` });
    for (const t of ticks) {
      plot.append(el('div', { class: 'gridline', style: `bottom:${(t / maxMin) * H}px` }, [el('span', { text: tickLabel(t) })]));
    }

    const cols = el('div', { class: 'cols' });
    days7.forEach((d, i) => {
      const date = new Date(d.date);
      const label = i === days7.length - 1 ? 'Today' : DAY_NAMES[date.getDay()];
      const breakdown = series.map(s => [s, valueOf(d, s.id)]).filter(([, v]) => v >= 30);
      const today = i === days7.length - 1;
      const stack = el('div', {
        class: 'col-stack' + (today ? ' today' : ''), tabindex: '0',
        'aria-label': `${date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}: ${fmt(d.total)}` +
          (breakdown.length ? ' — ' + breakdown.map(([s, v]) => `${s.name} ${fmt(v)}`).join(', ') : ''),
      });
      if (d.total >= 30) stack.append(el('div', { class: 'seg', style: `height:${Math.max(2, (d.total / 60 / maxMin) * H)}px` }));
      const tip = () => showTip(stack, `${label}: ${fmt(d.total)}`, breakdown.map(([s, v]) => `${s.name} ${fmt(v)}`).join(' · '));
      stack.addEventListener('pointerenter', tip);
      stack.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      stack.addEventListener('focus', tip);
      stack.addEventListener('blur', () => { tooltip.hidden = true; });
      cols.append(el('div', { class: 'col' }, [
        stack,
        el('div', { class: 'col-label' + (i === days7.length - 1 ? ' today' : ''), text: label }),
      ]));
    });
    plot.append(cols, tooltip);

    function showTip(target, title, sub) {
      tooltip.textContent = '';
      tooltip.append(...[el('strong', { text: title }), sub ? el('div', { class: 'muted', text: sub }) : null].filter(Boolean));
      tooltip.hidden = false;
      const pr = plot.getBoundingClientRect();
      const tr = target.getBoundingClientRect();
      const left = Math.min(pr.width - tooltip.offsetWidth, Math.max(0, tr.left - pr.left + tr.width / 2 - tooltip.offsetWidth / 2));
      tooltip.style.left = left + 'px';
      tooltip.style.top = Math.max(0, tr.top - pr.top - tooltip.offsetHeight - 8) + 'px';
    }

    // Table view (accessibility + exact numbers)
    const table = el('table', { class: 'data-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Day' }), ...series.map(s => el('th', { text: s.name })), el('th', { text: 'Total' })])]),
      el('tbody', {}, days7.map(d => el('tr', {}, [
        el('td', { text: new Date(d.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) }),
        ...series.map(s => el('td', { text: String(minutes(valueOf(d, s.id))) })),
        el('td', { text: String(minutes(d.total)) }),
      ]))),
    ]);

    const empty = days7.every(d => d.total === 0);
    return el('div', { class: 'card' }, [
      el('h3', { text: title }),
      ...(empty ? [] : lead),
      el('p', { class: 'muted small', text: note }),
      empty ? el('p', { class: 'muted', text: none }) : null,
      empty ? null : plot,
      empty ? null : el('details', { class: 'table-view' }, [el('summary', { text: 'Show as a table (minutes)' }), table]),
    ]);
  }

  function topSites(week, ctx, title = 'Where the time went this week') {
    // With other websites recorded, they're ranked together with the managed ones.
    const list = (week.hasWeb ? week.allSites : week.topSites).filter(s => s.seconds >= 60).slice(0, week.hasWeb ? 12 : 6);
    if (!list.length) return null;
    const max = list[0].seconds;
    return el('div', { class: 'card' }, [
      el('h3', { text: title }),
      el('div', { class: 'hbars' }, list.map(s => el('div', { class: 'hbar' }, [
        el('span', { class: 'hbar-name', text: ctx.siteName(s.siteId), title: ctx.siteName(s.siteId) }),
        el('span', { class: 'hbar-track' }, [el('span', { class: 'hbar-fill', style: `width:${(s.seconds / max) * 100}%` })]),
        el('span', { class: 'hbar-value', text: fmt(s.seconds) }),
      ]))),
    ]);
  }

  function viewSwitch(ctx) {
    const btn = (id, label) => el('button', {
      type: 'button', class: 'seg-btn', role: 'tab', 'aria-selected': String(view === id), text: label,
      onclick: () => { view = id; render(ctx.container, ctx); },
    });
    return el('div', { class: 'view-switch', role: 'tablist', 'aria-label': 'Period' }, [btn('week', 'Week'), btn('month', 'Month')]);
  }

  // ── Month ────────────────────────────────────────────────

  function monthCard(m, ctx) {
    const now = new Date(ctx.now);
    const title = new Date(m.year, m.month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const oldest = new Date(now.getFullYear(), now.getMonth() - 5, 1); // 180 days kept
    const canBack = new Date(m.year, m.month, 1) > oldest;
    const nav = el('div', { class: 'month-nav' }, [
      el('button', { type: 'button', class: 'btn icon-btn', text: '‹', 'aria-label': 'Previous month', disabled: canBack ? null : '', onclick: () => { monthOffset--; render(ctx.container, ctx); } }),
      el('h2', { text: title }),
      el('button', { type: 'button', class: 'btn icon-btn', text: '›', 'aria-label': 'Next month', disabled: monthOffset < 0 ? null : '', onclick: () => { monthOffset++; render(ctx.container, ctx); } }),
    ]);

    const children = [nav, el('div', { class: 'hero-figure', text: fmt(m.total) })];
    const span = m.span === m.days.length ? 'the whole month' : `the first ${m.span} day${m.span === 1 ? '' : 's'}`;
    if (m.previousHasData && m.previousTotal > 0) {
      const pct = Math.round(((m.total - m.previousTotal) / m.previousTotal) * 100);
      const down = pct <= 0;
      children.push(el('div', { class: 'delta ' + (down ? 'good' : 'bad') }, [
        pct === 0 ? null : el('span', { 'aria-hidden': 'true', text: down ? '▼ ' : '▲ ' }),
        el('span', { text: pct === 0 ? `The same as ${span} of the month before` : `${Math.abs(pct)}% ${down ? 'less' : 'more'} than ${span} of the month before` }),
      ]));
    } else {
      children.push(el('div', { class: 'delta muted', text: 'Nothing to compare with from the month before.' }));
    }
    if (m.browserTotal >= 60) children.push(el('p', { class: 'muted', text: `Of ${fmt(m.browserTotal)} in the browser.` }));
    return el('div', { class: 'card hero' }, children);
  }

  function monthCalendar(m, ctx) {
    const max = Math.max(0, ...m.days.map(d => d.total));
    const todayKey = U.localDateKey(ctx.now);
    const box = el('div', { class: 'chart-box' });
    const tip = makeTip(box);
    const grid = el('div', { class: 'calendar', role: 'grid', 'aria-label': 'Minutes on managed sites each day' });
    const cells = [];
    for (const name of MONDAY_FIRST) grid.append(el('div', { class: 'cal-head', 'aria-hidden': 'true', text: WEEKDAYS[name].slice(0, 3) }));
    const lead = MONDAY_FIRST.indexOf(new Date(m.days[0].date).getDay());
    for (let i = 0; i < lead; i++) { const blank = el('div', { class: 'cal-day blank' }); cells.push(blank); grid.append(blank); }
    for (const d of m.days) {
      const cell = el('div', {
        class: `cal-day s${d.future ? 0 : shade(d.total, max)}` + (d.future ? ' future' : '') + (d.key === todayKey ? ' today' : ''),
        role: 'gridcell',
      }, [el('span', { class: 'cal-num', text: String(new Date(d.date).getDate()) })]);
      if (!d.future) cell.dataset.cell = d.key;
      cell._day = d;
      cells.push(cell);
      grid.append(cell);
    }
    box.append(grid);
    rovingGrid(cells, 7, tip, (c) => {
      const d = c._day;
      const date = new Date(d.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
      const top = Object.entries(d.sites).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 60).slice(0, 3);
      const inAll = d.browser >= 60 ? `${fmt(d.browser)} in the browser` : '';
      if (!d.total) return [date, inAll || 'Nothing recorded'];
      return [date, `${fmt(d.total)}${top.length ? ' — ' + top.map(([s, v]) => `${ctx.siteName(s)} ${fmt(v)}`).join(', ') : ''}${inAll ? ` (of ${inAll})` : ''}`];
    });

    const table = el('table', { class: 'data-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Day' }), el('th', { text: 'Managed sites' }), el('th', { text: 'In the browser' })])]),
      el('tbody', {}, m.days.filter(d => !d.future).map(d => el('tr', {}, [
        el('td', { text: new Date(d.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) }),
        el('td', { text: String(minutes(d.total)) }),
        el('td', { text: d.browser ? String(minutes(d.browser)) : '–' }),
      ]))),
    ]);

    return el('div', { class: 'card' }, [
      el('h3', { text: 'Each day' }),
      el('p', { class: 'muted small', text: 'Time on managed sites. Brighter is more.' }),
      box,
      seqLegend(max ? fmt(max) : null),
      el('details', { class: 'table-view' }, [el('summary', { text: 'Show as a table (minutes)' }), table]),
    ]);
  }

  // ── When the time goes (weekday × hour) ──────────────────

  function hourHeatmap(ctx) {
    const WEEKS = 4;
    const g = U.hourGrid(ctx.history, WEEKS * 7, ctx.now);
    const card = el('div', { class: 'card' }, [
      el('h3', { text: 'When the time goes' }),
      el('p', { class: 'muted small', text: `Average minutes on managed sites per hour, over the last ${WEEKS} weeks. Laid out like Blocked hours.` }),
    ]);
    if (!g.since) {
      card.append(el('p', { class: 'muted', text: 'Not enough yet: time by hour is recorded from version 0.3 on. Check back in a few days.' }));
      return card;
    }
    const box = el('div', { class: 'chart-box' });
    const tip = makeTip(box);
    const grid = el('div', { class: 'hour-grid', role: 'grid', 'aria-label': 'Average minutes per hour, Monday to Sunday' });
    const cells = [];
    grid.append(el('div', { class: 'corner' }));
    for (let h = 0; h < 24; h++) {
      grid.append(el('div', { class: 'hour-head', 'aria-hidden': 'true', text: h % 3 === 0 ? `${h % 12 || 12}${h < 12 ? 'a' : 'p'}` : '' }));
    }
    for (const w of MONDAY_FIRST) {
      grid.append(el('div', { class: 'day-head', text: WEEKDAYS[w].slice(0, 3) }));
      for (let h = 0; h < 24; h++) {
        const v = g.avg[w][h];
        const cell = el('div', { class: `hour-cell s${shade(v, g.max)}`, role: 'gridcell' });
        cell.dataset.cell = `${w}-${h}`;
        cell._v = { w, h, v };
        cells.push(cell);
        grid.append(cell);
      }
    }
    box.append(grid);
    const hourLabel = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
    rovingGrid(cells, 24, tip, (c) => {
      const { w, h, v } = c._v;
      return [`${WEEKDAYS[w]}s, ${hourLabel(h)}–${hourLabel((h + 1) % 24)}`,
        g.days[w] ? `${v >= 30 ? fmt(v) : 'under a minute'} on average (${g.days[w]} day${g.days[w] === 1 ? '' : 's'})` : 'No data yet'];
    });

    const table = el('table', { class: 'data-table hour-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Hour' }), ...MONDAY_FIRST.map(w => el('th', { text: WEEKDAYS[w].slice(0, 3) }))])]),
      el('tbody', {}, Array.from({ length: 24 }, (_, h) => el('tr', {}, [
        el('td', { text: hourLabel(h) }),
        ...MONDAY_FIRST.map(w => el('td', { text: String(Math.round(g.avg[w][h] / 60)) })),
      ]))),
    ]);

    const since = new Date(g.since);
    const ago = Math.round((ctx.now - g.since) / (24 * 3600 * 1000));
    // (Native append would add a null as the text "null": filter them out.)
    card.append(...[
      box,
      seqLegend(g.max ? fmt(g.max) : null),
      ago < WEEKS * 7 - 1 ? el('p', { class: 'muted small', text: `Recorded from ${since.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}, so far.` }) : null,
      el('div', { class: 'btn-row' }, [
        ctx.onOpenSchedule ? el('button', { class: 'btn', text: 'Open Blocked hours', onclick: ctx.onOpenSchedule }) : null,
      ]),
      el('details', { class: 'table-view' }, [el('summary', { text: 'Show as a table (average minutes)' }), table]),
    ].filter(Boolean));
    return card;
  }

  function dataCard(ctx) {
    return el('div', { class: 'card' }, [
      el('h3', { text: 'Your data' }),
      el('p', { class: 'muted small', text: 'Stored only in this browser, for 180 days. History can be turned off in General.' }),
      el('div', { class: 'btn-row' }, [
        el('button', { class: 'btn', text: 'Export history', onclick: ctx.onExport }),
        el('button', { class: 'btn btn-danger', text: 'Delete history', onclick: ctx.onDelete }),
      ]),
    ]);
  }

  function render(container, ctx) {
    container.textContent = '';
    if (!ctx.settings.analytics.enabled) {
      container.append(optInCard(ctx));
      return;
    }
    ctx.container = container;
    container.append(viewSwitch(ctx));
    let nodes;
    if (view === 'month') {
      const now = new Date(ctx.now);
      const first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
      const m = U.monthSummary(ctx.history, first.getFullYear(), first.getMonth(), ctx.now);
      nodes = [monthCard(m, ctx), monthCalendar(m, ctx), topSites(m, ctx, 'Where the time went this month'), hourHeatmap(ctx), dataCard(ctx)];
    } else {
      const week = U.weekSummary(ctx.history, ctx.now);
      const days7 = U.historyDays(ctx.history, 7, ctx.now);
      const today = days7[days7.length - 1];
      nodes = [heroCard(week, ctx), statTiles(week, today, days7), dailyChart(days7, ctx), browserCard(week, days7, ctx), topSites(week, ctx), hourHeatmap(ctx), dataCard(ctx)];
    }
    for (const node of nodes) if (node) container.append(node);
  }

  globalThis.KairosInsights = { render };
})();
