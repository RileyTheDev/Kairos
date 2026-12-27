# Contributing to Kairos

Thank you for your interest in contributing to Kairos!

## How to Contribute

### Reporting Bugs

Before creating a bug report, please check existing issues. When creating a bug report, include:

- A clear, descriptive title
- Steps to reproduce the issue
- Expected behavior vs. actual behavior
- Your browser version and Kairos version
- Screenshots or screen recordings if applicable

### Suggesting Features

We welcome feature suggestions! Please include:

- A clear, descriptive title
- A detailed description of the proposed feature
- Any relevant examples or mockups
- Why you think this would be valuable to other users

### Code Contributions

1. Fork the repository
2. Create a new branch from `main`
3. Make your changes
4. Write tests if applicable
5. Submit a pull request

### Repository Layout

- `apps/extension/`: the browser extension. Run every `npm` command from the repository root.
- `apps/desktop/`: Kairos Locker, the Windows and Linux app that locks Kairos in by policy (Tauri 2 and Rust). See [its architecture notes](docs/architecture/desktop.md).
- `packages/core/`: logic every Kairos app shares (`core.js`, `changes.js`) and the site profiles. No browser APIs here.
- `packages/blocklist/`: the bundled explicit-content list and its builder (`npm run blocklist`).
- `packages/lockin/`: the browser policies that lock Kairos in, and the `.reg`, JSON, script and configuration-profile files made from them. The examples in `docs/LOCK_IN.md` and Kairos Locker's data (`lockin.json`) are generated from it: run `npm run lockin:docs` and `npm run lockin:json` after changing it.
- `packages/brand/`: icons, the Inter font and `theme.css` (the design tokens both apps use).

The extension loads copies of the `packages/` files from its own folder (`src/shared/`, `src/blocklist/`, `icons/`). `npm test`, `dev`, `lint`, `build` and `e2e` refresh those copies, and git ignores them, so always edit the originals in `packages/`.

### Coding Standards

- Use **ES6+** JavaScript
- Use **semicolons** and **single quotes**
- Use **PascalCase** for class names and **camelCase** for everything else
- Keep functions small and focused (single responsibility)
- Comment complex logic
- No trailing whitespace
- Use `const` and `let` instead of `var`

### Git Commit Messages

- Start with a short imperative summary (e.g. "Fix Reddit promoted-post selector")
- Keep the first line under 72 characters
- Add a blank line before the body if needed

Example:
```
Fix Reddit promoted-post selector

- shreddit-ad-post was renamed; match the new element too
- Verified with the debug report on the home feed and a subreddit
```

### Testing

Before submitting a PR:

1. Run `npm test` — every profile is checked for well-formed features, presets and URL rules, and the background is exercised against a fake browser.
2. Run `npm run e2e` — loads the extension into a headless Firefox and checks setup, every settings panel and the navigation rules. Add `-- --picker` to also try the element picker and the soft-lock overlay on live YouTube, or `-- --live https://…` to print which selectors match on live pages (both need network).
3. If you changed anything Chrome or Edge could see differently, run `npm run build:chrome` and `npm run e2e:chrome` too.
4. Load the extension in Firefox via `about:debugging` (or the unpacked `apps/extension/dist/chrome` build in Chrome) and try the sites you touched (signed in, where it matters).
5. Open the debug report (Settings → About) with those sites open and check that the selectors you changed match.

For Kairos Locker (`apps/desktop/`) you need Rust (via [rustup](https://rustup.rs/)). `npm test` runs its tests too, without any system libraries. The window needs Tauri's prerequisites ([per system](https://v2.tauri.app/start/prerequisites/); on Linux the WebKitGTK 4.1 and libsoup 3 development packages): `npm run desktop:dev`. Never test `apply` on your own computer's real policies by accident: `npm run desktop -- apply --root /tmp/x …` writes the Linux files under a test folder instead. `apps/desktop/tests/system.js` tests a whole computer: it locks Kairos in for real, reads the policies from Chrome and Firefox, undoes it and compares. Run it only on a throwaway machine; the automated builds (`.github/workflows/desktop.yml`) do.

## Adding or fixing a site

Everything about a site lives in one file: `packages/core/profiles/<site>.js`.

### Fixing selectors

1. Open the site, then Settings → About → **Open the debug report**, and click **Check open tabs**. Features with 0 matches on the page they belong to are broken.
2. Inspect the element (F12). Prefer, in order: `data-testid` / `data-e2e` / `data-test-id` attributes, `aria-label`, `role`, stable `href`s, custom element names. Avoid generated class names (`x1n2onr6`, `css-1dbjc4n`), which change every deploy.
3. Scope selectors to their page: `html[data-kairos-page="home"] …`. Page types come from the profile's `pages` list.
4. One selector per array entry, so one unsupported selector only drops itself.
5. If the only reliable signal is a label ("Suggested for you", "Promoted"), use a `textRules` entry instead: `{ texts: ['Promoted'], container: 'article' }`.

### Adding a new site

1. Copy a small profile (e.g. `threads.js`) to `packages/core/profiles/<id>.js` and fill in `id`, `name`, `hosts`, `homeUrl`, `searchUrl`, `pages`, `categories` and `features`.
2. Put feeds that can't be hidden cleanly in `navRules` (`action: 'block'` with `reason` and a short `title` such as "Explore is blocked", or `action: 'redirect'`).
3. Fill `presetSpec.default` with the feature keys the built-in Default preset turns on: the recommended setup for the site, not necessarily every feature. It must remove every algorithmic feed while leaving search, messages and the accounts the user follows. Whole-site blocking is never on by default.
4. Add the id to the `PROFILES` list in `apps/extension/src/shared/boot.js`.
5. Run `npm run manifest` to regenerate the content scripts and host permissions, then `npm test`.
6. If the site needs behavior that CSS can't do, add `apps/extension/src/content/<id>/<id>.js`; `npm run manifest` picks it up automatically.

Keep to the vision: hide what an algorithm pushes; keep what the user deliberately looks for.

## Questions?

Feel free to open an issue with the "question" label if you have
questions about contributing.

---

*Kairos is built with help from AI assistants. All final decisions and code reviews are made by the human maintainer.*
