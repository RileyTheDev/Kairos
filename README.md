# Kairos

[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-blue.svg)](LICENSE)

> *Time is a gift. Steward it well.*
> 
> Pay careful attention, then, to how you walk, not as unwise but as wise, redeeming the time, because the days are evil. — Ephesians 5:15–16 (BSB)

**Kairos** is a free browser extension for Firefox, Chrome and Edge. It removes algorithmic feeds, recommendations, Shorts and Reels from social media, so you only see what you go looking for, and it helps you keep the time limits you set for yourself.

**Website:** [kairosblocker.com](https://kairosblocker.com/)

### Why I built Kairos

*Kairos* is the Greek word for time (or opportunity). It's the word Paul uses in Ephesians 5:16, quoted above, to exhort the church in Ephesus to steward the time God had given them wisely.

I built Kairos to help Christians set Christ-honoring boundaries with the technology they use every day. Used rightly, social media can be a great tool that we enjoy and use to the glory of God. But algorithmic feeds, rampant data collection and an economy built around selling your attention complicate that vision.

Kairos exists to give users, families, and churches control over the technology they use, and not the other way around. It's free, it's open source, and every control is yours to change.

— Riley Eldridge, creator of Kairos

<p align="center">
  <img src="docs/screenshots/settings-youtube.png" width="32%" alt="Kairos settings for YouTube: the Default preset and switches for each part of the site">
  <img src="docs/screenshots/time-up.png" width="32%" alt="The time-up screen when a daily limit runs out, with options to go back or borrow 15 minutes">
  <img src="docs/screenshots/insights-month.png" width="32%" alt="Insights month view: a calendar with one square per day, brighter for more time">
</p>

## Features

- **No algorithmic content.** Home feeds, "For you", recommended videos, Shorts, Reels, Explore, trends and "Suggested for you" posts are hidden or blocked. Each is hidden only on the page where it appears, so search results, subscriptions and the people you follow stay.
- **Twelve sites built in:** YouTube, Facebook, Instagram, X (Twitter), Reddit, TikTok, Pinterest, LinkedIn, Threads, Snapchat, Twitch and Bluesky — plus **any other site** you add yourself.
- **Ready out of the box:** every site starts on the built-in **Default** preset, Kairos's recommended setup, with no time limit. Change any switch, save your own presets, and import or export them.
- **Blocked feeds point the way back:** when TikTok's For You, Instagram's Explore or Reddit's r/popular is blocked, you see a plain page that says what is blocked, with a link back to the rest of the site.
- **Shared Instagram Reels open as single posts, and YouTube Shorts can open in the normal player**, so a link a friend sends you doesn't drop you into an endless swipe.
- **Hide anything yourself:** click the toolbar button → *Hide an element on this page*, then click what you want gone. It stays hidden.
- **Daily time limits:** time counts only while the tab is in front of you or playing sound. You get a warning before time runs out, then a soft lock (which you can dismiss) or a hard lock (the site is blocked), with a countdown until your time returns.
- **Grace periods:** borrow a few minutes when your time runs out. They cost double from tomorrow's time, you confirm that first, and you can borrow at most three times a week.
- **Daily budget:** one allowance shared by several sites, soft or hard. Time on two of them at once counts only once.
- **Visits per day and a pause before opening:** limit how many times a day you open a site, and wait 5 to 30 seconds before each visit begins.
- **Block Explicit Content:** on by default, a built-in list of about 238,000 pornographic websites is blocked everywhere, not only on the sites Kairos manages, and Google, Bing and DuckDuckGo use safe search. Block channels, accounts and subreddits you don't want to see, hide posts containing words you choose, and add sites of your own.
- **Blocked hours:** up to ten named weekly schedules in half-hour steps, each covering every site or only the ones you choose, such as every night from 10:30 PM to 8:00 AM.
- **Show in grayscale:** take the color out of any site.
- **Your own words:** add quotes or Bible verses, or import a list. One is shown when your time runs out and, if you choose, on blocked pages, to remind you why you set the limit.
- **Insights (opt-in):** week and month views, hourly patterns, a weekly goal and an optional Sunday summary, all kept in your browser.
- **Password-protected settings:** loosening anything needs your password; tightening never does. That moment of pause is the point.
- **Off until you turn it on:** after installing, nothing changes until you create a password and turn protection on.
- **Commitments:** keep your settings until a date, so nothing can be loosened even with the password; lower a time limit a little every week; have a site ask what you're there to do; on YouTube, allow only the channels you choose.
- **Wait before settings open:** an optional wait of up to an hour after the password, so loosening a setting is a decision, not an impulse. Forgetting the password means a recovery code, if you made one, or a reset after 24 hours, not an instant wipe.
- **For families and churches:** the [lock-in guide](docs/LOCK_IN.md) shows how to install Kairos so it can't be removed, and the [router and TV guide](docs/ROUTER_AND_TV.md) covers a family DNS filter for every device at home. Both are also on the website's [families page](https://kairosblocker.com/families.html).
- **Private by design:** no accounts, no servers, no analytics. Nothing you do ever leaves your browser. The only network request is an optional weekly download of the public blocklists.
- **You stay in control:** every switch can be changed, every preset exported, and the code is open source. You decide how Kairos works for you, not us and not the platforms.

## Install

- **Chrome:** [Chrome Web Store](https://chromewebstore.google.com/detail/jfgfnaajlfliffbgoonabobnpghkkknp)
- **Edge:** [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/kairos/gnejdmmphcmlonfchikkonagphnfhakl)
- **Firefox:** awaiting review on Firefox Add-ons; the link will be here once the listing is live.

Once installed, the settings page opens: create a password, then follow the short introduction. See the [User Guide](docs/USER_GUIDE.md) for how everything works.

## Run from source

### Firefox

Requires Firefox 140 or newer.

1. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
2. Choose `manifest.json` in this folder.
3. The settings page opens: create a password, then follow the short introduction.

A temporary add-on is removed when Firefox closes. To build a package, run `npm run build` → `dist/kairos-<version>.xpi`; release Firefox installs it permanently only after Mozilla signs it.

### Firefox for Android

The same package runs on Firefox for Android 142+, but Android support is still being tested. To try it on a phone, see [docs/ANDROID.md](docs/ANDROID.md).

### Chrome and Edge

Requires Chrome or Edge 120 or newer.

1. `npm run build:chrome` → `dist/chrome/` (and `dist/kairos-chrome-<version>.zip` for the Chrome Web Store or Edge Add-ons).
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, choose **Load unpacked** and pick `dist/chrome`.

## Development

```
npm run dev        # run in a temporary Firefox profile (web-ext)
npm run lint       # web-ext lint
npm test           # unit tests (Node 18+)
npm run manifest   # regenerate manifest.json content scripts from the site profiles
npm run build      # package dist/kairos-<version>.xpi
npm run build:chrome  # dist/chrome/ + dist/kairos-chrome-<version>.zip
npm run e2e        # real headless Firefox smoke test (add -- --picker for live YouTube checks)
CHROME=… npm run e2e:chrome   # the Chrome build in headless Chrome for Testing
                              # (npx @puppeteer/browsers install chrome@stable)
```

No npm dependencies and no build step for Firefox development: plain HTML, CSS and JavaScript. `web-ext` runs through `npx`.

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
│   ├── facebook/facebook.js  # home feed fallback, "What's on your mind?" post box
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

Kairos 0.5.1 was the first public release, and the current version is 0.6.0, which adds Content filtering, a wait before settings open, recovery codes and commitments; the [changelog](CHANGELOG.md) has the full history.

- **Now:** the Firefox Add-ons listing, awaiting Mozilla's review.
- **Next:** Firefox for Android, once it has been tested on a real Android phone.
- **Planned:** a setup helper for families: a small app for Windows, macOS and Linux that locks Kairos in (and undoes it) in a few clicks.
- **When funded:** Safari on Mac, iPhone and iPad, which needs the Apple Developer Program and a Mac to build on.
- **Being considered:** an optional, open source and self-hostable sync service, so a family or church group can share one set of settings.

The [roadmap page](https://kairosblocker.com/roadmap.html) has the details and what support pays for.

## Made with AI

Kairos is built with help from AI assistants, and a person makes every final decision and reviews the code. The extension itself has no AI in it and sends nothing to AI services.

## License

[Mozilla Public License 2.0](LICENSE). See [CONTRIBUTORS.md](CONTRIBUTORS.md).

Scripture quotations are from the [Berean Standard Bible](https://berean.bible/) (BSB), dedicated to the public domain.

Questions or ideas: [kairos@rileyeldridge.com](mailto:kairos@rileyeldridge.com).

[Website](https://kairosblocker.com/) · [Changelog](CHANGELOG.md) · [Privacy policy](docs/PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)
