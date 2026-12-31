//! Applying and undoing the registry changes. Works on any `Registry`, so it
//! is tested with the in-memory one.
//!
//! Rules (Stage D, 5.6): read every value before writing it and record what
//! was there; a value already set to what Kairos wants is left as it is (and
//! undo leaves it too); undo puts back each previous value unless someone
//! changed it since; a list (the forcelist) keeps other entries where they are.

use crate::lockin::Selection;
use crate::plan::{self, RegChange, RegData};
use crate::registry::Registry;
use crate::state::{undo_plan, Entry, State, Undo};
use crate::{Report, Result};

/// Reads the registry and works out every entry, without writing anything.
/// `old` is an earlier setup being changed: where its values are still there,
/// its record of previous values is kept, so undo still restores what was there
/// before Kairos Locker.
pub fn prepare(reg: &dyn Registry, selection: &Selection, old: Option<&State>) -> Result<State> {
    let mut state = State::new("windows", selection.clone());
    if let Some(o) = old {
        state.created = o.created.clone();
    }
    for change in plan::windows(selection) {
        let key = change.key().to_string();
        let mut k = String::new();
        for part in key.split('\\') {
            if !k.is_empty() {
                k.push('\\');
            }
            k.push_str(part);
            if plan::may_create(&k) && !reg.key_exists(&k)? && !state.created.iter().any(|c| c.eq_ignore_ascii_case(&k)) {
                state.created.push(k.clone());
            }
        }
        let (name, data) = match &change {
            RegChange::Value { name, data, .. } => (name.clone(), data.clone()),
            RegChange::ListEntry { data, .. } => {
                let want = RegData::Sz(data.clone());
                let values = reg.values(&key)?;
                // Reuse the entry from an earlier setup, or one that already
                // holds Kairos (possibly with another update URL), or take
                // the lowest free number.
                let earlier = old.and_then(|o| {
                    o.entries.iter().find_map(|e| match e {
                        Entry::Reg { key: k2, name, written, .. }
                            if k2.eq_ignore_ascii_case(&key) && *written == want && values.contains(&(name.clone(), want.clone())) =>
                        {
                            Some(name.clone())
                        }
                        _ => None,
                    })
                });
                let id = data.split(';').next().unwrap_or_default();
                let existing = values.iter().find_map(|(n, d)| match d {
                    RegData::Sz(s) if s == data || s.split(';').next() == Some(id) => Some(n.clone()),
                    _ => None,
                });
                let name = earlier.or(existing).unwrap_or_else(|| {
                    let used: Vec<u64> = values.iter().filter_map(|(n, _)| n.parse().ok()).collect();
                    (1..).find(|n| !used.contains(n)).unwrap().to_string()
                });
                (name, want)
            }
        };
        let current = reg.get(&key, &name)?;
        let mut entry = Entry::Reg { browser: change.browser().to_string(), key, name, written: data, previous: current };
        // Changing an earlier setup: what was there before Kairos Locker.
        let target = entry.target();
        let Entry::Reg { previous, .. } = &mut entry else { unreachable!() };
        let ours = |e: &Entry| matches!(e, Entry::Reg { written, .. } if Some(written) == previous.as_ref());
        if let Some(Entry::Reg { previous: earlier, .. }) = old.and_then(|o| o.still_ours(&target, ours)) {
            *previous = earlier.clone();
        }
        state.entries.push(entry);
    }
    Ok(state)
}

/// Writes the prepared entries, and undoes entries of `old` that the new
/// setup no longer has.
pub fn write(reg: &mut dyn Registry, state: &State, old: Option<&State>) -> Result<Report> {
    let mut report = Report::default();
    if let Some(o) = old {
        let keep: Vec<String> = state.entries.iter().map(Entry::target).collect();
        let dropped: Vec<Entry> = o.entries.iter().filter(|e| !keep.contains(&e.target())).cloned().collect();
        undo_entries(reg, &dropped, &mut report)?;
        // Browsers read an empty key as an empty policy; what's still needed
        // is created again below.
        remove_empty(reg, &o.created)?;
    }
    for e in &state.entries {
        if let Entry::Reg { key, name, written, .. } = e {
            if reg.get(key, name)?.as_ref() == Some(written) {
                report.already.push(e.describe());
            } else {
                reg.set(key, name, written)?;
                report.changed.push(e.describe());
            }
        }
    }
    Ok(report)
}

/// Undoes a setup: restores every previous value, then removes keys Kairos
/// Locker created if they're empty.
pub fn undo(reg: &mut dyn Registry, state: &State) -> Result<Report> {
    let mut report = Report::default();
    undo_entries(reg, &state.entries, &mut report)?;
    remove_empty(reg, &state.created)?;
    Ok(report)
}

/// Removes the keys Kairos Locker created that are empty, deepest first.
fn remove_empty(reg: &mut dyn Registry, created: &[String]) -> Result<()> {
    let mut created = created.to_vec();
    created.sort_by_key(|k| std::cmp::Reverse(k.matches('\\').count()));
    for k in created {
        reg.delete_key_if_empty(&k)?;
    }
    Ok(())
}

fn undo_entries(reg: &mut dyn Registry, entries: &[Entry], report: &mut Report) -> Result<()> {
    let mut lists = Vec::new();
    let plan = undo_plan(entries.iter().filter(|e| matches!(e, Entry::Reg { .. })), |e| {
        let Entry::Reg { key, name, written, .. } = e else { return Ok(false) };
        Ok(reg.get(key, name)?.as_ref() == Some(written))
    })?;
    for u in plan {
        let e = match u {
            Undo::Restore(e) => e,
            Undo::Already(e) => {
                report.already.push(e.describe());
                continue;
            }
            Undo::LeaveAlone(e) => {
                report.left_alone.push(e.describe());
                continue;
            }
        };
        let Entry::Reg { key, name, previous, .. } = e else { continue };
        match previous {
            Some(p) => reg.set(key, name, p)?,
            None => reg.delete(key, name)?,
        }
        report.changed.push(e.describe());
        if name.chars().all(|c| c.is_ascii_digit()) && !lists.contains(key) {
            lists.push(key.clone());
        }
    }
    for key in lists {
        close_gaps(reg, &key)?;
    }
    Ok(())
}

/// Chrome reads a list's values "1", "2", … and stops at the first missing
/// number, so removing Kairos's entry mustn't leave a gap before others'.
/// Later entries move down, in the same order.
fn close_gaps(reg: &mut dyn Registry, key: &str) -> Result<()> {
    let mut numbered: Vec<(u64, RegData)> =
        reg.values(key)?.into_iter().filter_map(|(n, d)| n.parse().ok().map(|n| (n, d))).collect();
    numbered.sort_by_key(|(n, _)| *n);
    for (i, (n, d)) in numbered.into_iter().enumerate() {
        let want = i as u64 + 1;
        if n != want {
            reg.set(key, &want.to_string(), &d)?;
            reg.delete(key, &n.to_string())?;
        }
    }
    Ok(())
}

/// For the status screen: entries whose value is no longer what was written.
pub fn check(reg: &dyn Registry, state: &State) -> Result<Vec<String>> {
    let mut changed = Vec::new();
    for e in &state.entries {
        if let Entry::Reg { key, name, written, .. } = e {
            if reg.get(key, name)?.as_ref() != Some(written) {
                changed.push(e.describe());
            }
        }
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lockin;
    use crate::registry::MemRegistry;

    const CHROME: &str = "SOFTWARE\\Policies\\Google\\Chrome";

    fn sel(browsers: &[&str], protections: &[&str]) -> Selection {
        Selection {
            browsers: browsers.iter().map(|s| s.to_string()).collect(),
            protections: protections.iter().map(|s| s.to_string()).collect(),
            dns: None,
            password: None,
            settings: None,
            settings_locked: false,
            guard: false,
            guard_first_run: 5,
        }
        .normalized()
        .unwrap()
    }

    fn apply(reg: &mut MemRegistry, s: &Selection, old: Option<&State>) -> State {
        let state = prepare(reg, s, old).unwrap();
        state.validate().unwrap();
        write(reg, &state, old).unwrap();
        state
    }

    #[test]
    fn what_someone_else_put_there_since_is_kept() {
        let list = format!("{CHROME}\\ExtensionInstallForcelist");
        let other = RegData::Sz("aaaabbbbccccddddeeeeffffgggghhhh;https://example.com".into());
        let mut reg = MemRegistry::default();
        let first = prepare(&reg, &sel(&["chrome"], &["private"]), None).unwrap();
        write(&mut reg, &first, None).unwrap();
        // Another tool takes number 1 and sets a policy its own way.
        reg.set(&list, "1", &other).unwrap();
        reg.set(CHROME, "IncognitoModeAvailability", &RegData::Dword(2)).unwrap();
        let second = prepare(&reg, &sel(&["chrome"], &["private", "devtools"]), Some(&first)).unwrap();
        write(&mut reg, &second, Some(&first)).unwrap();
        assert_eq!(reg.get(&list, "1").unwrap(), Some(other.clone()));
        assert!(matches!(reg.get(&list, "2").unwrap(), Some(RegData::Sz(s)) if s.starts_with("jfgf")));
        undo(&mut reg, &second).unwrap();
        assert_eq!(reg.values(&list).unwrap(), [("1".to_string(), other)]);
        assert_eq!(reg.values(CHROME).unwrap(), [("incognitomodeavailability".to_string(), RegData::Dword(2))]);
    }

    #[test]
    fn apply_then_undo_leaves_an_empty_registry_as_it_was() {
        let mut reg = MemRegistry::default();
        reg.set("SOFTWARE\\Policies", "x", &RegData::Dword(0)).unwrap();
        let before = reg.clone();
        let all = sel(&["chrome", "edge", "brave", "firefox"], &["private", "devtools", "profiles", "firefoxExtras"]);
        let state = apply(&mut reg, &all, None);
        assert_eq!(reg.get(CHROME, "DeveloperToolsAvailability").unwrap(), Some(RegData::Dword(2)));
        assert_eq!(
            reg.get(&format!("{CHROME}\\ExtensionInstallForcelist"), "1").unwrap(),
            Some(RegData::Sz("jfgfnaajlfliffbgoonabobnpghkkknp;https://clients2.google.com/service/update2/crx".into()))
        );
        assert!(!state.created.iter().any(|k| k.eq_ignore_ascii_case("SOFTWARE\\Policies")));
        let r = undo(&mut reg, &state).unwrap();
        assert!(r.left_alone.is_empty());
        assert_eq!(reg, before);
    }

    #[test]
    fn existing_policies_are_restored_and_matching_ones_left_alone() {
        let mut reg = MemRegistry::default();
        reg.set(CHROME, "IncognitoModeAvailability", &RegData::Dword(0)).unwrap();
        reg.set(CHROME, "DeveloperToolsAvailability", &RegData::Dword(2)).unwrap();
        reg.set(CHROME, "HomepageLocation", &RegData::Sz("https://example.org".into())).unwrap();
        let before = reg.clone();
        let state = apply(&mut reg, &sel(&["chrome"], &["private", "devtools"]), None);
        assert_eq!(reg.get(CHROME, "IncognitoModeAvailability").unwrap(), Some(RegData::Dword(1)));
        let dev = state.entries.iter().find(|e| e.describe().ends_with("DeveloperToolsAvailability")).unwrap();
        assert!(dev.already_set());
        undo(&mut reg, &state).unwrap();
        assert_eq!(reg, before);
    }

    #[test]
    fn forcelist_takes_the_next_free_number_and_undo_closes_the_gap() {
        let list = format!("{CHROME}\\ExtensionInstallForcelist");
        let mut reg = MemRegistry::default();
        reg.set(&list, "1", &RegData::Sz("aaaa;https://example.org/crx".into())).unwrap();
        reg.set(&list, "3", &RegData::Sz("cccc;https://example.org/crx".into())).unwrap();
        let state = apply(&mut reg, &sel(&["chrome"], &[]), None);
        assert!(reg.get(&list, "2").unwrap().unwrap() != RegData::Sz("aaaa;https://example.org/crx".into()));
        assert_eq!(reg.values(&list).unwrap().len(), 3);
        undo(&mut reg, &state).unwrap();
        assert_eq!(reg.get(&list, "1").unwrap(), Some(RegData::Sz("aaaa;https://example.org/crx".into())));
        assert_eq!(reg.get(&list, "2").unwrap(), Some(RegData::Sz("cccc;https://example.org/crx".into())));
        assert_eq!(reg.get(&list, "3").unwrap(), None);
    }

    #[test]
    fn forcelist_reuses_an_existing_kairos_entry() {
        let list = format!("{CHROME}\\ExtensionInstallForcelist");
        let mut reg = MemRegistry::default();
        reg.set(&list, "1", &RegData::Sz("other;u".into())).unwrap();
        reg.set(&list, "2", &RegData::Sz("jfgfnaajlfliffbgoonabobnpghkkknp;https://old.example/crx".into())).unwrap();
        let before = reg.clone();
        let state = apply(&mut reg, &sel(&["chrome"], &[]), None);
        assert_eq!(reg.values(&list).unwrap().len(), 2);
        assert!(matches!(&state.entries[0], Entry::Reg { name, .. } if name == "2"));
        undo(&mut reg, &state).unwrap();
        assert_eq!(reg, before);
    }

    #[test]
    fn a_value_changed_since_is_left_alone() {
        let mut reg = MemRegistry::default();
        let state = apply(&mut reg, &sel(&["chrome"], &["devtools"]), None);
        reg.set(CHROME, "DeveloperToolsAvailability", &RegData::Dword(1)).unwrap();
        assert_eq!(check(&reg, &state).unwrap().len(), 1);
        let r = undo(&mut reg, &state).unwrap();
        assert_eq!(r.left_alone.len(), 1);
        assert_eq!(reg.get(CHROME, "DeveloperToolsAvailability").unwrap(), Some(RegData::Dword(1)));
    }

    #[test]
    fn changing_a_setup_keeps_the_original_previous_values() {
        let mut reg = MemRegistry::default();
        reg.set(CHROME, "IncognitoModeAvailability", &RegData::Dword(0)).unwrap();
        let before = reg.clone();
        let first = apply(&mut reg, &sel(&["chrome", "edge"], &["private", "devtools"]), None);
        // Drop Edge and developer tools, add profiles.
        let second = apply(&mut reg, &sel(&["chrome"], &["private", "profiles"]), Some(&first));
        assert_eq!(reg.get(CHROME, "DeveloperToolsAvailability").unwrap(), None);
        assert!(!reg.values("SOFTWARE\\Policies\\Microsoft\\Edge").unwrap().iter().any(|(n, _)| n == "inprivatemodeavailability"));
        assert_eq!(reg.get(CHROME, "BrowserGuestModeEnabled").unwrap(), Some(RegData::Dword(0)));
        undo(&mut reg, &second).unwrap();
        assert_eq!(reg, before);
    }

    #[test]
    fn family_safe_dns_is_one_rule_and_turning_it_off_or_undoing_it_removes_it() {
        const PARAMS: &str = "SYSTEM\\CurrentControlSet\\Services\\Dnscache\\Parameters";
        let mut reg = MemRegistry::default();
        reg.set("SOFTWARE\\Policies", "x", &RegData::Dword(0)).unwrap();
        reg.set(PARAMS, "ServiceDll", &RegData::Sz("dnsrslvr.dll".into())).unwrap();
        let before = reg.clone();
        let plain = sel(&["chrome", "firefox"], &[]);
        let with_dns = Selection { dns: Some("cloudflare".into()), ..plain.clone() };
        let first = apply(&mut reg, &with_dns, None);
        let rules = |reg: &MemRegistry| reg.keys.keys().filter(|k| k.contains("dnspolicyconfig\\")).count();
        assert_eq!(rules(&reg), 1);
        assert!(!first.created.iter().any(|k| k.eq_ignore_ascii_case(PARAMS)));
        // Off again: no rule and no empty key left behind.
        let second = apply(&mut reg, &plain, Some(&first));
        assert!(!reg.keys.keys().any(|k| k.contains("dnspolicyconfig") || k.contains("dnsoverhttps")));
        undo(&mut reg, &second).unwrap();
        assert_eq!(reg, before);
        let state = apply(&mut reg, &with_dns, None);
        undo(&mut reg, &state).unwrap();
        assert_eq!(reg, before);
    }

    #[test]
    fn an_edited_state_record_is_refused() {
        let mut reg = MemRegistry::default();
        let mut state = apply(&mut reg, &sel(&["chrome"], &[]), None);
        state.entries.push(Entry::Reg {
            browser: "chrome".into(),
            key: "SYSTEM\\CurrentControlSet\\Services\\X".into(),
            name: "Start".into(),
            written: RegData::Dword(4),
            previous: None,
        });
        assert!(state.validate().is_err());
        let mut state = apply(&mut reg, &sel(&["chrome"], &[]), None);
        state.created.push("SOFTWARE\\Policies".into());
        assert!(state.validate().is_err());
        let _ = lockin::data();
    }

    #[test]
    fn the_password_is_one_value_per_browser_and_undo_removes_it() {
        let mut reg = MemRegistry::default();
        // Always there on Windows, so never Kairos Locker's to remove.
        reg.keys.insert("software".into(), Default::default());
        reg.keys.insert("software\\policies".into(), Default::default());
        let before = reg.clone();
        let hash = format!("pbkdf2$210000${}${}", "a".repeat(32), "b".repeat(64));
        let s = Selection { password: Some(hash.clone()), ..sel(&["edge", "firefox"], &[]) };
        let state = apply(&mut reg, &s, None);
        for key in [
            "SOFTWARE\\Policies\\Microsoft\\Edge\\3rdparty\\extensions\\gnejdmmphcmlonfchikkonagphnfhakl\\policy",
            "SOFTWARE\\Policies\\Mozilla\\Firefox\\3rdparty\\Extensions\\kairos@rileyeldridge.com",
        ] {
            assert_eq!(reg.get(key, "passwordHash").unwrap(), Some(RegData::Sz(hash.clone())), "{key}");
            assert_eq!(reg.values(key).unwrap().len(), 1);
        }
        undo(&mut reg, &state).unwrap();
        assert_eq!(reg, before);
    }
}
