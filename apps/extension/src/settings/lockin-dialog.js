/**
 * General → Security → Lock Kairos in: whether this browser installed Kairos
 * by policy, and a dialog that makes the policy file for this computer
 * (.reg, configuration profile or shell script) from packages/lockin.
 * Nothing is sent anywhere; the file is downloaded.
 */

import { $, el, download } from './dom.js';

const LI = globalThis.KairosLockin;

/** True when an administrator's policy installed Kairos in this browser. */
export async function isLockedIn() {
  try {
    return (await browser.management.getSelf()).installType === 'admin';
  } catch {
    return false;
  }
}

export async function renderLockinStatus() {
  $('lockin-status').textContent = (await isLockedIn())
    ? 'Locked in on this browser: only this computer’s administrator can remove Kairos.'
    : 'Install Kairos through your browsers’ policies, so it can’t be removed or turned off.';
}

const FILES = {
  windows: { name: 'kairos-lock-in.reg', make: s => LI.toReg(s) },
  mac: { name: 'kairos-lock-in.mobileconfig', make: s => LI.toMobileconfig(s) },
  linux: { name: 'kairos-lock-in.sh', make: s => LI.toLinuxScript(s) },
};

const STEPS = {
  windows: [
    'If a program or an organization already sets browser policies here, use Kairos Locker or the lock-in guide instead: this file replaces the first extension they install, and the undo file removes it.',
    'Open the downloaded kairos-lock-in.reg, and accept with the administrator password.',
    'Restart your browsers.',
    'Check chrome://policy, edge://policy, brave://policy or about:policies.',
    'Keep the undo file somewhere safe, away from the person Kairos is for.',
  ],
  mac: [
    'Open the downloaded kairos-lock-in.mobileconfig.',
    'In System Settings → General → Device Management (on older versions, Privacy & Security → Profiles), choose Kairos Lock-in → Install, and enter the administrator password.',
    'Restart your browsers. To undo it, remove the profile there.',
  ],
  linux: [
    'In a terminal, run: sudo sh ~/Downloads/kairos-lock-in.sh',
    'Restart your browsers.',
    'To undo it: sudo sh ~/Downloads/kairos-lock-in.sh --undo',
  ],
};

const FAMILY_NAMES = { chromium: 'Chrome, Edge, Brave', firefox: 'Firefox' };

function build() {
  const browsers = $('lockin-browsers');
  browsers.replaceChildren(...Object.entries(LI.BROWSERS).map(([id, b]) => el('label', { class: 'check' }, [
    el('input', { type: 'checkbox', value: id, checked: true }), el('span', { text: b.name })])));

  const protections = $('lockin-protections');
  protections.replaceChildren(...LI.PROTECTIONS.filter(p => !p.required && !p.ask).map(p => el('label', { class: 'check' }, [
    el('input', { type: 'checkbox', value: p.id, checked: true }),
    el('span', { text: p.family ? `${p.label} (${FAMILY_NAMES[p.family]})` : p.label })])));

  $('lockin-devtools-note').textContent = LI.PROTECTIONS.find(p => p.id === 'devtools').note;
}

const chosenOs = () => document.querySelector('input[name="lockin-os"]:checked')?.value;

function renderSteps() {
  const os = chosenOs();
  $('lockin-steps').replaceChildren(...(STEPS[os] || ['Choose this computer’s system above.']).map(t => el('li', { text: t })));
  $('lockin-undo').hidden = os !== 'windows';
}

/** The selection, or a message saying what's missing. */
function selection() {
  const os = chosenOs();
  const browsers = [...$('lockin-browsers').querySelectorAll('input:checked')].map(i => i.value);
  const devtools = document.querySelector('input[name="lockin-devtools"]:checked')?.value;
  if (!os) return { error: 'Choose this computer’s system.' };
  if (!browsers.length) return { error: 'Choose at least one browser.' };
  const protections = ['install', ...[...$('lockin-protections').querySelectorAll('input:checked')].map(i => i.value)];
  if (devtools === 'yes') protections.push('devtools');
  return { os, selection: { browsers, protections } };
}

function save(undo) {
  const s = selection();
  $('lockin-error').hidden = !s.error;
  if (s.error) { $('lockin-error').textContent = s.error; return; }
  if (undo) download('kairos-undo.reg', LI.toUndoReg(s.selection));
  else download(FILES[s.os].name, FILES[s.os].make(s.selection));
}

async function open() {
  build();
  for (const r of document.querySelectorAll('input[name="lockin-devtools"]')) r.checked = r.value === 'yes';
  let os = null;
  try {
    os = { win: 'windows', mac: 'mac', linux: 'linux' }[(await browser.runtime.getPlatformInfo()).os] || null;
  } catch { /* leave it to the user */ }
  for (const r of document.querySelectorAll('input[name="lockin-os"]')) r.checked = r.value === os;
  $('lockin-error').hidden = true;
  renderSteps();
  $('lockin-dialog').showModal();
  $('lockin-dialog').focus();
}

$('lockin-open').addEventListener('click', open);
for (const r of document.querySelectorAll('input[name="lockin-os"]')) r.addEventListener('change', renderSteps);
$('lockin-download').addEventListener('click', () => save(false));
$('lockin-undo').addEventListener('click', () => save(true));
$('lockin-cancel').addEventListener('click', () => $('lockin-dialog').close());
