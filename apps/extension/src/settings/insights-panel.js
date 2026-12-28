/**
 * Insights panel wiring: reads the history and hands it to insights.js.
 */

import { $, download, toast } from './dom.js';
import { state, commit } from './store.js';
import { renderGeneral } from './general.js';
import { selectTab } from './main.js';

const U = globalThis.Kairos;
const { STORAGE_KEYS } = U;

export async function renderInsights() {
  const r = await browser.storage.local.get(STORAGE_KEYS.HISTORY);
  globalThis.KairosInsights.render($('panel-insights'), {
    settings: state.settings,
    history: r[STORAGE_KEYS.HISTORY] || { days: {} },
    now: Date.now(),
    onEnable: async () => {
      await commit({ type: 'set', values: { 'analytics.enabled': true } }, 'Usage history on — only in this browser');
      renderGeneral();
      renderInsights();
    },
    onDelete: async () => {
      if (!confirm('Delete all usage history? This can’t be undone.')) return;
      await browser.storage.local.remove(STORAGE_KEYS.HISTORY);
      toast('History deleted');
      renderInsights();
    },
    onExport: () => download(`kairos-history-${U.localDateKey(Date.now())}.json`, { kairosHistory: 1, ...r[STORAGE_KEYS.HISTORY] }),
    onOpenSchedule: () => selectTab('schedule'),
    // A website Kairos doesn't manage is recorded under its own address.
    siteName: id => (id.includes('.') ? id : (U.getProfile(id, state.settings) || { name: 'A site you removed' }).name),
  });
}
