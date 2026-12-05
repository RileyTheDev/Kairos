/**
 * General → Daily budget: one daily allowance shared by several sites.
 * Time on two of them at once counts once.
 */

import { $, el, toggleRow, numberRow, selectRow } from './dom.js';
import { state, commit } from './store.js';

const U = globalThis.Kairos;

const set = (values, message) => async () => {
  await commit({ type: 'set', values }, message);
  renderBudget();
};

export async function renderBudget() {
  const card = $('budget-card');
  const { budget } = state.settings;
  card.textContent = '';
  card.append(
    el('div', { class: 'row' }, [
      el('div', {}, [
        el('h2', { text: 'Daily budget' }),
        el('p', { class: 'muted', text: 'One amount of time a day for several sites together, on top of any site’s own limit. Time on two of them at once counts once.' }),
      ]),
    ]),
    toggleRow('Use a daily budget', null, budget.enabled, on => set({ 'budget.enabled': on }, on ? 'Daily budget on' : 'Daily budget off')()),
  );
  if (!budget.enabled) return;

  const usage = el('p', { class: 'muted small', text: '' });
  browser.runtime.sendMessage({ type: 'getStatus', siteId: U.BUDGET_ID }).then((res) => {
    if (res) usage.textContent = `Today: ${U.formatMinutes(res.status.usedSeconds)} used of ${U.formatMinutes(res.status.allowanceSeconds)}.`;
  }).catch(() => {});

  const covered = U.getProfiles(state.settings).map((p) => {
    const listed = budget.scope.sites.includes(p.id);
    const on = budget.scope.mode === 'only' ? listed : !listed;
    return toggleRow(p.name, null, on, (value) => {
      const sites = budget.scope.sites.filter(id => id !== p.id);
      if (value === (budget.scope.mode === 'only')) sites.push(p.id);
      return set({ 'budget.scope': { mode: budget.scope.mode, sites } }, value ? `${p.name} counts toward the budget` : `${p.name} left out`)();
    });
  });

  card.append(
    numberRow('Minutes per day', budget.dailyMinutes, 1, 1440, v => set({ 'budget.dailyMinutes': v })()),
    selectRow('When it runs out', budget.lockBehavior, [
      ['soft', 'Soft — show a reminder I can dismiss'],
      ['hard', 'Hard — block those sites'],
    ], v => set({ 'budget.lockBehavior': v })()),
    selectRow('Counts time on', budget.scope.mode, [
      ['except', 'Every managed site, except some'],
      ['only', 'Only the sites I choose'],
    ], v => set({ 'budget.scope': { mode: v, sites: [] } })()),
    el('details', { class: 'budget-sites' }, [
      el('summary', { text: budget.scope.mode === 'only' ? 'Choose the sites' : 'Leave some sites out' }),
      ...covered,
    ]),
    usage,
  );
}
