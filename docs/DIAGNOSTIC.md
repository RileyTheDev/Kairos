# Kairos — Fixing selectors when a site changes

Sites change their markup often. All selectors for a site live in
`packages/core/profiles/<site>.js`; nothing else needs to change.

## 1. Find which toggles stopped matching

1. Load the extension (`about:debugging` → This Firefox → Load Temporary Add-on → `apps/extension/manifest.json`; run `npm test` once first, which copies the shared files into that folder).
2. Open the site's pages in other tabs (home, a post or video, a search, a profile).
3. Open Settings → About → **Open the debug report** and click
   **Check open tabs**.
4. Each selector shows how many elements it matches on each tab. A feature that
   shows 0 on the page it belongs to needs a new selector. "invalid" means the
   selector doesn't parse.

Counts include elements that are already hidden, so they're meaningful while
the extension is on.

## 2. Find the new structure

Paste `apps/extension/scripts/element-inspector.js` into the site tab's console
(F12 → Console) and use `KairosInspector` to print the DOM around the
element you want to hide.

## 3. Update the profile

Edit the feature's `selectors` in `packages/core/profiles/<site>.js` (see also
[CONTRIBUTING.md](../CONTRIBUTING.md#adding-or-fixing-a-site)):

- One selector per array entry (an unsupported selector then only drops its own rule).
- Scope to the page: `html[data-kairos-page="home"] …` (page types come from the
  profile's `pages`), or a site's own containers such as YouTube's
  `ytd-watch-flexy …` or X's `[data-testid="sidebarColumn"] …`.
- Never use a bare, generic selector like `ytd-video-renderer` or `article` —
  it will hide things on every page.
- When only the label text is reliable ("Suggested for you", "Promoted"), use
  a `textRules` entry instead of a selector.

Run `npm test`, then reload the extension in `about:debugging`.
