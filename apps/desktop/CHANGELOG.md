# Kairos Locker changelog

Kairos Locker has its own version numbers; its releases are tagged `desktop-vX.Y.Z`. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0] - 2027-01-01

### Added

- Locks Kairos into Chrome, Edge, Brave and Firefox on Windows and Linux, so it can't be removed or turned off, or in Firefox kept off chosen sites, with the protections you choose: no private windows, no guest mode or new profiles, no Firefox Troubleshoot Mode, `about:config` or profile manager, and no developer tools (all on unless you turn them off).
- Finds the browsers on the computer, including ones it can't cover (Flatpak browsers, Vivaldi, Opera and others), and lists the accounts, flagging administrators.
- Shows exactly what it will change before asking for the administrator password, and what it changed afterwards.
- Undo removes only what Kairos Locker set and puts back what was there before, including an existing Firefox `policies.json`, exactly. Values someone changed since are left as they are and listed.
- Opening it again shows the status: locked, or changed outside Kairos Locker. Change the protections or undo from there.
- **Kairos's password** is set in Kairos Locker, for every locked browser at once. Erasing Kairos's data or starting a new browser profile no longer gets past it. Needs extension 0.7.0.
- **A copy of Kairos's settings** (optional) is kept with the password, so an erased Kairos or a new browser profile starts the way you set it up instead of with Default settings. **Never allow less than this copy**, on unless you turn it off, also stops anyone loosening Kairos below it, even with Kairos's password. Needs extension 0.7.0.
- **The guard** (on by default; on Linux it needs systemd): a small service that closes a locked browser running without Kairos, for example one started with every extension off. It shows a message as soon as it notices and closes the browser 30 seconds later, unless Kairos starts first; a browser that is still downloading Kairos, on its first-run pages, or on an overloaded computer gets longer. The time for first-run pages is a setting: none, 2, 5 (the default) or 10 minutes. It sleeps until a browser starts, keeps no record and never uses the internet. Needs extension 0.7.0 to notice Kairos missing for other reasons.
- **Family-safe DNS** (off by default): Cloudflare for Families or CleanBrowsing, a second layer that refuses to find adult websites, for the whole computer. The locked browsers' own encrypted DNS is set to the same service. On Linux it works with systemd-resolved and NetworkManager; with anything else, it covers only the locked browsers and says so.
- **Check for Kairos Locker updates** (off by default): when it's on, opening Kairos Locker downloads one small public file from GitHub and says if there's a newer version. It never downloads or installs one itself.
- Uninstalling Kairos Locker leaves Kairos locked in. To undo it, choose Undo in Kairos Locker before uninstalling; on Linux the package says how.
- On Linux, the administrator prompt says whether the password is for locking Kairos in or for undoing it.
- **Close them now** closes the browsers you have open after locking in, so the new policies apply.
- On a computer an organization manages (a Windows domain, device management or a Linux domain), Kairos Locker changes nothing and shows the settings to give its administrator.
- **What Kairos Locker has changed**: a history of each setup and undo, on this computer only.
- Known limit without the guard: someone technical can make Chrome, Edge or Brave start with every extension off. In Chrome, that also erases Kairos's settings; its password stays. Family-safe DNS keeps working.
- A command line with the same status, plan, apply and remove, plus `export` for the `.reg` and JSON files.
