# Architecture overview

Kairos is a Manifest V3 extension for Firefox, Chrome and Edge with **no dependencies and no build step** (only a copy of the shared packages into the extension folder). Shared logic is written as classic scripts that attach to `globalThis.Kairos`, so the same file runs in content scripts, extension pages, the background event page and Node unit tests. The extension pages' own code (settings, popup, blocked page, debug report) is ES modules, which `boot.js` imports once the shared scripts and profiles have loaded.

The extension lives in `apps/extension/`; paths below are relative to it unless they start with `packages/`. The platform-neutral logic (`core.js`, `changes.js`, the site profiles) lives in `packages/core/`, the blocklist in `packages/blocklist/`, the lock-in policies (`lockin.js`: the policies per browser and the `.reg`, JSON, shell-script and configuration-profile files made from them, used by Settings → General → Security → Lock Kairos in and checked against `docs/LOCK_IN.md` by a test) in `packages/lockin/`, and the icons and font in `packages/brand/`. `scripts/sync-packages.js` copies them into the extension at the paths it loads them from (`src/shared/`, `src/blocklist/`, `icons/`), so the packaged extension's layout is unchanged.

## Pieces

```
            ┌──────────────── packages/core ───────────────┐
            │ core.js      settings, presets, effective    │
            │              config, nav rules, time, grace, │
            │              custom sites/rules, history     │
            │ changes.js   settings edits: apply, describe │
            │ profiles/*   one per site (data only)        │
            └──────────────────────────────────────────────┘
                 ▲               ▲                 ▲
   ┌─────────────┴───┐  ┌────────┴────────┐  ┌─────┴──────────────┐
   │ background.js   │  │ content scripts │  │ extension pages    │
   │ (event page)    │  │ hide.js         │  │ settings/ popup/   │
   │ navigation,     │  │ text-hide.js    │  │ blocked/ debug/    │
   │ heartbeats,     │  │ tracker.js      │  │ (load via boot.js) │
   │ history, alarms │  │ site scripts    │  │                    │
   └─────────────────┘  └─────────────────┘  └────────────────────┘
                 \               |                 /
                  └──── browser.storage.local ────┘
```

All state lives in `browser.storage.local` under four keys:

| Key | Contents |
|---|---|
| `kairos_settings` | password hash, master switch, presets, per-site choices and overrides, custom sites and rules, reminders, analytics opt-in |
| `kairos_time` | per-site usage for the current period, grace debt, grace log |
| `kairos_session` | whether settings are unlocked, and when |
| `kairos_history` | opt-in only: seconds per site per day, graces and blocks, 180 days |

Every component reacts to `storage.onChanged`, so a change in settings applies to open tabs immediately.

## Site profiles

A profile (`packages/core/profiles/<site>.js`) is pure data registered with `U.registerProfile`:

- `hosts` — domains (subdomains match automatically)
- `pages` — `{ id, path }` regexes. Content scripts set `<html data-kairos-page="…">`, and selectors are scoped with it (`html[data-kairos-page="home"] …`), so hiding the home feed can't blank search results.
- `features` — each switch: `selectors` (one per entry), extra `css`, `textRules` (hide containers whose label text matches), or `behavior: true` for things implemented in code
- `navRules` — `{ feature, path, action: 'block' | 'redirect', … }` evaluated by the background on navigation
- `presetSpec.default` — the features the built-in **Default** preset turns on (the recommended setup, no time limit); users save their own presets on top
- `accounts`, `filterItems` — blocked accounts and blocked words (Content filtering)
- `searchUrl` — the site's search URL

`finalizeProfile` adds the universal **Block this site completely** feature. User-added sites become profiles at runtime (`customSiteProfile`), with the user's rules as their features.

## Effective configuration

`getEffectiveConfig(settings, siteId)` is the single answer to "what applies here":

1. preset = the site's choice → `default`
2. switches = preset block list, then the site's overrides, then the user's own rules
3. time limit and interventions = defaults ← preset ← overrides
4. `active` = master switch on, onboarding done, site not switched off

## Enforcement

- **Hiding** — `hide.js` builds one `<style>` at `document_start` (one rule per selector, so an unsupported selector only drops itself). `text-hide.js` marks matching containers with `data-kairos-hidden` from a debounced MutationObserver and unmarks recycled list items.
- **Blocking / redirecting** — the background checks every top-level navigation (`webNavigation.onBeforeNavigate` and `onHistoryStateUpdated` for single-page apps) — blocked hours first (`scheduleBlocksSite`), then `matchNavigation`, then hard time locks. Tabs that were already open ask for the same check (`checkTab`) when settings change, and a once-a-minute alarm re-checks open tabs while blocked hours are on. When the tab is already showing the page, the blocked page replaces its history entry (`loadReplace`), so Back doesn't land on it again.
- **Blocked hours** — `settings.schedules` is a list of named schedules; each has `slots` (7 strings, Sunday…Saturday, of 48 half-hour flags) and a `scope` (`except` listed sites, or `only` listed sites). `siteSlots` is the union of the enabled schedules covering a site; `scheduleBlocksSite` and `siteScheduleNextChange` use it. `paintSchedule` fills ranges (overnight ranges spill into the next day); `scheduleNextChange` finds when the state flips, for "blocked until 8:00 AM".
- **Time** — `tracker.js` counts seconds only while the tab is visible and its window focused, or while it plays sound, and sends heartbeats (max 60 s each); the background adds them up — never more per site than the wall-clock time since its last counted heartbeat, so two tabs counting at once count once — warns once, and hard-locks or tells the tab to show the soft overlay.

- **Content filtering** — global, not per site (`settings.contentFilter`). The bundled explicit-content blocklist (`packages/blocklist/`, built by its `build.js` with the sources and processing in `core.js`) is a declarativeNetRequest static ruleset of ~240 rules of 1,000 `requestDomains` each, enabled while protection and the switch are on. The user's allowed and blocked sites, the YouTube-Restrict header and opt-in list updates (only the differences from the bundled list) are dynamic rules. The browser blocks a listed site before it loads; `webNavigation.onErrorOccurred` on a top frame checks the host against the lists and sends the tab to the blocked page. Safe search rewrites search URLs in `onBeforeNavigate`, so it needs no host permissions. Blocked accounts: a profile's `accounts` (`paths` blocked by the background, `hide` CSS added by `hide.js`, `owner` link checked by `text-hide.js`, which asks the background to block the tab); blocked words: `text-hide.js` over the profile's `filterItems`.
- **Settings changes** — every edit in the settings page is a small change object (`packages/core/changes.js`: `{ type: 'override', site, group, key, value }`, `{ type: 'scheduleSlots', slots }` …) passed to `commit()` in `settings/store.js`, which applies it with `applyChange`. Changes apply immediately during an unlocked session.
- **Visits** — `storage.session` keeps `mm_visits` (the last activity on each site) and `mm_pauses` (pause pages shown per tab). A navigation to a site idle for 10 minutes is a new visit (`U.isNewVisit`): it can be blocked by the visit limit (`visitStatus`, counted in the time store) or sent to the pause page first (`reason=pause`); the page's Continue sends `grantPass`, which the background accepts only after the pause has elapsed.
- **Insights** — history days hold `hours` (24 × seconds, all sites) from 0.3. `monthSummary` and `hourGrid` (core) feed the Month view and the weekday × hour grid; charts are gray: the week is one bar per day, and amounts use a 5-step gray ramp validated with the dataviz validator as an ordinal ramp on the card surface.
- **Time in the browser** — history days can hold `browser` (seconds) and `web` ({host: seconds}, opt-in through `analytics.websites`: `off`, `listed`, `all`). The background looks at the focused window, idle state and open tab on each change and every 30 seconds, once a minute in Firefox (`countBrowserTime`); managed sites' heartbeats add to the same total, and `creditSeconds` keeps a minute from counting twice. Chrome doesn't always report losing focus (on Linux never), so an unannounced loss counts half of the time since the last look. Chrome on Windows can also report "no window" last when coming back, so that's checked again after half a second.
- **Managed storage can be slow.** Brave answers `storage.managed` only 8 to 27 seconds after it starts, with or without a policy. `readManaged` waits 300 ms, then uses the last values it saw (`kairos_managed`) and applies the real ones when they come. Never wait for `storage.managed` directly: blocking would wait with it.
- **Look** — `packages/brand/theme.css` (copied into the extension's `src/shared/`) holds every colour: neutral grays, white for the main action, and one accent (oxblood) kept for state — the focus ring, a blocked site, blocking now, a limit reached, destructive actions. Switches that are on are light gray (`--color-switch-on`). The in-page overlay, toast and picker (`tracker.js`, `picker.js`) copy these values, since page CSS can't reach their shadow roots.
- **Daily budget** — the pseudo-site `__budget` in the time store, with a site-like config from `budgetConfig`, so the usual time functions apply. Heartbeats from covered sites credit it by wall-clock time (`creditSeconds('__budget', …)`). `limitFor` returns whichever of a site's own limit and the budget binds first; the overlay and blocked page use its `limitId` for borrowing and dismissing.
- **Alarms** — the event page's code runs again on every wake, and `alarms.create` replaces an alarm of the same name, so alarms are only created when missing (`ensureAlarm`).

## Why not …

- **Per-site `elements.js` / `config.js` files** (original spec): one data file per site is simpler to review and to fix when a site changes.
- **IndexedDB for history**: daily totals for 180 days are a few kilobytes; `storage.local` is simpler and already used everywhere.
- **A browsing-history scan for suggested sites**: rejected for privacy. Users add sites explicitly.
- **Firefox for Android** — the same package (`gecko_android`). Optional APIs are guarded; the low-time warning also shows as an in-page toast, so a missing notifications API loses nothing. Settings switch to a top bar below 760 px; the popup detects Android with `runtime.getPlatformInfo()` and fills the screen. Mobile YouTube selectors (`ytm-*`) sit next to the desktop ones in each feature, scoped with `html[data-kairos-page]`. Manual checks: `docs/ANDROID.md`.
- **Chrome and Edge** — the same source. `compat.js` loads first everywhere and, outside Firefox, sets `browser = chrome` (Chrome's MV3 APIs return promises) and adapts `runtime.onMessage` listeners that answer with a promise to `sendResponse`. `gen-manifest.js --target chrome` writes a manifest with a service worker (`sw.js`, which `importScripts` the same background scripts in the same order) and no Firefox keys; `build.sh --target chrome` stages it in `dist/chrome`. Differences handled in code: `tabs.update`'s `loadReplace` is Firefox-only (feature-checked; the blocked page's "Go back" steps over the blocked site instead), and the service worker is stopped after ~30 s idle, so per-session state lives in `storage.session` (`mm_visits`, `mm_pauses`, `mm_credited`), never in memory. Optional APIs (notifications) are guarded so a missing one can't stop the background before its listeners are registered.
- **Background loaded through boot.js**: an event page must register its listeners synchronously at startup or Firefox won't wake it for them, so `manifest.json` lists the background scripts statically (generated by `scripts/gen-manifest.js`).
