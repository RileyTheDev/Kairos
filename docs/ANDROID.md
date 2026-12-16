# Firefox for Android — test checklist

Kairos runs in Firefox for Android 142+ from the same package as desktop
(`gecko_android` in the manifest). Android ships as its own release, after
desktop 0.5, once this list has been checked on a real phone.

## What's automated

- `npm test` — the background with no notifications API (as on Android) still
  registers every listener and enforces limits.
- `npm run e2e` — every settings section, the popup (as a full page) and the
  blocked page at 390 px wide, without sideways scrolling.
- `E2E_UA=android npm run e2e -- --live https://m.youtube.com/ …` — desktop
  Firefox with Android's user agent, so sites serve their mobile pages; the
  live report lists which selectors match.

- `npm run e2e:chrome` exercises the schedule grid with emulated touch input at 390 px. It checks that cancellation discards a stroke and dragging across three half-hour cells saves them.

The checklist below covers physical touch input, Firefox for Android APIs and signed-in pages.

## Setup

1. Install **Firefox Nightly** on the phone (or an emulator) and enable
   *Settings → About Firefox Nightly →* tap the logo 5× → *Remote debugging via USB*.
2. On the computer, with `adb` and the phone connected:
   ```
   adb devices                                   # note the device id
   npm test                                      # copies packages/ into apps/extension
   cd apps/extension
   npx web-ext run -t firefox-android --adb-device <id> --firefox-apk org.mozilla.fenix
   ```
3. Debug from desktop Firefox at `about:debugging` → the phone → Kairos → *Inspect*.

## Checklist

Mark each item, with the Firefox version and phone, before a release.

### Install and setup
- [ ] Settings open on install; the password and the introduction work.
- [ ] The top bar shows the sections and sites in one strip that scrolls sideways; the selected one scrolls into view.
- [ ] Unlock with the password and edit a setting immediately. Close the unlocked settings tab, reopen settings and verify that the password is required.
- [ ] Leave settings idle for the default five minutes and verify that they lock.

### APIs (each degrades quietly if missing)
- [ ] `storage.session`: a pause before opening counts once per visit, not on every page.
- [ ] `notifications`: if supported, the low-time warning arrives; if not, the in-page toast still shows.
- [ ] `permissions.request` from the popup's **Manage this site**: the prompt appears, the site is added and its rules apply after reload.
- [ ] `scripting.registerContentScripts`: an added site's time limit and hiding work.
- [ ] **Hide an element** from the popup injects the picker (`scripting.executeScript`).
- [ ] `tabs.update`/`loadReplace`: a blocked page replaces the page; **Go back** leaves the blocked site.

### Popup
- [ ] Opens as a full page, the width of the screen; buttons are easy to tap.
- [ ] Current site, today's time, and budget show.

### Settings on a phone
- [ ] Blocked hours: the grid scrolls sideways by dragging the hours row or the day names; dragging on the cells paints.
- [ ] Insights: Week / Month, the calendar and When the time goes fit; tapping a square shows its tooltip.
- [ ] Dialogs (introduction, password, rename) fit the screen with the keyboard open.

### Element picker
- [ ] Tap chooses an element (no hover needed); the keyboard doesn't open by itself.
- [ ] **Larger / Smaller** widen and narrow the choice; Smaller goes back the way Larger came.
- [ ] Hide it saves the rule; the element stays hidden after reload.

### Time tracking
- [ ] Time counts while the page is in front.
- [ ] Switching to another app or turning the screen off stops the count.
- [ ] Two tabs of the same site don't count twice.

### Mobile sites (signed in)

Run the debug report (*Settings → About → Open the debug report*) on each page and note selectors that match nothing.

- [ ] **YouTube** (`m.youtube.com`): home feed, Shorts in the bottom bar, Shorts shelves in search, suggested videos and comments under the player, "Open App". Checked signed out on 2026-12-03; still to check signed in: topic chips (`ytm-chip-cloud-renderer`), merch shelves, community posts in feeds.
- [ ] **YouTube Shorts**: `/shorts/…` opens in the normal player (or is blocked), including from the bottom bar.
- [ ] **Facebook** (`m.facebook.com` and `www.facebook.com` on a phone).
- [ ] **Instagram**: Reels and Explore links.
- [ ] **Reddit**: the mobile layout of home and r/popular.
- [ ] **X**: For you.
- [ ] **TikTok, Pinterest, LinkedIn, Threads, Snapchat, Twitch, Bluesky**: blocking and time limits.

### December 4, 2026 verification

Desktop Firefox 160.0 with the Android user agent passed 59 automated checks against the packaged XPI. On signed-out mobile YouTube search, the selector report found the Shorts navigation item, a Shorts shelf, 31 Shorts result containers and the search control. This run used desktop browser APIs. The real-device checklist above remains open.
