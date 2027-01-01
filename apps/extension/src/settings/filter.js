/**
 * Content filtering (under General): Block Explicit Content, safe search,
 * blocked accounts and words, and the user's own blocked and allowed sites.
 * Everything here applies whenever protection is on.
 */

import { $, el, toggleRow, selectRow, toast, keepDrafts } from './dom.js';
import { state, commit } from './store.js';

const U = globalThis.Kairos;

let accountSite = null;
let meta = null;

const set = (values, message) => async () => {
  await commit({ type: 'set', values }, message);
  renderFilter();
};

/** The browser's name and where its private-window switch is. */
function privateWindowSteps() {
  if (typeof browser.runtime.getBrowserInfo === 'function') {
    return 'In Firefox: open the menu → Add-ons and themes → Kairos, and set “Run in Private Windows” to Allow.';
  }
  if (/\bEdg\//.test(navigator.userAgent)) {
    return 'In Edge: open edge://extensions → Kairos → Details, and turn on “Allow in InPrivate”.';
  }
  return 'In Chrome: open chrome://extensions → Kairos → Details, and turn on “Allow in Incognito”.';
}

/**
 * A list of entries with an Add box and a Remove button on each. `change`
 * saves one ('filterAdd' or 'filterRemove', value), then `redraw` shows it.
 */
export function listEditor({
  list, site, values, placeholder, label, empty, redraw = renderFilter,
  change = (type, value, message) => commit({ type, list, site, value }, message),
}) {
  const input = el('input', { type: 'text', 'data-draft': `${list}-${site || ''}`, placeholder, 'aria-label': label, maxlength: '200' });
  const form = el('form', { class: 'row filter-add' }, [
    input,
    el('button', { type: 'submit', class: 'btn', text: 'Add' }),
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    try {
      await change('filterAdd', input.value, 'Added');
    } catch (error) {
      toast(error.message);
      return;
    }
    // Ready for the next one (the redraw keeps the cursor in the box).
    input.value = '';
    input.focus({ preventScroll: true });
    redraw();
  });
  return el('div', { class: 'filter-list', 'data-list': list }, [
    values.length
      ? el('ul', { class: 'filter-entries' }, values.map(v => el('li', { class: 'row' }, [
        el('span', { class: 'grow', text: v }),
        el('button', {
          class: 'btn', text: 'Remove', 'aria-label': `Remove ${v}`,
          onclick: async () => {
            await change('filterRemove', v, 'Removed');
            redraw();
          },
        }),
      ])))
      : el('p', { class: 'muted small', text: empty }),
    form,
  ]);
}

/** The last update: when, what changed, or why it failed; and Check now. */
function updateStatus(update) {
  const when = ts => new Date(ts).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  // Differences found for another version of Kairos aren't used (see the background).
  const current = !!update && update.version === browser.runtime.getManifest().version && Array.isArray(update.added);
  let text = 'Not checked yet.';
  if (update && update.ok && current) {
    text = `Checked ${when(update.checkedAt)}: ${update.added.length.toLocaleString()} sites added and ${update.removed.length.toLocaleString()} removed since this version’s list.`;
  } else if (update && !update.ok && update.checkedAt) {
    text = `Last check, ${when(update.checkedAt)}, didn’t work: ${update.error} ${current ? 'The previous update is still in use.' : 'The list in this version is still in use.'}`;
  }
  const btn = el('button', { class: 'btn', text: 'Check now' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Checking…';
    const r = await browser.runtime.sendMessage({ type: 'updateBlocklist' }).catch(() => null);
    toast(r && r.ok ? 'The list is up to date' : 'The check didn’t work');
    renderFilter();
  });
  return el('div', { class: 'row toggle-row' }, [el('span', { class: 'muted small', text }), btn]);
}

export async function renderFilter() {
  const panel = $('panel-filter');
  if (!panel) return;
  const cf = state.settings.contentFilter;
  if (!meta) meta = await fetch(browser.runtime.getURL('src/blocklist/explicit-meta.json')).then(r => r.json()).catch(() => null);
  const privateOk = await browser.extension.isAllowedIncognitoAccess().catch(() => true);
  const update = (await browser.storage.local.get(U.STORAGE_KEYS.BLOCKLIST))[U.STORAGE_KEYS.BLOCKLIST] || null;
  const restore = keepDrafts(panel);
  panel.textContent = '';

  // ── Block Explicit Content ─────────────────────────────
  const listDate = meta ? new Date(meta.builtAt + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  panel.append(el('div', { class: 'card' }, [
    el('h2', { text: 'Content filtering' }),
    el('p', { class: 'muted', text: 'Applies to every website while protection is on, not only the sites Kairos manages.' }),
    toggleRow('Block Explicit Content', 'Blocks pornographic websites, and their images and videos on other sites.', cf.explicit,
      on => set({ 'contentFilter.explicit': on }, on ? 'Explicit content blocked' : 'Block Explicit Content off')()),
    meta ? el('p', { class: 'muted small', text: `${meta.count.toLocaleString()} sites, from ${meta.sources.map(s => s.name.replace(/ \(.*\)$/, '')).join(' and ')}. The list in this version of Kairos is from ${listDate}.` }) : null,
    cf.explicit ? toggleRow('Keep the list up to date',
      'Once a week, downloads the newest versions of these lists from GitHub. Nothing about you is sent. Off: the list is updated with each Kairos release.',
      cf.explicitUpdates, on => set({ 'contentFilter.explicitUpdates': on }, on ? 'The list will be kept up to date' : 'Updates off')()) : null,
    cf.explicit && cf.explicitUpdates ? updateStatus(update) : null,
    privateOk ? null : el('div', { class: 'filter-warning', role: 'note' }, [
      el('strong', { text: 'Private windows aren’t filtered. ' }),
      el('span', { text: privateWindowSteps() }),
    ]),
  ]));

  // ── Safe search ────────────────────────────────────────
  const engine = (key, label, description) => toggleRow(label, description, cf.safeSearch[key],
    on => set({ [`contentFilter.safeSearch.${key}`]: on }, on ? `${label}: on` : `${label}: off`)());
  panel.append(el('div', { class: 'card' }, [
    el('h2', { text: 'Safe search' }),
    el('p', { class: 'muted', text: 'Turns on each search engine’s own filter for explicit results, including images and videos.' }),
    engine('google', 'Google SafeSearch'),
    engine('bing', 'Bing SafeSearch (strict)'),
    engine('duckduckgo', 'DuckDuckGo safe search (strict)'),
    engine('youtube', 'YouTube Restricted Mode', 'Hides videos YouTube marks as mature. YouTube also hides all comments in this mode.'),
  ]));

  // ── Blocked accounts ───────────────────────────────────
  const sites = U.getProfiles(state.settings).filter(p => p.accounts);
  if (!sites.some(p => p.id === accountSite)) accountSite = sites[0]?.id || null;
  const profile = sites.find(p => p.id === accountSite);
  panel.append(el('div', { class: 'card' }, [
    el('h2', { text: 'Blocked accounts' }),
    el('p', { class: 'muted', text: 'Channels, people, pages or communities you don’t want to see. Their pages are blocked, and their posts and videos are hidden where Kairos can find them.' }),
    selectRow('Site', accountSite, sites.map(p => {
      const n = (cf.accounts[p.id] || []).length;
      return [p.id, n ? `${p.name} (${n})` : p.name];
    }), (v) => { accountSite = v; renderFilter(); }),
    profile ? listEditor({
      list: 'accounts', site: profile.id, values: cf.accounts[profile.id] || [],
      placeholder: profile.accounts.placeholder, label: `Account on ${profile.name}`,
      empty: `No blocked accounts on ${profile.name}.`,
    }) : null,
  ]));

  // ── Only these channels (YouTube) ──────────────────────
  for (const p of U.getProfiles(state.settings).filter(x => x.accounts && x.accounts.allowOnly)) {
    const allowed = cf.allowOnly[p.id];
    panel.append(el('div', { class: 'card' }, [
      el('h2', { text: `${p.name}: only these channels` }),
      toggleRow(`Only let me watch the channels I choose`,
        'Videos from any other channel are blocked, and hidden on the home page, in search and beside videos. A video whose channel Kairos can’t find is blocked too.',
        !!allowed, async (on) => {
          if (await commit({ type: 'allowOnly', site: p.id, value: on }, on ? `${p.name}: only your channels` : `${p.name}: every channel`)) renderFilter();
        }),
      allowed ? listEditor({
        list: 'allowOnly', site: p.id, values: allowed,
        placeholder: 'Channel, like @name', label: `Allowed channel on ${p.name}`,
        empty: 'No channels yet: nothing can be watched. Add a channel’s @name, or paste its address.',
      }) : null,
    ]));
  }

  // ── Blocked words ──────────────────────────────────────
  panel.append(el('div', { class: 'card' }, [
    el('h2', { text: 'Blocked words' }),
    el('p', { class: 'muted', text: 'Posts and videos whose titles contain one of these words or phrases are hidden on the sites Kairos manages. Whole words only; capitals don’t matter.' }),
    listEditor({ list: 'words', values: cf.words, placeholder: 'A word or phrase', label: 'Blocked word or phrase', empty: 'No blocked words.' }),
  ]));

  // ── Your own sites ─────────────────────────────────────
  panel.append(el('div', { class: 'card' }, [
    el('h2', { text: 'Your own blocked sites' }),
    el('p', { class: 'muted', text: 'Any website, for any reason. Its subdomains are blocked too.' }),
    listEditor({ list: 'blockedDomains', values: cf.blockedDomains, placeholder: 'example.com', label: 'Website to block', empty: 'None yet.' }),
    el('h3', { class: 'filter-sub', text: 'Always allow' }),
    el('p', { class: 'muted small', text: 'A site that Block Explicit Content blocks by mistake. An allowed site is never blocked, even if it’s also in your own list above.' }),
    listEditor({ list: 'allowedDomains', values: cf.allowedDomains, placeholder: 'example.com', label: 'Website to allow', empty: 'None.' }),
  ]));
  restore();
}

// A list update finished (started by the switch or the weekly check): show it.
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[U.STORAGE_KEYS.BLOCKLIST] && !$('panel-filter').hidden) renderFilter();
});
