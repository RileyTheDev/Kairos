/**
 * Kairos popup: the current site first (status, "hide an element",
 * "manage this site"), then today's usage on other sites.
 *
 * Everything here only tightens: turning protection off or loosening a
 * preset needs the password, so that lives in settings. Turning on Block
 * Explicit Content and blocking the current website are tightening too.
 */

// ES module (loaded by boot.js once Kairos and the profiles are ready).
async function main() {
  const U = globalThis.Kairos;
  const $ = id => document.getElementById(id);
  const show = (id, on = true) => { $(id).hidden = !on; };

  // Firefox for Android opens the popup as a full page, not a 300 px panel.
  browser.runtime.getPlatformInfo().then((p) => {
    document.documentElement.classList.toggle('mobile', p.os === 'android');
  }).catch(() => {});

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const tabUrl = tab && tab.url && /^https?:/.test(tab.url) ? tab.url : null;
  // On Kairos's own blocked page: the site it stands in for.
  const blockedSite = tab && tab.url && tab.url.startsWith(browser.runtime.getURL('src/pages/blocked.html'))
    ? new URL(tab.url).searchParams.get('site') : null;

  async function loadSettings() {
    const r = await browser.storage.local.get(U.STORAGE_KEYS.SETTINGS);
    return U.normalizeSettings(r[U.STORAGE_KEYS.SETTINGS]);
  }
  const saveSettings = s => browser.storage.local.set({ [U.STORAGE_KEYS.SETTINGS]: s });

  function message(text, isError) {
    $('current-msg').textContent = text;
    $('current-msg').className = isError ? 'small err' : 'small';
    show('current-msg');
  }

  $('open-settings').addEventListener('click', () => {
    browser.runtime.openOptionsPage();
    window.close();
  });

  $('enable-btn').addEventListener('click', async () => {
    await U.withSettingsLock(async () => {
      const settings = await loadSettings();
      if (settings.onboardingComplete) await saveSettings(U.applyChange(settings, { type: 'master', value: true }));
    });
    render();
  });

  /** Apply a tightening change from here, without the password. */
  async function tighten(change) {
    await U.withSettingsLock(async () => {
      const settings = await loadSettings();
      if (settings.onboardingComplete) await saveSettings(U.applyChange(settings, change));
    });
  }

  $('explicit-on-btn').addEventListener('click', async () => {
    await tighten({ type: 'set', values: { 'contentFilter.explicit': true } });
    render();
  });

  // Two clicks (Firefox popups can't show confirm()): the first says what unblocking takes.
  let blockConfirmed = false;
  $('block-domain-btn').addEventListener('click', async () => {
    const host = U.normalizeHost(tabUrl);
    if (!host) return;
    if (!blockConfirmed) {
      blockConfirmed = true;
      $('block-domain-btn').textContent = `Block ${host}`;
      message('Unblocking it later needs your password.');
      return;
    }
    try {
      await tighten({ type: 'filterAdd', list: 'blockedDomains', value: host });
    } catch (e) {
      message(e.message, true);
      return;
    }
    // Resolves once the block is in force and the site's open tabs are closed off.
    await browser.runtime.sendMessage({ type: 'syncFilter' }).catch(() => {});
    window.close();
  });

  $('pick-btn').addEventListener('click', async () => {
    try {
      await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/src/content/picker.js'] });
      window.close();
    } catch (e) {
      message('This page can’t be changed by extensions.', true);
    }
  });

  // Adding a site only tightens, so no password. The permission request must
  // happen directly in the click handler (before any await).
  $('add-site-btn').addEventListener('click', () => {
    const host = U.normalizeHost(tabUrl);
    if (!host) return;
    const origins = [`*://${host}/*`, `*://*.${host}/*`];
    // Chrome closes this popup when it shows its question, so the background
    // adds the site once access is given. It needs to know which one.
    browser.storage.session.set({ [U.STORAGE_KEYS.PENDING_SITE]: { host, tabId: tab.id, at: Date.now() } });
    browser.permissions.request({ origins }).then(async (granted) => {
      if (!granted) {
        await browser.storage.session.remove(U.STORAGE_KEYS.PENDING_SITE);
        message('Kairos needs access to this site to manage it.', true);
        return;
      }
      try {
        const r = await browser.runtime.sendMessage({ type: 'addPendingSite' });
        if (r && r.error) throw new Error(r.error);
        message(`Added ${host}. Set what to hide, a time limit or a full block in settings.`);
        render();
      } catch (e) {
        message(e.message, true);
      }
    });
  });

  function usageBar(barId, status) {
    const bar = $(barId);
    bar.className = 'bar ' + status.state;
    const pct = status.allowanceSeconds ? Math.min(100, (status.usedSeconds / status.allowanceSeconds) * 100) : 100;
    bar.firstElementChild.style.width = pct + '%';
    bar.hidden = false;
  }

  function presetLabel(config) {
    if (!config.active) return 'Off';
    if (config.toggles.blockSite) return 'Blocked';
    return config.presetName + (config.modified ? ' (modified)' : '');
  }

  async function renderCurrent(settings) {
    const profile = blockedSite ? U.getProfile(blockedSite, settings) : tabUrl && U.findProfileForUrl(tabUrl, settings);
    show('current', !!(tabUrl || profile));
    show('current-time', false);
    show('current-bar', false);
    if (!tabUrl && !profile) return null;

    if (!profile) {
      $('current-name').textContent = U.normalizeHost(tabUrl) || 'This site';
      $('current-preset').textContent = 'Not managed';
      show('pick-btn', false);
      show('add-site-btn', !!U.normalizeHost(tabUrl));
      show('block-domain-btn', !!U.normalizeHost(tabUrl));
      return null;
    }
    show('add-site-btn', false);
    show('block-domain-btn', false);
    show('pick-btn', !!tabUrl);
    $('current-name').textContent = profile.name;
    const res = await browser.runtime.sendMessage({ type: 'getStatus', siteId: profile.id }).catch(() => null);
    if (res) {
      $('current-preset').textContent = presetLabel(res.config);
      if (res.config.active && res.config.timeLimit.enabled) {
        const st = res.status;
        $('current-time').textContent = st.state === 'limit'
          ? `Time’s up for today (${U.formatMinutes(st.allowanceSeconds)})`
          : `${U.formatMinutes(st.remainingSeconds)} left of ${U.formatMinutes(st.allowanceSeconds)}`;
        show('current-time');
        usageBar('current-bar', st);
      }
    }
    return profile.id;
  }

  /** The daily budget shared by several sites, when it's on. */
  async function renderBudget(settings) {
    show('budget', false);
    if (!settings.budget.enabled) return;
    const res = await browser.runtime.sendMessage({ type: 'getStatus', siteId: U.BUDGET_ID }).catch(() => null);
    if (!res) return;
    const st = res.status;
    $('budget-time').textContent = st.state === 'limit'
      ? `Used up (${U.formatMinutes(st.allowanceSeconds)})`
      : `${U.formatMinutes(st.remainingSeconds)} left of ${U.formatMinutes(st.allowanceSeconds)}`;
    usageBar('budget-bar', st);
    show('budget');
  }

  /**
   * Today's time per site. Sites with a time limit report their own count;
   * with usage history on, every other site's time comes from the history.
   * Without either there is nothing to show, so the section stays hidden.
   */
  async function renderToday(settings, currentId) {
    const list = $('sites');
    list.textContent = '';
    const history = settings.analytics.enabled
      ? (await browser.storage.local.get(U.STORAGE_KEYS.HISTORY))[U.STORAGE_KEYS.HISTORY]
      : null;
    const today = history ? U.historyDays(history, 1, Date.now())[0] : null;
    const todayFromHistory = today && today.sites;
    $('today-browser').textContent = today ? `${U.formatMinutes(today.browser)} in the browser today` : '';
    show('today-browser', !!today && today.browser >= 60);
    const statuses = await Promise.all(U.getProfiles(settings).map(profile =>
      browser.runtime.sendMessage({ type: 'getStatus', siteId: profile.id }).catch(() => null).then(res => ({ profile, res }))));

    let total = 0;
    let anyLimit = false;
    const rows = [];
    for (const { profile, res } of statuses) {
      if (!res || !res.config.active || res.config.toggles.blockSite) continue;
      const limited = res.config.timeLimit.enabled;
      anyLimit = anyLimit || limited;
      const used = limited ? res.status.usedSeconds : (todayFromHistory ? todayFromHistory[profile.id] || 0 : 0);
      total += used;
      if (used >= 30 && profile.id !== currentId) rows.push({ profile, res, used, limited });
    }
    if (!anyLimit && !todayFromHistory) return; // nothing is being counted
    rows.sort((a, b) => b.used - a.used);
    for (const { profile, res, used, limited } of rows) {
      const li = document.createElement('li');
      li.className = 'site';
      const top = document.createElement('div');
      top.className = 'site-top';
      const name = document.createElement('span');
      name.className = 'site-name';
      name.textContent = profile.name;
      const t = document.createElement('span');
      t.className = 'site-preset';
      t.textContent = limited
        ? `${U.formatMinutes(used)} / ${U.formatMinutes(res.status.allowanceSeconds)}`
        : U.formatMinutes(used);
      top.append(name, t);
      li.append(top);
      if (limited) {
        const bar = document.createElement('div');
        bar.className = 'bar ' + res.status.state;
        const fill = document.createElement('span');
        fill.style.width = Math.min(100, (used / Math.max(1, res.status.allowanceSeconds)) * 100) + '%';
        bar.append(fill);
        li.append(bar);
      }
      list.append(li);
    }
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = total < 30 ? 'Nothing yet today.' : 'No other sites today.';
      list.append(li);
    }
    $('today-total').textContent = U.formatMinutes(total);
    show('today');
  }

  async function render() {
    const settings = await loadSettings();
    const badge = $('status-badge');
    show('current', false);
    show('today', false);

    if (!settings.onboardingComplete) {
      badge.textContent = 'Not set up';
      badge.className = 'badge';
      show('setup-needed');
      show('disabled', false);
      return;
    }
    badge.textContent = settings.enabled ? 'On' : 'Off';
    badge.className = settings.enabled ? 'badge on' : 'badge';
    show('setup-needed', false);
    show('disabled', !settings.enabled);
    show('explicit-off', settings.enabled && !settings.contentFilter.explicit);
    // A reset started from the lock screen is shown to whoever opens this.
    const reset = U.resetStatus((await browser.storage.local.get(U.STORAGE_KEYS.RESET))[U.STORAGE_KEYS.RESET], settings, Date.now());
    show('reset-pending', reset.state !== 'none');
    if (reset.state !== 'none') {
      $('reset-pending-text').textContent = reset.state === 'ready'
        ? 'A reset was started on the lock screen, and its wait is over. Open settings to cancel it.'
        : `A reset was started on the lock screen. Kairos can be erased after ${new Date(reset.readyAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Open settings to cancel it.`;
    }
    if (!settings.enabled) return;

    const currentId = await renderCurrent(settings);
    await renderBudget(settings);
    await renderToday(settings, currentId);
  }

  render();
}

main();
