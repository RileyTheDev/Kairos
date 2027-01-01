/**
 * Kairos lock-in: the browser policies that install Kairos so it can't be
 * removed or turned off, and the files that apply them.
 *
 * One source for every place that writes these policies: the extension's
 * "Lock Kairos in" downloads, docs/LOCK_IN.md (a test checks its examples
 * against this file) and, later, Kairos Locker. Data and pure functions only:
 * no browser APIs, no I/O, no dependencies.
 *
 * Loaded as a classic script in extension pages (exposed as
 * globalThis.KairosLockin) and with require() in Node.
 *
 * A selection is { browsers: ['chrome', 'edge', 'brave', 'firefox'],
 *                  protections: ['install', 'private', 'devtools', 'profiles', 'firefoxExtras'],
 *                  dns: 'cloudflare' | 'cleanbrowsing' (optional; Kairos Locker only) }.
 */

'use strict';

(function (root) {
  /** Kairos in each store. Brave and Chromium install from the Chrome Web Store. */
  const STORES = {
    chrome: { id: 'jfgfnaajlfliffbgoonabobnpghkkknp', updateUrl: 'https://clients2.google.com/service/update2/crx' },
    edge: { id: 'gnejdmmphcmlonfchikkonagphnfhakl', updateUrl: 'https://edge.microsoft.com/extensionwebstorebase/v1/crx' },
    firefox: {
      id: 'kairos@rileyeldridge.com',
      installUrl: 'https://addons.mozilla.org/firefox/downloads/latest/kairos@rileyeldridge.com/latest.xpi',
    },
  };

  /**
   * Where each browser reads machine-wide policy.
   * windows: key under HKEY_LOCAL_MACHINE; mac: the configuration-profile payload type
   * (the browser's preference domain); linux: policy folders (Chromium family: a
   * managed/ folder that merges every file in it; Firefox: one policies.json for
   * every package but Flatpak).
   */
  const BROWSERS = {
    chrome: {
      name: 'Chrome', family: 'chromium', store: 'chrome',
      windows: 'SOFTWARE\\Policies\\Google\\Chrome', mac: 'com.google.Chrome',
      // Chromium builds read their own folders and install from the Chrome Web Store too;
      // the Linux script writes those only when Chromium is installed (any `ifCommand`).
      // The command's name doesn't say which folder: Fedora's is chromium-browser, but
      // it reads /etc/chromium.
      linux: [
        { dir: '/etc/opt/chrome/policies/managed' },
        { dir: '/etc/chromium/policies/managed', ifCommand: ['chromium', 'chromium-browser'] },
        { dir: '/etc/chromium-browser/policies/managed', ifCommand: ['chromium', 'chromium-browser'] },
      ],
    },
    edge: {
      name: 'Edge', family: 'chromium', store: 'edge',
      windows: 'SOFTWARE\\Policies\\Microsoft\\Edge', mac: 'com.microsoft.Edge',
      linux: [{ dir: '/etc/opt/edge/policies/managed' }],
    },
    brave: {
      name: 'Brave', family: 'chromium', store: 'chrome',
      windows: 'SOFTWARE\\Policies\\BraveSoftware\\Brave', mac: 'com.brave.Browser',
      linux: [{ dir: '/etc/brave/policies/managed' }],
    },
    firefox: {
      name: 'Firefox', family: 'firefox',
      windows: 'SOFTWARE\\Policies\\Mozilla\\Firefox', mac: 'org.mozilla.firefox',
      linux: [{ dir: '/etc/firefox/policies' }],
    },
  };

  /** What each protection does, for the user. `install` is always on. */
  const PROTECTIONS = [
    { id: 'install', required: true, label: 'Kairos can’t be removed or turned off' },
    { id: 'private', label: 'No private windows' },
    {
      id: 'devtools', label: 'No developer tools', ask: true,
      note: 'Developer tools let someone edit Kairos’s stored settings directly. Blocking them also stops anyone using them to learn web development on this computer.',
    },
    { id: 'profiles', label: 'No guest mode or new profiles', family: 'chromium' },
    { id: 'firefoxExtras', label: 'No Troubleshoot Mode, about:config or profile manager', family: 'firefox' },
  ];

  /**
   * Family-safe DNS services (Kairos Locker's optional extra). `servers`: IPv4
   * first; `tls`: the name their DNS-over-TLS certificate carries; `https`:
   * their DNS-over-HTTPS address, for browsers. Checked against each
   * service's own documentation, 2026-12-26.
   */
  const DNS = {
    cloudflare: {
      name: 'Cloudflare for Families',
      blocks: 'Blocks adult sites and malware.',
      servers: ['1.1.1.3', '1.0.0.3', '2606:4700:4700::1113', '2606:4700:4700::1003'],
      tls: 'family.cloudflare-dns.com',
      https: 'https://family.cloudflare-dns.com/dns-query',
      privacy: 'https://developers.cloudflare.com/1.1.1.1/privacy/public-dns-resolver/',
    },
    cleanbrowsing: {
      name: 'CleanBrowsing Family Filter',
      blocks: 'Stricter: also blocks sites that mix in adult content, such as Reddit, and VPNs and proxies, and turns on safe search.',
      servers: ['185.228.168.168', '185.228.169.168', '2a0d:2a00:1::', '2a0d:2a00:2::'],
      tls: 'family-filter-dns.cleanbrowsing.org',
      https: 'https://doh.cleanbrowsing.org/doh/family-filter/',
      privacy: 'https://cleanbrowsing.org/privacy',
    },
  };

  // Firefox's own default (161): the sites of Mozilla's where no extension runs.
  const FIREFOX_RESTRICTED = [
    'accounts-static.cdn.mozilla.net', 'accounts.firefox.com', 'addons.cdn.mozilla.net', 'addons.mozilla.org',
    'api.accounts.firefox.com', 'content.cdn.mozilla.net', 'discovery.addons.mozilla.org', 'oauth.accounts.firefox.com',
    'profile.accounts.firefox.com', 'support.mozilla.org', 'sync.services.mozilla.com',
  ].join(',');

  const ORDER = Object.keys(BROWSERS);

  function normalize(selection = {}) {
    const browsers = ORDER.filter(b => (selection.browsers || ORDER).includes(b));
    const protections = new Set(selection.protections || PROTECTIONS.map(p => p.id));
    protections.add('install');
    const dns = selection.dns || null;
    if (dns && !Object.hasOwn(DNS, dns)) throw new Error(`Unknown DNS service: ${dns}`);
    return { browsers, protections, dns };
  }

  /** The policies for one browser, as { PolicyName: value }, in a stable order. */
  function policiesFor(browser, selection) {
    const b = BROWSERS[browser];
    if (!b) throw new Error(`Unknown browser: ${browser}`);
    const { protections: on, dns } = normalize(selection);
    const p = {};
    if (b.family === 'chromium') {
      const store = STORES[b.store];
      if (on.has('install')) p.ExtensionInstallForcelist = [`${store.id};${store.updateUrl}`];
      if (on.has('private')) {
        p[browser === 'edge' ? 'InPrivateModeAvailability' : 'IncognitoModeAvailability'] = 1;
        if (browser === 'brave') p.TorDisabled = true; // Brave's private windows with Tor
      }
      if (on.has('devtools')) p.DeveloperToolsAvailability = 2;
      if (on.has('profiles')) {
        p.BrowserGuestModeEnabled = false;
        p[browser === 'edge' ? 'BrowserAddProfileEnabled' : 'BrowserAddPersonEnabled'] = false;
      }
    } else {
      if (on.has('install')) {
        p.ExtensionSettings = {
          [STORES.firefox.id]: {
            installation_mode: 'force_installed',
            install_url: STORES.firefox.installUrl,
            private_browsing: true,
          },
        };
        // A person can put preferences in their profile that keep every
        // extension, or this one, off chosen sites. Locked, those don't count.
        p.Preferences = {
          'extensions.webextensions.restrictedDomains': { Value: FIREFOX_RESTRICTED, Status: 'locked' },
          [`extensions.quarantineIgnoredByUser.${STORES.firefox.id}`]: { Value: true, Status: 'locked' },
        };
      }
      if (on.has('private')) p.DisablePrivateBrowsing = true;
      if (on.has('devtools')) p.DisableDeveloperTools = true;
      if (on.has('firefoxExtras')) {
        p.BlockAboutConfig = true;
        p.BlockAboutProfiles = true;
        p.DisableSafeMode = true;
      }
    }
    // The browser's own encrypted DNS would skip the computer's DNS, so it's
    // locked to the same service, with no fallback to an unfiltered one.
    if (dns && b.family === 'chromium') {
      p.DnsOverHttpsMode = 'secure';
      p.DnsOverHttpsTemplates = DNS[dns].https;
    } else if (dns) {
      p.DNSOverHTTPS = { Enabled: true, ProviderURL: DNS[dns].https, Fallback: false, Locked: true };
    }
    return p;
  }

  // ── Windows: a .reg file ─────────────────────────────────

  const regString = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const regDword = n => 'dword:' + (n >>> 0).toString(16).padStart(8, '0');
  const regValue = v => (typeof v === 'boolean' ? regDword(v ? 1 : 0) : typeof v === 'number' ? regDword(v) : regString(v));

  /** Registry keys → values for one browser: [[keyPath, [[name, value], …]], …]. */
  function registryFor(browser, selection) {
    const base = 'HKEY_LOCAL_MACHINE\\' + BROWSERS[browser].windows;
    const keys = new Map([[base, []]]);
    const add = (key, name, value) => { if (!keys.has(key)) keys.set(key, []); keys.get(key).push([name, value]); };
    for (const [name, value] of Object.entries(policiesFor(browser, selection))) {
      if (Array.isArray(value)) {
        // A list is a subkey with values "1", "2", …
        value.forEach((v, i) => add(`${base}\\${name}`, String(i + 1), v));
      } else if (value && typeof value === 'object') {
        // Firefox reads nested keys as nested objects (WindowsGPOParser), so
        // ExtensionSettings needs no JSON string.
        for (const [id, settings] of Object.entries(value)) {
          if (settings && typeof settings === 'object') {
            for (const [k, v] of Object.entries(settings)) add(`${base}\\${name}\\${id}`, k, v);
          } else {
            add(`${base}\\${name}`, id, settings); // DNSOverHTTPS: its settings are the values
          }
        }
      } else {
        add(base, name, value);
      }
    }
    return [...keys].filter(([, values]) => values.length);
  }

  function toReg(selection) {
    const lines = ['Windows Registry Editor Version 5.00', ''];
    for (const browser of normalize(selection).browsers) {
      lines.push(`; ${BROWSERS[browser].name}`);
      for (const [key, values] of registryFor(browser, selection)) {
        lines.push(`[${key}]`);
        for (const [name, value] of values) lines.push(`${regString(name)}=${regValue(value)}`);
        lines.push('');
      }
    }
    // .reg files are read as UTF-16 or ANSI; the content is ASCII, and Windows
    // line endings keep Notepad and regedit happy.
    return lines.join('\r\n');
  }

  /**
   * The .reg that removes what toReg writes: each value it set ("name"=-), and
   * the Firefox keys that are Kairos's own ([-key]). Other values stay, but a
   * .reg can't look first: what was under the same names before is gone.
   */
  function toUndoReg(selection) {
    const lines = ['Windows Registry Editor Version 5.00', ''];
    for (const browser of normalize(selection).browsers) {
      lines.push(`; ${BROWSERS[browser].name}`);
      for (const [key, values] of registryFor(browser, selection)) {
        if (key.includes('\\Preferences\\') || key.endsWith('\\ExtensionSettings\\' + STORES.firefox.id)) {
          lines.push(`[-${key}]`);
        } else {
          lines.push(`[${key}]`);
          for (const [name] of values) lines.push(`${regString(name)}=-`);
        }
        lines.push('');
      }
    }
    return lines.join('\r\n');
  }

  // ── Linux and Firefox: JSON ──────────────────────────────

  /** Chromium-family managed policy file (Linux). */
  function toChromiumJson(browser, selection) {
    if (BROWSERS[browser].family !== 'chromium') throw new Error(`${browser} isn't a Chromium browser`);
    return JSON.stringify(policiesFor(browser, selection), null, 2) + '\n';
  }

  /** Firefox policies.json. */
  function toFirefoxJson(selection) {
    return JSON.stringify({ policies: policiesFor('firefox', selection) }, null, 2) + '\n';
  }

  /**
   * A POSIX shell script that writes the files (run with sudo), or with --undo
   * removes them. Chromium-family browsers get their own kairos.json in each
   * managed/ folder, so other policy files are untouched. Firefox has a single
   * policies.json: an existing one is kept as policies.json.kairos-backup and
   * merged with Kairos's policies (python3). --undo takes out only what is
   * still Kairos's, and puts back what was there under the same names.
   */
  function toLinuxScript(selection) {
    const { browsers } = normalize(selection);
    const q = s => `'${s}'`; // paths and JSON below contain no single quotes
    const lines = [
      '#!/bin/sh',
      '# Kairos lock-in for Linux. Run as root:  sudo sh kairos-lock-in.sh',
      '# To undo:                               sudo sh kairos-lock-in.sh --undo',
      `# Browsers: ${browsers.map(b => BROWSERS[b].name).join(', ')}. Restart them afterwards.`,
      'set -eu',
      'if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo." >&2; exit 1; fi',
      'umask 022',
      'undo=0; [ "${1:-}" = "--undo" ] && undo=1',
      '# These browsers use the extension list of the last file only.',
      'check() {',
      '  for f in "$1"/*; do',
      '    case "$f" in */kairos.json) continue ;; esac',
      '    if grep -qs ExtensionInstallForcelist "$f"; then',
      '      echo "Warning: $f also installs extensions, and the browser follows only one of the two files. Put both lists in $1/kairos.json, and take the list out of the other file." >&2',
      '    fi',
      '  done',
      '}',
      '',
    ];
    for (const b of browsers.filter(x => BROWSERS[x].family === 'chromium')) {
      lines.push(`# ${BROWSERS[b].name}`);
      for (const { dir, ifCommand } of BROWSERS[b].linux) {
        const file = q(`${dir}/kairos.json`);
        const cond = ifCommand ? `elif ${ifCommand.map(c => `command -v ${c} >/dev/null 2>&1`).join(' || ')}; then` : 'else';
        lines.push(
          `if [ "$undo" = 1 ]; then rm -f ${file}`,
          `${cond} mkdir -p ${q(dir)} && cat > ${file} <<'KAIROS_JSON'`,
          toChromiumJson(b, selection).trimEnd(),
          'KAIROS_JSON',
          `check ${q(dir)}`,
          'fi',
        );
      }
      lines.push('');
    }
    if (browsers.includes('firefox')) {
      const dir = BROWSERS.firefox.linux[0].dir;
      lines.push(
        '# Firefox (every package but Flatpak reads this folder)',
        `ff=${q(dir + '/policies.json')}`,
        'if [ -f "$ff" ] && ! { [ -f "$ff.kairos" ] && cmp -s "$ff" "$ff.kairos"; } && ! command -v python3 >/dev/null 2>&1; then',
        '  if [ "$undo" = 0 ] || [ -f "$ff.kairos" ]; then',
        '    echo "python3 is needed to change $ff, which has other policies too. Change it by hand (see the lock-in guide)." >&2; exit 1',
        '  fi',
        'fi',
        "merge() { python3 - \"$1\" \"$ff\" \"$ff.kairos\" \"$ff.kairos-backup\" <<'KAIROS_PY'",
        'import json, os, sys',
        'step, out, mine, backup = sys.argv[1:]',
        'def load(path):',
        '    text = open(path).read() if os.path.exists(path) else ""',
        '    return json.loads(text) if text.strip() else {}',
        'data, old = load(out), load(backup)',
        'ours, before = load(mine)["policies"], old.get("policies", {})',
        'pol = data.setdefault("policies", {})',
        'def change(now, new, was):',
        '    for k, v in new.items():',
        '        if step == "add":',
        '            now[k] = v',
        '        elif now.get(k) == v:',
        '            if k in was: now[k] = was[k]',
        '            else: del now[k]',
        'for k in ("ExtensionSettings", "Preferences"):',
        '    new = ours.pop(k, {})',
        '    if step == "add" or k in pol:',
        '        change(pol.setdefault(k, {}), new, before.get(k, {}))',
        '        if not pol[k] and k not in before: del pol[k]',
        'change(pol, ours, before)',
        'if step == "undo" and not pol and "policies" not in old: del data["policies"]',
        'if step == "undo" and data == old:',
        '    if os.path.exists(backup): os.replace(backup, out)',
        '    else: os.remove(out)',
        'else:',
        '    with open(out, "w") as f:',
        '        json.dump(data, f, indent=2)',
        '        f.write("\\n")',
        'KAIROS_PY',
        '}',
        '# Take out what an earlier run put in.',
        'if [ -f "$ff.kairos" ]; then',
        '  if [ -f "$ff" ]; then',
        '    if cmp -s "$ff" "$ff.kairos" && [ ! -f "$ff.kairos-backup" ]; then rm -f "$ff"; else merge undo; fi',
        '  fi',
        '  rm -f "$ff.kairos" "$ff.kairos-backup"',
        'fi',
        'if [ "$undo" = 0 ]; then',
        `  mkdir -p ${q(dir)}`,
        "  cat > \"$ff.kairos\" <<'KAIROS_JSON'",
        toFirefoxJson(selection).trimEnd(),
        'KAIROS_JSON',
        '  if [ -f "$ff" ]; then cp -p "$ff" "$ff.kairos-backup"; merge add; else cp "$ff.kairos" "$ff"; fi',
        'fi',
        '',
      );
    }
    lines.push(
      'if [ "$undo" = 1 ]; then echo "Kairos is no longer locked in. Restart your browsers.";',
      'else echo "Done. Restart your browsers, then check chrome://policy, edge://policy, brave://policy or about:policies."; fi',
      '',
    );
    return lines.join('\n');
  }

  // ── macOS: a configuration profile ───────────────────────

  const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function plist(value, indent) {
    const pad = '\t'.repeat(indent);
    if (value === true) return `${pad}<true/>`;
    if (value === false) return `${pad}<false/>`;
    if (typeof value === 'number') return `${pad}<integer>${value}</integer>`;
    if (typeof value === 'string') return `${pad}<string>${xml(value)}</string>`;
    if (Array.isArray(value)) {
      return [`${pad}<array>`, ...value.map(v => plist(v, indent + 1)), `${pad}</array>`].join('\n');
    }
    return [
      `${pad}<dict>`,
      ...Object.entries(value).flatMap(([k, v]) => [`${pad}\t<key>${xml(k)}</key>`, plist(v, indent + 1)]),
      `${pad}</dict>`,
    ].join('\n');
  }

  /**
   * A configuration profile with one payload per browser (the payload type is
   * the browser's preference domain). `uuid` makes the payload UUIDs; pass a
   * fixed function for reproducible output in tests.
   */
  function toMobileconfig(selection, uuid = () => root.crypto.randomUUID().toUpperCase()) {
    const content = normalize(selection).browsers.map(browser => {
      const b = BROWSERS[browser];
      const policies = policiesFor(browser, selection);
      return {
        PayloadType: b.mac,
        PayloadIdentifier: `com.kairosblocker.lockin.${browser}`,
        PayloadUUID: uuid(),
        PayloadVersion: 1,
        PayloadDisplayName: `Kairos in ${b.name}`,
        ...(b.family === 'firefox' ? { EnterprisePoliciesEnabled: true } : {}),
        ...policies,
      };
    });
    const profile = {
      PayloadContent: content,
      PayloadDescription: 'Installs Kairos in your browsers so it can’t be removed or turned off. Remove this profile to undo it.',
      PayloadDisplayName: 'Kairos Lock-in',
      PayloadIdentifier: 'com.kairosblocker.lockin',
      PayloadOrganization: 'Kairos',
      PayloadRemovalDisallowed: true,
      PayloadScope: 'System',
      PayloadType: 'Configuration',
      PayloadUUID: uuid(),
      PayloadVersion: 1,
    };
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      plist(profile, 0),
      '</plist>',
      '',
    ].join('\n');
  }

  const api = {
    STORES, BROWSERS, PROTECTIONS, DNS,
    normalize, policiesFor, registryFor,
    toReg, toUndoReg, toChromiumJson, toFirefoxJson, toLinuxScript, toMobileconfig,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KairosLockin = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
