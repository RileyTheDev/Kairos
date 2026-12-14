// ES module (loaded by boot.js once Kairos and the profiles are ready).
async function main() {
  const U = globalThis.Kairos;
  const $ = id => document.getElementById(id);

  const all = await browser.storage.local.get(null);
  const redacted = U.clone(all);
  const s = redacted[U.STORAGE_KEYS.SETTINGS];
  // The report is meant to be shared: no password or recovery-code hashes.
  if (s && s.passwordHash) s.passwordHash = '(set)';
  if (s && s.recoveryHash) s.recoveryHash = '(set)';
  $('storage').textContent = JSON.stringify(redacted, null, 2);

  const settings = U.normalizeSettings(all[U.STORAGE_KEYS.SETTINGS]);
  const effective = Object.fromEntries(U.getProfiles(settings).map(p => [p.id, U.getEffectiveConfig(settings, p.id)]));
  $('effective').textContent = JSON.stringify(effective, null, 2);

  $('check-btn').addEventListener('click', async () => {
    const out = $('selector-results');
    out.textContent = 'Checking…';
    const tabs = (await browser.tabs.query({})).filter(t => t.url && U.findProfileForUrl(t.url, settings));
    out.textContent = tabs.length ? '' : 'No tabs with a managed site are open.';
    const onlyEnabled = $('enabled-only').checked;

    for (const tab of tabs) {
      let res;
      try {
        res = await browser.tabs.sendMessage(tab.id, { type: 'selectorReport' });
      } catch {
        res = null;
      }
      const h = document.createElement('h3');
      h.textContent = res ? `${res.url}  ·  page: ${res.page || 'other'}` : `${tab.url} (reload this tab so the extension can talk to it)`;
      out.append(h);
      if (!res) continue;
      const profile = U.getProfile(res.siteId, settings);
      const config = effective[res.siteId];
      const features = U.getFeatures(profile, settings);

      const table = document.createElement('table');
      table.innerHTML = '<tr><th>Feature</th><th>On</th><th>Selector</th><th>Matches</th></tr>';
      for (const [key, rows] of Object.entries(res.report)) {
        if (onlyEnabled && !config.toggles[key]) continue;
        rows.forEach((r, i) => {
          const tr = document.createElement('tr');
          const cells = [
            i === 0 ? features[key].label : '',
            i === 0 ? (config.toggles[key] ? 'yes' : 'no') : '',
            r.selector,
            r.valid ? String(r.count) : 'invalid',
          ];
          for (const c of cells) {
            const td = document.createElement('td');
            td.textContent = c;
            tr.append(td);
          }
          tr.lastChild.className = !r.valid ? 'bad' : r.count ? 'ok' : 'none';
          table.append(tr);
        });
      }
      out.append(table);
    }
  });
}

main();
