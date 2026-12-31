# Security & privacy

## Principles

1. **Nothing leaves the browser.** No analytics, no telemetry, no remote config, no remote code. Usage history is opt-in and stored only in `browser.storage.local`. The one network request: with **Keep the list up to date** on (off by default), the background downloads the two public source lists of the explicit-content blocklist from `raw.githubusercontent.com` once a week (plain GET, `credentials: 'omit'`, no data about the user). The downloads are data, never code, and are validated (minimum size per source, total at least half the bundled list, at most 50,000 differences) before use.
2. **Off until the user opts in.** A fresh install changes no website until the user creates a password and turns protection on.
3. **Friction for loosening, none for tightening.** The password is a speed bump against impulse, not a defense against a determined user who controls their own browser (they can always remove the extension). It should never block someone from making things *stricter*.

## Password

- Hashed with **PBKDF2-SHA-256, 600,000 iterations**, 16-byte random salt, stored as `pbkdf2$iterations$salt$hash` (`apps/extension/src/utils/crypto.js`).
- Compared in constant time.
- Legacy unsalted SHA-256 hashes from 0.1 still verify and are re-hashed on the next unlock, as are hashes from before 0.7.0 (210,000 iterations).
- After 5 wrong passwords or recovery codes in a row, the lock screen waits 30 seconds before the next try, doubling to at most 15 minutes (`kairos_fails` in `storage.local`, so restarting the browser doesn't clear it).
- **Recovery code** (opt-in): 25 characters from a 32-letter alphabet (125 bits), hashed like the password, usable once, never exported or imported.
- **Can't get in?** without a code: a reset request (`kairos_reset`) that can be finished only after 24 hours (or the unlock wait, if longer), by the computer's clock. Setting the clock back can't shorten it; setting it forward needs administrator rights.
- **Wait before settings open** (opt-in): counted in the settings page with `performance.now()`; closing the page starts over.
- **Commitment** (opt-in, `commitUntil`): `commit()` in the settings page compares the settings before and after each change with `U.loosenings()` (what each site actually does, blocked hours, the budget, Content filtering) and refuses anything less strict; the background refuses `resetTime`. The lock-screen reset and the recovery code still work.
- All of these run in the extension's own pages, which write storage directly: anyone who can open the developer tools on a Kairos page can change settings. The [lock-in guide](../LOCK_IN.md) turns developer tools off by policy.

## Settings session

- Unlocking stores the timestamp and participating settings tab IDs in browser session storage. Closing a participating tab locks the shared session. While tabs remain open, it expires after the chosen inactivity timeout (default 5 minutes) and any interaction in the settings page extends it.
- The session belongs to the password it was unlocked with: when Kairos Locker's password replaces another, it ends.
- The background refuses `resetTime` unless the session is valid.

## Permissions

| Permission | Why |
|---|---|
| host permissions for the 12 built-in sites | content scripts that hide elements and count time |
| `optional_host_permissions: *://*/*` | requested one site at a time, only when the user adds a custom site |
| `storage` | settings, time, history |
| `webNavigation` | block/redirect feeds and hard-locked sites before they load |
| `declarativeNetRequest` | Content filtering: the bundled explicit-content blocklist (a static ruleset), the user's own blocked and allowed sites, and the YouTube Restricted Mode header (only on YouTube, which Kairos already has access to) |
| `notifications` | low-time warning, weekly summary |
| `alarms` | hourly check for the Sunday weekly report; once a minute, blocked hours and time in the browser |
| `idle` | not counting time in the browser while the computer is idle or locked (no install warning) |
| `scripting`, `activeTab` | inject the element picker on user action; register scripts for custom sites |

## Content-script safety

- No page data is sent anywhere; content scripts only read the page to match selectors and label text.
- Overlays and the picker live in **closed shadow roots** so pages can't restyle or script them easily.
- Text from the user (rule names, custom reminder text) is always set with `textContent`, never `innerHTML`.
- The blocked page only returns to a URL on the same site it blocked (`return` parameter is checked against the site profile and must be http/https).
- Custom rules reject `{` / `}` so a "selector" can't inject arbitrary CSS.

## Known limits

- Anyone with access to the Firefox profile can remove the extension or edit its storage. Kairos is a tool for self-control, not parental control.
- Selectors are based on each site's public markup and break when sites redesign; the debug report shows which ones stopped matching.
