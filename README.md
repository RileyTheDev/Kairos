# Kairos

[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-blue.svg)](LICENSE)

> *Time is a gift. Steward it well.*
> 
> “Everything is permissible for me,” but not everything is beneficial. “Everything is permissible for me,” but I will not be mastered by anything. — 1 Corinthians 6:12 (BSB)

**Kairos** — which means "time" or "opportunity" in Greek — is a browser extension for Firefox, Chrome and Edge that removes the algorithmic feeds, recommendations, Shorts and Reels from social media, so you only see what you deliberately go looking for — and it helps you keep the time limits you set for yourself.

I built Kairos to help Christians set Christ-honoring boundaries with the technology they use every day. Used rightly, social media can be a great tool that Christians enjoy and use to the glory of God. However, algorithmic feeds, rampant data collection, and an economy built around selling your attention complicate that vision. Kairos exists to give users, families, and churches control over the technology they use—and not the other way around.

<p align="center">
  <img src="docs/screenshots/settings-youtube.png" width="32%" alt="Kairos settings for YouTube: the Default preset and switches for each part of the site">
  <img src="docs/screenshots/time-up.png" width="32%" alt="The time-up screen when a daily limit runs out, with options to go back or borrow 15 minutes">
  <img src="docs/screenshots/insights-month.png" width="32%" alt="Insights month view: a calendar with one square per day, brighter for more time">
</p>

## Features

- **No algorithmic content.** Home feeds, "For you", recommended videos, Shorts, Reels, Explore, trends and "Suggested for you" posts are hidden or blocked. Each rule is scoped to the page it belongs on, so search results, subscriptions and the people you follow stay put.
- **Twelve sites built in:** YouTube, Facebook, Instagram, X (Twitter), Reddit, TikTok, Pinterest, LinkedIn, Threads, Snapchat, Twitch and Bluesky — plus **any other site** you add yourself.
- **Configured by Default:** every site starts on the built-in **Default** preset, Kairos's recommended setup: nearly everything it can hide is hidden, with no time limit. Change any switch on top of it, save your own presets, import and export them.
- **Feed blocks with a way forward:** blocking TikTok's For You, Instagram's Explore or Reddit's r/popular shows a plain page — what is blocked, and a way back to the rest of the site.
- **Shared Instagram Reels open as single posts, and YouTube Shorts can open in the normal player**, so a link a friend sends you doesn't drop you into an endless swipe.
- **Hide anything yourself:** the element picker (toolbar button → *Hide an element on this page*) turns a click into a lasting rule.
- **Daily time limits** counted while a tab is visible and focused or playing unmuted media, with a gentle warning, a soft (dismissible) or hard (blocked) lock, and a countdown until your time returns.
- **Grace periods:** borrow a few minutes; it costs double tomorrow, at most three times a week, and you confirm the cost first.
- **Daily budget:** one allowance shared by several sites, soft or hard, counted once when two of them are open at the same time.
- **Visits per day and a pause before opening:** limit how many times a day you open a site, and wait 5–30 seconds before each visit begins.
- **Blocked hours:** up to ten named weekly schedules in half-hour slots, each for every site or only the ones you choose — e.g. every night from 10:30 PM to 8:00 AM.
- **Show in grayscale:** take the color out of any site.
- **Your own words:** add your own quotes or Bible verses (or import a list). One is shown when your time runs out and, if you choose, on blocked pages, to remind you why you set the limit in the first place.
- **Insights (opt-in):** local week and month views, hourly patterns, a weekly goal and an optional Sunday usage summary.
- **Password-protected settings:** loosening anything needs your password; tightening never does. That pause is the point.
- **Off until you opt in:** after installing, nothing changes until you create a password and turn protection on.
- **Private by design:** no accounts, no servers, no network requests. Nothing you do ever leaves your browser.
- **Total user sovereignty:** everything Kairos does is designed to be tweaked, configured, and modified as easily as possible by the end user. You get control — not us, and not corporations.

## Install

Kairos is on its way to Firefox Add-ons, the Chrome Web Store and Edge Add-ons. Links will be here as soon as the listings are live.

Once installed, the settings page opens: create a password, then follow the short introduction. See the [User Guide](docs/USER_GUIDE.md) for how everything works.

## Run from source

### Firefox

Requires Firefox 128 or newer.

1. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
2. Choose `manifest.json` in this folder.
3. The settings page opens: create a password, then follow the short introduction.

To build an installable package: `npm run build` → `dist/kairos-<version>.xpi` (it must be signed by Mozilla before release Firefox will install it permanently).

### Firefox for Android

The same package runs on Firefox for Android 128+. To try it on a phone, see [docs/ANDROID.md](docs/ANDROID.md) (`web-ext run -t firefox-android`), which also holds the checklist to go through before an Android release.

### Chrome and Edge

Requires Chrome or Edge 120 or newer.

1. `npm run build:chrome` → `dist/chrome/` (and `dist/kairos-chrome-<version>.zip` for the Chrome Web Store or Edge Add-ons).
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, choose **Load unpacked** and pick `dist/chrome`.

## Development

```
npm test           # unit tests (Node 18+)
npm run manifest   # regenerate manifest.json content scripts from the site profiles
npm run build      # package dist/kairos-<version>.xpi
npm run build:chrome  # dist/chrome/ + dist/kairos-chrome-<version>.zip
npm run e2e        # real headless Firefox smoke test (add -- --picker for live YouTube checks)
CHROME=… npm run e2e:chrome   # the Chrome build in headless Chrome for Testing
                              # (npx @puppeteer/browsers install chrome@stable)
```

No dependencies, and no build step for Firefox development: plain HTML, CSS and JavaScript.

```
manifest.json                 # content scripts & host permissions generated by scripts/gen-manifest.js
src/
├── shared/
│   ├── compat.js             # Chrome / Edge: browser = chrome (a no-op in Firefox)
│   ├── core.js               # settings, presets, navigation rules, time & grace, history (used everywhere)
│   ├── changes.js            # settings changes: apply, describe (one entry point for every edit)
│   ├── boot.js               # loads shared scripts + profiles, then the page's ES module
│   ├── theme.css             # design tokens (neutral, one oxblood accent), bundled Inter font
│   └── profiles/*.js         # one file per site: selectors, page types, URL rules, presets
├── background/background.js  # navigation rules, time tracking, history, weekly report, custom sites
├── content/
│   ├── hide.js               # one stylesheet from the enabled switches, scoped by page type
│   ├── text-hide.js          # hides posts by label text ("Suggested for you", "Promoted")
│   ├── tracker.js            # visible-time heartbeats, soft-lock overlay
│   ├── picker.js             # element picker (injected on demand)
│   ├── youtube/youtube.js    # Shorts links, autoplay off
│   ├── facebook/facebook.js  # News Feed fallback, "What's on your mind?" post box
│   ├── twitter/twitter.js    # "Following" instead of "For you"
│   └── bluesky/bluesky.js    # Following feed instead of Discover
├── settings/                 # password-gated settings (ES modules: main, store, dom, lock, general,
│                             #   budget, words, schedule, site-panel, presets-io, custom-sites, tour,
│                             #   insights, insights-panel)
├── popup/                    # toolbar popup
├── pages/blocked.*           # blocked / time's-up page
├── utils/crypto.js           # PBKDF2 password hashing
└── debug/                    # debug report with a live selector check (Settings → About)
scripts/                      # manifest generator, build, element inspector (console tool)
tests/unit/                   # node --test
tests/e2e/                    # headless Firefox and Chrome smoke tests
docs/                         # user guide, architecture notes, screenshots
```

- [Architecture overview](docs/architecture/overview.md) · [Data flow](docs/architecture/data-flow.md) · [Security & privacy](docs/architecture/security.md)
- [Adding a site or fixing selectors](CONTRIBUTING.md#adding-or-fixing-a-site) · [Diagnostic guide](docs/DIAGNOSTIC.md)

Sites change their markup often. If something stops being hidden, the debug report (Settings → About) shows which selectors no longer match; please open an issue or a pull request.

## Roadmap

Kairos 0.5.1 is the first public release; the [changelog](CHANGELOG.md) has the full history. Next: the store listings, and Firefox for Android once the [device checklist](docs/ANDROID.md) passes.

## License

[Mozilla Public License 2.0](LICENSE). See [CONTRIBUTORS.md](CONTRIBUTORS.md).

[Changelog](CHANGELOG.md) · [Privacy policy](docs/PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)
