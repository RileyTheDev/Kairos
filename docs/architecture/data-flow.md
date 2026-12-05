# Data flow

## Opening a page on a managed site

```
Firefox navigates tab → https://www.instagram.com/explore/
   │
   ├─ background: webNavigation.onBeforeNavigate (frameId 0)
   │     profile = findProfileForUrl(url, settings)       → instagram
   │     config  = getEffectiveConfig(settings, 'instagram')
   │     matchNavigation(url, config, profile)            → { block, reason: 'explore' }
   │     tabs.update(tab, blocked.html?reason=explore&site=instagram)
   │     (history on?) recordHistory(…, { block: true })
   │
   └─ (if not blocked) content scripts at document_start:
         hide.js       settings → <style id="kairos-hide"> + data-kairos-page
         text-hide.js  label rules → data-kairos-hidden on matching posts
         tracker.js    checkTab → background (blocks on already-open tabs)
                       heartbeat every 15 s while visible
```

## Time

```
tracker.js ── heartbeat {siteId, seconds≤60} ──▶ background
                                                   │ (history on) recordHistory
                                                   │ updateTime: addUsage → timeStatus
                                                   │   warn → notification (once per period)
                                                   │   limit + hard → tabs.update(blocked.html?reason=time)
tracker.js ◀── status {state, canGrace, …} ────────┘
   limit + soft → overlay (shadow DOM): grace (confirm cost) / continue 5 min
```

Writes to each storage key go through a per-key promise queue in the background, so heartbeats from several tabs can't overwrite one another.

**Grace:** `takeGrace` adds `gracePeriodMinutes` to today's allowance and `graceMinutes × multiplier` to `pendingDebtMinutes`, which `rollPeriod` turns into tomorrow's `debtMinutes`. The weekly cap counts grace timestamps from the last 7 days.

## Settings

```
settings page (unlocked) ── storage.local.set(settings) ──▶ storage.onChanged
                                                                ├─ background: refresh cache, re-register custom-site scripts
                                                                ├─ hide.js / text-hide.js: rebuild
                                                                └─ tracker.js: checkTab + refresh overlay
```

Changes that only tighten — the popup's "Turn on", the element picker, adding a custom site — are written without the password. Everything else lives behind the lock screen.

## Element picker

```
popup click → scripting.executeScript(picker.js)   (activeTab: no extra permission)
picker: hover/click → selector → {type:'addRule', selector, label}
background: findProfileForUrl(sender.tab.url) → addCustomRule → storage
hide.js on every tab of that site picks the new rule up immediately
```

## Custom sites

```
"Manage this site" / "Add a site" → permissions.request({origins})  (in the click handler)
→ addCustomSite → storage
background: storage.onChanged / permissions.onAdded
→ scripting.registerContentScripts({ id: 'kairos-custom-sites', matches: granted origins, js: core, hide, text-hide, tracker })
```

## Weekly report

An hourly alarm checks: history on, weekly report on, Sunday, after 18:00, not already sent this week (`history.lastWeeklyReport`). The notification opens Settings → Insights.
