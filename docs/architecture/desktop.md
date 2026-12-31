# Kairos Locker (desktop)

Kairos Locker is the Windows and Linux app that locks Kairos into Chrome, Edge, Brave and Firefox through the browsers' enterprise policies, and undoes it. It lives in `apps/desktop/`. On a Mac, the extension's **Lock Kairos in** makes a configuration profile instead (no app until the Apple Developer fee is covered).

Kairos works fully without it. Locker never filters anything itself: it only makes the extension impossible to remove or bypass from inside the browser.

## Layout

```
apps/desktop/
├── src/                    # the window: index.html, app.js (screens), locker.css, strings/en.js
│   └── shared/             # copied from packages/brand by scripts/sync-packages.js (git-ignored)
├── src-tauri/              # Tauri 2 + Rust
│   ├── src/
│   │   ├── lockin.rs       # the policy data (packages/lockin/lockin.json, read at compile time) and the selection
│   │   ├── plan.rs         # selection → registry or file changes; .reg and JSON rendering (pure)
│   │   ├── registry.rs     # the Registry trait, an in-memory registry for tests, the real one on Windows
│   │   ├── apply_windows.rs, apply_linux.rs   # prepare (read), write, undo, check
│   │   ├── state.rs        # the state record and its allow-list check
│   │   ├── ops.rs          # status / apply / remove, the elevated run's result
│   │   ├── elevate.rs      # pkexec (Linux), UAC (Windows)
│   │   ├── detect.rs       # browsers and accounts (read-only)
│   │   ├── dns.rs          # family-safe DNS: the computer's part
│   │   ├── update.rs       # the opt-in update check
│   │   ├── guard.rs, guard_loop.rs, guard_windows.rs, guard_linux.rs   # the guard (bin/kairos-guard.rs)
│   │   ├── managed.rs      # is this an organization's computer?
│   │   ├── changelog.rs    # what each run changed
│   │   ├── open.rs         # closing this person's browsers after locking in
│   │   ├── cli.rs          # the command line
│   │   └── gui.rs          # the window's commands (feature "gui")
│   ├── packaging/          # polkit actions, package uninstall scripts, the Windows installer's hooks
│   ├── tauri.conf.json, capabilities/, icons/
│   └── Cargo.toml
├── tests/system.js         # locks in and undoes for real, on a throwaway computer
├── latest.json             # the latest released version, read by the update check
└── scripts/sync-packages.js
```

The policy data has one source, `packages/lockin/lockin.js`. Its generated `lockin.json` (`npm run lockin:json`, checked by a test) is what the Rust code compiles in, and Rust tests check that Locker's `.reg` and Linux files are byte for byte what `lockin.js` makes for the extension's downloads and `docs/LOCK_IN.md`.

## What it writes

| System | Where | How |
|---|---|---|
| Windows | `HKLM\SOFTWARE\Policies\Google\Chrome`, `…\Microsoft\Edge`, `…\BraveSoftware\Brave`, `…\Mozilla\Firefox` | One value at a time. Chrome-family forcelists are numbered values: Kairos reuses its own entry or takes the lowest free number. Firefox's `ExtensionSettings` is a subkey per extension. |
| Linux | `/etc/opt/chrome`, `/etc/chromium` (if installed), `/etc/opt/edge`, `/etc/brave` → `policies/managed/kairos.json` | A file Locker owns whole. Chromium-family browsers read every file in `managed/`, but of a policy set in several they use only the last file's, by name. So Locker adds the extensions another file installs to its own list, and calls its file `zz-kairos.json` when another would come after `kairos.json` and override it. If one still would, it refuses and names it. The status shows a file that overrides Kairos, or adds extensions, later. |
| Linux | `/etc/firefox/policies/policies.json` | Merged key by key; other policies and other extensions' `ExtensionSettings` stay. `Preferences` locks two that a person could otherwise set in their profile's `user.js` to keep Kairos off chosen sites: `extensions.webextensions.restrictedDomains` (Firefox's own default) and `extensions.quarantineIgnoredByUser.<Kairos's ID>`. The original is copied to `policies.json.kairos-locker-backup` until undo puts it back. |
| Windows, with family-safe DNS | `HKLM\SYSTEM\CurrentControlSet\Services\Dnscache\Parameters\DnsPolicyConfig\{…}` | One Name Resolution Policy rule for every name (`.`). Adapter settings aren't touched. |
| Linux, with family-safe DNS | `/etc/systemd/resolved.conf.d/kairos-locker.conf` or `/etc/NetworkManager/conf.d/kairos-locker.conf` | A file Locker owns whole, for whichever is in charge of `/etc/resolv.conf`. |

## Family-safe DNS

Optional and off by default. The services, their addresses and the browser policies are in `packages/lockin/lockin.js` (`DNS`). It has two parts:

- **The browsers:** `DnsOverHttpsMode: secure` with the service's address (Chrome family), `DNSOverHTTPS` locked with no fallback (Firefox). Otherwise a browser's own encrypted DNS would skip the computer's.
- **The computer:** one rule beside the existing settings, so undo only takes it away. On Linux, `/etc/resolv.conf` says what's in charge: systemd-resolved gets a drop-in that takes every name (`Domains=~.`, which wins over the DNS each network hands out), NetworkManager gets `global-dns`. With anything else (a hand-written file, dnsmasq), Locker leaves the system alone, covers only the browsers, and says so. After the change, Locker restarts resolved, reloads NetworkManager or tells the Windows DNS client to read its settings again; if that fails, it asks for a restart.

An app or VPN with its own DNS gets around it.

## Kairos's password

The window asks for a password for Kairos in the locked browsers and hashes it with the extension's own `crypto.js` (PBKDF2, copied in by `sync-packages.js`), so only the hash leaves the page. Locker writes it to each browser's **managed storage**, which only an administrator can change:

| Browser | Windows (under the browser's policy key) | Linux |
|---|---|---|
| Chrome, Edge, Brave | `3rdparty\extensions\<id>\policy` → `passwordHash` | `3rdparty` → `extensions` → `<id>` in `kairos.json` |
| Firefox | `3rdparty\Extensions\<id>` → `passwordHash` | `3rdparty` → `Extensions` → `<id>` in `policies.json`, beside other extensions' |

While it's there, the extension uses that password and no other (`withManaged` in `packages/core/core.js`). A Kairos whose data was erased, or one in a new profile, starts set up, locked and on instead of at the welcome page. So does one with any other password: when Locker's replaces it, protection goes on and an open settings page locks (Brave hands the password over up to half a minute late, so the welcome page also waits for it). Changing the password, recovery codes and the 24-hour reset are off; an administrator changes the password in Locker.

Anyone using the computer can read the hash and try guesses against it, so Locker asks for at least 8 characters and refuses numbers only and the most common passwords. After undo, Firefox keeps the password as an ordinary one.

## A copy of Kairos's settings

Without one, an erased Kairos comes back locked and on, but with Default settings. Locker can keep a copy beside the password: `settings`, a settings export as one JSON text, so every browser and system stores it the same way. The person makes it in Kairos (General → Backup → Export) and chooses the file in Locker, which checks that it's an export of at most 256 KB, takes out any password, recovery code or commitment, and hands it to the administrator step in a temporary file (it can be longer than a command line).

`withManaged` uses the copy once: in a Kairos that has never used it (new or erased) and again when it changes (`managedCopy` in the settings remembers which one was used). It's applied like an imported file, with protection always on. After that Kairos's own settings count, and changes made there aren't added to the copy.

**Never allow less than this copy** also sets `settingsLocked`. Then every change is compared with the copy (`loosenings`, as for a commitment) and refused if it allows more, even with Kairos's password, and Kairos checks its stored settings each time it starts, so replacing its files with looser ones doesn't last. Only what's looser is tightened (`tightenTo`); the person's own sites, words and presets stay. Today's time can't be reset, and a full reset keeps it. It's on by default (owner's decision, 2026-12-27); every loosening then takes the administrator password and a new file. Turned off, it stays off for that computer until it's turned on again or the copy is removed.

**Limits.** Anyone using the computer can read the copy, including blocked sites and the person's own words; Locker says so. The time already used today isn't in it, so erasing Kairos's data still gives today's time back. A site someone added needs the browser's permission again in a new profile. With this turned off, replacing Kairos's files with looser settings from another computer still works.

## The guard

Policy can't stop every way of running Chrome, Edge or Brave with extensions off: `--disable-extensions`, or `extensions.disabled` in a profile's own `Preferences`. Chromium has known about it since 2018 ([41383647](https://issues.chromium.org/issues/41383647), [40734037](https://issues.chromium.org/issues/40734037)). So Locker installs a small service (`src/bin/kairos-guard.rs`; `KairosGuard` on Windows, `kairos-guard.service` with systemd on Linux) that closes a locked browser running without Kairos. It's on by default and an administrator can turn it off in Locker.

- **Knowing Kairos is there.** Managed storage names the guard's port. When its browser starts, Kairos sends one empty `POST http://127.0.0.1:47631/kairos`. This needs no extension permission. The guard accepts it only with Kairos's own `Origin`, which web pages can't choose (in Firefox, any extension's, since those IDs are random), and finds the browser process at the other end of the connection. The request carries nothing else, and Kairos sends it only when the policy names a port.
- **Extensions certainly off** (command line or profile): a message at once, then the browser closes after 30 seconds.
- **No check-in:** a message, and 30 seconds later the browser closes, unless Kairos checks in first (owner's decision, 2026-12-28). The message comes 15 seconds after the browser starts: until then a missing Kairos can't be told from one still starting, which usually takes 3 to 6 seconds.
- **More time, in three cases.** While Kairos isn't in the profile in use (`has_kairos`), it's being downloaded or can't be: the message comes 30 seconds after the start instead of 15 (owner's decision, 2026-12-28), or once Kairos has arrived, 15 seconds later if it doesn't check in. A browser started once with extensions off deletes its copy, so the next start downloads it again. While the processor is saturated (under 20% idle), the wait goes on for up to 2 minutes: a busy computer took a minute to start Kairos in a test. And a browser whose folder is under 10 minutes old, or a Chrome on Windows whose `Local State` lacks `first_run_finished`, gets 5 minutes (the administrator can choose none, 2, 5 or 10: `guard_first_run`), because browsers hold extensions back during their first-run pages and signing in there takes a while. Neither applies with extensions certainly off, and `--no-first-run` cancels the last.
- **Only once Kairos has checked in** in that browser, for that person (`guard.json`), does the guard insist on a check-in, because an older Kairos can't check in. A Kairos that isn't installed at all is noticed either way. Browsers already open when the guard starts are left alone until they restart, except with extensions certainly off.
- **Preloaded browsers** (Edge and Chrome can start at sign-in with no window, `--no-startup-window`) are left alone until someone opens them, which shows as another start of the program from outside the browser.
- **Judged by whole arguments.** A command line is split as the browser splits it, so a switch's name inside an address means nothing (`CommandLine`).
- **A taken port.** If another program has 47631, the guard keeps trying for it every 5 seconds and meanwhile closes only browsers with extensions certainly off or without Kairos installed. Check-ins are answered side by side, and a connection that isn't a locked browser's is dropped at once, so one program can't hold up another person's.
- **Asleep otherwise.** The system reports program starts: event tracing on Windows, the kernel's process connector on Linux, each filtered to that one event. The guard looks at the browsers 1 second after one starts. If the system can't report starts, it looks every 15 seconds instead. It has no window, sends nothing and logs nothing.
- **Hard to stop.** It runs as SYSTEM from `%ProgramFiles%\Kairos Guard`, or as root from `/usr/local/libexec/kairos-guard` with few capabilities and a read-only system, so a standard account can't stop, change or delete it. It's a copy, so uninstalling Locker leaves it with the lock-in; undo removes it.

- **Closing:** Linux browsers are asked to quit, and stopped 5 seconds later if they haven't. A Windows service can't reach the person's windows, so the browser is ended there and offers to restore its pages next time. The message is a system message box on Windows and a desktop notification on Linux.
- **It reads files the person controls** (a browser profile's `Preferences`) with administrator rights, so it only reads: plain files, no links or pipes, no network shares on Windows. It stops at 128 MB or 2,000 folders for a browser and then treats extensions as off, because no real browser has that much.

`src/guard.rs` decides (and has the tests), `src/guard_loop.rs` waits, and `src/guard_windows.rs` and `src/guard_linux.rs` ask the system.

**Measured idle (2026-12-26):** Windows 11: 1.3 to 1.6 MB of its own memory; Fedora 44: 1 MB; no processor time on either in 3 minutes.

**Limits.** Leaving a browser's first-run pages open for the time chosen (5 minutes by default) brings the message. Someone who can keep the browser from its extension store gets about a minute per start, or that time and 30 seconds more with a new browser folder. A Firefox started with `--profile` is judged by the usual profiles. An unknown way of running without Kairos still gives about 45 seconds per start, or a few minutes with a new browser folder or an overloaded processor. A profile switched to run without extensions while its browser is open is noticed at the next start. A program written to imitate a browser's check-in could fool it. A renamed copy of a browser isn't watched. Windows' Safe Mode with Networking starts it too (`SafeBoot\Network`); plain Safe Mode doesn't, and has no network. Without systemd there's no guard on Linux, and Locker says so.

## State record and undo

`%ProgramData%\Kairos\locker-state.json` on Windows (the folder's place comes from Windows, not from the environment, which the person can change; it is reset to Administrators and SYSTEM full, Users read), `/var/lib/kairos-locker/state.json` on Linux (root, 0644).

- **Read before writing.** Every value's previous content (or "absent") is recorded, and the record is saved *before* anything changes, so a failure part-way can still be undone. During a change the record holds both the old and the new values, and undo accepts either.
- **Already set is left alone.** A value that already matches is recorded as such, and undo doesn't touch it.
- **Changed since is left alone.** Undo restores a previous value only if the current one is still what Locker wrote; otherwise it reports it.
- **Undone isn't always unlocked.** If the lock-in file from Kairos's settings, or another program, set Kairos up first, undo puts that back and says Kairos is still locked in.
- **One at a time.** A second Locker waits up to 30 seconds for the first (`lock` beside the record).
- **Created is removed.** Registry keys and files that didn't exist are deleted on undo when they're empty again. A forcelist with a gap after undo is renumbered in order, since Chrome stops reading at the first missing number.
- **Changing a setup** keeps the original previous values where Locker's own are still in place (what someone else put there since is recorded instead); entries the new selection drops are undone.
- Firefox's `policies.json` gets its original text back when its content matches the backup again.

## The change log

`changes.log` beside the state record lists what each run changed, by the name of the setting or file, never its value. Only administrators can change it, the window shows it under **What Kairos Locker has changed**, and the oldest runs go once it passes 64 KB. Packages delete it with the folder when Locker is uninstalled after an undo.

## Managed computers

`src/managed.rs` looks for an organization: a Windows domain or an active device-management enrollment; on Linux an sssd or winbind domain, or a browser's cloud-management token. There Locker changes nothing: the window shows the exact settings to pass to the administrator, `apply` refuses, and `export` still works. Policies from another tool on an ordinary computer don't count; those are merged with as described below.

## Closing browsers

After locking in, the window offers to close the locked browsers this person has open (`src/open.rs`), as their own close button would. It never forces them, and says which are still open. Other people's browsers are left alone.

## Privilege model

The window and the CLI run as the person at the computer. Apply and remove run in a short-lived copy of the same program started through the system's prompt: `pkexec` on Linux (an AppImage passes its own file), `ShellExecuteExW` with `runas` on Windows. Nothing is setuid, and nothing stays running except the guard, when it's on.

The elevated copy is given only browser and protection names, the hash of Kairos's password and whether the guard is on and its time for a new browser, on its command line. It checks them against the policy data and works out every change itself, so nothing it is handed can make it write another key or file. The state record is checked against the same allow-list before undo, so an edited record can't either. Its result goes to `last-run.json` beside the state record, tagged with a run id, for the window or CLI that started it (Windows doesn't pass an elevated process's output back). `--root` (a test folder for the Linux file changes) is refused when running as administrator.

## Network

Browsers download Kairos from their own stores because the policy tells them to. Locker itself makes one request, and only when the person turns on **Check for Kairos Locker updates** (off by default): a GET of `apps/desktop/latest.json` from `raw.githubusercontent.com` when the window opens, with a fixed user agent, no redirects and a 4 KB limit. The page can't trigger it while the option is off (`gui.rs` checks), only a plain `x.y.z` is accepted from the file, and the answer is a link to the releases page: nothing is downloaded or installed. The choice is in the person's own settings folder (`~/.config/kairos-locker/` or `%APPDATA%\kairos-locker\`); the elevated copy never reads it or uses the network. The CLI has no update check.

**After releasing a version,** set it in `latest.json` on `main`, once its downloads are up. It starts at `0.0.0`, which is never newer.

Family-safe DNS sends the computer's own lookups to the chosen service; Locker sends nothing itself.

## Installers

`tauri.conf.json` builds `.deb`, `.rpm`, AppImage and, on Windows, `.msi` from the same program. The NSIS `.exe` installer is left out for now: Windows Defender blocks the unsigned one. Its settings and hooks stay for when that changes.

- **Polkit:** the `.deb` and `.rpm` install `com.kairosblocker.locker.policy`, with an action each for `apply` and `remove` (matched by `exec.path` and `exec.argv1`), so the prompt says what the password is for. Both are `auth_admin`, never `auth_admin_keep`. An AppImage has no fixed path, so it gets polkit's generic prompt. It also runs as administrator from wherever the person keeps it, where any of their programs could replace it first; `.deb` and `.rpm` don't have that weakness, so recommend those.
- **Uninstalling keeps Kairos locked in,** so removing Locker can't quietly remove the protection. Linux packages can't ask questions: they say that Kairos is still locked in and how to undo it, and leave the state record for a later install to use. The Windows (NSIS) uninstaller asks, with **No** as the default and for silent uninstalls; if the undo fails, it stops instead of uninstalling. The MSI doesn't ask, and leaves the lock-in.

## Building and testing

```
npm run desktop:test       # Rust unit tests, no system libraries needed
npm run desktop -- status  # the CLI (cargo run --no-default-features)
npm run desktop:dev        # the window; needs Tauri's Linux libraries (webkit2gtk-4.1, libsoup-3)
npm run desktop:build      # installers, with the Tauri CLI (cargo install tauri-cli)
npm run check:windows -w apps/desktop   # type-check the Windows code from Linux (rustup target add x86_64-pc-windows-gnu)
```

The apply/undo logic for Windows runs against the in-memory registry in the tests, on any system. The Linux logic runs against temporary folders. Both have been run for real in a Fedora container (root `/etc`, and as a standard user through the `pkexec` hand-off); Windows needs a real machine.
