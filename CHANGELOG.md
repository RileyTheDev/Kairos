# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Development began on November 28, 2026. 0.5.1 is the first public release. Earlier versions were development milestones that were never published; their dates are when the work was done.

## [Unreleased]

## [0.7.0] - 2027-01-01

### Added

- **A password set by the computer's administrator**, with Kairos Locker: Kairos starts locked and on, even in a new browser profile or after its data is erased. It's changed in Kairos Locker, and recovery codes and the 24-hour reset are off while it's set.
- **Settings kept by the administrator**, with Kairos Locker: a Kairos whose data was erased comes back with the settings Kairos Locker has a copy of. The administrator can also make that copy the least Kairos may do.
- **Works with Kairos Locker's guard**: when the administrator turned it on, Kairos tells it, inside the computer only, that it's running. No new permission.
- **Time in the browser** in Insights: all your browsing, on any website, with usage history on. It uses the browser's `idle` permission, which shows no prompt, to stop counting when you're away.
- **Time on other websites** (off by default): also records minutes on websites Kairos doesn't manage, either every website or only ones you choose.
- **Lock Kairos in** (General → Security): makes a file that installs Kairos through your browsers' policies so it can't be removed or turned off, for Chrome, Edge, Brave and Firefox: a `.reg` file (and an undo file) for Windows, a configuration profile for macOS, or a script for Linux (`--undo` reverses it). Choose the browsers and whether to also turn off private windows, guest windows and new profiles, Firefox's Troubleshoot Mode, and developer tools. The file is made on your computer and sent nowhere. Applying it needs the computer's administrator password.
- When Kairos was installed by an administrator's policy, General → Security and **Can't get in?** say it's locked in on this browser.
- The lock-in guide covers Brave, Firefox through the Windows registry (which also covers a portable Firefox), and an undo file for Windows; it now says that Chrome and Edge usually remove Kairos, with its settings, when the policy is taken away.

### Changed

- Passwords are hashed with 600,000 rounds instead of 210,000. Yours is updated the next time you unlock settings.
- The repository now has one folder per product: the extension is in `apps/extension/`, and the code every Kairos app will share is in `packages/` (`core` for the settings logic and site profiles, `blocklist`, `lockin` for the lock-in policies, `brand` for icons, the font and the colours). Commands still run from the root. The built extension is unchanged.

- **Snapchat:** a new switch, on by default, hides "Up next" and the arrows beside a single Spotlight video, and stops the Up and Down keys from moving to the next one.
- **Reddit:** the News feed is blocked together with r/popular, r/all and Explore.
- **Insights:** weeks run Monday to Sunday everywhere, as the calendar and hour grid already did. The Sunday evening summary now covers that same week.
- Blocking a website takes it off "Always allow" if it was there. If a larger domain it belongs to is allowed, Kairos says so instead of doing nothing.
- A preset file made for one site is no longer accepted on another, where it would hide nothing.
- When a time limit is no longer than its warning (5 minutes, by default), the warning comes halfway through instead of the moment the site opens.

### Fixed

- **Chrome: "Manage this site" in the toolbar did nothing the first time.** Chrome closes the popup when it asks for permission, and the site was never added.
- **"Block this site" could leave the site open:** the page reloaded before the block was in force. Blocking a website, from the toolbar or in settings, now also closes off tabs already on it.
- **Reddit:** "Related posts" and "People also ask about" beside a post are hidden, and "Vote and comment counts" hides them on posts again.
- **TikTok:** "You may like" and the next/previous arrows are hidden in TikTok's new video page.
- **YouTube:** a blocked channel no longer opens by its `/channel/…` address, and with "Only these channels" an allowed one does.
- **Instagram:** `/reels/audio/…` opened an unrelated post.
- **Pinterest:** no "Feed hidden by Kairos" on the welcome page someone signed out sees.
- **Borrowed time** taken well after a limit ran out was charged but gave nothing. The minutes now count from when you borrow them.
- Blocked hours that begin while a page is open still take hold if Chrome's alarms have stalled after the computer's clock was changed.
- "Save as new preset" keeps a limit that is being lowered each week.
- Settings: half-typed text stays when settings change elsewhere; the budget's list of sites stays open while you choose; a quick drag on the Blocked hours grid no longer skips cells; after adding a word or website the cursor stays in the box; "Copied" shows in front of an open dialog; the budget's "used today" keeps up.
- Your own words: the same text is kept once, and they no longer show on a page that says a site is available again.
- The toolbar popup names the site on Kairos's blocked page.
- Smaller wording and labels: "Password changed" isn't shown as an error, the change-password boxes have names for screen readers, a removed site has a readable name in Insights, and a few descriptions said things that weren't so.

## [0.6.1] - 2026-12-14

### Changed
- **About:** the full "Why I built Kairos" from kairosblocker.com: the verse first, then what *kairos* means and why Kairos exists, signed. The verse's bar is white instead of red.
- **Lock screen:** no more "Locked after inactivity" under the password field every time settings open. When settings lock while you're on the page, the line under "Kairos" says so instead.

### Fixed
- "Go back" on the blocked page could reload it over and over when the page before it was on the blocked site too, for example when blocked hours began with YouTube open. It now steps over those pages and leaves the site in one click; with nothing earlier in the tab, it offers "Open a new tab".
- **"Reset today's time" reset nothing** in 0.6.0, though it said "Time reset".
- **"Erase everything" left data behind** in 0.6.0: usage time and history, list updates and the wrong-password count. After a reset finished from the lock screen, the lock screen kept offering "Erase everything now" to anyone, without the password or a wait. Erasing now clears all of it.
- Removing a custom site, importing settings or erasing everything gives back the site access Kairos was granted, as it did before 0.6.0.
- "Erase everything" while your settings are kept until a date no longer shows the setup screen when nothing was erased.
- With **Keep the list up to date** on, a check that failed was tried again every time the browser woke Kairos, many times an hour. It now waits six hours. Settings no longer say a previous update is in use after a Kairos update, when it isn't.
- A settings file with a missing or zero lock timeout made settings lock again the moment they opened.
- A site's page said "Today: 0 min used" without a time limit, however long you'd been on it. It now shows today's time from your history when that's on, and the reset button only appears when there's something to reset.
- The Blocked hours page redrew itself every minute, losing your place when using the keyboard.
- The "About N min left" notice showed only once per page load, not again after borrowing time or the next day.
- The element picker could suggest a selector that couldn't be saved, for elements with braces, backslashes or line breaks in their attributes.
- The debug report now hides the recovery code's hash as well as the password's.
- Chrome and Edge: a site's page said "Firefox hasn't given Kairos access".

## [0.6.0] - 2026-12-07

### Added
- **Content filtering**, a new settings page under General. It applies to every website while protection is on.
  - **Block Explicit Content**, on by default: about 238,000 pornographic websites are blocked, along with their images and videos on other sites. The list is built into Kairos from ShadowWhisperer's Adult list (Unlicense) and Sinfonietta's pornography list (MIT). A blocked site shows "This site is blocked", without its address.
  - **Keep the list up to date**, off by default: downloads the newest versions of those two lists from GitHub once a week. This is the only network request Kairos makes, and it sends nothing about you.
  - **Safe search**: Google SafeSearch and Bing's and DuckDuckGo's strict safe search, on by default. YouTube Restricted Mode, off by default because YouTube also hides all comments in it.
  - **Blocked accounts** on every managed site but Snapchat: channels, people, pages and subreddits. Their pages are blocked and their posts and videos are hidden where Kairos can recognise them; a YouTube video or Instagram post from a blocked account is blocked too.
  - **Blocked words**: posts and videos on managed sites that contain them are hidden.
  - **Your own blocked sites**, and **Always allow** for a site blocked by mistake.
  - A warning, with the steps, when Kairos isn't allowed in private windows.
- **Toolbar button:** **Block this site** on any website Kairos doesn't manage, and **Turn it on** when Block Explicit Content is off. Neither needs the password.
- The introduction says Block Explicit Content and safe search are on.
- **Wait before settings open** (General → Security, off by default): after the password, wait 1 minute to 1 hour with the settings page open before settings open. Closing the page starts over. The first time, Kairos explains it before turning it on.
- **Recovery code** (General → Security, optional): a code that sets a new password once, to copy, download or print, or to give to someone you trust.
- **Keep my settings until** a date (General → Security, optional): until then nothing can be loosened, even with the password. Stricter changes still work.
- **Lower a time limit gradually:** by 5, 10 or 15 minutes a week, until it reaches your goal.
- **Ask what I'm here to do** (a site's Opening settings): each visit asks first, and the site shows your answer in a corner until you leave. Not kept after the visit.
- **YouTube: only these channels** (Content filtering): only the channels you list can be watched; everything else is blocked or hidden.
- **Lock-in guide** (`docs/LOCK_IN.md`): installing Kairos through browser policies so it can't be removed, and turning off private windows and developer tools.
- **Router and TV guide** (`docs/ROUTER_AND_TV.md`): a family DNS filter on the router for every device at home, and the parental controls of TVs and streaming apps.

### Security
- **Wrong passwords:** after 5 in a row, the lock screen waits 30 seconds before the next try, doubling up to 15 minutes. The same applies to recovery codes.
- **Your own blocked sites always block.** With list updates on, a site you blocked yourself stayed open if the upstream lists had removed it since the release.
- **List updates after updating Kairos:** differences downloaded for the previous version are no longer applied to the new version's list; Kairos checks again right away.
- **The time-up notice can't be hidden** with the element picker.

### Changed
- **Forgetting the password no longer erases Kairos on the spot.** "Forgot password?" is now **Can't get in?**: use the recovery code, or start a reset that can be finished after 24 hours. Until then everything stays on, and the lock screen, settings, the toolbar button and a notification say a reset is waiting, so it can be cancelled.
- **New permission: blocking content on any page** (`declarativeNetRequest`). Your browser may ask you to approve it when Kairos updates; Chrome and Edge turn Kairos off until you do. Kairos uses it only for Content filtering.
- **Clearer setting names.** Each switch is now named after what it hides and where. Facebook's "News Feed" is now "Home feed" and "Watch" is "Video", as Facebook calls them today. YouTube's "Recommended feed" is "Home feed", and its two recommended-video switches say whether they're beside or below the player. Switches that apply to only one page say which. Your settings don't change.
- **Requires Firefox 140+** (Firefox for Android 142+), up from 128: the first versions that read Kairos's declaration that it collects no data. Chrome and Edge are unchanged (120+).
- **About:** new text on why Kairos exists, and the verse is now Ephesians 5:15–16 (BSB), “redeeming the time”, where Paul uses the word *kairos*. It was 1 Corinthians 6:12. The privacy line mentions the optional blocklist download.

## [0.5.2] - 2026-12-05

### Added
- **Bluesky: hide the home feed**, Following included, with the "Feed hidden by Kairos." notice. On in Default.
- **Bluesky: hide the "Trending" box** in the side column. On in Default.

### Changed
- **YouTube Default:** Shorts open in the normal player instead of being blocked. Comments, live chat, channel info, the Shorts button, Shorts in search, the Community tab and the miniplayer are no longer hidden.
- **Facebook Default:** the notifications button is now hidden.

### Fixed
- **Bluesky: the feed wasn't hidden.** Signed in, Bluesky opens on your Following feed, which Kairos left alone, and there was no option to hide it. Discover is now hidden with the same notice as other sites, instead of leaving a blank page.
- **Chrome and Edge: the settings page no longer jumps back to the top when you flip a switch.** Chrome and Edge return saved settings with their keys in alphabetical order, so the settings page mistook its own save for a change made elsewhere, redrew every panel and scrolled to the top. It happened on every page, from the second change on. Firefox wasn't affected. Redrawing a panel now keeps your place; only opening a different panel starts at the top.
- The General page's line listing the sites with their own changes now updates when you open General, instead of only after a change made on General itself.
- The introduction no longer opens with a focus outline around its Next button. After pressing Enter to create the password, the outline stayed on Next and Begin for the whole introduction. Moving through it with Tab still shows the outline.

## [0.5.1] - 2026-12-05

First public release, for Firefox, Chrome and Edge.

### Added
- **Facebook:** option to hide the "What's on your mind?" post box at the top of the home feed. It's on in Default.

### Changed
- **Tagline:** “Time is a gift. Steward it well.”
- **Default now matches the recommended setup, not "everything".** Facebook keeps the Groups tab, Marketplace link, Messenger and Notifications. X keeps Explore. Reddit keeps comments and vote counts. LinkedIn now opens on your profile and hides the "Start a post" box and the left column. Threads hides the feed.

## [0.5.0] - 2026-12-05

Not published: a test build shared with a few testers. Firefox for Android, Chrome and Edge, a quieter look, and the new name: Memento Mori became Kairos.

### Changed
- **Branding:** Memento Mori is now Kairos, with the original hourglass icon (a light glass and amber sand on a near-black tile) and the tagline “Time is a gift. Spend it well.”
- **About:** new text on why Kairos exists, with 1 Corinthians 6:12 (BSB).
- **Old name retired everywhere:** storage keys (`kairos_settings`, `kairos_time`, `kairos_session`, `kairos_history`), export markers, page attributes and internal names now say Kairos instead of Memento Mori. Nothing is migrated: settings, time and history from earlier builds start fresh, and older exports won't import.
- **LinkedIn:** selectors rewritten for LinkedIn's new layout, whose class names change with each deploy. They now rely on stable hooks (`data-testid`, component ids, links), with the old selectors kept as fallbacks.
- **Wait before loosening is retired.** Unlocked settings apply immediately. Closing an unlocked settings tab locks all settings tabs. The five-minute inactivity timeout still applies. Upgrading cancels any previously queued changes.
- Settings sidebar: the "Kairos" group is now "General", sits at the top, and holds General, Blocked hours, Insights and About.
- **A quieter, more minimal look.** Neutral grays with white text and white main buttons; amber is gone from the interface, and oxblood is kept only for state — the focus ring, blocked sites, "blocking now", a limit reached and destructive actions (now red text, not red buttons). Switches, selected tabs, chips, blocked half-hours and all charts are gray. The weekly chart is one bar per day (today brighter) with the sites in its tooltip and table, instead of four coloured stacks. The blocked page, time-up overlay and element picker match.

### Added
- **LinkedIn:** options to hide the "Start a post" box and the profile & analytics column on the feed.
- **LinkedIn: open on your profile instead of the feed.** Arriving at linkedin.com or the feed from outside LinkedIn (a new tab, a bookmark, another site) goes to your own profile. Reloads, moving around inside LinkedIn, and links to posts or other people's profiles are left alone. Navigation rules can now be marked `entryOnly` for this.
- **Firefox for Android** support (its own release, after the checks in `docs/ANDROID.md`): the manifest declares Android; on narrow screens settings get a compact top bar with one strip of sections and sites, the Blocked hours grid scrolls sideways with larger cells (drag the hours or day names to scroll, the cells to paint), and the popup fills the screen. Mobile YouTube (`m.youtube.com`) selectors for the home feed, Shorts (bottom bar, shelves, search), suggested videos, comments, the top bar and "Open App".
- **Element picker:** a tap chooses (no hover needed), and **Larger / Smaller** buttons widen or narrow the choice — Smaller goes back the way Larger came.
- **Chrome and Edge** (120+): `npm run build:chrome` builds a service-worker version from the same source, with its own headless e2e test (`npm run e2e:chrome`).

### Fixed
- **No flash of hidden content on page load:** the page stays transparent until the hiding CSS is in place (at most 1 second, only while the page is still loading), because settings often arrived after the first paint. Single-page sites now update the page type as soon as the new page's content is added, before it paints, instead of up to 400 ms later.
- **"Feed hidden by Kairos." shows the same on every site:** it was black on dark themes (invisible on YouTube in dark mode), because it took the site's text color, which many sites only set on the text itself. It is now a fixed gray that reads on light and dark pages alike, and spans its container so it stays centered in flex layouts. Twitch's notice moved inside the front-page area (it was squeezed into half the width), and mobile YouTube now shows one too. `npm run e2e -- --live URL` reports each notice's color and background; `E2E_LIVE_PREP` runs a script on the page first (e.g. dark mode) and `E2E_LIVE_PROBE` prints an expression's value.
- Corrected simultaneous limit enforcement, visit and time accounting, grace debt, cross-tab settings saves, reset cleanup, stale blocked pages, backup validation and repeated-hour scheduling.
- An empty "Your own words" list, Insights tooltips without a second line, and "When the time goes" after four weeks of data showed the text "null".
- After the background restarted, a site open in two tabs could briefly count twice: the last-credited times are kept in session storage now, not memory.

## [0.4.0] - 2026-12-03

Not published. Visits, a shared budget and new Insights views.

### Added
- **Pause before opening** a site (5–30 seconds), at the start of each visit — a visit starts after 10 minutes away from the site. The background grants the pass only once the pause has really elapsed.
- **Visits per day** limit per site.
- **Daily budget:** one daily allowance shared by several sites, soft or hard, counted once when two of its sites are open at once; whichever runs out first, the budget or a site's own limit, applies. Shown in the popup.
- **Show in grayscale** on every site (off in Default).
- **Insights: Month view** — a calendar of each month (one square per day, brighter is more), the month's total against the same days of the month before, and the top sites; back up to 180 days.
- **Insights: When the time goes** — average minutes per weekday and hour over the last 4 weeks, laid out like the Blocked hours grid.

## [0.3.0] - 2026-12-03

Not published. More control over blocked hours, your own words and loosening settings, on a rebuilt settings page.

### Added
- **Wait before loosening** (General → Security, off by default, offered in the introduction): any change that loosens a setting, including resetting the extension or today's time, waits 5 minutes to 24 hours before applying. Tightening still applies at once. Waiting changes are listed with a Cancel button in settings and shown in the popup.
- **Your own words** is a list: add, edit and delete entries in General, import/export them as a text file (one per line, `text — attribution`) or JSON, and choose where they show (time-up screens on, blocked pages off by default). One is picked at random, never the same twice in a row. An existing text becomes the first entry. `src/shared/quotes.js` is gone.
- **Blocked hours: several named schedules** (up to 10), each with its own hours and sites — every managed site except some, or only chosen ones. A start equal to the end now means the whole day, and there's a "Sundays, all day" quick fill. The single 0.2 schedule becomes the first one.

### Changed
- The settings page is split into ES modules, and every settings edit goes through one change pipeline (`src/shared/changes.js`). The popup, blocked page and debug report are ES modules too. Usage history now records time per hour of the day, for later charts.

### Removed
- The bundled quotes file (`src/shared/quotes.js`).

### Fixed
- From a code review: the background's alarms were reset on every wake, so the weekly summary could fail to arrive; the weekly summary covered only Sunday; "Go back" on a blocked page took one click per page of the blocked site and did nothing without history; two tabs of one site counted time twice; the per-site "Show a reminder message" switch did nothing; the popup promised a preset that no longer exists and showed no time without a limit; keys typed into the element picker triggered the page's shortcuts; X forced "Following" over pinned lists; quick fills erased marked hours.
- `normalizeSettings` returned the shared default objects for nested settings (e.g. `reminders`), so changing them changed the defaults.

## [0.2.0] - 2026-12-02

Not published. The "Memento Mori" rebuild: from a YouTube filter to a quiet tool for keeping algorithmic feeds out of your days.

### Added
- **Eleven more sites:** Facebook, Instagram, X (Twitter), Reddit, TikTok, Pinterest, LinkedIn, Threads, Snapchat, Twitch and Bluesky, each with page-scoped hiding and a full-site block.
- **Strict Default preset:** every site starts with everything its profile can hide hidden, and no time limit. Users loosen individual switches and save their own presets (export/import as files).
- **Blocked hours:** a weekly grid of half-hour slots (drag to paint, click a day or hour, or set a range; overnight ranges wrap) that blocks every managed site at set times, with per-site exceptions and quick fills. Open tabs are closed off within a minute of a block starting.
- **Feed blocks:** TikTok For You, Instagram Explore and Reels, Facebook Watch and Reels, Reddit r/popular / r/all, X Explore, Pinterest Explore, Threads feed, Snapchat Spotlight, Twitch Browse, Bluesky feeds. The blocked page is plain: what is blocked, and a way back.
- Shared Instagram Reels open as a normal post; YouTube Shorts can open in the normal player.
- X: home timeline switched to **Following**. Bluesky: Following feed selected.
- Facebook: Marketplace feed toggle; right column hidden without shifting the feed.
- **Label-based hiding** for "Suggested for you", "Sponsored", "Promoted", "People you may know" where sites obfuscate their markup.
- **Custom sites:** manage any website (time limit, full block, your own rules) from the popup ("Manage this site") or settings.
- **Element picker:** "Hide an element on this page" turns a click into a lasting rule; rules are listed and editable per site.
- **Time limits** per site, soft or hard, with an optional "borrow time" that costs double tomorrow (confirmed first, three a week).
- **Insights (opt-in):** private 180-day usage history, week vs. last week, weekly goal, 7-day chart by site, export and delete; weekly summary notification on Sunday evening.
- **Your own words** (optional) on the lock screen.
- **Introduction** after creating the password.
- Popup shows the current site first, with quick actions, then today's time per site.
- Debug report (Settings → About) checks every managed site, including label rules.
- Tests: profile validation for every site, navigation rules, blocked hours, custom sites and rules, history, and the background script against a fake browser (`npm test`); a real-Firefox smoke test (`npm run e2e`).
- `npm run build` packages `dist/memento-mori-<version>.xpi`; `npm run manifest` keeps content scripts in sync with the profiles.
- Docs: user guide, architecture overview, data flow, security & privacy, "adding a site" guide.

### Changed
- **Renamed to Memento Mori** ("remember that you will die"). New Firefox add-on ID: `memento-mori@example.com` (settings from the 0.1 add-on are not carried over).
- **Look:** oxblood primary accent with amber secondary; Inter (bundled, OFL) instead of serif headings. New icon: a bold hourglass on an oxblood tile, with a simplified version for 16/32 px toolbar sizes.
- **Time counts only while the page is in front of you** (tab visible and window focused) or playing sound — a paused video in a background tab doesn't count.
- One minimal "Feed hidden by Memento Mori." notice wherever a feed is hidden.
- Selectors live in one profile file per site and are scoped per page type (`data-mm-page`), so hiding a feed never blanks search results or subscriptions.
- Hiding is pure CSS injected at `document_start` — no flash.
- Passwords are hashed with salted PBKDF2 (210,000 iterations); old SHA-256 hashes upgrade on next unlock.
- Settings rebuilt with a sidebar (General, Blocked hours, Insights, each site, Add a site, About); changes save instantly and apply to open tabs.
- Requires Firefox 128+.

### Fixed
- Settings page failed to load (bad imports, duplicate export, unsupported JSON import assertion).
- Missing toolbar/manifest icons.
- Hard time lock and Shorts block did nothing.
- Settings like session timeout, time-limit values and the master switch were never saved.
- YouTube's search box lost its rounded corners when suggestions were hidden.
- Facebook's News Feed wasn't hidden when it sat outside the main column.

### Removed
- Keyboard shortcuts.
- Bible verses, bundled quotes and reflection prompts (the lock screen shows only your own words, if any).
- Ad-hoc console diagnostic scripts, scroll debugger, and the unused draft storage/orchestrator modules.

## [0.1.0] - 2026-11-28

Not published. The first prototype: a YouTube-only filter, built in a day.

### Added
- **Password-protected settings page** — SHA-256 hashed passwords with session timeout
- **Onboarding flow** — First-time password creation experience
- **Granular UI toggles** — Hide individual YouTube elements (feed, sidebar, shorts, etc.)
- **Block ALL algorithmic content** — No recommendations, no "up next," no suggested videos
- **Shorts handling** — Redirect /shorts/ URLs to /watch/ or block entirely
- **Click interception** — Intercept shorts links on the page
- **Daily time limits** — Configurable daily YouTube time budget
- **Visibility-based tracking** — Time counted only when YouTube tab is visible
- **Soft/hard lock** — Choose between notification or blocking when time is up
- **Browser notifications** — Warnings when time is running low
- **Custom blocked pages** — Styled pages for blocked shorts and time-up states
- **Toolbar popup** — Quick enable/disable from the browser toolbar
- **Manifest V3** — Compatible with Firefox WebExtensions
- **Zero dependencies** — Vanilla HTML, CSS, JavaScript
- **Lucide icons** — FOSS icon system replacing all emojis
- **Extension icon** — a shield with a play button

### Technical
- Set up Git repository with proper attribution
- Created CONTRIBUTING.md and CODE_OF_CONDUCT.md
- Licensed under Mozilla Public License 2.0
- AI-assisted development (Qwen)

[Unreleased]: https://github.com/RileyTheDev/Kairos/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/RileyTheDev/Kairos/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/RileyTheDev/Kairos/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/RileyTheDev/Kairos/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/RileyTheDev/Kairos/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/RileyTheDev/Kairos/releases/tag/v0.5.1
