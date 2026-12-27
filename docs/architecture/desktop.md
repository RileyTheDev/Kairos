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
│   │   ├── cli.rs          # the command line
│   │   └── gui.rs          # the window's commands (feature "gui")
│   ├── packaging/          # polkit actions, package uninstall scripts, the Windows installer's hooks
│   ├── tauri.conf.json, capabilities/, icons/
│   └── Cargo.toml
├── latest.json             # the latest released version, read by the update check
└── scripts/sync-packages.js
```

The policy data has one source, `packages/lockin/lockin.js`. Its generated `lockin.json` (`npm run lockin:json`, checked by a test) is what the Rust code compiles in, and Rust tests check that Locker's `.reg` and Linux files are byte for byte what `lockin.js` makes for the extension's downloads and `docs/LOCK_IN.md`.

## What it writes

| System | Where | How |
|---|---|---|
| Windows | `HKLM\SOFTWARE\Policies\Google\Chrome`, `…\Microsoft\Edge`, `…\BraveSoftware\Brave`, `…\Mozilla\Firefox` | One value at a time. Chrome-family forcelists are numbered values: Kairos reuses its own entry or takes the lowest free number. Firefox's `ExtensionSettings` is a subkey per extension. |
| Linux | `/etc/opt/chrome`, `/etc/chromium` (if installed), `/etc/opt/edge`, `/etc/brave` → `policies/managed/kairos.json` | A file Locker owns whole: Chromium-family browsers read every file in `managed/`. |
| Linux | `/etc/firefox/policies/policies.json` | Merged key by key; other policies and other extensions' `ExtensionSettings` stay. The original is copied to `policies.json.kairos-locker-backup` until undo puts it back. |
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

While it's there, the extension uses that password and no other (`withManaged` in `packages/core/core.js`). A Kairos whose data was erased, or one in a new profile, starts set up, locked and on instead of at the welcome page. Changing the password, recovery codes and the 24-hour reset are off; an administrator changes the password in Locker. Other settings aren't kept, so an erased Kairos comes back with Default ones.

Anyone using the computer can read the hash and try guesses against it, so Locker asks for at least 8 characters. After undo, Firefox keeps the password as an ordinary one.

## The guard (Windows)

Policy can't stop every way of running Chrome, Edge or Brave with extensions off: `--disable-extensions`, or `extensions.disabled` in a profile's own `Preferences`. Chromium has known about it since 2018 ([41383647](https://issues.chromium.org/issues/41383647), [40734037](https://issues.chromium.org/issues/40734037)). So Locker installs a small service, `KairosGuard` (`src/bin/kairos-guard.rs`), that closes a locked browser running without Kairos. It's on by default and an administrator can turn it off in Locker.

- **Knowing Kairos is there.** Managed storage names the guard's port. When its browser starts, Kairos sends one empty `POST http://127.0.0.1:47631/kairos`. This needs no extension permission. The guard accepts it only with Kairos's own `Origin`, which web pages can't choose (in Firefox, any extension's, since those IDs are random), and finds the browser process at the other end of the connection. The request carries nothing else, and Kairos sends it only when the policy names a port.
- **Extensions certainly off** (command line or profile): a message, then the browser closes after 20 seconds.
- **No check-in:** after 2 minutes a message, 5 minutes later the browser closes. A browser may need that long to reinstall Kairos.
- **Only once Kairos has checked in** in that browser on this computer (`guard.json`) does the guard insist on it, so an older Kairos or a slow first install closes nothing. Browsers already open when the guard starts are left alone until they restart.
- **Preloaded browsers** (Edge and Chrome can start at sign-in with no window, `--no-startup-window`) are left alone until someone opens them, which Windows reports as another start of the program from outside the browser.
- **Asleep otherwise.** Windows reports process starts (event tracing, filtered to that one event); the guard wakes for a locked browser's and looks at the process list 3 seconds later. If tracing isn't available it looks every 15 seconds instead. It has no window, sends nothing and logs nothing.
- **Hard to stop.** It runs as SYSTEM from `%ProgramFiles%\Kairos Guard`, so a standard account can't stop, change or delete it. It's a copy, so uninstalling Locker leaves it with the lock-in; undo removes it.

`src/guard.rs` decides (and has the tests); `src/guard_windows.rs` watches and acts.

**Limits.** Browsers hold back extensions during their first-run setup pages, so leaving those open for 2 minutes brings the message. An unknown way of running without Kairos still gives about 7 minutes per start. A profile switched to run without extensions while its browser is open is noticed at the next start. A program written to imitate a browser's check-in could fool it. A renamed copy of a browser isn't watched. Safe Mode doesn't start it.

## State record and undo

`%ProgramData%\Kairos\locker-state.json` on Windows (the folder is reset to Administrators and SYSTEM full, Users read), `/var/lib/kairos-locker/state.json` on Linux (root, 0644).

- **Read before writing.** Every value's previous content (or "absent") is recorded, and the record is saved *before* anything changes, so a failure part-way can still be undone.
- **Already set is left alone.** A value that already matches is recorded as such, and undo doesn't touch it.
- **Changed since is left alone.** Undo restores a previous value only if the current one is still what Locker wrote; otherwise it reports it.
- **Created is removed.** Registry keys and files that didn't exist are deleted on undo when they're empty again. A forcelist with a gap after undo is renumbered in order, since Chrome stops reading at the first missing number.
- **Changing a setup** keeps the original previous values; entries the new selection drops are undone.
- Firefox's `policies.json` gets its original text back when its content matches the backup again.

## Privilege model

The window and the CLI run as the person at the computer. Apply and remove run in a short-lived copy of the same program started through the system's prompt: `pkexec` on Linux (an AppImage passes its own file), `ShellExecuteExW` with `runas` on Windows. Nothing is setuid, and nothing stays running except the guard, on Windows, when it's on.

The elevated copy is given only browser and protection names, the hash of Kairos's password and whether the guard is on, on its command line. It checks them against the policy data and works out every change itself, so nothing it is handed can make it write another key or file. The state record is checked against the same allow-list before undo, so an edited record can't either. Its result goes to `last-run.json` beside the state record, tagged with a run id, for the window or CLI that started it (Windows doesn't pass an elevated process's output back). `--root` (a test folder for the Linux file changes) is refused when running as administrator.

## Network

Browsers download Kairos from their own stores because the policy tells them to. Locker itself makes one request, and only when the person turns on **Check for Kairos Locker updates** (off by default): a GET of `apps/desktop/latest.json` from `raw.githubusercontent.com` when the window opens, with a fixed user agent, no redirects and a 4 KB limit. The page can't trigger it while the option is off (`gui.rs` checks), only a plain `x.y.z` is accepted from the file, and the answer is a link to the releases page: nothing is downloaded or installed. The choice is in the person's own settings folder (`~/.config/kairos-locker/` or `%APPDATA%\kairos-locker\`); the elevated copy never reads it or uses the network. The CLI has no update check.

**After releasing a version,** set it in `latest.json` on `main`, once its downloads are up. It starts at `0.0.0`, which is never newer.

Family-safe DNS sends the computer's own lookups to the chosen service; Locker sends nothing itself.

## Installers

`tauri.conf.json` builds `.deb`, `.rpm`, AppImage and, on Windows, `.msi` from the same program. The NSIS `.exe` installer is left out for now: Windows Defender blocks the unsigned one. Its settings and hooks stay for when that changes.

- **Polkit:** the `.deb` and `.rpm` install `com.kairosblocker.locker.policy`, with an action each for `apply` and `remove` (matched by `exec.path` and `exec.argv1`), so the prompt says what the password is for. Both are `auth_admin`, never `auth_admin_keep`. An AppImage has no fixed path, so it gets polkit's generic prompt.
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
