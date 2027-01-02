# Kairos

[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-blue.svg)](LICENSE)

### Time is a gift. Steward it well.

Kairos is a free browser extension that seeks to help Christians set Christ-honoring boundaries with the technology they use by removing algorithmic feeds, blocking explicit content, setting time limits, and preventing endless scrolling sessions before they start.

Free and open source. For [Chrome](https://chromewebstore.google.com/detail/jfgfnaajlfliffbgoonabobnpghkkknp), [Edge](https://microsoftedge.microsoft.com/addons/detail/kairos/gnejdmmphcmlonfchikkonagphnfhakl) and [Firefox](https://addons.mozilla.org/firefox/addon/kairos-blocker/).

**Website:** [kairosblocker.com](https://kairosblocker.com/)

<p align="center">
  <img src="docs/screenshots/settings-youtube.png" width="32%" alt="Kairos settings for YouTube: the Default preset and switches for each part of the site">
  <img src="docs/screenshots/time-up.png" width="32%" alt="The time-up screen when a daily limit runs out, with options to go back or borrow 15 minutes">
  <img src="docs/screenshots/insights-month.png" width="32%" alt="Insights month view: a calendar with one square per day, brighter for more time">
</p>

## Why I built Kairos

> “Pay careful attention, then, to how you walk, not as unwise but as wise, redeeming the time, because the days are evil.”
> — Ephesians 5:15–16 (BSB)

In Koine Greek (The Language of the New Testament), *Kairos* means "time" or "opportunity." In Ephesians 5:16, Paul uses this word to exhort Christians to pay careful attention to how they walk, stewarding the time and opportunities the Lord has given them wisely and redeeming it for His glory. Kairos exists to help Christians fulfill this vision in the digital age.

Used rightly, the internet and social media can be great tools that Christians use and enjoy to the glory of God. However, algorithmic feeds, rampant data collection, and an economy built around selling your attention complicate this vision.

In light of this, I built Kairos to help Christians set Christ-honoring boundaries with the technology they use every day. Through Kairos, I hope to give users, families, and churches control over the technologies they use, and not the other way around. Kairos is free, open source, and every setting is yours to change.

— Riley Eldridge, creator of Kairos

## The feed goes. What you came for stays.

Kairos can hide what's built to keep you scrolling, and you choose what goes. Search, subscriptions and the people you follow are left alone.

- **Feeds:** home feeds, Explore pages, trending lists and suggested posts, on all twelve sites: YouTube, Facebook, Instagram, X (Twitter), Reddit, TikTok, Pinterest, LinkedIn, Threads, Snapchat, Twitch and Bluesky.
- **Short videos:** Shorts, Reels, Spotlight and TikTok's For You. A video someone sends you still opens.
- **Anything else:** click the toolbar button, choose *Hide an element on this page*, and click what you want gone. Kairos can manage any other site you add, too.

None of it has to go. Every site starts on the recommended Default preset, and each part of the page has its own switch, the feed included. The [user guide](docs/USER_GUIDE.md) lists what each site can hide.

## Set your own time limits.

Time counts only while you're using a site. When it runs out, Kairos shows a notice or closes the site. You choose which.

- **Daily limits:** per site, or one budget shared by several. Kairos can lower them a little each week.
- **Borrowing costs double:** extra minutes come out of tomorrow at twice the price, at most three times a week.
- **Blocked hours and pauses:** close sites at night or on Sundays, or wait a few seconds before each visit.

## Changing a setting takes your password.

Stricter steps skip it. From the toolbar button you can turn protection on, block the site you're on, hide part of a page or start managing a new site.

- **A wait first:** make yourself wait up to an hour before settings open.
- **A date to keep:** lock your settings until a date you choose. Even the password can't loosen them sooner.
- **No quick way around:** a forgotten password needs your recovery code, or a reset that waits 24 hours.

Protecting someone in your care? Settings → General → Security → **Lock Kairos in** makes a file that installs Kairos so it can't be removed, and [Kairos Locker](https://kairosblocker.com/families), a free app for Windows and Linux, does it in a few clicks. The [lock-in guide](docs/LOCK_IN.md) explains each step, and the [router and TV guide](docs/ROUTER_AND_TV.md) covers a family DNS filter for every device at home. Both guides are also [on the website](https://kairosblocker.com/lock-in).

## Explicit content, blocked everywhere.

On by default, and not only on the sites Kairos manages. A built-in list of about 238,000 pornographic websites is checked on your computer, without looking anything up online.

- **Safe search:** Google, Bing and DuckDuckGo use strict safe search. YouTube Restricted Mode is one switch away.
- **Blocked accounts and words:** block channels, people, pages and subreddits, and hide posts that contain words you choose.
- **Approved YouTube channels:** list the channels you trust, and nothing else on YouTube can be watched.

## Nothing you do leaves your browser.

Kairos has nothing to sell you and nobody to report to. Your settings, your time and your history stay on your computer.

- **No accounts:** there's nothing to sign up for. Your password is hashed and stored only in your browser.
- **No servers:** the only network request is an optional weekly download of the public blocklists, and it sends nothing about you.
- **No analytics:** Insights are opt-in and kept in your browser for 180 days. Export or delete them at any time.

Read the [privacy policy](docs/PRIVACY.md).

## Install

- **Chrome:** [Chrome Web Store](https://chromewebstore.google.com/detail/jfgfnaajlfliffbgoonabobnpghkkknp)
- **Edge:** [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/kairos/gnejdmmphcmlonfchikkonagphnfhakl)
- **Firefox:** [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/kairos-blocker/)

Kairos changes nothing until you turn it on. Once installed, the settings page opens: create a password, then follow the short introduction. See the [User Guide](docs/USER_GUIDE.md) for how everything works.

## Run from source

### Firefox

Requires Firefox 140 or newer.

1. Run `npm test` once (Node 18+). It copies the shared code, icons and blocklist from `packages/` into `apps/extension/`.
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
3. Choose `apps/extension/manifest.json`.
4. The settings page opens: create a password, then follow the short introduction.

A temporary add-on is removed when Firefox closes. To build a package, run `npm run build` → `apps/extension/dist/kairos-<version>.xpi`; release Firefox installs it permanently only after Mozilla signs it.

### Firefox for Android

The same package runs on Firefox for Android 142+, but Android support is still being tested. To try it on a phone, see [docs/ANDROID.md](docs/ANDROID.md).

### Chrome and Edge

Requires Chrome or Edge 120 or newer.

1. `npm run build:chrome` → `apps/extension/dist/chrome/` (and `apps/extension/dist/kairos-chrome-<version>.zip` for the Chrome Web Store or Edge Add-ons).
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, choose **Load unpacked** and pick `apps/extension/dist/chrome`.

## Development

```
npm run dev        # run in a temporary Firefox profile (web-ext), re-copying packages/ on change
npm run lint       # web-ext lint
npm test           # unit tests (Node 18+)
npm run lockin:docs  # regenerate the examples in docs/LOCK_IN.md from packages/lockin
npm run manifest   # regenerate manifest.json content scripts from the site profiles
npm run build      # package apps/extension/dist/kairos-<version>.xpi
npm run build:chrome  # apps/extension/dist/chrome/ + kairos-chrome-<version>.zip
npm run e2e        # real headless Firefox smoke test (add -- --picker for live YouTube checks)
CHROME=… npm run e2e:chrome   # the Chrome build in headless Chrome for Testing
                              # (npx @puppeteer/browsers install chrome@stable)
```

Run these from the repository root (npm workspaces pass them to `apps/extension`). No npm dependencies and no build step for Firefox development: plain HTML, CSS and JavaScript. `web-ext` runs through `npx`.

The repository holds one folder per product in `apps/` and the code they share in `packages/`. The extension loads the shared files from its own folder, so `npm test`, `dev`, `build`, `lint` and `e2e` first copy them in (`apps/extension/scripts/sync-packages.js`). Those copies are git-ignored: edit the originals in `packages/`.

```
apps/
├── desktop/                    # Kairos Locker: locks Kairos into the browsers by policy (Windows, Linux; Tauri + Rust)
└── extension/                  # the browser extension (Firefox, Chrome, Edge)
    ├── manifest.json           # content scripts & host permissions generated by scripts/gen-manifest.js
    ├── src/
    │   ├── shared/
    │   │   ├── compat.js       # Chrome / Edge: browser = chrome (a no-op in Firefox)
    │   │   ├── boot.js         # loads shared scripts + profiles, then the page's ES module
    │   │   └── theme.css       # copied from packages/brand (design tokens)
    │   ├── background/background.js  # navigation rules, time tracking, history, weekly report, custom sites
    │   ├── content/
    │   │   ├── hide.js         # one stylesheet from the enabled switches, scoped by page type
    │   │   ├── text-hide.js    # hides posts by label text ("Suggested for you", "Promoted")
    │   │   ├── tracker.js      # visible-time heartbeats, soft-lock overlay
    │   │   ├── picker.js       # element picker (injected on demand)
    │   │   └── <site>/<site>.js  # site scripts: YouTube, Facebook, X, Bluesky
    │   ├── settings/           # password-gated settings (ES modules: main, store, dom, lock, general,
    │   │                       #   budget, words, schedule, site-panel, presets-io, custom-sites, tour,
    │   │                       #   insights, insights-panel)
    │   ├── popup/              # toolbar popup
    │   ├── pages/blocked.*     # blocked / time's-up page
    │   ├── utils/crypto.js     # PBKDF2 password hashing
    │   └── debug/              # debug report with a live selector check (Settings → About)
    ├── scripts/                # sync-packages, dev, manifest generator, build, element inspector
    └── tests/                  # unit/ (node --test), e2e/ (headless Firefox and Chrome)
packages/
├── core/                       # shared by every app; no browser APIs
│   ├── core.js                 # settings, presets, navigation rules, time & grace, history
│   ├── changes.js              # settings changes: apply, describe (one entry point for every edit)
│   └── profiles/*.js           # one file per site: selectors, page types, URL rules, presets
├── blocklist/                  # the bundled explicit-content list and build.js (npm run blocklist)
├── lockin/                     # lock-in policies and the files made from them (Settings → Lock Kairos in, docs/LOCK_IN.md, Kairos Locker)
└── brand/                      # icons, the Inter font and theme.css (design tokens: neutral, one oxblood accent)
docs/                           # user guide, architecture notes, screenshots, store images
```

- [Architecture overview](docs/architecture/overview.md) · [Data flow](docs/architecture/data-flow.md) · [Security & privacy](docs/architecture/security.md) · [Kairos Locker](docs/architecture/desktop.md)
- [Adding a site or fixing selectors](CONTRIBUTING.md#adding-or-fixing-a-site) · [Diagnostic guide](docs/DIAGNOSTIC.md)

Sites change their markup often. If something stops being hidden, the debug report (Settings → About) shows which selectors no longer match; please open an issue or a pull request.

## Roadmap

The current version is 0.7.0, which adds **Lock Kairos in**, your total time in the browser, and time on other websites if you turn it on. 0.6.0 added Content filtering, a wait before settings open, recovery codes and commitments; the [changelog](CHANGELOG.md) has the full history.

- **Just released:** [Kairos Locker](https://kairosblocker.com/families), a small app for families on Windows and Linux that locks Kairos into Chrome, Edge, Brave and Firefox in a few clicks, and undoes it too. On a Mac, Kairos's settings make a profile that does the same.
- **Next:** Kairos 1.0, the first stable release, after testing every site Kairos manages in Chrome, Edge and Firefox.
- **Planned:** Firefox for Android, once it has been tested on a real Android phone, and a Kairos app for Android.
- **When funded:** Safari on Mac, iPhone and iPad, and a Kairos app for iPhone, which need the Apple Developer Program and a Mac to build on.
- **Being considered:** groups for families and churches: an optional, open source and self-hostable sync service, so a household or church group can share one set of settings.

The [roadmap page](https://kairosblocker.com/roadmap) has the details and what support pays for. To help with what Kairos costs to build, see [GitHub Sponsors](https://github.com/sponsors/RileyTheDev).

## Made with AI

Kairos is built with help from AI assistants, and a person makes every final decision and reviews the code. The extension itself has no AI in it and sends nothing to AI services. Read [Why Use AI?](https://kairosblocker.com/ai)

## License

[Mozilla Public License 2.0](LICENSE). See [CONTRIBUTORS.md](CONTRIBUTORS.md).

Scripture quotations are from the [Berean Standard Bible](https://berean.bible/) (BSB), dedicated to the public domain.

Questions or ideas: [kairos@rileyeldridge.com](mailto:kairos@rileyeldridge.com).

[Website](https://kairosblocker.com/) · [Changelog](CHANGELOG.md) · [Privacy policy](docs/PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)
