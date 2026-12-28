/**
 * Blocked page: whole-site blocks, feed blocks (Shorts, Reels, Explore…),
 * hard time locks, blocked hours — and the pause before opening a site.
 * Deliberately plain: what is blocked, and a way out.
 * URL params: reason, site=<siteId>, return=<url to go back to after grace>
 */

// ES module (loaded by boot.js once Kairos and the profiles are ready).
async function main() {
  const U = globalThis.Kairos;
  const $ = id => document.getElementById(id);

  // ── Going back ───────────────────────────────────────────
  // The page before this one is often another page of the same blocked site.
  // While "Go back" is under way the background steps over those itself (the
  // page tells it before each step). A blocked page already in the tab's
  // history still opens, and keeps going back on its own: a short-lived
  // marker in sessionStorage (per tab) tells it to. Each blocked page marks
  // its own history entry as passed, so arriving at one a second time means
  // going back has come round in a circle: it stops there instead.
  const BACK_KEY = 'kairos-going-back';
  let stuckTimer = null;

  /** The "Go back" under way in this tab, if any. */
  function backMarker() {
    try {
      const m = JSON.parse(sessionStorage.getItem(BACK_KEY));
      if (m && typeof m.run === 'string' && m.until > Date.now()) return m;
    } catch { /* none */ }
    sessionStorage.removeItem(BACK_KEY);
    return null;
  }

  /** Nowhere further back to go: offer a new tab instead. */
  function stuck() {
    sessionStorage.removeItem(BACK_KEY);
    $('back-btn').textContent = 'Open a new tab';
    $('back-btn').dataset.newTab = '1';
    $('back-btn').hidden = false;
  }

  async function goBack(run = crypto.randomUUID()) {
    if (history.length <= 1) { openNewTab(); return; }
    sessionStorage.setItem(BACK_KEY, JSON.stringify({ run, until: Date.now() + 3000 }));
    history.replaceState({ ...history.state, kairosPassed: run }, '');
    await browser.runtime.sendMessage({ type: 'goingBack' }).catch(() => {});
    history.back();
    // Still here a moment later: nothing earlier in this tab to go back to.
    clearTimeout(stuckTimer);
    stuckTimer = setTimeout(stuck, 2500);
  }

  function continueGoingBack() {
    const m = backMarker();
    if (!m) return;
    if (history.state?.kairosPassed === m.run) stuck();
    else goBack(m.run);
  }

  /** Extensions can't open about:home or about:newtab; a new tab shows the user's own new-tab page. */
  async function openNewTab() {
    sessionStorage.removeItem(BACK_KEY);
    const tab = await browser.tabs.getCurrent();
    await browser.tabs.create({ windowId: tab.windowId, index: tab.index + 1 });
    browser.tabs.remove(tab.id);
  }

  $('back-btn').addEventListener('click', () => ($('back-btn').dataset.newTab ? openNewTab() : goBack()));
  window.addEventListener('pagehide', () => clearTimeout(stuckTimer));
  window.addEventListener('pageshow', (e) => { if (e.persisted) continueGoingBack(); });
  // Arrived here while going back: keep going (the page still renders, in case
  // there turns out to be nowhere further back).
  continueGoingBack();

  const params = new URLSearchParams(location.search);
  const reason = params.get('reason') || 'site';
  const siteId = params.get('site') || '';

  const stored = await browser.storage.local.get(U.STORAGE_KEYS.SETTINGS);
  const settings = U.normalizeSettings(stored[U.STORAGE_KEYS.SETTINGS]);
  const profile = U.getProfile(siteId, settings);
  const siteName = profile ? profile.name : 'This site';
  const config = profile ? U.getEffectiveConfig(settings, siteId) : null;

  // Only ever send the user back to the site they were blocked from.
  const rawReturn = params.get('return');
  const returnProfile = rawReturn && U.findProfileForUrl(rawReturn, settings);
  const returnUrl = returnProfile && returnProfile.id === siteId && /^https?:\/\//.test(rawReturn) ? rawReturn : null;

  // Settings changed (schedule edited, site switched on…): start over.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[U.STORAGE_KEYS.SETTINGS]) location.reload();
  });
  const show = (id, on = true) => { $(id).hidden = !on; };

  function setTitle(text) {
    $('title').textContent = text;
    document.title = `${text} — Kairos`;
  }

  /** "Return to <site>" when its home page is allowed; otherwise "Go back". */
  function wayOut() {
    const homeAllowed = profile && config && !config.toggles.blockSite
      && !U.matchNavigation(profile.homeUrl, config, profile);
    if (homeAllowed && reason !== 'time' && reason !== 'budget') {
      $('return-link').textContent = `Return to ${siteName}`;
      $('return-link').href = profile.homeUrl;
      show('return-link');
    } else {
      show('back-btn');
    }
  }

  /** The site is allowed again: offer the way back to where the user was. */
  function availableAgain() {
    setTitle(`${siteName} is available again`);
    show('detail', false);
    show('words', false);
    const url = returnUrl || (profile && profile.homeUrl);
    if (!url) return;
    $('return-link').textContent = `Return to ${siteName}`;
    $('return-link').href = url;
    show('return-link');
    show('back-btn', false);
  }

  // Re-read the applicable limit when another tab borrows or resets time,
  // and tick the countdown even if the blocked tab is the only one open.
  function watchPeriod(resetsAt) {
    const update = () => {
      if (Date.now() >= resetsAt) return location.reload();
      $('detail').textContent = `Back in ${U.formatUntil(resetsAt, Date.now())}.`;
      show('detail');
    };
    update();
    const timer = setInterval(update, 1000);
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
    browser.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local' || !changes[U.STORAGE_KEYS.TIME]) return;
      const latest = await browser.runtime.sendMessage({ type: 'getStatus', siteId });
      const stillBlocked = reason === 'visits' ? latest?.visits?.full
        : latest?.limit?.state === 'limit' && latest.limit.lockBehavior === 'hard';
      if (!stillBlocked) location.reload();
    });
  }

  /** One of the user's own words, if they chose to see them here (a different one each time). */
  function ownWords(place) {
    if (config && config.interventions.playQuote === false) return;
    const q = U.pickQuote(settings, place, sessionStorage.getItem('kairos-last-word'));
    if (!q) return;
    sessionStorage.setItem('kairos-last-word', q.id);
    $('words-text').textContent = q.text;
    $('words-ref').textContent = q.ref || '';
    show('words');
  }

  // ── A pause before opening the site ──────────────────────
  if (reason === 'pause') {
    const seconds = config ? config.interventions.entryPauseSeconds || 0 : 0;
    const ask = !!config?.interventions.askIntent;
    if (!config?.active || !returnUrl || (!seconds && !ask)) { availableAgain(); return; }
    setTitle(`Opening ${siteName}`);
    ownWords('pause');
    const btn = $('continue-btn');
    const input = $('intent-input');
    show('continue-btn');
    show('back-btn');
    show('intent', ask);
    if (ask) input.focus();
    $('back-btn').classList.remove('primary');
    const start = Date.now();
    let waited = false;
    // Continue needs the wait to be over and, when asked, an answer.
    const ready = () => { btn.disabled = !waited || (ask && !input.value.trim()); };
    const tick = () => {
      const left = Math.ceil((seconds * 1000 - (Date.now() - start)) / 1000);
      if (left > 0) {
        btn.textContent = `Continue in ${left} s`;
        return;
      }
      clearInterval(timer);
      btn.textContent = `Continue to ${siteName}`;
      waited = true;
      ready();
    };
    const timer = setInterval(tick, 250);
    tick();
    input.addEventListener('input', ready);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const r = await browser.runtime.sendMessage({ type: 'grantPass', siteId, intent: ask ? input.value : undefined }).catch(() => null);
      if (r && r.ok) { location.replace(r.url); return; }
      // Not long enough yet (e.g. the page was reloaded), or the pause is gone: try again shortly.
      if (!r?.waitMs) { location.replace(returnUrl); return; }
      setTimeout(ready, r.waitMs);
    });
    return;
  }

  // ── Whole site blocked ───────────────────────────────────
  if (reason === 'site') {
    if (!config?.active || !config.toggles.blockSite) { availableAgain(); return; }
    setTitle(`${siteName} is blocked`);
    ownWords('blocked');
    wayOut();
    return;
  }

  // ── Blocked hours ────────────────────────────────────────
  if (reason === 'schedule') {
    const update = () => {
      const now = Date.now();
      if (!U.scheduleBlocksSite(settings, siteId, now)) {
        availableAgain();
        return false;
      }
      const until = U.siteScheduleNextChange(settings, siteId, now);
      setTitle(until ? `${siteName} is blocked until ${U.formatClock(until, now)}` : `${siteName} is blocked`);
      return true;
    };
    show('back-btn');
    if (update()) {
      ownWords('blocked');
      const timer = setInterval(() => { if (!update()) clearInterval(timer); }, 30000);
    }
    return;
  }

  // ── Visit limit reached ──────────────────────────────────
  if (reason === 'visits') {
    show('back-btn');
    const res = await browser.runtime.sendMessage({ type: 'getStatus', siteId }).catch(() => null);
    if (!config?.active || !res?.visits?.full) { availableAgain(); return; }
    const { max, resetsAt } = res.visits;
    setTitle(`${siteName}: ${max === 1 ? 'today’s visit' : `all ${max} visits`} used`);
    watchPeriod(resetsAt);
    ownWords('blocked');
    return;
  }

  // ── Time's up (the site's own limit, or the daily budget) ─
  if (reason === 'time' || reason === 'budget') {
    const res = await browser.runtime.sendMessage({ type: 'getStatus', siteId }).catch(() => null);
    const status = res?.limit;
    if (!status || status.state !== 'limit' || status.lockBehavior !== 'hard') { availableAgain(); return; }
    const limitId = status.limitId;
    setTitle(status.budget ? 'Today’s time is up' : `Your time on ${siteName} is up`);
    ownWords('timeUp');
    wayOut();

    watchPeriod(status.resetsAt);
    if (status.canGrace) {
      $('grace-btn').textContent = `Borrow ${status.graceMinutes} more minutes`;
      $('grace-note').textContent = `Costs ${status.graceCost} minutes from tomorrow · ${status.gracesLeft} left this week`;
      show('grace-btn');
      show('grace-note');
      let confirmed = false;
      $('grace-btn').addEventListener('click', async () => {
        // Two steps: acknowledge the cost first.
        if (!confirmed) {
          confirmed = true;
          $('grace-btn').textContent = `Yes, take ${status.graceCost} minutes from tomorrow`;
          return;
        }
        const r = await browser.runtime.sendMessage({ type: 'useGrace', siteId: limitId });
        if (r && r.ok) location.replace(returnUrl || profile.homeUrl);
      });
    }
    return;
  }

  // ── Only these channels (Content filtering) ────────────
  if (reason === 'allowonly') {
    setTitle(`Only your chosen channels on ${siteName}`);
    $('detail').textContent = 'This channel isn’t on your list.';
    show('detail');
    ownWords('blocked');
    wayOut();
    return;
  }

  // ── A blocked account (Content filtering) ──────────────
  if (reason === 'account') {
    setTitle(`This account is blocked on ${siteName}`);
    $('detail').textContent = 'It’s on your list of blocked accounts.';
    show('detail');
    ownWords('blocked');
    wayOut();
    return;
  }

  // ── Content filtering: any website, not a managed one ────
  // No site name or address: the user knows what they opened.
  if (reason === 'explicit' || reason === 'domain') {
    setTitle('This site is blocked');
    $('detail').textContent = reason === 'explicit'
      ? 'Block Explicit Content is on.'
      : 'It’s on your list of blocked sites.';
    show('detail');
    ownWords('blocked');
    show('back-btn');
    return;
  }

  // ── A feed or section blocked by a site rule ─────────────
  const rule = profile && (profile.navRules || []).find(r => r.reason === reason);
  if (!config?.active || (rule && !config.toggles[rule.feature])) { availableAgain(); return; }
  setTitle(rule ? rule.title : 'Blocked');
  ownWords('blocked');
  wayOut();
}

main();
