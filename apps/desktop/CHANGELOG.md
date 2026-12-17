# Kairos Locker changelog

Kairos Locker has its own version numbers; its releases are tagged `desktop-vX.Y.Z`. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0] - Unreleased

### Added

- Locks Kairos into Chrome, Edge, Brave and Firefox on Windows and Linux, so it can't be removed or turned off, with the protections you choose: no private windows, no guest mode or new profiles, no Firefox Troubleshoot Mode, `about:config` or profile manager, and (your choice, no default) no developer tools.
- Finds the browsers on the computer, including ones it can't cover (Flatpak browsers, Vivaldi, Opera and others), and lists the accounts, flagging administrators.
- Shows exactly what it will change before asking for the administrator password, and what it changed afterwards.
- Undo removes only what Kairos Locker set and puts back what was there before, including an existing Firefox `policies.json`, exactly. Values someone changed since are left as they are and listed.
- Opening it again shows the status: locked, or changed outside Kairos Locker. Change the protections or undo from there.
- A command line with the same status, plan, apply and remove, plus `export` for the `.reg` and JSON files.
