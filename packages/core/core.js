/**
 * Kairos Core
 *
 * Shared, dependency-free logic used by every extension context
 * (background, content scripts, settings page, popup) and by the unit tests.
 *
 * Loaded as a classic script (not an ES module) so that it works in content
 * scripts and needs no JSON-import support. Everything is exposed on
 * `globalThis.Kairos`.
 *
 * Load order: core.js → changes.js → profiles/*.js (they call registerProfile).
 */

'use strict';

(function (root) {
  const SCHEMA_VERSION = 2;

  // Renamed from memento_mori_* before any public release; nothing migrates them.
  const STORAGE_KEYS = {
    SETTINGS: 'kairos_settings',
    TIME: 'kairos_time',
    SESSION: 'kairos_session',
    HISTORY: 'kairos_history',
    // Opt-in blocklist updates: { checkedAt, ok, error, count, added, removed }.
    BLOCKLIST: 'kairos_blocklist',
    // A reset started from the lock screen without the password: { startedAt, notified }.
    RESET: 'kairos_reset',
    // Kairos Locker's values, as last read: see readManaged.
    MANAGED: 'kairos_managed',
    // Session storage, emptied when the browser restarts and when Kairos is
    // updated (so the old mm_* names of the next three need no migration):
    // siteId -> { text, visitAt }, what the current visit is for.
    INTENTS: 'kairos_intents',
    // siteId -> the last navigation or heartbeat on it (when a visit started).
    VISITS: 'kairos_visits',
    // tabId -> { siteId, url, issuedAt, seconds }, pause pages shown.
    PAUSES: 'kairos_pauses',
    // { host, tabId, at }, the site "Manage this site" is asking access for.
    PENDING_SITE: 'kairos_pending_site',
    // siteId or the budget -> when it was last credited time (counted once across tabs).
    CREDITED: 'kairos_credited',
    // { at, on, host, win }: the last look at whether the browser is being used (time in the browser).
    BROWSER: 'kairos_browser',
    // Wrong passwords or recovery codes in a row: { count, until }.
    FAILS: 'kairos_fails',
  };

  /** After 5 wrong tries in a row, a wait before the next: 30 s, doubling to at most 15 minutes. */
  function failWaitMs(count) {
    return count < 5 ? 0 : Math.min(15 * 60000, 30000 * 2 ** (count - 5));
  }
  const MAX_INTENT = 100;

  // ── Unlock delay and reset without the password ────────

  /** Minutes to wait after the password before settings open (0 = none). */
  const UNLOCK_DELAYS = [0, 1, 5, 10, 15, 30, 60];
  /** A reset without the password waits this long (or the unlock delay, if longer). */
  const RESET_WAIT_MS = 24 * 60 * 60 * 1000;

  /**
   * Where a reset started from the lock screen stands: 'none', 'waiting'
   * (until readyAt) or 'ready'. A clock set back before the start restarts
   * the wait from now rather than shortening it.
   */
  function resetStatus(request, settings, now) {
    if (!request || typeof request.startedAt !== 'number') return { state: 'none' };
    const wait = Math.max(RESET_WAIT_MS, ((settings && settings.unlockDelayMinutes) || 0) * 60000);
    const readyAt = Math.min(request.startedAt, now) + wait;
    return { state: now >= readyAt ? 'ready' : 'waiting', readyAt };
  }

  // ── A password set by this computer's administrator ───────
  // Kairos Locker writes it to managed storage, which only an administrator
  // can change. While it's there it is the password, so erasing Kairos's own
  // storage, or starting a new browser profile, doesn't bring back the setup page.

  const MANAGED_HASH = /^pbkdf2\$\d{6,7}\$[a-f0-9]{32}\$[a-f0-9]{64}$/;

  /** The administrator's password hash, or null when there's none (or it's malformed). */
  function managedPassword(managed) {
    const hash = managed && managed.passwordHash;
    return typeof hash === 'string' && MANAGED_HASH.test(hash) ? hash : null;
  }

  /**
   * The administrator's copy of the settings (a settings export, as text, that
   * Kairos Locker keeps beside the password), or null. Protection is always on
   * in it.
   */
  function managedSettings(managed) {
    if (!managedPassword(managed) || typeof managed.settings !== 'string' || !managed.settings) return null;
    try {
      return { ...importSettings(normalizeSettings({}), readSettingsBackup(JSON.parse(managed.settings))), enabled: true };
    } catch {
      return null;
    }
  }

  /** Whether settings may not go below the administrator's copy, even with the password. */
  const settingsLocked = managed => !!(managed && managed.settingsLocked) && !!managedSettings(managed);

  /** What `settings` allows that a locked administrator's copy doesn't (see loosenings). */
  function belowManaged(settings, managed, now = Date.now()) {
    return settingsLocked(managed) ? loosenings(managedSettings(managed), settings, now) : [];
  }

  /** A short mark for a text, to notice that it changed (not for secrets). */
  function textMark(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return `${text.length}-${h.toString(16)}`;
  }

  /** `imported` in place of `current`, which keeps its password and anything a file can't change. */
  function importSettings(current, imported) {
    const next = normalizeSettings(imported);
    next.customPresets = Object.fromEntries(
      Object.entries(next.customPresets || {}).map(([id, p]) => [id, sanitizePreset(p)]));
    next.passwordHash = current.passwordHash;
    next.recoveryHash = current.recoveryHash; // never from a file
    next.commitUntil = current.commitUntil; // a file can't start, end or change a commitment
    next.managedCopy = current.managedCopy;
    next.onboardingComplete = true;
    next.tourComplete = true;
    return next;
  }

  /**
   * Settings with the administrator's password in place. A Kairos that isn't
   * set up yet starts set up and on. A recovery code would be a second way in
   * that the administrator didn't give, so it goes.
   *
   * The administrator's copy of the settings, when there is one, is used once:
   * in a Kairos that has never used it (new, or erased) and when it changes.
   * After that Kairos's own settings count. Where they allow something a locked
   * copy doesn't (Kairos's files were replaced, an update added a switch, a
   * gradual limit went down), only those parts are tightened.
   *
   * A password that isn't the administrator's yet was made before Locker's
   * arrived, so having protection off with it doesn't count either.
   */
  function withManaged(settings, managed) {
    const hash = managedPassword(managed);
    if (!hash) return settings;
    const taken = !settings.onboardingComplete || settings.passwordHash !== hash;
    const copy = managedSettings(managed);
    const mark = copy ? textMark(managed.settings) : null;
    if (copy && settings.managedCopy === mark && belowManaged(settings, managed).length) settings = tightenTo(copy, settings);
    if (copy && (settings.managedCopy !== mark || belowManaged(settings, managed).length)) {
      settings = { ...importSettings(settings, copy), enabled: true };
    }
    return {
      ...settings,
      managedCopy: mark,
      passwordHash: hash,
      recoveryHash: null,
      onboardingComplete: true,
      enabled: taken ? true : settings.enabled,
    };
  }

  // One built-in preset; everything else is the user's own.
  const PRESET_IDS = ['default'];
  const LEGACY_PRESET_IDS = ['off', 'minimal', 'focus-mode', 'strict', 'graceful'];

  const DEFAULT_TIME_LIMIT = {
    enabled: false,
    dailyMinutes: 60,
    gracePeriodMinutes: 15,
    lockBehavior: 'soft', // 'soft' | 'hard'
    resetMode: 'calendar', // 'calendar' | 'rolling'
    warningMinutes: 5,
    // Gradual limit: from stepFrom (a local date), dailyMinutes goes down by
    // stepMinutes every 7 days until it reaches goalMinutes. 0 = off.
    stepMinutes: 0,
    goalMinutes: 30,
    stepFrom: null,
  };
  const GRADUAL_STEPS = [0, 5, 10, 15];

  /** The limit today, for a gradual limit: { minutes, nextAt (ms) or null when the goal is reached }. */
  function gradualMinutes(tl, now) {
    const start = tl.dailyMinutes;
    if (!(tl.stepMinutes > 0) || typeof tl.stepFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(tl.stepFrom) || tl.goalMinutes >= start) {
      return { minutes: start, nextAt: null };
    }
    const [y, m, d] = tl.stepFrom.split('-').map(Number);
    const from = new Date(y, m - 1, d).getTime();
    // Whole days, rounded: a day with a daylight-saving change is 23 or 25 hours.
    const weeks = Math.max(0, Math.floor(Math.round((startOfDay(now) - from) / 86400000) / 7));
    const minutes = Math.max(tl.goalMinutes, start - tl.stepMinutes * weeks);
    return { minutes, nextAt: minutes > tl.goalMinutes ? new Date(y, m - 1, d + 7 * (weeks + 1)).getTime() : null };
  }

  const DEFAULT_INTERVENTIONS = {
    playQuote: true, // show the user's own words on the lock screens
    enableGrace: true,
    graceCostMultiplier: 2,
    maxGracePerWeek: 3,
    entryPauseSeconds: 0, // a pause page before each new visit (0 = none)
    askIntent: false, // the pause page asks what the visit is for; the site shows the answer
    maxVisitsPerDay: 0, // visits allowed per day (0 = no limit)
  };

  // A visit starts when a site is opened after this long without any activity on it.
  const VISIT_GAP_MS = 10 * 60 * 1000;
  const ENTRY_PAUSES = [0, 5, 10, 20, 30];

  /** Is opening the site now the start of a new visit? (`lastActiveAt`: last navigation or heartbeat.) */
  function isNewVisit(lastActiveAt, now) {
    return !lastActiveAt || now - lastActiveAt > VISIT_GAP_MS;
  }

  const DEFAULT_SETTINGS = {
    schemaVersion: SCHEMA_VERSION,
    // Spec: the extension does nothing until the user opts in.
    enabled: false,
    passwordHash: null,
    // Opt-in: a PBKDF2 hash of a recovery code that can set a new password.
    recoveryHash: null,
    sessionTimeout: 5,
    // Opt-in: minutes to wait after the password before settings open.
    unlockDelayMinutes: 0,
    unlockDelayWarned: false, // the first-time explanation was confirmed
    // Opt-in commitment: until this time (ms), nothing can be loosened, even with the password.
    commitUntil: null,
    // Which copy of the settings from this computer's administrator was used last (see withManaged).
    managedCopy: null,
    onboardingComplete: false,
    tourComplete: false,
    // Preset applied to any site without its own selection.
    defaultPreset: 'default',
    // 'preset' = each preset decides; 'soft' / 'hard' = the same everywhere (a site's own change still wins)
    defaultLockBehavior: 'preset',
    // siteId -> presetId
    websitePresets: {},
    // siteId -> false to switch a site off entirely
    siteEnabled: {},
    // siteId -> { toggles: {key: bool}, timeLimit: {...}, interventions: {...} } — edits on top of the preset
    siteOverrides: {},
    // presetId -> preset (type: 'custom', site: siteId)
    customPresets: {},
    // siteId -> [{ id, label, selector, enabled }] — the user's own hide rules (any site)
    customRules: {},
    // [{ id, name, hosts: [hostname] }] — sites the user added themselves
    customSites: [],
    // One daily time budget shared by several sites (counted once when two are open at once).
    budget: {
      enabled: false,
      dailyMinutes: 120,
      lockBehavior: 'soft', // 'soft' | 'hard'
      scope: { mode: 'except', sites: [] }, // every managed site except `sites`, or only `sites`
    },
    // Blocked hours: named schedules. During a schedule's painted slots, the
    // sites it covers are blocked. slots: 7 strings (Sunday..Saturday) of 48
    // half-hours, '1' = blocked. scope: every managed site except `sites`,
    // or only `sites`. There is always at least one.
    schedules: [],
    // The user's own words (optional): a list, one picked at random, shown
    // in the places chosen in showOn.
    reminders: {
      words: [], // [{ id, text, ref }]
      showOn: { timeUp: true, pause: false, blocked: false },
    },
    analytics: {
      enabled: false, // opt-in only (spec §7.2)
      weeklyReport: true,
      weeklyGoalMinutes: 0, // 0 = no goal
      // Time on websites Kairos doesn't manage, by name: 'off', 'all' or 'listed' (opt-in).
      websites: 'off',
      websiteList: [], // the only ones recorded with 'listed'
    },
    showMigrationNotice: false,
    // Content filtering (Settings → Content filtering). Applies whenever
    // protection is on, on every website, not only managed ones.
    contentFilter: {
      explicit: true, // the bundled explicit-content blocklist
      explicitUpdates: false, // opt-in: download the latest lists once a week
      safeSearch: { google: true, bing: true, duckduckgo: true, youtube: false },
      accounts: {}, // siteId -> [account names] blocked on that site
      words: [], // posts and videos whose titles contain these are hidden on managed sites
      blockedDomains: [], // the user's own additions to the blocklist
      allowedDomains: [], // never blocked by the bundled list
    },
  };

  // ── Content filtering ───────────────────────────────────

  const FILTER_LISTS = ['words', 'blockedDomains', 'allowedDomains', 'accounts', 'allowOnly'];
  const MAX_FILTER_ENTRIES = 500;
  const MAX_FILTER_WORD = 100;
  const SAFE_SEARCH_ENGINES = ['google', 'bing', 'duckduckgo', 'youtube'];

  /** A blocked word or phrase as stored: trimmed, single spaces, at most 100 characters. */
  function normalizeFilterWord(w) {
    return String(w || '').replace(/\s+/g, ' ').trim().slice(0, MAX_FILTER_WORD);
  }

  /** An account name as stored: no @ or u/ prefix, no URL, lower case; null if it can't be one. */
  function normalizeAccountName(name) {
    let n = String(name || '').trim();
    // An address ("https://www.youtube.com/@name/videos", "linkedin.com/in/name"): its account part.
    const url = n.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/(.*)$/i);
    if (url) n = url[1];
    n = n.replace(/^\/+/, '').replace(/^(r|u|user|channel|c|in|company|school|profile)\//i, '').replace(/^@/, '');
    n = n.split(/[/?#]/)[0].toLowerCase();
    return /^[a-z0-9._-]{1,100}$/.test(n) ? n : null;
  }

  function uniqueList(list, normalize) {
    const out = [];
    for (const v of Array.isArray(list) ? list : []) {
      const n = normalize(v);
      if (n && !out.includes(n)) out.push(n);
      if (out.length >= MAX_FILTER_ENTRIES) break;
    }
    return out;
  }

  function normalizeContentFilter(cf) {
    const d = DEFAULT_SETTINGS.contentFilter;
    cf = isPlainObject(cf) ? cf : {};
    const safe = isPlainObject(cf.safeSearch) ? cf.safeSearch : {};
    const accounts = {};
    for (const [site, list] of Object.entries(isPlainObject(cf.accounts) ? cf.accounts : {})) {
      const names = uniqueList(list, normalizeAccountName);
      if (names.length) accounts[site] = names;
    }
    // siteId -> the only accounts allowed there (an empty list allows none).
    const allowOnly = {};
    for (const [site, list] of Object.entries(isPlainObject(cf.allowOnly) ? cf.allowOnly : {})) {
      if (Array.isArray(list)) allowOnly[site] = uniqueList(list, normalizeAccountName);
    }
    return {
      explicit: typeof cf.explicit === 'boolean' ? cf.explicit : d.explicit,
      explicitUpdates: cf.explicitUpdates === true,
      safeSearch: Object.fromEntries(SAFE_SEARCH_ENGINES.map(k => [k, typeof safe[k] === 'boolean' ? safe[k] : d.safeSearch[k]])),
      accounts,
      allowOnly,
      words: uniqueList(cf.words, normalizeFilterWord),
      blockedDomains: uniqueList(cf.blockedDomains, normalizeHost),
      allowedDomains: uniqueList(cf.allowedDomains, normalizeHost),
    };
  }

  /** Content filtering applies whenever protection is on. */
  function filterActive(settings) {
    return !!settings && settings.enabled === true && settings.onboardingComplete === true;
  }

  /** Is `host` (or a domain above it) in `domains`, a Set? */
  function domainListed(host, domains) {
    const labels = String(host || '').toLowerCase().replace(/\.$/, '').split('.');
    for (let i = 0; i < labels.length - 1; i++) {
      if (domains.has(labels.slice(i).join('.'))) return true;
    }
    return false;
  }

  /**
   * The same search with SafeSearch forced on, or null when `url` isn't a
   * search on an engine that's switched on, or already has it. Google:
   * safe=active; Bing: adlt=strict; DuckDuckGo: kp=1 (strict).
   */
  function safeSearchUrl(url, safeSearch) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase();
    let key, value;
    if (safeSearch.google && /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host) && /^\/(search|images)\b/.test(u.pathname)) {
      [key, value] = ['safe', 'active'];
    } else if (safeSearch.bing && /(^|\.)bing\.com$/.test(host) && /^\/(search|images\/search|videos\/search)\b/.test(u.pathname)) {
      [key, value] = ['adlt', 'strict'];
    } else if (safeSearch.duckduckgo && /(^|\.)duckduckgo\.com$/.test(host) && u.searchParams.has('q')) {
      [key, value] = ['kp', '1'];
    } else {
      return null;
    }
    if (u.searchParams.get(key) === value) return null;
    u.searchParams.set(key, value);
    return u.toString();
  }

  // ── The explicit-content blocklist ──────────────────────
  // Built into the package by scripts/build-blocklist.js from pinned
  // versions; with "Keep the list up to date" on, the background fetches
  // the sources' latest versions and keeps the differences (blocklistUpdate).

  const EXPLICIT_SOURCES = [
    {
      id: 'shadowwhisperer-adult',
      name: 'ShadowWhisperer BlockLists (Adult)',
      url: 'https://github.com/ShadowWhisperer/BlockLists',
      raw: ref => `https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/${ref}/Lists/Adult`,
      licenseRaw: ref => `https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/${ref}/LICENSE`,
      license: 'Unlicense',
    },
    {
      id: 'sinfonietta-pornography',
      name: 'Sinfonietta hostfiles (pornography-hosts)',
      url: 'https://github.com/Sinfonietta/hostfiles',
      raw: ref => `https://raw.githubusercontent.com/Sinfonietta/hostfiles/${ref}/pornography-hosts`,
      licenseRaw: ref => `https://raw.githubusercontent.com/Sinfonietta/hostfiles/${ref}/LICENSE`,
      license: 'MIT',
    },
  ];

  /**
   * Never blocked, nor any domain above them: the sites Kairos manages (they
   * have their own controls) and large platforms whose blocking would break
   * much of the web. Subdomains of these stay on the list: a listed
   * "someone.tumblr.com" is one blog, not Tumblr.
   */
  const NEVER_BLOCK = [
    'google.com', 'bing.com', 'duckduckgo.com', 'yahoo.com', 'wikipedia.org', 'wikimedia.org',
    'github.com', 'github.io', 'githubusercontent.com', 'gitlab.com',
    'blogspot.com', 'wordpress.com', 'tumblr.com', 'medium.com', 'substack.com',
    'imgur.com', 'discord.com', 'discord.gg', 'discordapp.com', 'telegram.org', 't.me',
    'cloudflare.com', 'cloudfront.net', 'amazonaws.com', 'akamaihd.net', 'akamaized.net', 'fastly.net',
    'googleusercontent.com', 'googleapis.com', 'gstatic.com', 'ggpht.com', 'ytimg.com', 'googlevideo.com',
    'apple.com', 'icloud.com', 'microsoft.com', 'live.com', 'office.com', 'amazon.com', 'archive.org',
    'mozilla.org', 'firefox.com',
  ];

  /** A source list should never be this short; a broken download often is. */
  const MIN_SOURCE_DOMAINS = 1000;

  /** Domains in a list: plain ("example.com") or hosts format ("0.0.0.0 example.com"); # comments. */
  function parseDomainList(text) {
    const domains = [];
    for (let line of String(text || '').split('\n')) {
      line = line.replace(/#.*/, '').trim().toLowerCase();
      if (!line) continue;
      const parts = line.split(/\s+/);
      const d = (parts.length > 1 ? parts[1] : parts[0]).replace(/\.$/, '');
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) continue;
      if (/^[\d.]+$/.test(d)) continue; // an IP address
      domains.push(d);
    }
    return domains;
  }

  /** Every domain above `d`: a.b.c → b.c (never the top-level domain alone). */
  function parentDomains(d) {
    const labels = d.split('.');
    const list = [];
    for (let i = 1; i < labels.length - 1; i++) list.push(labels.slice(i).join('.'));
    return list;
  }

  /**
   * The list as it's used: never-blocked domains and anything above them
   * removed, then domains whose parent is listed (matching covers
   * subdomains). Sorted. Returns { domains, removed }.
   */
  function compactDomains(list) {
    const never = [...getProfiles().flatMap(p => p.hosts), ...NEVER_BLOCK];
    const neverOrAbove = new Set(never.flatMap(d => [d, ...parentDomains(d)]));
    const all = new Set();
    const removed = [];
    for (const d of list) {
      if (neverOrAbove.has(d)) removed.push(d);
      else all.add(d);
    }
    const domains = [...all].filter(d => !parentDomains(d).some(p => all.has(p))).sort();
    return { domains, removed: [...new Set(removed)].sort() };
  }

  // ── Blocked accounts and words (per managed site) ───────
  // A profile can describe its accounts:
  //   accounts: {
  //     placeholder: 'Channel handle, like @name',
  //     paths: ['^/@{name}(/|$)'],          // an account's own pages; {name} is filled in
  //     hide: ['ytd-rich-item-renderer:has(a[href="/@{name}" i])'], // its posts and videos
  //     owner: '#owner a[href]',             // on a page, the link to whose page it is
  //   },
  //   filterItems: ['ytd-rich-item-renderer', …],  // posts and videos, checked for blocked words

  const regexEscape = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function blockedAccounts(settings, siteId) {
    return (filterActive(settings) && settings.contentFilter.accounts[siteId]) || [];
  }

  /** The blocked account whose page `url` is, or null. */
  function accountForUrl(settings, profile, url) {
    if (!profile || !profile.accounts) return null;
    let path;
    try {
      path = new URL(url, 'https://' + profile.hosts[0]).pathname;
    } catch {
      return null;
    }
    for (const name of blockedAccounts(settings, profile.id)) {
      for (const p of profile.accounts.paths || []) {
        if (new RegExp(p.replace(/\{name\}/g, regexEscape(name)), 'i').test(path)) return name;
      }
    }
    return null;
  }

  // ── Only these channels (YouTube) ──────────────────────
  // A profile with `accounts.allowOnly` can be limited to a list of accounts:
  // their pages and videos open, every other account's are blocked, and
  // videos from anyone else are hidden in lists. Unknown means blocked:
  // a video whose channel can't be found is blocked too.

  /** The allowed accounts on a site, or null when the site isn't limited. */
  function allowOnlyList(settings, siteId) {
    if (!filterActive(settings)) return null;
    const list = settings.contentFilter.allowOnly && settings.contentFilter.allowOnly[siteId];
    return Array.isArray(list) ? list : null;
  }

  /** The account whose page `url` is (any account, not only listed ones), or null. */
  function accountNameFromUrl(profile, url) {
    if (!profile || !profile.accounts) return null;
    let path;
    try {
      path = new URL(url, 'https://' + profile.hosts[0]).pathname;
    } catch {
      return null;
    }
    for (const p of profile.accounts.paths || []) {
      const m = path.match(new RegExp(p.replace(/\{name\}/g, '([^/?#]+)'), 'i'));
      if (!m) continue;
      let raw = m[1];
      try { raw = decodeURIComponent(raw); } catch { /* keep as is */ }
      return normalizeAccountName(raw) || null;
    }
    return null;
  }

  /** Why Content filtering blocks this page of a managed site: 'account', 'allowonly' or null. */
  function accountBlockReason(settings, profile, url) {
    if (accountForUrl(settings, profile, url)) return 'account';
    const allowed = profile && profile.accounts && profile.accounts.allowOnly ? allowOnlyList(settings, profile.id) : null;
    if (!allowed) return null;
    // Pages whose address doesn't say whose they are (a video, a channel's id): the content script finds out.
    const path = new URL(url, 'https://' + profile.hosts[0]).pathname;
    if ((profile.accounts.allowOnly.ownerPages || []).some(p => new RegExp(p, 'i').test(path))) return null;
    const name = accountNameFromUrl(profile, url);
    return name && !allowed.includes(name) ? 'allowonly' : null;
  }

  /** CSS hiding every list item that isn't from an allowed account. */
  function allowOnlyCss(settings, profile) {
    const a = profile && profile.accounts && profile.accounts.allowOnly;
    const allowed = a ? allowOnlyList(settings, profile.id) : null;
    if (!allowed) return '';
    const links = allowed.flatMap(name => a.links.map(l => l.replace(/\{name\}/g, name)));
    return `${a.items}${links.length ? `:not(:has(${links.join(', ')}))` : ''} { display: none !important; }`;
  }

  /** CSS hiding blocked accounts' posts and videos on a site (one rule per selector). */
  function accountCss(settings, profile) {
    if (!profile || !profile.accounts || !profile.accounts.hide) return '';
    const rules = [];
    for (const name of blockedAccounts(settings, profile.id)) {
      // Names are [a-z0-9._-] only (normalizeAccountName), safe inside quotes.
      for (const sel of profile.accounts.hide) rules.push(`${sel.replace(/\{name\}/g, name)} { display: none !important; }`);
    }
    return rules.join('\n');
  }

  /** A test for the user's blocked words: whole words, any capitals. Null when there are none. */
  function blockedWordsPattern(settings) {
    const words = filterActive(settings) ? settings.contentFilter.words : [];
    if (!words.length) return null;
    return new RegExp(`(^|[^\\p{L}\\p{N}])(${words.map(regexEscape).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');
  }

  // ── Generic helpers ─────────────────────────────────────

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  /** Deep merge; source wins. Arrays are replaced, not merged. Inputs are not mutated. */
  function deepMerge(target, source) {
    const result = Array.isArray(target) ? target.slice() : { ...target };
    if (!isPlainObject(source)) return result;
    for (const key of Object.keys(source)) {
      const value = source[key];
      if (isPlainObject(value) && isPlainObject(result[key])) {
        result[key] = deepMerge(result[key], value);
      } else if (isPlainObject(value)) {
        result[key] = deepMerge({}, value);
      } else if (Array.isArray(value)) {
        result[key] = value.slice();
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  function slugify(name) {
    return String(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item';
  }

  function randomItem(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function formatMinutes(seconds) {
    const mins = Math.max(0, Math.round(seconds / 60));
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }

  /** Normalize a user-typed domain ("https://www.Example.com/x" → "example.com"). */
  function normalizeHost(input) {
    let s = String(input || '').trim().toLowerCase();
    if (!s) return null;
    if (!/^[a-z]+:\/\//.test(s)) s = 'https://' + s;
    let host;
    try {
      host = new URL(s).hostname;
    } catch {
      return null;
    }
    host = host.replace(/^www\./, '').replace(/\.$/, '');
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
    return host;
  }

  function hostMatches(host, domains) {
    host = String(host || '').toLowerCase();
    return (domains || []).some(d => host === d || host.endsWith('.' + d));
  }

  // ── Schedule (blocked hours) ────────────────────────────

  const SLOTS_PER_DAY = 48; // half hours

  const MAX_SCHEDULES = 10;
  const emptySlots = () => Array.from({ length: 7 }, () => '0'.repeat(SLOTS_PER_DAY));

  function normalizeSchedule(sch, index = 0) {
    const s = isPlainObject(sch) ? sch : {};
    const slots = Array.isArray(s.slots) ? s.slots : [];
    const scope = isPlainObject(s.scope) ? s.scope : { mode: 'except', sites: s.exceptSites };
    return {
      id: typeof s.id === 'string' && s.id ? s.id : `s${index + 1}`,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 40) : 'Blocked hours',
      enabled: s.enabled === true,
      slots: Array.from({ length: 7 }, (_, d) => {
        const row = typeof slots[d] === 'string' ? slots[d] : '';
        return Array.from({ length: SLOTS_PER_DAY }, (_, i) => (row[i] === '1' ? '1' : '0')).join('');
      }),
      scope: {
        mode: scope.mode === 'only' ? 'only' : 'except',
        sites: Array.isArray(scope.sites) ? [...new Set(scope.sites.filter(x => typeof x === 'string'))] : [],
      },
    };
  }

  /** settings.schedules, from 0.3 on; the single 0.2 `schedule` becomes the first. Never empty. */
  function normalizeSchedules(list, legacy) {
    let src = Array.isArray(list) ? list.filter(isPlainObject) : [];
    if (!src.length && isPlainObject(legacy)) src = [legacy];
    const out = [];
    const ids = new Set();
    for (const [i, sch] of src.slice(0, MAX_SCHEDULES).entries()) {
      const n = normalizeSchedule(sch, i);
      while (ids.has(n.id)) n.id += 'x';
      ids.add(n.id);
      out.push(n);
    }
    return out.length ? out : [normalizeSchedule({}, 0)];
  }

  // ── Daily budget (one allowance for several sites) ─────

  const BUDGET_ID = '__budget'; // its entry in the time store

  function normalizeBudget(b) {
    const s = isPlainObject(b) ? b : {};
    const minutes = Math.round(Number(s.dailyMinutes));
    const scope = isPlainObject(s.scope) ? s.scope : {};
    return {
      enabled: s.enabled === true,
      dailyMinutes: Number.isFinite(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : 120,
      lockBehavior: s.lockBehavior === 'hard' ? 'hard' : 'soft',
      scope: {
        mode: scope.mode === 'only' ? 'only' : 'except',
        sites: Array.isArray(scope.sites) ? [...new Set(scope.sites.filter(x => typeof x === 'string'))] : [],
      },
    };
  }

  /** The budget as a site-like config, so the time functions (rollPeriod, timeStatus, takeGrace…) apply as-is. */
  function budgetConfig(settings) {
    const b = normalizeBudget(settings && settings.budget);
    return {
      siteId: BUDGET_ID,
      siteName: 'Daily budget',
      active: !!(settings && settings.enabled === true && settings.onboardingComplete === true && b.enabled),
      timeLimit: { ...DEFAULT_TIME_LIMIT, enabled: b.enabled, dailyMinutes: b.dailyMinutes, lockBehavior: b.lockBehavior },
      interventions: { ...DEFAULT_INTERVENTIONS },
    };
  }

  /** Does the budget count time on this site? */
  function budgetCovers(settings, siteId) {
    const b = settings && settings.budget;
    if (!b || !b.enabled || !settings.enabled) return false;
    const c = getEffectiveConfig(settings, siteId);
    if (!c || !c.active || c.toggles.blockSite) return false;
    const listed = b.scope.sites.includes(siteId);
    return b.scope.mode === 'only' ? listed : !listed;
  }

  /**
   * What limits a site right now: its own time limit and the budget, as one
   * status — whichever has run out (or is about to) first. `limitId` says
   * which (the site's id, or BUDGET_ID), for borrowing and dismissing.
   * `limited` is false when neither applies.
   */
  function limitFor(settings, time, siteId, now) {
    const sites = (time && time.sites) || {};
    const config = getEffectiveConfig(settings, siteId);
    const candidates = [];
    if (config && config.active && config.timeLimit.enabled) {
      candidates.push({ ...timeStatus(sites[siteId], config, now), limitId: siteId, budget: false });
    }
    if (budgetCovers(settings, siteId)) {
      candidates.push({ ...timeStatus(sites[BUDGET_ID], budgetConfig(settings), now), limitId: BUDGET_ID, budget: true });
    }
    if (!candidates.length) return { state: 'ok', limited: false, limitId: siteId, budget: false };
    function priority(status) {
      if (status.state === 'limit') {
        if (status.lockBehavior === 'hard') return 0;
        return status.softDismissed ? 2 : 1;
      }
      return status.state === 'warn' ? 3 : 4;
    }
    candidates.sort((a, b) => priority(a) - priority(b) || a.remainingSeconds - b.remainingSeconds);
    return { ...candidates[0], limited: true };
  }

  /** Visits started on a site this period, and the most allowed (0 = no limit). */
  function visitStatus(siteTime, config, now) {
    const st = rollPeriod(siteTime, config.timeLimit, now);
    const max = config.interventions.maxVisitsPerDay || 0;
    return { used: st.visits || 0, max, full: max > 0 && (st.visits || 0) >= max, resetsAt: periodEnd(st, config.timeLimit) };
  }

  /** Does this schedule apply to the site? */
  function scheduleCovers(sch, siteId) {
    const listed = sch.scope.sites.includes(siteId);
    return sch.scope.mode === 'only' ? listed : !listed;
  }

  /** Day (0 = Sunday) and half-hour slot of a local time. */
  function slotAt(ts) {
    const d = new Date(ts);
    return { day: d.getDay(), slot: d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0) };
  }

  function slotBlocked(schedule, ts) {
    const { day, slot } = slotAt(ts);
    return schedule.slots[day][slot] === '1';
  }

  const schedulesOf = settings => (settings && Array.isArray(settings.schedules) ? settings.schedules : []);

  /** Is this time inside any schedule's blocked hours (ignoring which site)? With `sch`, only that one. */
  function scheduleActive(settings, ts, sch) {
    if (!settings || !settings.enabled) return false;
    const list = sch ? [sch] : schedulesOf(settings);
    return list.some(s => s.enabled && s.slots && slotBlocked(s, ts));
  }

  /**
   * The half-hours a site is blocked by blocked hours: the union of every
   * enabled schedule that covers it (7 strings), or null if none does.
   * Ignores protection and the site's own switch — see scheduleBlocksSite.
   */
  function siteSlots(settings, siteId) {
    const list = schedulesOf(settings).filter(s => s.enabled && scheduleCovers(s, siteId));
    if (!list.length) return null;
    return Array.from({ length: 7 }, (_, d) => Array.from({ length: SLOTS_PER_DAY },
      (_, i) => (list.some(s => s.slots[d][i] === '1') ? '1' : '0')).join(''));
  }

  /** Does blocked hours block this site right now? Sites switched off or not covered are left alone. */
  function scheduleBlocksSite(settings, siteId, ts) {
    if (!settings || !settings.enabled) return false;
    if (settings.siteEnabled && settings.siteEnabled[siteId] === false) return false;
    const slots = siteSlots(settings, siteId);
    return !!slots && slotBlocked({ slots }, ts);
  }

  /** When the site is next allowed again (or blocked), for "blocked until 8:00 AM". */
  function siteScheduleNextChange(settings, siteId, ts) {
    const slots = siteSlots(settings, siteId);
    return slots ? scheduleNextChange({ slots }, ts) : null;
  }

  /**
   * When the current blocked/allowed state next changes, as a timestamp
   * (local time, DST-safe), or null if it never changes (all or nothing).
   */
  function scheduleNextChange(schedule, ts) {
    const now = slotBlocked(schedule, ts);
    const d = new Date(ts);
    // Walk elapsed time so both occurrences of a repeated local hour are visited.
    const halfHour = 30 * 60000;
    const offset = (d.getMinutes() % 30) * 60000 + d.getSeconds() * 1000 + d.getMilliseconds();
    const end = ts + 8 * DAY_MS;
    for (let t = ts - offset + halfHour; t <= end; t += halfHour) {
      if (slotBlocked(schedule, t) !== now) return t;
    }
    return null;
  }

  /** Paint slots: days (array of 0..6), [fromMin, toMin) in minutes; to <= from wraps past midnight. */
  function paintSchedule(schedule, days, fromMin, toMin, blocked) {
    const rows = schedule.slots.map(r => r.split(''));
    const from = Math.round(fromMin / 30);
    let to = Math.round(toMin / 30);
    if (to <= from) to += SLOTS_PER_DAY; // overnight: spills into the next day
    for (const day of days) {
      for (let i = from; i < to; i++) {
        const d = (day + Math.floor(i / SLOTS_PER_DAY)) % 7;
        rows[d][i % SLOTS_PER_DAY] = blocked ? '1' : '0';
      }
    }
    return { ...schedule, slots: rows.map(r => r.join('')) };
  }

  function scheduleHours(schedule) {
    return schedule.slots.join('').split('').filter(c => c === '1').length / 2;
  }

  /** "10:30 PM" for half-hour slot 21. */
  function slotLabel(slot) {
    const h = Math.floor(slot / 2);
    return `${h % 12 || 12}:${slot % 2 ? '30' : '00'} ${h < 12 ? 'AM' : 'PM'}`;
  }

  /** The one-line status of one schedule, under its grid. */
  function scheduleStatusText(settings, now, sch) {
    const hours = scheduleHours(sch);
    const next = scheduleNextChange(sch, now);
    if (!sch.enabled) return 'Off.';
    if (!hours) return 'On, but no hours are marked yet.';
    if (!settings.enabled) return 'Protection is off in General, so nothing is blocked right now.';
    if (scheduleActive(settings, now, sch)) return next ? `Blocking now, until ${formatClock(next, now)}.` : 'Blocking now, all week.';
    return next ? `Next block starts at ${formatClock(next, now)}.` : '';
  }

  /** "10:30 PM" / "Sat 8:00 AM" — the day is added when it isn't today. */
  function formatClock(ts, now) {
    const d = new Date(ts);
    const h = d.getHours();
    const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
    if (now === undefined) return time;
    const n = new Date(now);
    const sameDay = d.toDateString() === n.toDateString();
    const tomorrow = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1).toDateString() === d.toDateString();
    if (sameDay) return time;
    if (tomorrow) return `${time} tomorrow`;
    return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${time}`;
  }

  // ── Your own words ──────────────────────────────────────

  // Limits on the user's list of words (shown on blocked, pause and lock screens).
  const MAX_WORDS = 200;
  const MAX_WORD_TEXT = 400;
  const MAX_WORD_REF = 80;

  /** Clean a list of { text, ref } entries; ids are added where missing. */
  function normalizeWords(list) {
    const out = [];
    const seen = new Set();
    const texts = new Set();
    for (const w of Array.isArray(list) ? list : []) {
      const text = isPlainObject(w) && typeof w.text === 'string' ? w.text.trim().slice(0, MAX_WORD_TEXT) : '';
      if (!text || texts.has(text)) continue; // the same text once
      texts.add(text);
      let id = typeof w.id === 'string' && w.id ? w.id : 'w' + hashString(text);
      while (seen.has(id)) id += 'x';
      seen.add(id);
      out.push({ id, text, ref: typeof w.ref === 'string' ? w.ref.trim().slice(0, MAX_WORD_REF) : '' });
      if (out.length >= MAX_WORDS) break;
    }
    return out;
  }

  function hashString(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  /**
   * One of the user's own words for a place ('timeUp', 'pause', 'blocked'),
   * or null when there are none or that place is switched off. `avoidId`
   * (the one shown last) is skipped when there's another to show.
   */
  function pickQuote(settings, place = 'timeUp', avoidId = null) {
    const r = (settings && settings.reminders) || {};
    const showOn = { ...DEFAULT_SETTINGS.reminders.showOn, ...(r.showOn || {}) };
    if (!showOn[place]) return null;
    const words = normalizeWords(r.words);
    if (!words.length) return null;
    const pool = words.length > 1 ? words.filter(w => w.id !== avoidId) : words;
    return randomItem(pool);
  }

  /**
   * Words from a text file: one per line, "text — attribution" (an em or en
   * dash with spaces around it; the last one on the line). Blank lines skipped.
   */
  function parseWordsText(text) {
    return normalizeWords(String(text || '').split(/\r?\n/).map((line) => {
      const m = line.match(/^(.*\S)\s+[—–]\s+([^—–]+)$/);
      return m ? { text: m[1], ref: m[2] } : { text: line, ref: '' };
    }));
  }

  function wordsToText(words) {
    return normalizeWords(words).map(w => (w.ref ? `${w.text} — ${w.ref}` : w.text)).join('\n') + '\n';
  }

  // ── Profiles ────────────────────────────────────────────

  const PROFILES = [];

  const DEFAULT_PRESET_TEXT = {
    default: ['Default', 'Hides every algorithmic feed, recommendation and distraction on this site. No time limit.'],
  };

  /**
   * Build the built-in preset from a profile's block list. "Default" is
   * the recommended setup for the site, with no time limit; the user loosens it or saves their own presets.
   * spec: { default: [...featureKeys], description?: text }
   */
  function buildPresets(spec) {
    return {
      default: {
        name: DEFAULT_PRESET_TEXT.default[0],
        description: spec.description || DEFAULT_PRESET_TEXT.default[1],
        blockList: Array.from(new Set(spec.default || [])),
        timeLimit: { enabled: false },
        interventions: { playQuote: true, enableGrace: true, graceCostMultiplier: 2 },
      },
    };
  }

  /**
   * CSS for the small notice left where a feed was hidden. One wording and
   * style for every site. The color is a fixed mid-gray rather than the
   * site's own: many sites only color the text elements themselves, so an
   * inherited color can be black on a dark theme (YouTube's, for one).
   * #808080 reads on white and on black alike (about 4:1 against either).
   * `selector` must be a single selector (not a comma list).
   */
  function feedNotice(selector, { pseudo = '::before', position = 'display: block; margin: 56px auto; width: 100%; align-self: stretch;' } = {}) {
    return `${selector}${pseudo} {
      content: "Feed hidden by Kairos.";
      ${position} text-align: center; pointer-events: none;
      font: 500 11px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      letter-spacing: 0.12em; text-transform: uppercase; color: #808080 !important;
    }`;
  }

  const BLOCK_SITE_FEATURE = {
    label: 'Block this site completely',
    description: 'Every page shows a "blocked" screen instead. Overrides everything below.',
    category: 'site',
    behavior: true,
  };

  // Filter on the root element: the spec exempts the root from becoming a
  // containing block, so fixed headers and overlays stay where they are.
  const GRAYSCALE_FEATURE = {
    label: 'Show in grayscale',
    description: 'Takes the color out of the whole site. Nothing is hidden.',
    category: 'site',
    css: 'html { filter: grayscale(1) !important; }',
  };

  /** Fill in what every profile shares: the block-site feature, categories, presets. */
  function finalizeProfile(def) {
    const profile = {
      pages: [],
      navRules: [],
      categories: [],
      defaultPreset: 'default',
      ...def,
    };
    profile.features = { blockSite: BLOCK_SITE_FEATURE, grayscale: GRAYSCALE_FEATURE, ...def.features };
    if (!profile.categories.some(c => c.id === 'site')) {
      profile.categories = [{ id: 'site', label: 'Whole site' }, ...profile.categories];
    }
    if (!profile.presets) profile.presets = buildPresets(def.presetSpec || {});
    if (!profile.homeUrl) profile.homeUrl = `https://${profile.hosts[0]}/`;
    return profile;
  }

  function registerProfile(def) {
    const profile = finalizeProfile(def);
    const existing = PROFILES.findIndex(p => p.id === profile.id);
    if (existing >= 0) PROFILES.splice(existing, 1, profile);
    else PROFILES.push(profile);
    return profile;
  }

  /** Turn a user-added site into a profile. Its features are the user's rules. */
  function customSiteProfile(site) {
    return finalizeProfile({
      id: site.id,
      name: site.name,
      hosts: site.hosts,
      custom: true,
      features: {},
      categories: [],
      presetSpec: { description: 'Nothing is hidden or limited until you say so below.' },
    });
  }

  // ── Commitment: is a change a loosening? ───────────────

  const MAX_COMMIT_DAYS = 366;

  function committed(settings, now) {
    return !!(settings && settings.commitUntil && settings.commitUntil > now);
  }

  /**
   * Everything `after` allows that `before` didn't, as short descriptions
   * (empty: nothing is less strict). Compares what each site actually does
   * (its effective config, blocked hours, the budget) rather than how the
   * settings are written, so a preset switch or an import is judged by its
   * effect. Changes that neither tighten nor loosen (words, history,
   * the password) pass.
   */
  function loosenings(before, after, now = Date.now()) {
    const out = [];
    const add = text => { if (!out.includes(text)) out.push(text); };
    if (before.enabled && !after.enabled) add('turning protection off');
    if ((after.unlockDelayMinutes || 0) < (before.unlockDelayMinutes || 0)) add('a shorter wait before settings open');
    if ((after.commitUntil || 0) < (before.commitUntil || 0)) add('an earlier end to the commitment');

    const ids = new Set([...getProfiles(before), ...getProfiles(after)].map(p => p.id));
    for (const id of ids) {
      const b = getEffectiveConfig(before, id, now);
      if (!b || !b.active) continue;
      const a = getEffectiveConfig(after, id, now);
      const name = b.siteName;
      if (!a) { add(`removing ${name}`); continue; }
      if (!a.active) { add(`switching ${name} off`); continue; }
      for (const [key, on] of Object.entries(b.toggles)) if (on && !a.toggles[key]) add(`showing something hidden on ${name}`);
      const bt = b.timeLimit, at = a.timeLimit;
      if (bt.enabled) {
        if (!at.enabled) add(`removing ${name}’s time limit`);
        else {
          if (at.dailyMinutes > bt.dailyMinutes) add(`more time on ${name}`);
          if (bt.lockBehavior === 'hard' && at.lockBehavior !== 'hard') add(`a soft lock on ${name}`);
          const bi = b.interventions, ai = a.interventions;
          if (!bi.enableGrace && ai.enableGrace) add(`borrowing time on ${name}`);
          if (ai.enableGrace && (at.gracePeriodMinutes > bt.gracePeriodMinutes || ai.maxGracePerWeek > bi.maxGracePerWeek || ai.graceCostMultiplier < bi.graceCostMultiplier)) add(`borrowing more on ${name}`);
          if (bt.resetMode !== at.resetMode) add(`when ${name}’s day resets`);
        }
      }
      const bv = b.interventions.maxVisitsPerDay || 0, av = a.interventions.maxVisitsPerDay || 0;
      if (bv && (!av || av > bv)) add(`more visits to ${name}`);
      if ((a.interventions.entryPauseSeconds || 0) < (b.interventions.entryPauseSeconds || 0)) add(`a shorter pause before ${name}`);
      if (b.interventions.askIntent && !a.interventions.askIntent) add(`not asking why you opened ${name}`);
      if (bt.enabled && at.enabled && bt.stepMinutes > 0 && (at.stepMinutes < bt.stepMinutes || at.goalMinutes > bt.goalMinutes)) add(`a slower gradual limit on ${name}`);
      const bs = siteSlots(before, id);
      if (bs) {
        const as = siteSlots(after, id);
        if (bs.some((row, d) => [...row].some((c, i) => c === '1' && (!as || as[d][i] !== '1')))) add(`fewer blocked hours for ${name}`);
      }
      // A site blocked outright isn't counted by the budget, and needs no budget.
      if (budgetCovers(before, id) && !budgetCovers(after, id) && !a.toggles.blockSite) add(`leaving ${name} out of the daily budget`);
      const ba = blockedAccounts(before, id), aa = blockedAccounts(after, id);
      if (ba.some(x => !aa.includes(x))) add(`unblocking an account on ${name}`);
      const bo = allowOnlyList(before, id), ao = allowOnlyList(after, id);
      if (bo && (!ao || ao.some(x => !bo.includes(x)))) add(`allowing more channels on ${name}`);
    }

    const bb = before.budget || {}, ab = after.budget || {};
    if (before.enabled && bb.enabled) {
      if (!ab.enabled) add('turning the daily budget off');
      else {
        if (ab.dailyMinutes > bb.dailyMinutes) add('a bigger daily budget');
        if (bb.lockBehavior === 'hard' && ab.lockBehavior !== 'hard') add('a soft lock for the daily budget');
      }
    }

    const bf = before.contentFilter || {}, af = after.contentFilter || {};
    if (before.enabled) {
      if (bf.explicit && !af.explicit) add('turning Block Explicit Content off');
      for (const [k, on] of Object.entries(bf.safeSearch || {})) if (on && !(af.safeSearch || {})[k]) add('turning safe search off');
      const removed = (x, y) => (x || []).some(v => !(y || []).includes(v));
      if (removed(bf.words, af.words)) add('removing a blocked word');
      if (removed(bf.blockedDomains, af.blockedDomains)) add('unblocking a site');
      if (removed(af.allowedDomains, bf.allowedDomains)) add('always allowing a site');
    }
    return out;
  }

  /**
   * `settings`, made as strict as `copy` wherever loosenings(copy, settings)
   * finds them looser; everything else in them stays. The two go together: a
   * new kind of loosening needs its tightening here.
   */
  function tightenTo(copy, settings, now = Date.now()) {
    let s = clone(settings);
    s.enabled = s.enabled || copy.enabled;
    s.unlockDelayMinutes = Math.max(s.unlockDelayMinutes || 0, copy.unlockDelayMinutes || 0);

    const cf = s.contentFilter, from = copy.contentFilter;
    // The copy's come first: a list that's full drops its last entries.
    const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
    cf.explicit = cf.explicit || from.explicit;
    for (const [k, on] of Object.entries(from.safeSearch)) if (on) cf.safeSearch[k] = true;
    cf.words = union(from.words, cf.words);
    cf.blockedDomains = union(from.blockedDomains, cf.blockedDomains);
    cf.allowedDomains = cf.allowedDomains.filter(d => from.allowedDomains.includes(d));
    for (const [id, names] of Object.entries(from.accounts)) cf.accounts[id] = union(names, cf.accounts[id]);
    for (const [id, names] of Object.entries(from.allowOnly)) {
      cf.allowOnly[id] = cf.allowOnly[id] ? cf.allowOnly[id].filter(n => names.includes(n)) : names.slice();
    }

    for (const site of copy.customSites) {
      if (s.customSites.some(x => x.id === site.id)) continue;
      // Added again under another id: the copy's settings are for this one.
      s.customSites = s.customSites.map(x => ({ ...x, hosts: x.hosts.filter(h => !site.hosts.includes(h)) })).filter(x => x.hosts.length);
      s.customSites.push(clone(site));
    }

    if (copy.budget.enabled) {
      const own = s.budget.enabled ? s.budget.dailyMinutes : Infinity;
      s.budget.enabled = true;
      s.budget.dailyMinutes = Math.min(own, copy.budget.dailyMinutes);
      if (copy.budget.lockBehavior === 'hard') s.budget.lockBehavior = 'hard';
    }

    let hours = false;
    for (const { id } of getProfiles(copy)) {
      const b = getEffectiveConfig(copy, id, now);
      if (!b.active) continue;
      delete s.siteEnabled[id];
      const set = (group, key, value) => { s = setOverride(s, id, group, key, value); };
      for (const rule of copy.customRules[id] || []) {
        if (rule.enabled === false) continue;
        const list = s.customRules[id] = s.customRules[id] || [];
        const own = list.find(r => r.id === rule.id);
        if (own) own.enabled = true;
        else list.push(clone(rule));
      }
      const a = getEffectiveConfig(s, id, now);
      if (!a) continue;
      for (const [key, on] of Object.entries(b.toggles)) if (on && !a.toggles[key] && !key.startsWith('rule:')) set('toggles', key, true);

      const bt = b.timeLimit, at = a.timeLimit, bi = b.interventions, ai = a.interventions;
      if (bt.enabled) {
        if (!at.enabled || at.dailyMinutes > bt.dailyMinutes) {
          set('timeLimit', 'enabled', true);
          set('timeLimit', 'dailyMinutes', bt.startMinutes || bt.dailyMinutes);
          for (const k of ['stepMinutes', 'goalMinutes', 'stepFrom']) set('timeLimit', k, bt[k]);
        } else if (bt.stepMinutes > 0 && (at.stepMinutes < bt.stepMinutes || at.goalMinutes > bt.goalMinutes)) {
          set('timeLimit', 'stepMinutes', Math.max(at.stepMinutes, bt.stepMinutes));
          set('timeLimit', 'goalMinutes', Math.min(at.goalMinutes, bt.goalMinutes));
          if (!at.stepFrom) set('timeLimit', 'stepFrom', localDateKey(now));
        }
        if (bt.lockBehavior === 'hard') set('timeLimit', 'lockBehavior', 'hard');
        set('timeLimit', 'resetMode', bt.resetMode);
        if (!bi.enableGrace) set('interventions', 'enableGrace', false);
        set('timeLimit', 'gracePeriodMinutes', Math.min(at.gracePeriodMinutes, bt.gracePeriodMinutes));
        set('interventions', 'maxGracePerWeek', Math.min(ai.maxGracePerWeek, bi.maxGracePerWeek));
        set('interventions', 'graceCostMultiplier', Math.max(ai.graceCostMultiplier, bi.graceCostMultiplier));
      }
      if (bi.maxVisitsPerDay) set('interventions', 'maxVisitsPerDay', Math.min(ai.maxVisitsPerDay || Infinity, bi.maxVisitsPerDay));
      set('interventions', 'entryPauseSeconds', Math.max(ai.entryPauseSeconds || 0, bi.entryPauseSeconds || 0));
      if (bi.askIntent) set('interventions', 'askIntent', true);

      if (budgetCovers(copy, id) && !budgetCovers(s, id)) {
        const scope = s.budget.scope;
        scope.sites = scope.mode === 'only' ? union(scope.sites, [id]) : scope.sites.filter(x => x !== id);
      }
      const need = siteSlots(copy, id), have = siteSlots(s, id);
      if (need && need.some((row, d) => [...row].some((c, i) => c === '1' && (!have || have[d][i] !== '1')))) hours = true;
    }
    if (hours) {
      const theirs = copy.schedules.filter(x => x.enabled && scheduleHours(x));
      const same = x => theirs.some(t => t.id === x.id && t.name === x.name && JSON.stringify(t.scope) === JSON.stringify(x.scope)
        && x.slots.every((row, d) => [...row].every((c, i) => c !== '1' || t.slots[d][i] === '1')));
      s.schedules = [...clone(theirs), ...s.schedules.filter(x => scheduleHours(x) && !same(x))];
    }
    return normalizeSettings(s);
  }

  /** Built-in profiles, plus the user's custom sites when settings are given. */
  function getProfiles(settings) {
    const list = PROFILES.slice();
    if (settings && Array.isArray(settings.customSites)) {
      for (const site of settings.customSites) {
        if (!site || !site.id || !Array.isArray(site.hosts) || !site.hosts.length) continue;
        // A site that became built-in later is handled by the built-in profile.
        if (PROFILES.some(p => hostMatches(site.hosts[0], p.hosts))) continue;
        list.push(customSiteProfile(site));
      }
    }
    return list;
  }

  function getProfile(siteId, settings) {
    return getProfiles(settings).find(p => p.id === siteId) || null;
  }

  function findProfileForUrl(url, settings) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(parsed.protocol)) return null;
    return getProfiles(settings).find(p => hostMatches(parsed.hostname, p.hosts)) || null;
  }

  /** Which page type of a profile a URL is (for page-scoped CSS). */
  function pageTypeFor(profile, url) {
    let path;
    try {
      path = new URL(url).pathname;
    } catch {
      return 'other';
    }
    for (const page of profile.pages || []) {
      if (new RegExp(page.path).test(path)) return page.id;
    }
    return 'other';
  }

  /** Features of a profile including the user's own rules for it. */
  function getFeatures(profile, settings) {
    const features = { ...profile.features };
    const rules = (settings && settings.customRules && settings.customRules[profile.id]) || [];
    for (const rule of rules) {
      if (!rule || !rule.id || !rule.selector) continue;
      features['rule:' + rule.id] = {
        label: rule.label || rule.selector,
        category: 'yours',
        selectors: [rule.selector],
        userRule: true,
      };
    }
    return features;
  }

  // ── Settings ────────────────────────────────────────────

  function normalizeSettings(saved) {
    // From a copy: nested defaults (reminders, analytics…) must never be shared with the result.
    const merged = deepMerge(clone(DEFAULT_SETTINGS), isPlainObject(saved) ? saved : {});
    merged.enabled = merged.enabled === true;
    if (!Array.isArray(merged.customSites)) merged.customSites = [];
    retireLegacyPresets(merged);
    merged.budget = normalizeBudget(merged.budget);
    merged.schedules = normalizeSchedules(merged.schedules, merged.schedule);
    delete merged.schedule;
    merged.customRules = normalizeRules(merged.customRules);
    merged.contentFilter = normalizeContentFilter(merged.contentFilter);
    if (!['off', 'all', 'listed'].includes(merged.analytics.websites)) merged.analytics.websites = 'off';
    merged.analytics.websiteList = uniqueList(merged.analytics.websiteList, normalizeHost);
    if (!UNLOCK_DELAYS.includes(merged.unlockDelayMinutes)) merged.unlockDelayMinutes = 0;
    // Minutes of inactivity before settings lock. A missing or zero value
    // (a hand-edited file) would lock settings the moment they open.
    const timeout = Math.round(Number(merged.sessionTimeout));
    merged.sessionTimeout = timeout >= 1 && timeout <= 1440 ? timeout : 5;
    merged.unlockDelayWarned = merged.unlockDelayWarned === true;
    if (typeof merged.recoveryHash !== 'string') merged.recoveryHash = null;
    if (typeof merged.managedCopy !== 'string') merged.managedCopy = null;
    if (!Number.isFinite(merged.commitUntil) || merged.commitUntil <= 0) merged.commitUntil = null;
    delete merged.loosenDelayMinutes;
    delete merged.pending;
    // Earlier single text ("lock message", then customText/customRef) becomes the first entry of the list.
    const r = merged.reminders;
    const legacy = r.customText || merged.lockMessage;
    if (legacy && !(Array.isArray(r.words) && r.words.length)) r.words = [{ text: legacy, ref: r.customText ? r.customRef || '' : '' }];
    r.words = normalizeWords(r.words);
    r.showOn = { ...DEFAULT_SETTINGS.reminders.showOn, ...(isPlainObject(r.showOn) ? r.showOn : {}) };
    for (const k of Object.keys(r.showOn)) r.showOn[k] = r.showOn[k] === true;
    for (const k of Object.keys(r)) if (!['words', 'showOn'].includes(k)) delete r[k];
    delete merged.lockMessage;
    return merged;
  }

  /** Drop malformed hide rules (e.g. from an imported file): a rule is inserted into a stylesheet as-is. */
  function normalizeRules(rules) {
    const out = {};
    for (const [siteId, list] of Object.entries(isPlainObject(rules) ? rules : {})) {
      if (!Array.isArray(list)) continue;
      const ok = list.filter(r => isPlainObject(r) && r.id && typeof r.selector === 'string' && r.selector.trim()
        && r.selector.length <= 500 && !/[{}]/.test(r.selector));
      if (ok.length) out[siteId] = ok;
    }
    return out;
  }

  /**
   * The five suggested presets (Off, Minimal, Focus Mode, Strict, Graceful)
   * were replaced by a single strict "Default". Sites that used one fall back
   * to Default; their switch changes are dropped because they were relative
   * to the old preset. A site set to "Off" is switched off instead.
   */
  function retireLegacyPresets(s) {
    if (LEGACY_PRESET_IDS.includes(s.defaultPreset)) s.defaultPreset = 'default';
    for (const [site, id] of Object.entries(s.websitePresets || {})) {
      if (!LEGACY_PRESET_IDS.includes(id)) continue;
      delete s.websitePresets[site];
      if (id === 'off') s.siteEnabled[site] = false;
      const o = s.siteOverrides && s.siteOverrides[site];
      if (o) {
        delete o.toggles;
        if (!Object.keys(o).length) delete s.siteOverrides[site];
      }
    }
  }

  /**
   * Convert v0.1 / v0.2-draft settings into the v0.2 schema.
   * The user's exact v0.1 toggle choices are preserved as overrides on top of
   * the closest preset, so nothing they configured is lost.
   * Returns { settings, migrated }.
   */
  function migrateSettings(saved) {
    if (!isPlainObject(saved)) return { settings: normalizeSettings({}), migrated: false };
    if (saved.schemaVersion === SCHEMA_VERSION) {
      return { settings: normalizeSettings(saved), migrated: false };
    }

    const out = {
      schemaVersion: SCHEMA_VERSION,
      enabled: saved.enabled !== false && !!saved.passwordHash,
      passwordHash: saved.passwordHash || null,
      sessionTimeout: saved.sessionTimeout || 5,
      onboardingComplete: !!(saved.onboardingComplete && saved.passwordHash),
      tourComplete: true,
      defaultPreset: 'default',
      websitePresets: {},
      siteOverrides: {},
      customPresets: {},
    };

    const hadV01Config = isPlainObject(saved.toggles) || isPlainObject(saved.shorts) || isPlainObject(saved.timeLimit);
    const legacyPreset = (saved.websitePresets && saved.websitePresets.youtube) || saved.youtubePreset;
    const yt = getProfile('youtube');

    const basePresetId = 'default';
    if (yt && (legacyPreset || hadV01Config)) out.websitePresets.youtube = basePresetId;

    // In v0.1 and the v0.2 draft, the toggles were what actually got enforced,
    // so keep them as overrides on top of the base preset.
    if (hadV01Config && yt) {
      const base = yt.presets[basePresetId];
      const baseSet = new Set(base.blockList);

      const oldToggles = { ...(saved.toggles || {}) };
      const shorts = saved.shorts || {};
      if ('redirectShorts' in shorts) oldToggles.redirectShorts = !!shorts.redirectShorts;
      if ('blockShortsCompletely' in shorts) oldToggles.blockShorts = !!shorts.blockShortsCompletely;
      if ('hideShortsButton' in shorts) oldToggles.hideShortsButton = !!shorts.hideShortsButton;
      if ('hideShortsFromSearch' in shorts) oldToggles.hideShortsFromSearch = !!shorts.hideShortsFromSearch;

      const toggles = {};
      for (const [key, value] of Object.entries(oldToggles)) {
        if (!yt.features[key] || key === 'blockSite') continue; // dropped / renamed feature
        if (!!value !== baseSet.has(key)) toggles[key] = !!value;
      }

      const override = {};
      if (Object.keys(toggles).length) override.toggles = toggles;

      if (isPlainObject(saved.timeLimit)) {
        const t = saved.timeLimit;
        const tl = {
          enabled: !!t.enabled,
          dailyMinutes: Number(t.dailyMinutes) || 60,
          gracePeriodMinutes: Number(t.gracePeriodMinutes) || 15,
          lockBehavior: t.lockBehavior === 'hard' ? 'hard' : 'soft',
          resetMode: t.useCalendarDay === false ? 'rolling' : 'calendar',
          warningMinutes: Number(t.countdownMinutes) || 5,
        };
        const baseTl = { ...DEFAULT_TIME_LIMIT, ...base.timeLimit };
        const diff = {};
        for (const k of Object.keys(tl)) if (tl[k] !== baseTl[k]) diff[k] = tl[k];
        if (Object.keys(diff).length) override.timeLimit = diff;
      }

      if (Object.keys(override).length) out.siteOverrides.youtube = override;
      out.showMigrationNotice = true;
    }

    if (isPlainObject(saved.customPresets)) {
      for (const [id, p] of Object.entries(saved.customPresets)) {
        if (!isPlainObject(p) || !p.name) continue;
        out.customPresets[id] = sanitizePreset({ ...p, site: p.site || 'youtube' });
      }
    }

    return { settings: normalizeSettings(out), migrated: true };
  }

  /** Validate a backup before attempting to replace the user's current configuration. */
  function readSettingsBackup(data) {
    if (!isPlainObject(data) || data.kairosSettings !== 1) throw new Error('Choose a Kairos settings export.');
    const { kairosSettings, passwordHash, pending, ...saved } = data;
    const version = saved.schemaVersion ?? SCHEMA_VERSION;
    if (version !== 1 && version !== SCHEMA_VERSION) throw new Error('This settings file uses an unsupported version.');
    for (const key of ['analytics', 'reminders', 'siteOverrides', 'websitePresets', 'siteEnabled', 'customPresets', 'customRules', 'budget']) {
      if (key in saved && !isPlainObject(saved[key])) throw new Error(`Invalid settings file (${key}).`);
    }
    if (Object.values(saved.customPresets || {}).some(p => !isPlainObject(p) || !Array.isArray(p.blockList))) {
      throw new Error('Invalid preset in settings file.');
    }
    const ids = new Set(PROFILES.map(p => p.id));
    const hosts = new Set();
    if ('customSites' in saved && !Array.isArray(saved.customSites)) throw new Error('Invalid custom sites in settings file.');
    for (const site of saved.customSites || []) {
      if (!isPlainObject(site) || typeof site.id !== 'string' || !site.id.startsWith('site-') || ids.has(site.id)
          || typeof site.name !== 'string' || !Array.isArray(site.hosts) || !site.hosts.length
          || site.hosts.some(h => !h || typeof h !== 'string' || h !== normalizeHost(h) || hosts.has(h))) {
        throw new Error('Invalid custom site in settings file.');
      }
      ids.add(site.id);
      for (const host of site.hosts) hosts.add(host);
    }
    return migrateSettings({ ...saved, schemaVersion: version }).settings;
  }

  // ── Custom sites & rules ────────────────────────────────

  /** Add a site the user wants managed. Returns { settings, site } (existing site if already added). */
  function addCustomSite(settings, name, domain) {
    const host = normalizeHost(domain);
    if (!host) throw new Error('That doesn’t look like a website address.');
    const builtin = getProfiles().find(p => hostMatches(host, p.hosts));
    if (builtin) throw new Error(`${builtin.name} is already supported — find it in the sidebar.`);
    const next = clone(settings);
    next.customSites = next.customSites || [];
    const existing = next.customSites.find(s => s.hosts.includes(host));
    if (existing) return { settings: next, site: existing };
    let id = 'site-' + slugify(host);
    for (let n = 2; next.customSites.some(s => s.id === id); n++) id = `site-${slugify(host)}-${n}`;
    const site = { id, name: String(name || host).trim().slice(0, 40) || host, hosts: [host] };
    next.customSites.push(site);
    return { settings: next, site };
  }

  function removeCustomSite(settings, siteId) {
    const next = clone(settings);
    next.customSites = (next.customSites || []).filter(s => s.id !== siteId);
    for (const key of ['websitePresets', 'siteEnabled', 'siteOverrides', 'customRules']) {
      if (next[key]) delete next[key][siteId];
    }
    next.budget.scope.sites = next.budget.scope.sites.filter(id => id !== siteId);
    for (const sch of next.schedules || []) {
      if (sch.scope && Array.isArray(sch.scope.sites)) sch.scope.sites = sch.scope.sites.filter(id => id !== siteId);
    }
    for (const [id, p] of Object.entries(next.customPresets || {})) {
      if (p && p.site === siteId) delete next.customPresets[id];
    }
    return next;
  }

  /** Add a user hide rule. Adding is always allowed without a password: it only makes things stricter. */
  function addCustomRule(settings, siteId, label, selector) {
    selector = String(selector || '').trim();
    if (!selector) throw new Error('Enter a CSS selector.');
    if (/[{}]/.test(selector) || selector.length > 500) throw new Error('That isn’t a valid selector.');
    const next = clone(settings);
    next.customRules = next.customRules || {};
    const list = next.customRules[siteId] = next.customRules[siteId] || [];
    if (list.some(r => r.selector === selector)) return { settings: next, rule: list.find(r => r.selector === selector) };
    const rule = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      label: String(label || '').trim().slice(0, 80) || selector.slice(0, 80),
      selector,
      enabled: true,
    };
    list.push(rule);
    return { settings: next, rule };
  }

  // ── Presets ─────────────────────────────────────────────

  function sanitizePreset(p) {
    return {
      name: String(p.name || 'Untitled').slice(0, 60),
      description: String(p.description || '').slice(0, 200),
      type: 'custom',
      site: p.site || null,
      blockList: Array.isArray(p.blockList) ? p.blockList.filter(k => typeof k === 'string' && !k.startsWith('rule:')) : [],
      timeLimit: (({ startMinutes, nextStepAt, ...tl }) => tl)({ ...DEFAULT_TIME_LIMIT, ...(isPlainObject(p.timeLimit) ? p.timeLimit : {}) }),
      interventions: { ...DEFAULT_INTERVENTIONS, ...(isPlainObject(p.interventions) ? p.interventions : {}) },
    };
  }

  /** All presets usable on a site: built-ins first, then the user's custom ones. */
  function listPresets(settings, siteId) {
    const profile = getProfile(siteId, settings);
    const list = [];
    if (profile) {
      for (const [id, p] of Object.entries(profile.presets)) {
        list.push({ id, ...p, type: 'builtin' });
      }
    }
    for (const [id, p] of Object.entries(settings.customPresets || {})) {
      if (!p.site || p.site === siteId) list.push({ id, ...p, type: 'custom' });
    }
    return list;
  }

  function getPreset(settings, siteId, presetId) {
    const profile = getProfile(siteId, settings);
    if (profile && profile.presets[presetId]) {
      return { id: presetId, ...profile.presets[presetId], type: 'builtin' };
    }
    const custom = settings.customPresets && settings.customPresets[presetId];
    if (custom && (!custom.site || custom.site === siteId)) {
      return { id: presetId, ...custom, type: 'custom' };
    }
    return null;
  }

  /**
   * Preset resolution order:
   * 1. The user's selection for this site
   * 2. The global default preset (General)
   * 3. The site profile's own default
   */
  function resolvePresetId(settings, siteId) {
    const profile = getProfile(siteId, settings);
    const candidates = [
      settings.websitePresets && settings.websitePresets[siteId],
      settings.defaultPreset,
      profile && profile.defaultPreset,
    ];
    for (const id of candidates) {
      if (id && getPreset(settings, siteId, id)) return id;
    }
    return null;
  }

  /**
   * The configuration actually enforced on a site: preset + the user's overrides
   * + the user's own rules. Returns null when the site has no profile.
   */
  function getEffectiveConfig(settings, siteId, now = Date.now()) {
    const profile = getProfile(siteId, settings);
    if (!profile) return null;

    const presetId = resolvePresetId(settings, siteId);
    const preset = presetId ? getPreset(settings, siteId, presetId) : null;
    const overrides = (settings.siteOverrides && settings.siteOverrides[siteId]) || {};

    const toggles = {};
    for (const key of Object.keys(profile.features)) toggles[key] = false;
    for (const key of (preset && preset.blockList) || []) {
      if (key in toggles) toggles[key] = true;
    }
    for (const [key, value] of Object.entries(overrides.toggles || {})) {
      if (key in toggles) toggles[key] = !!value;
    }
    // The user's own rules have their own on/off switch.
    for (const rule of (settings.customRules && settings.customRules[siteId]) || []) {
      if (rule && rule.id && rule.selector) toggles['rule:' + rule.id] = rule.enabled !== false;
    }

    const timeLimit = { ...baseTimeLimit(settings, preset), ...(overrides.timeLimit || {}) };
    if (timeLimit.stepMinutes > 0) {
      const g = gradualMinutes(timeLimit, now);
      timeLimit.startMinutes = timeLimit.dailyMinutes;
      timeLimit.dailyMinutes = g.minutes;
      timeLimit.nextStepAt = g.nextAt;
    }
    const interventions = { ...DEFAULT_INTERVENTIONS, ...((preset && preset.interventions) || {}), ...(overrides.interventions || {}) };

    const siteOn = !settings.siteEnabled || settings.siteEnabled[siteId] !== false;
    const active = settings.enabled === true && settings.onboardingComplete === true && siteOn;

    return {
      siteId,
      siteName: profile.name,
      active,
      presetId,
      presetName: preset ? preset.name : 'None',
      modified: hasOverrides(overrides),
      toggles,
      timeLimit,
      interventions,
    };
  }

  /** A preset's time limit with the global lock behavior applied (before a site's own changes). */
  function baseTimeLimit(settings, preset) {
    const tl = { ...DEFAULT_TIME_LIMIT, ...((preset && preset.timeLimit) || {}) };
    if (['soft', 'hard'].includes(settings.defaultLockBehavior)) tl.lockBehavior = settings.defaultLockBehavior;
    return tl;
  }

  function hasOverrides(o) {
    if (!o) return false;
    return Object.keys(o.toggles || {}).length > 0 ||
      Object.keys(o.timeLimit || {}).length > 0 ||
      Object.keys(o.interventions || {}).length > 0;
  }

  /**
   * Record a change the user made on top of the current preset. Values equal to
   * the preset's are dropped so that "modified" really means modified.
   */
  function setOverride(settings, siteId, group, key, value) {
    const profile = getProfile(siteId, settings);
    const presetId = resolvePresetId(settings, siteId);
    const preset = presetId ? getPreset(settings, siteId, presetId) : null;

    let presetValue;
    if (group === 'toggles') {
      presetValue = !!(preset && preset.blockList.includes(key));
      value = !!value;
    } else if (group === 'timeLimit') {
      presetValue = baseTimeLimit(settings, preset)[key];
    } else if (group === 'interventions') {
      presetValue = { ...DEFAULT_INTERVENTIONS, ...((preset && preset.interventions) || {}) }[key];
    } else {
      throw new Error('Unknown override group: ' + group);
    }
    if (!profile) return settings;

    const next = clone(settings);
    next.siteOverrides = next.siteOverrides || {};
    const o = next.siteOverrides[siteId] = next.siteOverrides[siteId] || {};
    o[group] = o[group] || {};
    if (value === presetValue) delete o[group][key];
    else o[group][key] = value;
    if (!Object.keys(o[group]).length) delete o[group];
    if (!Object.keys(o).length) delete next.siteOverrides[siteId];
    return next;
  }

  /** Snapshot the effective config into a preset object (for "Save as new preset"). */
  function presetFromEffective(effective, name, description) {
    return sanitizePreset({
      name,
      description,
      site: effective.siteId,
      blockList: Object.keys(effective.toggles).filter(k => effective.toggles[k] && !k.startsWith('rule:')),
      // A preset keeps today's limit, not the schedule that lowers it.
      timeLimit: { ...effective.timeLimit, stepMinutes: 0, stepFrom: null, startMinutes: undefined, nextStepAt: undefined },
      interventions: effective.interventions,
    });
  }

  // ── Navigation rules ────────────────────────────────────

  /**
   * Decide what to do with a top-level navigation on a managed site.
   * Returns null, { action: 'block', reason }, or { action: 'redirect', url }.
   * `entry`: the user is arriving from outside the site (new tab, another site,
   * a bookmark), not moving around inside it. Rules marked `entryOnly` need it.
   */
  function matchNavigation(url, config, profile, { entry = false } = {}) {
    if (!config || !config.active) return null;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (config.toggles.blockSite) return { action: 'block', reason: 'site' };
    for (const rule of profile.navRules || []) {
      if (!config.toggles[rule.feature]) continue;
      if (rule.entryOnly && !entry) continue;
      if (!new RegExp(rule.path).test(parsed.pathname)) continue;
      if (rule.test && !rule.test(parsed)) continue;
      if (rule.action === 'block') return { action: 'block', reason: rule.reason || rule.feature };
      if (rule.action === 'redirect') {
        const target = rule.redirect(parsed);
        if (target && target !== url) return { action: 'redirect', url: target };
      }
    }
    return null;
  }

  // ── Time tracking ───────────────────────────────────────

  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEK_MS = 7 * DAY_MS;

  function localDateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function emptySiteTime(now) {
    return {
      periodStart: now,
      periodKey: localDateKey(now),
      seconds: 0,
      graceMinutes: 0, // extra minutes granted this period
      debtMinutes: 0, // minutes deducted this period (borrowed yesterday)
      pendingDebtMinutes: 0, // minutes to deduct next period
      warned: false,
      graceLog: [], // timestamps of grace periods taken (for weekly cap)
      softDismissedUntil: 0,
      visits: 0, // visits started this period (for a daily visit limit)
    };
  }

  /** Start a new period if the old one has expired, carrying grace debt forward. */
  function rollPeriod(siteTime, timeLimit, now) {
    const st = siteTime ? { ...emptySiteTime(now), ...siteTime } : emptySiteTime(now);
    const expired = timeLimit.resetMode === 'rolling'
      ? now - st.periodStart >= DAY_MS
      : localDateKey(now) !== st.periodKey;
    if (!expired) return st;
    return {
      ...emptySiteTime(now),
      debtMinutes: (timeLimit.resetMode === 'rolling'
        ? now < st.periodStart + 2 * DAY_MS
        : localDateKey(periodEnd(st, timeLimit)) === localDateKey(now)) ? st.pendingDebtMinutes || 0 : 0,
      graceLog: (st.graceLog || []).filter(ts => now - ts < WEEK_MS),
    };
  }

  function allowanceSeconds(siteTime, timeLimit) {
    const minutes = Math.max(0, timeLimit.dailyMinutes - (siteTime.debtMinutes || 0)) + (siteTime.graceMinutes || 0);
    return minutes * 60;
  }

  /** Summarize a site's time state for display / enforcement. */
  function timeStatus(siteTime, config, now) {
    const tl = config.timeLimit;
    const st = rollPeriod(siteTime, tl, now);
    const allowance = allowanceSeconds(st, tl);
    const remaining = allowance - st.seconds;
    const gracesThisWeek = (st.graceLog || []).filter(ts => now - ts < WEEK_MS).length;
    const canGrace = !!(config.interventions.enableGrace && tl.gracePeriodMinutes > 0 &&
      gracesThisWeek < (config.interventions.maxGracePerWeek || 3));
    let state = 'ok';
    if (tl.enabled && config.active) {
      if (remaining <= 0) state = 'limit';
      // A warning as long as the whole limit would come the moment the site opens: at half of it instead.
      else if (remaining <= (tl.warningMinutes < tl.dailyMinutes ? tl.warningMinutes : tl.dailyMinutes / 2) * 60) state = 'warn';
    }
    return {
      state,
      usedSeconds: st.seconds,
      allowanceSeconds: allowance,
      remainingSeconds: Math.max(0, remaining),
      canGrace,
      gracesLeft: Math.max(0, (config.interventions.maxGracePerWeek || 3) - gracesThisWeek),
      graceMinutes: tl.gracePeriodMinutes,
      graceCost: Math.round(tl.gracePeriodMinutes * (config.interventions.graceCostMultiplier || 1)),
      lockBehavior: tl.lockBehavior,
      softDismissed: (st.softDismissedUntil || 0) > now,
      resetsAt: periodEnd(st, tl),
    };
  }

  /** When the current period ends (next local midnight, or 24h after it began). */
  function periodEnd(siteTime, timeLimit) {
    if (timeLimit.resetMode === 'rolling') return siteTime.periodStart + DAY_MS;
    const d = new Date(siteTime.periodStart);
    d.setHours(24, 0, 0, 0);
    return d.getTime();
  }

  /** "3h 20m" / "45 min" until a timestamp. */
  function formatUntil(ts, now) {
    return formatMinutes(Math.max(60, ts - now) / 1000);
  }

  /** Add active seconds to a site. Returns the new site time state. */
  function addUsage(siteTime, config, deltaSeconds, now) {
    const st = rollPeriod(siteTime, config.timeLimit, now);
    const delta = Math.max(0, Math.min(Number(deltaSeconds) || 0, 60));
    return { ...st, seconds: st.seconds + delta };
  }

  /** Borrow a grace period. Returns { siteTime, ok }. */
  function takeGrace(siteTime, config, now) {
    const status = timeStatus(siteTime, config, now);
    if (status.state !== 'limit' || !status.canGrace) return { siteTime, ok: false };
    const st = rollPeriod(siteTime, config.timeLimit, now);
    // Counted from now: time already spent past the limit (after "Continue
    // anyway") would otherwise use up the borrowed minutes before they start.
    const over = Math.max(0, status.usedSeconds - status.allowanceSeconds) / 60;
    const mins = config.timeLimit.gracePeriodMinutes + over;
    return {
      ok: true,
      siteTime: {
        ...st,
        graceMinutes: (st.graceMinutes || 0) + mins,
        pendingDebtMinutes: (st.pendingDebtMinutes || 0) + status.graceCost,
        graceLog: [...(st.graceLog || []), now],
        warned: false,
        softDismissedUntil: 0,
      },
    };
  }

  // ── History (opt-in analytics, local only) ──────────────

  const HISTORY_DAYS = 180;

  /**
   * history: { days: { 'YYYY-MM-DD': { sites: {siteId: seconds}, hours: [24 × seconds], graces: n, blocks: n } } }
   * `hours` (all sites, by hour of the day) exists from 0.3 on; older days lack it.
   * From 0.7 a day can also have `browser` (seconds using the browser at all)
   * and `web` ({host: seconds}, websites Kairos doesn't manage; opt-in).
   */
  function historyDay(h, now) {
    // Prune old days
    const cutoff = localDateKey(now - HISTORY_DAYS * DAY_MS);
    for (const k of Object.keys(h.days)) if (k < cutoff) delete h.days[k];
    const key = localDateKey(now);
    return h.days[key] = h.days[key] || { sites: {}, hours: new Array(24).fill(0), graces: 0, blocks: 0 };
  }

  function recordHistory(history, siteId, seconds, now, extra) {
    const h = history && history.days ? history : { days: {} };
    const day = historyDay(h, now);
    if (seconds > 0) {
      const s = Math.min(seconds, 60);
      day.sites[siteId] = (day.sites[siteId] || 0) + s;
      if (!Array.isArray(day.hours) || day.hours.length !== 24) day.hours = new Array(24).fill(0);
      day.hours[new Date(now).getHours()] += s;
    }
    if (extra && extra.grace) day.graces = (day.graces || 0) + 1;
    if (extra && extra.block) day.blocks = (day.blocks || 0) + 1;
    return h;
  }

  // Websites named per day: far more than anyone reads, so the history can't grow without end.
  const MAX_WEBSITES_PER_DAY = 200;

  /** Time in the browser, and on `host` if there is one (seconds may differ: see the background). */
  function recordBrowserTime(history, seconds, now, host, hostSeconds) {
    const h = history && history.days ? history : { days: {} };
    const day = historyDay(h, now);
    if (seconds > 0) day.browser = (day.browser || 0) + seconds;
    if (host && hostSeconds > 0) {
      const web = day.web = day.web || {};
      if (host in web || Object.keys(web).length < MAX_WEBSITES_PER_DAY) web[host] = (web[host] || 0) + hostSeconds;
    }
    return h;
  }

  /** Forget which websites were visited; the totals stay. */
  function forgetWebsites(history) {
    for (const day of Object.values((history && history.days) || {})) delete day.web;
    return history;
  }

  /** The name to record time on `url` under, or null: only what the user opted in to, and not what's counted already. */
  function websiteToRecord(settings, url) {
    const { enabled, websites, websiteList } = settings.analytics;
    if (!enabled || websites === 'off' || !/^https?:/.test(url || '')) return null;
    const host = normalizeHost(url);
    if (!host) return null;
    // A managed site's own time is recorded by its page, while Kairos works on it.
    const profile = findProfileForUrl(url, settings);
    if (profile && getEffectiveConfig(settings, profile.id).active) return null;
    if (websites === 'all') return host;
    // Subdomains count toward the listed website; the closest one, if several match.
    return websiteList.filter(d => hostMatches(host, [d])).sort((a, b) => b.length - a.length)[0] || null;
  }

  /** What the browser's own time adds to a day. */
  const browserPart = day => ({ browser: (day && Number(day.browser)) || 0, web: { ...((day && day.web) || {}) } });

  /** Totals over some days: the browser's time, and every site and website by time. */
  function sumBrowser(days) {
    const all = {};
    for (const d of days) for (const [s, v] of [...Object.entries(d.sites), ...Object.entries(d.web)]) all[s] = (all[s] || 0) + v;
    return {
      browserTotal: days.reduce((a, d) => a + d.browser, 0),
      hasWeb: days.some(d => Object.keys(d.web).length > 0),
      allSites: Object.entries(all).sort((a, b) => b[1] - a[1]).map(([siteId, seconds]) => ({ siteId, seconds })),
    };
  }

  /** Midnight (local) of the day containing ts. */
  function startOfDay(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  /** Last `count` days ending today: [{ key, date, total, sites, graces, blocks }] oldest first. */
  function historyDays(history, count, now) {
    const out = [];
    const today = startOfDay(now);
    for (let i = count - 1; i >= 0; i--) {
      // Step by calendar day (DST-safe).
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = localDateKey(d.getTime());
      const day = (history && history.days && history.days[key]) || { sites: {}, graces: 0, blocks: 0 };
      const total = Object.values(day.sites || {}).reduce((a, b) => a + b, 0);
      out.push({ key, date: d.getTime(), total, sites: { ...day.sites }, graces: day.graces || 0, blocks: day.blocks || 0, ...browserPart(day) });
    }
    return out;
  }

  function dayRecord(history, date) {
    const key = localDateKey(date.getTime());
    const day = history && history.days && history.days[key];
    const sites = (day && day.sites) || {};
    return {
      key,
      date: date.getTime(),
      total: Object.values(sites).reduce((a, b) => a + b, 0),
      sites: { ...sites },
      hasData: !!day,
      hours: day && Array.isArray(day.hours) && day.hours.length === 24 ? day.hours.slice() : null,
      ...browserPart(day),
    };
  }

  /**
   * One calendar month (month 0–11): every day, the total, top sites, and the
   * same days of the previous month for comparison (up to today, for the
   * current month). Days after today are marked `future`.
   */
  function monthSummary(history, year, month, now) {
    const today = startOfDay(now);
    const daysIn = new Date(year, month + 1, 0).getDate();
    const days = [];
    for (let d = 1; d <= daysIn; d++) {
      const rec = dayRecord(history, new Date(year, month, d));
      rec.future = rec.date > today;
      days.push(rec);
    }
    const span = days.filter(d => !d.future).length;
    const prevDaysIn = new Date(year, month, 0).getDate();
    let previousTotal = 0;
    let previousHasData = false;
    for (let d = 1; d <= Math.min(span, prevDaysIn); d++) {
      const rec = dayRecord(history, new Date(year, month - 1, d));
      previousTotal += rec.total;
      previousHasData = previousHasData || rec.hasData;
    }
    const sites = {};
    for (const d of days) for (const [s, v] of Object.entries(d.sites)) sites[s] = (sites[s] || 0) + v;
    return {
      year,
      month,
      days,
      span,
      total: days.reduce((a, d) => a + d.total, 0),
      previousTotal,
      previousHasData,
      ...sumBrowser(days),
      topSites: Object.entries(sites).sort((a, b) => b[1] - a[1]).map(([siteId, seconds]) => ({ siteId, seconds })),
    };
  }

  /**
   * Average seconds per weekday (0 = Sunday) and hour over the last `count`
   * days, counting only days that recorded hours (0.3 on). `days[w]` is how
   * many such days each weekday had; `since` the first of them.
   */
  function hourGrid(history, count, now) {
    const sums = Array.from({ length: 7 }, () => new Array(24).fill(0));
    const days = new Array(7).fill(0);
    let since = null;
    const today = new Date(startOfDay(now));
    for (let i = count - 1; i >= 0; i--) {
      const date = new Date(today);
      date.setDate(date.getDate() - i);
      const rec = dayRecord(history, date);
      if (!rec.hours) continue;
      const w = date.getDay();
      days[w]++;
      if (since === null) since = rec.date;
      rec.hours.forEach((v, h) => { sums[w][h] += Number(v) || 0; });
    }
    const avg = sums.map((row, w) => row.map(v => (days[w] ? v / days[w] : 0)));
    return { avg, days, since, max: Math.max(0, ...avg.flat()) };
  }

  /** Midnight on this week's Monday: weeks run Monday to Sunday, as in the calendar and hour grids, and the summary comes at their end. */
  function weekStart(now) {
    const d = new Date(startOfDay(now));
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    return d.getTime();
  }

  /** The 7 days ending today vs the 7 days before (for the Sunday summary). */
  function lastSevenDays(history, now) {
    const days = historyDays(history, 14, now);
    const sum = list => list.reduce((a, d) => a + d.total, 0);
    return { total: sum(days.slice(7)), previousTotal: sum(days.slice(0, 7)), browserTotal: sumBrowser(days.slice(7)).browserTotal };
  }

  /** This week (Mon→today) vs the same span of last week, plus totals by site. */
  function weekSummary(history, now) {
    const start = weekStart(now);
    const daysSoFar = Math.round((startOfDay(now) - start) / DAY_MS) + 1;
    const thisWeek = historyDays(history, daysSoFar, now);
    const lastWeekFull = historyDays(history, 7 + daysSoFar, now).slice(0, 7);
    const lastWeekSameSpan = lastWeekFull.slice(0, daysSoFar);
    const sum = days => days.reduce((a, d) => a + d.total, 0);
    const bySite = {};
    for (const d of thisWeek) for (const [s, v] of Object.entries(d.sites)) bySite[s] = (bySite[s] || 0) + v;
    return {
      start,
      days: thisWeek,
      total: sum(thisWeek),
      lastWeekSameSpan: sum(lastWeekSameSpan),
      lastWeekTotal: sum(lastWeekFull),
      ...sumBrowser(thisWeek),
      browserLastWeekSameSpan: sumBrowser(lastWeekSameSpan).browserTotal,
      graces: thisWeek.reduce((a, d) => a + d.graces, 0),
      topSites: Object.entries(bySite).sort((a, b) => b[1] - a[1]).map(([siteId, seconds]) => ({ siteId, seconds })),
    };
  }

  root.Kairos = {
    SCHEMA_VERSION,
    UNLOCK_DELAYS,
    RESET_WAIT_MS,
    resetStatus,
    managedPassword,
    withManaged,
    settingsLocked,
    belowManaged,
    importSettings,
    MAX_COMMIT_DAYS,
    MAX_INTENT,
    failWaitMs,
    GRADUAL_STEPS,
    gradualMinutes,
    allowOnlyList,
    accountNameFromUrl,
    accountBlockReason,
    allowOnlyCss,
    committed,
    loosenings,
    tightenTo,
    FILTER_LISTS,
    MAX_FILTER_ENTRIES,
    normalizeFilterWord,
    normalizeAccountName,
    normalizeContentFilter,
    filterActive,
    domainListed,
    safeSearchUrl,
    EXPLICIT_SOURCES,
    MIN_SOURCE_DOMAINS,
    parseDomainList,
    compactDomains,
    accountForUrl,
    accountCss,
    blockedWordsPattern,
    STORAGE_KEYS,
    PRESET_IDS,
    DEFAULT_SETTINGS,
    DEFAULT_TIME_LIMIT,
    DEFAULT_INTERVENTIONS,
    deepMerge,
    clone,
    slugify,
    randomItem,
    formatMinutes,
    formatUntil,
    normalizeHost,
    hostMatches,
    pickQuote,
    normalizeWords,
    parseWordsText,
    wordsToText,
    MAX_WORDS,
    buildPresets,
    normalizeSchedule,
    normalizeSchedules,
    scheduleCovers,
    siteSlots,
    siteScheduleNextChange,
    MAX_SCHEDULES,
    emptySlots,
    scheduleActive,
    scheduleBlocksSite,
    scheduleNextChange,
    paintSchedule,
    scheduleHours,
    slotLabel,
    scheduleStatusText,
    formatClock,
    SLOTS_PER_DAY,
    VISIT_GAP_MS,
    ENTRY_PAUSES,
    isNewVisit,
    BUDGET_ID,
    normalizeBudget,
    budgetConfig,
    budgetCovers,
    limitFor,
    visitStatus,
    feedNotice,
    registerProfile,
    getProfiles,
    getProfile,
    findProfileForUrl,
    pageTypeFor,
    getFeatures,
    normalizeSettings,
    migrateSettings,
    readSettingsBackup,
    addCustomSite,
    removeCustomSite,
    addCustomRule,
    sanitizePreset,
    listPresets,
    getPreset,
    resolvePresetId,
    getEffectiveConfig,
    hasOverrides,
    setOverride,
    presetFromEffective,
    matchNavigation,
    localDateKey,
    rollPeriod,
    timeStatus,
    addUsage,
    takeGrace,
    recordHistory,
    recordBrowserTime,
    forgetWebsites,
    websiteToRecord,
    historyDays,
    monthSummary,
    hourGrid,
    weekStart,
    weekSummary,
    lastSevenDays,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
