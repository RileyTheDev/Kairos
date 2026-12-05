/**
 * The introduction shown after the password is created (and from General).
 */

import { $ } from './dom.js';
import { state, commit } from './store.js';
import { renderAll } from './main.js';

let tourStep = 0;
const TOUR_STEPS = 4;

export function startTour() {
  tourStep = 0;
  $('tour-analytics').checked = state.settings.analytics.enabled;
  showTourStep();
  $('tour-dialog').showModal();
  // Focus the dialog, not its first button: after pressing Enter to create the
  // password, a focused button would show the keyboard focus ring throughout.
  $('tour-dialog').focus();
}

function showTourStep() {
  document.querySelectorAll('.tour-step').forEach((n) => { n.hidden = Number(n.dataset.step) !== tourStep; });
  $('tour-back').hidden = tourStep === 0;
  $('tour-next').textContent = tourStep === TOUR_STEPS - 1 ? 'Begin' : 'Next';
}

$('tour-back').addEventListener('click', () => { tourStep = Math.max(0, tourStep - 1); showTourStep(); });
$('tour-next').addEventListener('click', async () => {
  if (tourStep < TOUR_STEPS - 1) { tourStep++; showTourStep(); return; }
  $('tour-dialog').close();
  await commit({ type: 'set', values: {
    'analytics.enabled': $('tour-analytics').checked,
    tourComplete: true,
  } },
    state.settings.enabled ? 'All set.' : 'Done. Protection is off — turn it on in General.');
  renderAll();
});
// Esc closes the tour; don't nag again.
$('tour-dialog').addEventListener('cancel', async () => {
  if (state.settings.tourComplete) return;
  await commit({ type: 'set', values: { tourComplete: true } }, null);
});
