# Kairos — User Guide

## Getting started

1. After installing, the settings page opens. **Create a password.** It's needed whenever you *loosen* anything: turn protection off, switch something back on, raise a time limit, remove blocked hours. Tightening never needs it.
2. A short introduction explains the Default preset and asks whether to keep a **private usage history** (for Insights).
3. Make sure **Protection** is on (General → Protection). Until then, Kairos changes nothing.

### If you forget the password

**Can't get in?** on the lock screen offers two ways:

- **Recovery code**, if you made one (General → Security → **Create a recovery code**): it sets a new password, once. Kairos shows the code once, to copy, download or print; it keeps only a scrambled form of it. Keep it somewhere you won't see every day, or give it to someone you trust. **Make a new code** replaces the old one.
- **Reset Kairos**, after a **24-hour wait** (or the wait before settings open, if that's longer). Until then everything stays on, and the lock screen, settings and the toolbar button say a reset is waiting; anyone can cancel it. When the wait is over, a notification says so, and the lock screen offers **Erase everything now**.

If this computer's administrator set the password with Kairos Locker, neither of these is offered: ask them to change it there. They may also keep a copy of your settings, used if Kairos's data is erased, and may have chosen that Kairos can't be made looser than that copy.

### Wait before settings open

General → Security → **Wait before settings open** (no wait, or 1 minute to 1 hour) makes you wait after entering the password, with the settings page open and one of your own words, if you have any. Closing the page starts the wait over, and changing the computer's clock doesn't shorten it. Turning the wait off needs the wait too. Adding restrictions from the toolbar button never waits.

### Keep my settings until a date

General → Security → **Keep my settings until** commits you to your settings until the end of a day you pick, up to a year ahead. Until then, nothing can be loosened, **even with the password**: protection can't be turned off, no switch turned off, no limit raised, no blocked word, account or site removed, and today's time can't be reset. Stricter changes still work, and a later date extends the commitment. If you forget the password meanwhile, the recovery code and the 24-hour reset still work.

### Making Kairos harder to remove

The password can't stop anyone from removing the extension. General → Security → **Lock Kairos in** makes a file for your computer (a `.reg` file for Windows, a configuration profile for macOS, a script for Linux) that installs Kairos through the browsers' policies, so it can't be removed or turned off, and can turn off private windows, guest windows and developer tools. Using it needs the computer's administrator password, so keep that password with someone other than the person Kairos is for. The file is made on your computer and sent nowhere. When an administrator has locked Kairos in, the same place says so. The [lock-in guide](LOCK_IN.md) explains each step and how to undo it. If a browser shows a message from Kairos and closes, Kairos Locker's guard found it running without Kairos: open the browser the usual way, and if it keeps happening, ask the person who manages the computer. For phones, TVs and other devices at home, see [Beyond the browser: your router and TV](ROUTER_AND_TV.md).

Closing an unlocked settings tab locks settings across all tabs. You can switch between open tabs while unlocked. Settings also lock after five minutes of inactivity by default.

Unlocked settings take effect immediately. Upgrading cancels previously queued edits, including resets. Re-enter any edit you still want.

## Presets

Every site starts on the built-in **Default** preset, Kairos's recommended setup for that site, with no time limit.

On a site's page you can flip any switch, add a time limit, and then:

- **Save as new preset** to keep that setup (and pick it again later),
- **Discard changes** to go back to the preset,
- **Export / Import** presets as files.

Changes are kept "on top" of the preset and shown as *modified*. **Reset every site to Default** (General) puts every site back.

Switched on always means *hidden* (or *enforced*).

## What gets hidden or blocked

Hiding happens with CSS before the page draws; a small "Feed hidden by Kairos." line marks where a feed was. Some pages are **blocked** instead and show a plain page: the site, what is blocked, and a button back to the site — or, when the whole site is blocked, **Go back**, which goes back past every page of that site in one click (or opens a new tab if there's nothing to go back to).

- **YouTube** — home feed, recommendations, end screens, Shorts (blocked, or opened in the normal player), autoplay, comments, search suggestions.
- **Facebook** — home feed, Reels, Stories, Video feed, "Suggested for you", "People you may know", sponsored posts, the Marketplace feed and link, right column.
- **Instagram** — feed, Stories, Reels feed (shared Reels open as a normal post), Explore, suggested posts and accounts.
- **X (Twitter)** — switches the home timeline to *Following*; hides trends, "Who to follow", promoted posts, Grok, Premium; Explore blocked; like/view counts.
- **Reddit** — the home feed with its For You / Following tabs, r/popular, r/all and News (blocked), promoted posts, NSFW, recommended posts, trending searches.
- **TikTok** — For You (blocked; single videos people send still open), Explore and LIVE, related videos, next-video arrows, Shop.
- **Pinterest** — home feed, "More to explore", Explore/Today, promoted pins, shopping.
- **LinkedIn** — feed, promoted and suggested posts, News, "People you may know", Premium upsells.
- **Threads** — feed, suggestions, activity.
- **Snapchat** — Spotlight and Discover. A single Spotlight video still opens, without "Up next" or the arrows to the next one.
- **Twitch** — the autoplaying front-page stream, front-page recommendations, recommended channels (followed channels stay), Browse, chat.
- **Bluesky** — the home feed (Following included), Discover and other algorithmic feeds (the Following feed is selected if you keep it), the "Trending" box, the feed directory, like/repost counts.

Every site also has **Block this site completely**.

## Content filtering

Settings → **Content filtering** (under General) applies to **every website** while protection is on, not only the sites Kairos manages.

- **Block Explicit Content** (on by default) blocks pornographic websites, and their images and videos on other sites, using a list of about 238,000 sites built into Kairos from two public lists (ShadowWhisperer's Adult list and Sinfonietta's pornography list). A blocked site shows "This site is blocked", without its address. The toolbar button offers **Turn it on** whenever it's off.
- **Keep the list up to date** (off by default) downloads the newest versions of those lists once a week. Otherwise the list is updated with each Kairos release.
- **Private windows** aren't filtered unless Kairos is allowed to run in them; the page says how when it isn't.
- **Safe search** turns on Google SafeSearch, Bing's and DuckDuckGo's strict safe search (on by default) and YouTube Restricted Mode (off by default: YouTube also hides all comments in it).
- **Blocked accounts:** pick a site and add a channel, person, page or community — `@name`, `r/name`, or just paste its address. Its pages are blocked ("This account is blocked on YouTube"), and its posts and videos are hidden in feeds and search where Kairos can recognise them. A YouTube video or Instagram post from a blocked account is blocked too.
- **YouTube: only these channels:** only the channels you list can be watched. Other channels' pages and videos are blocked, and their videos are hidden on the home page, in search and beside videos. Add a channel's `@name`, or paste its address. A video whose channel Kairos can't find is blocked too, so a channel added by its `/channel/…` address may need its `@name` instead.
- **Blocked words:** posts and videos on managed sites that contain one of these words or phrases are hidden. Whole words only; capitals don't matter.
- **Your own blocked sites:** any website; its subdomains too. The toolbar button's **Block this site** adds the site you're on, and closes tabs already open on it. **Always allow** is for a site Block Explicit Content blocks by mistake.

Turning any of this off or removing an entry needs the password, like every other setting; turning it on from the toolbar never does.

## Blocked hours

Settings → **Blocked hours** blocks managed sites at set times of the week — for example every night from 10:30 PM to 8:00 AM.

- **Schedules:** there can be up to 10, each with its own name, switch, hours and sites — say *Nights* for every site and *Work* for just Reddit and YouTube on weekdays. They're the chips at the top: click one to edit it, **+ New schedule** to add one; **Rename** and **Delete schedule** sit under its name. A site is blocked whenever any schedule that covers it is.
- **The grid** has one row per day and one column per half hour. Drag across it to mark or clear time; click a day name to toggle the whole day, or an hour to toggle it on every day. With the keyboard: arrow keys move, Space toggles.
- **Set a range** picks days and a from/to time. An end earlier than the start runs overnight into the next day; the same start and end is the whole day.
- **Quick fill** adds every night, school nights (Sunday–Thursday nights), the weekday work day, or Sundays all day to what's already marked; **Clear all** starts over.
- **Sites**: a schedule covers *every managed site, except some* (switch a site off to leave it out) or *only the sites I choose* (switch the ones it should block on).

During blocked hours a managed site shows "*Site* is blocked until *time*" (the time every schedule covering it has ended), with no time limit or grace to work around it. Open tabs are closed off within a minute of the block starting, and the blocked page offers a way back once it ends.

## Hiding something yourself

1. Click the **Kairos** button in the toolbar → **Hide an element on this page**.
2. Hover until the thing is outlined, and click it (on a phone, tap it).
3. **Larger / Smaller** (or **↑ / ↓**) choose a larger or smaller area. The panel shows how many elements on the page match.
4. Give it a name and press **Hide it**.

Rules appear under **Your rules** on the site's settings page, where they can be switched off or removed. A CSS selector can also be typed there directly.

## Adding any website

On any site, click the toolbar button → **Manage this site** and allow access when your browser asks. Or go to Settings → **+ Add a site**. A custom site can be blocked completely, get its own hide rules, and get a time limit. Removing it (at the bottom of its settings page) deletes its rules and gives up Kairos's access to the site.

## Time limits

Time limits are off in Default; turn one on from a site's page.

- Time counts only while the page is in front of you — the tab is visible and the Firefox window has focus — or while it is playing sound. A paused video in a background tab doesn't count, and two tabs of the same site counting at once count the time once.
- The day resets at midnight, or 24 hours after first use (your choice).
- A few minutes before the end, a notification.
- **Soft lock:** a notice covers the page; "Continue anyway" allows 5 more minutes at a time.
- **Hard lock:** the site is replaced by a page showing when time comes back.
- **When a time limit runs out** (General) sets soft or hard for every site at once; a site's own choice still wins.

### Lowering a limit gradually

With a time limit on, **Lower it each week** (by 5, 10 or 15 minutes) brings the limit down every 7 days until it reaches the goal you set (**Until it reaches**). The site's page says today's limit and when the next step comes. Changing the amount, the step or the goal starts again from today; turning it off keeps today's limit.

### Borrowing time

From the lock screen you can **borrow** a few minutes. You confirm the cost first: borrowed minutes cost **double** from tomorrow's allowance, at most **three times a week**. It can be switched off per site.

### Daily budget

General → **Daily budget** is one amount of time a day shared by several sites — say two hours across every managed site. It works alongside each site's own limit: whichever runs out first applies.

- Time on two of its sites at once (music on YouTube while reading Reddit) counts **once**.
- Choose **soft** or **hard**, and which sites count: every managed site except some, or only the ones you choose.
- When it runs out: "Today's time is up", on every site it covers. Borrowing works the same as for one site.
- The popup shows how much is left.

## Opening a site

A site's page has **Opening the site** settings. A *visit* starts when you open the site after 10 minutes away from it; moving around the site, other tabs of it and reloading don't start a new one.

- **Pause before opening** (off, 5, 10, 20 or 30 seconds): each new visit first shows "Opening *site*" with a countdown, then **Continue** — or **Go back**. Reloading the pause page doesn't skip the wait.
- **Ask what I'm here to do:** each new visit first asks "What are you here to do?"; **Continue** waits for an answer. The answer stays in a small note in a corner of the site until the visit ends (× hides it), and isn't kept after.
- **Visits per day** (no limit, or 1–20): after that many visits the site is blocked until the day resets, with "all *n* visits used" and when it comes back.

## Grayscale

Every site has **Show in grayscale** under *Whole site*: the site keeps working, without its color. Off in Default.

## Your own words

General → **Your own words** is an optional list of short texts — a note, a reason, a quote — each with an optional attribution. Add, edit and delete them there. Nothing is shown while the list is empty.

- One is picked at random each time, not the same one twice in a row.
- **Show them:** when a time limit runs out (on by default), and on blocked pages (off by default). A site's page can switch them off for that site ("Show your own words", under its time limit).
- **Import / Export:** a text file with one entry per line, written `text — attribution` (an em or en dash with a space on each side; plain hyphens stay part of the text), or a JSON file with a `words` list. Importing adds to the list and skips texts already there. At most 200 entries of 400 characters.

## Insights (optional)

Turn on **Keep usage history** (General → Insights, or during the introduction) and the **Insights** page shows:

- time this week, compared with the same days last week,
- progress toward a **weekly goal**, if one is set,
- the last 7 days by site (with a table view),
- **Time in the browser**: all your browsing, on any website, this week and each of the last 7 days. It counts while a browser window is in use, and stops when you switch to another program, lock the computer or leave it for 5 minutes (unless a video or music is playing in the open tab),
- how often time was borrowed and how often a block applied,
- **Month** (switch at the top): a calendar of the month, one square per day — brighter is more time — with the month's total compared with the same days of the month before, and where the time went; ‹ › go back up to 180 days,
- **When the time goes**: the average minutes per hour of each weekday over the last 4 weeks, laid out like the Blocked hours grid, with a button to open Blocked hours. Time by hour is recorded from 0.3 on.

**Time on other websites** (General → Insights, off by default) also records minutes on websites Kairos doesn't manage: **Every website**, or **Only websites I choose**. They then appear in "Where the time went". Kairos keeps the website's name, like `example.org`, never the page, and never one opened in a private window. Turning it off offers to delete the websites recorded so far.

Every chart has a table view, and its squares can be explored with the arrow keys.

A **weekly summary** notification arrives on Sunday evening (can be turned off). History stays **only in this browser** for 180 days and can be exported or deleted at any time.

## The toolbar popup

Shows the current site (preset, time left today), the quick actions above (and **Block this site** on a site Kairos doesn't manage), and today's time per site — for sites with a time limit, and for every site when usage history is on, with your time in the browser below. **Turn on** and **Block Explicit Content → Turn it on** work from the popup; turning anything *off* needs the settings password.

## Privacy

Settings, usage time and the optional history are stored in your browser's extension storage on this computer and never leave it. No accounts, no analytics. Kairos makes no network requests, except the weekly list download if you turn on **Keep the list up to date**, which sends nothing about you. See the [privacy policy](PRIVACY.md) and [security.md](architecture/security.md).

## When something isn't hidden any more

Sites change their pages often. Open Settings → About → **Open the debug report** with the site open in another tab and click **Check open tabs**: a feature showing 0 matches on its page needs updating. Please [report it](../CONTRIBUTING.md), or hide it with the element picker meanwhile.
