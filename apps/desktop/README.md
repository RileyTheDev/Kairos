# Kairos Locker

Locks Kairos into Chrome, Edge, Brave and Firefox on Windows and Linux, so it can't be removed or turned off, and undoes it. Download it from [kairosblocker.com](https://kairosblocker.com/families).

- How it works, what it writes and the privilege model: [docs/architecture/desktop.md](../../docs/architecture/desktop.md)
- Changes: [CHANGELOG.md](CHANGELOG.md)

From the repository root:

```
npm run desktop:test         # Rust tests
npm run desktop -- help      # the command line
npm run desktop:dev          # the window (needs webkit2gtk-4.1 and libsoup-3 development packages)
```
