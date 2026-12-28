# Kairos privacy policy

Kairos processes data in your browser. The extension has no account system and sends no analytics, page content, passwords or usage records to its developers or anyone else.

## Website access

On supported sites, Kairos checks the page address, page elements, visible labels, focus and media playback to apply your settings. Adding a custom site requests access to that domain and its subdomains. When you use the element picker, Kairos saves the selector and the name you give the rule. A blocked or paused page can keep the original address locally so you can return to it.

## Content filtering

Block Explicit Content uses a list of websites built into Kairos. Your browser checks the sites you open against it on your computer; nothing is looked up online. Safe search adds the search engine's own safe-search setting to the address of Google, Bing and DuckDuckGo searches. YouTube Restricted Mode, if you turn it on, adds a header YouTube reads to your requests to YouTube. Your blocked accounts, words and sites are stored with your other settings.

## Network requests

Kairos makes one kind of network request, and only if you turn on **Keep the list up to date** (Content filtering, off by default): about once a week, and when you press Check now, it downloads the two public lists the explicit-content blocklist is built from, from `raw.githubusercontent.com` (GitHub). These are plain downloads of public files, without cookies; they send nothing about you, your settings or the sites you visit. GitHub, like any website, can see that a request came from your internet address. Turn the option off and Kairos sends nothing over the network. (If Kairos Locker's guard is on, Kairos also tells it, inside this computer, that it's running each time the browser starts. That message is empty and never leaves the computer.)

## Local storage

Kairos stores your settings, saved presets, personal reminder text, content filtering lists, and salted password hash in extension storage. With list updates on, it also stores the differences between the downloaded lists and the built-in one. Time and visit counters support the limits you choose. The browser session also holds temporary accounting and pause information.

If you enable Insights, Kairos records daily totals by managed site, the total time the browser was in use each day, hourly totals, blocks and use of borrowed time. To count time in the browser, it checks whether a browser window has focus and whether the computer is idle or locked. Only if you also turn on **Time on other websites** (off by default) does it record daily minutes for websites it doesn't manage, either every website or only ones you list. It keeps their names (such as `example.org`), never page addresses, and never records them in private windows. All of this stays in your browser. When recording activity it prunes older daily records. In General you can turn history off and choose whether to delete earlier records. You can also delete history in Insights or reset Kairos to clear its settings and usage data.

## Exports

Settings, presets, personal words and Insights can be exported to local files at your request. Settings exports omit the password hash. You control where exported files go and who receives them. Resetting Kairos leaves files you previously exported on disk.

## Kairos Locker

Kairos Locker, the app that locks Kairos into your browsers, collects nothing. It changes your browsers' policies (in the Windows registry, or in files in `/etc` on Linux) and keeps a record of what it changed, and what was there before, on your computer (`%ProgramData%\Kairos` or `/var/lib/kairos-locker`), so it can undo it. Beside it, a log names the settings each run changed. It lists the computer's browsers and accounts on screen to help you set it up; that list isn't saved or sent anywhere. Your browsers then download Kairos from their own stores, as the policy tells them to.

If you turn on **Family-safe DNS** in Kairos Locker (off by default), this computer asks the service you choose, Cloudflare or CleanBrowsing, for the address of every website and online service it uses, instead of your internet provider's DNS. That service sees those names and your internet address, under its own privacy policy, which Kairos Locker links to. Kairos never sees them.

Kairos Locker itself makes one network request, and only if you turn on **Check for Kairos Locker updates** (off by default): each time you open it, and when you turn the option on, it downloads a small public file that names the latest version, from `raw.githubusercontent.com` (GitHub): `https://raw.githubusercontent.com/RileyTheDev/Kairos/main/apps/desktop/latest.json`. It sends nothing about you or your computer, and never downloads or installs a new version itself. GitHub, like any website, can see that a request came from your internet address. The choice is saved in your own settings folder. With the option off, Kairos Locker makes no network requests at all.

Kairos Locker also installs **the guard**, a small service that closes a locked browser if it runs without Kairos (on by default; an administrator can turn it off). To do that it checks which locked browsers are running, how they were started, how busy the processor is, whether the browser is newly set up, whether Kairos is installed in its profile, and whether a browser profile is set to run without extensions. It saves only the names of the browsers where Kairos has worked before (such as "chrome"). It doesn't see the sites anyone opens, keeps no record of what anyone does, and sends nothing.

If you set Kairos's password in Kairos Locker, a scrambled form of it (a salted hash, not the password) is kept in your browsers' policies and in Kairos Locker's own record on this computer. Everyone who uses the computer can read that scrambled form, so choose a password that's hard to guess. If you also choose to keep a copy of Kairos's settings there, everyone who uses the computer can read that too, including the sites you block and your own words. Neither is sent anywhere.

## Contact

Questions about privacy: [kairos@rileyeldridge.com](mailto:kairos@rileyeldridge.com). To report a security problem, use [GitHub's private vulnerability reporting](https://github.com/RileyTheDev/Kairos/security/advisories/new) rather than a public issue.
