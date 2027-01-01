//! Applying and undoing the policy files on Linux. Every path is joined to
//! `root` ("/" normally, a temporary folder in tests).
//!
//! Chromium-family browsers: Kairos Locker owns `kairos.json` in each managed/
//! folder; an existing one is recorded and put back on undo. Of a policy set in
//! several files, these browsers use only the last file's, so other files'
//! extension lists are added to Kairos Locker's, under a name that comes last
//! if one of theirs would (LAST). Firefox: one
//! policies.json, merged key by key, other policies untouched, with a copy of
//! the original kept as policies.json.kairos-locker-backup.

use crate::dns;
use crate::fsutil::{read_opt, remove_opt, write_atomic};
use crate::lockin::Selection;
use crate::plan::{self, FileChange};
use crate::state::{undo_plan, Entry, State, Undo};
use crate::{Report, Result};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

pub const BACKUP_SUFFIX: &str = ".kairos-locker-backup";

/// The real file, so that a link keeps pointing at it.
fn at(root: &Path, path: &str) -> PathBuf {
    let p = root.join(path.trim_start_matches('/'));
    std::fs::canonicalize(&p).unwrap_or(p)
}

const USUAL: &str = "/policies/managed/kairos.json";
const LAST: &str = "/policies/managed/zz-kairos.json";
const LIST: &str = "ExtensionInstallForcelist";

/// The other name a Chromium-family file may get.
pub fn last_name(path: &str) -> String {
    path.replace(USUAL, LAST)
}

/// The policies other files in the same folder set, by file name, in the order
/// the browser reads them.
fn others(root: &Path, path: &str, mine: &Map<String, Value>) -> Result<Vec<(String, Map<String, Value>)>> {
    let folder = root.join(path.trim_start_matches('/')).parent().map(Path::to_path_buf).unwrap_or_default();
    let mut out = vec![];
    for f in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        if [USUAL, LAST].iter().any(|n| n.ends_with(&format!("/{name}"))) || name.contains("kairos-locker-tmp") || !f.path().is_file() {
            continue;
        }
        let text = String::from_utf8_lossy(&std::fs::read(f.path()).map_err(|e| format!("Couldn't read {}: {e}", f.path().display()))?).into_owned();
        match serde_json::from_str(&text) {
            Ok(Value::Object(m)) => out.push((name, m)),
            // The browser may be less strict about it.
            _ if mine.keys().any(|k| k != MANAGED_STORAGE && text.contains(&format!("\"{k}\""))) => {
                return Err(format!("{} sets browser policies but isn't valid JSON. Fix or remove it, then try again.", f.path().display()));
            }
            _ => {}
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn overrides(theirs: &Map<String, Value>, mine: &Map<String, Value>) -> bool {
    mine.keys().any(|k| k != MANAGED_STORAGE && theirs.contains_key(k))
}

/// Kairos Locker's file, so that it counts and other files' extensions stay.
fn beside_others(root: &Path, path: String, contents: String) -> Result<(String, String)> {
    if !path.ends_with(USUAL) {
        return Ok((path, contents));
    }
    let Ok(Value::Object(mut mine)) = serde_json::from_str(&contents) else { return Ok((path, contents)) };
    let others = others(root, &path, &mine)?;
    let after = |name: &str| others.iter().filter(|(n, m)| n.as_str() > name && overrides(m, &mine)).map(|o| o.0.clone()).next_back();
    let path = if after("kairos.json").is_some() { last_name(&path) } else { path };
    if let Some(n) = after("zz-kairos.json") {
        let dir = path.trim_end_matches("/zz-kairos.json");
        return Err(format!("{dir}/{n} would override Kairos's policies. Rename it so it comes earlier in the alphabet, or remove it, then try again."));
    }
    // Of theirs, only the last list counted until now.
    if let (Some(Value::Array(list)), Some(theirs)) =
        (mine.get_mut(LIST), others.iter().filter_map(|(_, m)| m.get(LIST)?.as_array()).next_back())
    {
        let id = |v: &Value| v.as_str().unwrap_or_default().split(';').next().unwrap_or_default().to_string();
        for x in theirs {
            if !list.iter().any(|y| id(y) == id(x)) {
                list.push(x.clone());
            }
        }
    }
    Ok((path, plan::chromium_json(&mine)))
}

/// Does another file now override this one, or list extensions it lacks?
fn overridden(root: &Path, path: &str, written: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or_default();
    let Ok(Value::Object(mine)) = serde_json::from_str(written) else { return false };
    if ![USUAL, LAST].iter().any(|n| path.ends_with(n)) {
        return false;
    }
    let Ok(others) = others(root, path, &mine) else { return true };
    let list = |m: &Map<String, Value>| m.get(LIST).and_then(Value::as_array).cloned().unwrap_or_default();
    let last = others.iter().rev().map(|o| list(&o.1)).find(|l| !l.is_empty()).unwrap_or_default();
    let id = |v: &Value| v.as_str().unwrap_or_default().split(';').next().unwrap_or_default().to_string();
    others.iter().any(|(n, m)| n.as_str() > name && overrides(m, &mine))
        || last.iter().any(|x| !list(&mine).iter().any(|y| id(y) == id(x)))
}

/// Reads policies.json; an empty file counts as no policies. A file that
/// isn't JSON stops everything: Kairos Locker won't overwrite it.
fn read_policies(file: &Path) -> Result<Option<Value>> {
    let Some(text) = read_opt(file)? else { return Ok(None) };
    if text.trim().is_empty() {
        return Ok(Some(Value::Object(Map::new())));
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| {
        format!("{} isn't valid JSON ({e}). Fix or remove it, then try again.", file.display())
    })?;
    if !v.is_object() {
        return Err(format!("{} isn't a policies file. Fix or remove it, then try again.", file.display()));
    }
    Ok(Some(v))
}

/// Firefox keeps each extension's managed storage in 3rdparty → Extensions →
/// its ID; `sub` is the ID, so other extensions' settings stay.
const MANAGED_STORAGE: &str = "3rdparty";

fn get_policy<'a>(doc: &'a Value, policy: &str, sub: Option<&str>) -> Option<&'a Value> {
    let mut v = doc.get("policies")?.get(policy)?;
    if policy == MANAGED_STORAGE {
        v = v.get("Extensions")?;
    }
    match sub {
        Some(s) => v.get(s),
        None => Some(v),
    }
}

fn set_policy(doc: &mut Value, policy: &str, sub: Option<&str>, value: Option<&Value>) {
    if let (MANAGED_STORAGE, Some(id)) = (policy, sub) {
        let object = |v: Option<&Value>| v.and_then(Value::as_object).cloned().unwrap_or_default();
        let mut section = object(get_policy(doc, policy, None));
        match value {
            Some(v) => section.insert(id.into(), v.clone()),
            None => section.shift_remove(id),
        };
        let mut all = object(doc.get("policies").and_then(|p| p.get(policy)));
        if section.is_empty() {
            all.shift_remove("Extensions");
        } else {
            all.insert("Extensions".into(), Value::Object(section));
        }
        let all = (!all.is_empty()).then_some(Value::Object(all));
        return set_whole_policy(doc, policy, None, all.as_ref());
    }
    set_whole_policy(doc, policy, sub, value)
}

fn set_whole_policy(doc: &mut Value, policy: &str, sub: Option<&str>, value: Option<&Value>) {
    let root = doc.as_object_mut().expect("object");
    let pols = root.entry("policies").or_insert_with(|| Value::Object(Map::new()));
    if !pols.is_object() {
        *pols = Value::Object(Map::new());
    }
    let pols = pols.as_object_mut().unwrap();
    match (sub, value) {
        (None, Some(v)) => {
            pols.insert(policy.into(), v.clone());
        }
        (None, None) => {
            pols.shift_remove(policy);
        }
        (Some(s), v) => {
            let container = pols.entry(policy).or_insert_with(|| Value::Object(Map::new()));
            if !container.is_object() {
                *container = Value::Object(Map::new());
            }
            let c = container.as_object_mut().unwrap();
            match v {
                Some(v) => {
                    c.insert(s.into(), v.clone());
                }
                None => {
                    c.shift_remove(s);
                    if c.is_empty() {
                        pols.shift_remove(policy);
                    }
                }
            }
        }
    }
}

pub fn prepare(root: &Path, selection: &Selection, has_command: &dyn Fn(&str) -> bool, old: Option<&State>) -> Result<State> {
    let mut state = State::new("linux", selection.clone());
    if let Some(o) = old {
        state.created = o.created.clone();
    }
    for change in plan::linux(selection, has_command, dns::manager(root)) {
        match change {
            FileChange::Own { browser, path, contents } => {
                let (path, contents) = beside_others(root, path, contents)?;
                let current = read_opt(&at(root, &path))?;
                // What was there before Kairos Locker, if its own is there now.
                let ours = |e: &Entry| matches!(e, Entry::File { written, .. } if Some(written) == current.as_ref());
                let previous = match old.and_then(|o| o.still_ours(&format!("file:{path}"), ours)) {
                    Some(Entry::File { previous, .. }) => previous.clone(),
                    _ => current,
                };
                state.entries.push(Entry::File { browser, path, written: contents, previous });
            }
            FileChange::FirefoxMerge { browser, path, policies } => {
                let doc = read_policies(&at(root, &path))?;
                if doc.is_none() && !state.created.contains(&path) {
                    state.created.push(path.clone());
                }
                let doc = doc.unwrap_or_else(|| Value::Object(Map::new()));
                for (policy, value) in policies {
                    let subs: Vec<(Option<String>, Value)> = match (&*policy, &value) {
                        ("ExtensionSettings" | "Preferences", Value::Object(m)) => m.iter().map(|(k, v)| (Some(k.clone()), v.clone())).collect(),
                        (MANAGED_STORAGE, Value::Object(m)) => {
                            let ids = m.get("Extensions").and_then(Value::as_object).cloned().unwrap_or_default();
                            ids.into_iter().map(|(k, v)| (Some(k), v)).collect()
                        }
                        _ => vec![(None, value.clone())],
                    };
                    for (sub, written) in subs {
                        let previous = get_policy(&doc, &policy, sub.as_deref()).cloned();
                        let mut e = Entry::FirefoxPolicy {
                            browser: browser.clone(),
                            path: path.clone(),
                            policy: policy.clone(),
                            sub,
                            written,
                            previous,
                        };
                        let target = e.target();
                        let Entry::FirefoxPolicy { previous, .. } = &mut e else { unreachable!() };
                        let ours = |e: &Entry| matches!(e, Entry::FirefoxPolicy { written, .. } if Some(written) == previous.as_ref());
                        if let Some(Entry::FirefoxPolicy { previous: p0, .. }) = old.and_then(|o| o.still_ours(&target, ours)) {
                            *previous = p0.clone();
                        }
                        state.entries.push(e);
                    }
                }
            }
        }
    }
    Ok(state)
}

pub fn write(root: &Path, state: &State, old: Option<&State>) -> Result<Report> {
    let mut report = Report::default();
    if let Some(o) = old {
        let keep: Vec<String> = state.entries.iter().map(Entry::target).collect();
        let dropped: Vec<Entry> = o.entries.iter().filter(|e| !keep.contains(&e.target())).cloned().collect();
        undo_entries(root, &dropped, &[], &mut report)?;
    }
    // Chromium-family files.
    for e in &state.entries {
        if let Entry::File { path, written, .. } = e {
            let file = at(root, path);
            if read_opt(&file)?.as_deref() == Some(written.as_str()) {
                report.already.push(e.describe());
            } else {
                write_atomic(&file, written.as_bytes())?;
                report.changed.push(e.describe());
            }
        }
    }
    // Firefox: one read and one write per policies.json.
    for path in firefox_paths(&state.entries) {
        let file = at(root, &path);
        let original = read_policies(&file)?;
        let mut doc = original.clone().unwrap_or_else(|| Value::Object(Map::new()));
        for e in state.entries.iter().filter(|e| matches!(e, Entry::FirefoxPolicy { path: p, .. } if *p == path)) {
            let Entry::FirefoxPolicy { policy, sub, written, .. } = e else { continue };
            if get_policy(&doc, policy, sub.as_deref()) == Some(written) {
                report.already.push(e.describe());
            } else {
                set_policy(&mut doc, policy, sub.as_deref(), Some(written));
                report.changed.push(e.describe());
            }
        }
        if original.as_ref() != Some(&doc) {
            let backup = at(root, &format!("{path}{BACKUP_SUFFIX}"));
            if let Some(text) = read_opt(&file)? {
                // A file Kairos Locker made itself has no original to keep.
                if !state.created.contains(&path) && read_opt(&backup)?.is_none() {
                    write_atomic(&backup, text.as_bytes())?;
                }
            }
            write_atomic(&file, plan::pretty_json(&doc).as_bytes())?;
        }
    }
    Ok(report)
}

fn firefox_paths(entries: &[Entry]) -> Vec<String> {
    let mut paths: Vec<String> = Vec::new();
    for e in entries {
        if let Entry::FirefoxPolicy { path, .. } = e {
            if !paths.contains(path) {
                paths.push(path.clone());
            }
        }
    }
    paths
}

pub fn undo(root: &Path, state: &State) -> Result<Report> {
    let mut report = Report::default();
    undo_entries(root, &state.entries, &state.created, &mut report)?;
    Ok(report)
}

/// `created`: files that didn't exist before; removed if nothing else is in them.
fn undo_entries(root: &Path, entries: &[Entry], created: &[String], report: &mut Report) -> Result<()> {
    let plan = undo_plan(entries.iter().filter(|e| matches!(e, Entry::File { .. })), |e| {
        let Entry::File { path, written, .. } = e else { return Ok(false) };
        Ok(read_opt(&at(root, path))?.as_ref() == Some(written))
    })?;
    for u in plan {
        match u {
            Undo::Already(e) => report.already.push(e.describe()),
            Undo::LeaveAlone(e) => report.left_alone.push(e.describe()),
            Undo::Restore(e) => {
                let Entry::File { path, previous, .. } = e else { continue };
                let file = at(root, path);
                match previous {
                    Some(p) => write_atomic(&file, p.as_bytes())?,
                    None => remove_opt(&file)?,
                }
                report.changed.push(e.describe());
            }
        }
    }
    for path in firefox_paths(entries) {
        let file = at(root, &path);
        let Some(mut doc) = read_policies(&file)? else {
            for e in entries.iter().filter(|e| matches!(e, Entry::FirefoxPolicy { path: p, .. } if *p == path)) {
                report.left_alone.push(e.describe());
            }
            continue;
        };
        let before = doc.clone();
        let plan = undo_plan(entries.iter().filter(|e| matches!(e, Entry::FirefoxPolicy { path: p, .. } if *p == path)), |e| {
            let Entry::FirefoxPolicy { policy, sub, written, .. } = e else { return Ok(false) };
            Ok(get_policy(&doc, policy, sub.as_deref()) == Some(written))
        })?;
        for u in plan {
            match u {
                Undo::Already(e) => report.already.push(e.describe()),
                Undo::LeaveAlone(e) => report.left_alone.push(e.describe()),
                Undo::Restore(e) => {
                    let Entry::FirefoxPolicy { policy, sub, previous, .. } = e else { continue };
                    set_policy(&mut doc, policy, sub.as_deref(), previous.as_ref());
                    report.changed.push(e.describe());
                }
            }
        }
        let empty = doc.get("policies").and_then(Value::as_object).is_none_or(|p| p.is_empty())
            && doc.as_object().is_some_and(|o| o.len() <= 1);
        let backup = at(root, &format!("{path}{BACKUP_SUFFIX}"));
        if created.contains(&path) && empty {
            remove_opt(&file)?;
        } else if doc != before {
            // Put the original text back when the content is the same again,
            // so even its formatting is as it was.
            let original = read_opt(&backup)?;
            let same = original.as_deref().map(|t| {
                if t.trim().is_empty() {
                    empty
                } else {
                    serde_json::from_str::<Value>(t).ok().as_ref() == Some(&doc)
                }
            });
            match (original, same) {
                (Some(text), Some(true)) => write_atomic(&file, text.as_bytes())?,
                _ => write_atomic(&file, plan::pretty_json(&doc).as_bytes())?,
            }
        }
        // The backup has done its job once the file matches it again.
        if let Some(text) = read_opt(&backup)? {
            if read_opt(&file)?.as_deref() == Some(text.as_str()) {
                remove_opt(&backup)?;
            }
        }
    }
    Ok(())
}

/// For the status screen: entries whose value is no longer what was written.
pub fn check(root: &Path, state: &State) -> Result<Vec<String>> {
    let mut changed = Vec::new();
    for e in &state.entries {
        let ok = match e {
            Entry::File { path, written, .. } => {
                read_opt(&at(root, path))?.as_deref() == Some(written.as_str()) && !overridden(root, path, written)
            }
            Entry::FirefoxPolicy { path, policy, sub, written, .. } => {
                let doc = read_policies(&at(root, path)).ok().flatten();
                doc.as_ref().and_then(|d| get_policy(d, policy, sub.as_deref())) == Some(written)
            }
            Entry::Reg { .. } => true,
        };
        if !ok {
            changed.push(e.describe());
        }
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lockin;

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

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "kairos-locker-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn apply(root: &Path, s: &Selection, old: Option<&State>) -> State {
        let state = prepare(root, s, &|_| false, old).unwrap();
        state.validate().unwrap();
        write(root, &state, old).unwrap();
        state
    }

    /// Every file under root, with its contents.
    fn snapshot(root: &Path) -> Vec<(String, String)> {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, root, out);
                } else {
                    out.push((p.strip_prefix(root).unwrap().display().to_string(), std::fs::read_to_string(&p).unwrap()));
                }
            }
        }
        let mut out = Vec::new();
        walk(root, root, &mut out);
        out.sort();
        out
    }

    const FF: &str = "etc/firefox/policies/policies.json";

    fn scratch() -> PathBuf {
        let root = std::env::temp_dir().join(format!("kairos-locker-files-{}", crate::ops::new_run_id()));
        std::fs::create_dir_all(root.join("etc/opt/chrome/policies/managed")).unwrap();
        root
    }

    #[test]
    fn other_files_keep_their_extensions_and_do_not_override_kairos() {
        let (theirs, id) = ("aaaabbbbccccddddeeeeffffgggghhhh;https://example.com", "jfgfnaajlfliffbgoonabobnpghkkknp");
        for (other, name) in [("a.json", "kairos.json"), ("other.json", "zz-kairos.json")] {
            let root = scratch();
            let dir = root.join("etc/opt/chrome/policies/managed");
            std::fs::write(dir.join(other), format!(r#"{{"ExtensionInstallForcelist":["{theirs}","{id};x"]}}"#)).unwrap();
            std::fs::write(dir.join("zzz-unrelated.json"), r#"{"HomepageLocation":"https://example.com"}"#).unwrap();
            let s = prepare(&root, &sel(&["chrome"], &[]), &|_| false, None).unwrap();
            s.validate().unwrap();
            write(&root, &s, None).unwrap();
            let mine: Value = serde_json::from_str(&std::fs::read_to_string(dir.join(name)).unwrap()).unwrap();
            let list = mine[LIST].as_array().unwrap();
            assert_eq!((list.len(), list[1].as_str()), (2, Some(theirs)), "{other}");
            assert!(check(&root, &s).unwrap().is_empty());
            // Asking again changes nothing.
            let again = prepare(&root, &sel(&["chrome"], &[]), &|_| false, Some(&s)).unwrap();
            assert_eq!(again.entries, s.entries);
            // A file added later that overrides it, or adds an extension, shows.
            std::fs::write(dir.join("zzz.json"), r#"{"ExtensionInstallForcelist":[]}"#).unwrap();
            assert_eq!(check(&root, &s).unwrap().len(), 1);
            assert!(prepare(&root, &sel(&["chrome"], &[]), &|_| false, Some(&s)).unwrap_err().contains("zzz.json"));
            std::fs::write(dir.join("zzz.json"), "{ExtensionInstallForcelist").unwrap();
            assert!(check(&root, &s).unwrap().is_empty());
            std::fs::write(dir.join("zzz.json"), "{\"ExtensionInstallForcelist\":").unwrap();
            assert!(prepare(&root, &sel(&["chrome"], &[]), &|_| false, None).is_err());
            std::fs::remove_file(dir.join("zzz.json")).unwrap();
            undo(&root, &s).unwrap();
            assert!(!dir.join(name).exists() && dir.join(other).exists());
            std::fs::remove_dir_all(&root).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_policies_file_stays_a_link() {
        let root = scratch();
        let (dir, real) = (root.join("etc/firefox/policies"), root.join("real.json"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&real, r#"{"policies":{"X":1}}"#).unwrap();
        std::os::unix::fs::symlink(&real, dir.join("policies.json")).unwrap();
        let s = prepare(&root, &sel(&["firefox"], &[]), &|_| false, None).unwrap();
        write(&root, &s, None).unwrap();
        assert!(std::fs::read_to_string(&real).unwrap().contains("force_installed"));
        undo(&root, &s).unwrap();
        assert_eq!(std::fs::read_to_string(&real).unwrap(), r#"{"policies":{"X":1}}"#);
        assert!(std::fs::symlink_metadata(dir.join("policies.json")).unwrap().is_symlink());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn fresh_apply_writes_what_packages_lockin_writes_and_undo_removes_it() {
        let root = tmp();
        let all = sel(&["chrome", "edge", "brave", "firefox"], &["private", "devtools", "profiles", "firefoxExtras"]);
        let state = apply(&root, &all, None);
        let golden = &lockin::data().golden;
        assert_eq!(
            std::fs::read_to_string(root.join("etc/opt/chrome/policies/managed/kairos.json")).unwrap(),
            golden.chromium_json["chrome"].as_str().unwrap()
        );
        assert_eq!(std::fs::read_to_string(root.join(FF)).unwrap(), golden.firefox_json);
        assert!(check(&root, &state).unwrap().is_empty());
        let r = undo(&root, &state).unwrap();
        assert!(r.left_alone.is_empty());
        assert_eq!(snapshot(&root), vec![]);
    }

    #[test]
    fn firefox_merge_keeps_other_policies_and_restores_the_file_exactly() {
        let root = tmp();
        let original = "{\n    \"policies\": {\"DisableTelemetry\": true, \"DisableDeveloperTools\": false,\n  \"ExtensionSettings\": {\"other@example.org\": {\"installation_mode\": \"blocked\"}}}\n}\n";
        std::fs::create_dir_all(root.join("etc/firefox/policies")).unwrap();
        std::fs::write(root.join(FF), original).unwrap();
        let state = apply(&root, &sel(&["firefox"], &["devtools"]), None);
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(root.join(FF)).unwrap()).unwrap();
        assert_eq!(doc["policies"]["DisableTelemetry"], true);
        assert_eq!(doc["policies"]["DisableDeveloperTools"], true);
        assert_eq!(doc["policies"]["ExtensionSettings"]["other@example.org"]["installation_mode"], "blocked");
        assert_eq!(doc["policies"]["ExtensionSettings"]["kairos@rileyeldridge.com"]["installation_mode"], "force_installed");
        assert!(root.join(format!("{FF}{BACKUP_SUFFIX}")).exists());
        undo(&root, &state).unwrap();
        assert_eq!(std::fs::read_to_string(root.join(FF)).unwrap(), original);
        assert!(!root.join(format!("{FF}{BACKUP_SUFFIX}")).exists());
    }

    #[test]
    fn an_empty_policies_file_is_treated_as_no_policies() {
        let root = tmp();
        std::fs::create_dir_all(root.join("etc/firefox/policies")).unwrap();
        std::fs::write(root.join(FF), "\n").unwrap();
        let state = apply(&root, &sel(&["firefox"], &[]), None);
        undo(&root, &state).unwrap();
        assert_eq!(std::fs::read_to_string(root.join(FF)).unwrap(), "\n");
    }

    #[test]
    fn a_broken_policies_file_stops_before_any_change() {
        let root = tmp();
        std::fs::create_dir_all(root.join("etc/firefox/policies")).unwrap();
        std::fs::write(root.join(FF), "{ not json").unwrap();
        assert!(prepare(&root, &sel(&["chrome", "firefox"], &[]), &|_| false, None).is_err());
        assert_eq!(snapshot(&root).len(), 1);
    }

    #[test]
    fn an_existing_kairos_json_is_put_back() {
        let root = tmp();
        let f = root.join("etc/opt/chrome/policies/managed/kairos.json");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(&f, "{\"from\": \"the lock-in script\"}\n").unwrap();
        let before = snapshot(&root);
        let state = apply(&root, &sel(&["chrome"], &[]), None);
        undo(&root, &state).unwrap();
        assert_eq!(snapshot(&root), before);
    }

    #[test]
    fn changed_since_is_left_alone() {
        let root = tmp();
        let state = apply(&root, &sel(&["firefox"], &["devtools"]), None);
        let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(root.join(FF)).unwrap()).unwrap();
        doc["policies"]["DisableDeveloperTools"] = Value::Bool(false);
        std::fs::write(root.join(FF), doc.to_string()).unwrap();
        assert_eq!(check(&root, &state).unwrap().len(), 1);
        let r = undo(&root, &state).unwrap();
        assert_eq!(r.left_alone.len(), 1);
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(root.join(FF)).unwrap()).unwrap();
        assert_eq!(doc["policies"]["DisableDeveloperTools"], false);
        assert!(doc["policies"].get("ExtensionSettings").is_none());
    }

    #[test]
    fn family_safe_dns_is_one_file_and_changing_or_undoing_it_leaves_nothing() {
        let root = tmp();
        std::fs::create_dir_all(root.join("etc")).unwrap();
        std::fs::write(root.join("etc/resolv.conf"), "nameserver 127.0.0.53\n").unwrap();
        let before = snapshot(&root);
        let with = |d: Option<&str>| Selection { dns: d.map(str::to_string), ..sel(&["chrome", "firefox"], &[]) };
        let conf = root.join("etc/systemd/resolved.conf.d/kairos-locker.conf");

        let first = apply(&root, &with(Some("cloudflare")), None);
        assert!(std::fs::read_to_string(&conf).unwrap().contains("DNS=1.1.1.3#family.cloudflare-dns.com "));
        assert!(std::fs::read_to_string(root.join(FF)).unwrap().contains("DNSOverHTTPS"));
        let second = apply(&root, &with(Some("cleanbrowsing")), Some(&first));
        assert!(std::fs::read_to_string(&conf).unwrap().contains("DNS=185.228.168.168#"));
        let third = apply(&root, &with(None), Some(&second));
        assert!(!conf.exists());
        assert!(!std::fs::read_to_string(root.join(FF)).unwrap().contains("DNSOverHTTPS"));
        undo(&root, &third).unwrap();
        assert_eq!(snapshot(&root), before);
    }

    #[test]
    fn family_safe_dns_covers_only_the_browsers_when_nothing_known_is_in_charge() {
        let root = tmp();
        let s = Selection { dns: Some("cloudflare".into()), ..sel(&["chrome"], &[]) };
        let state = apply(&root, &s, None);
        assert_eq!(state.entries.len(), 1);
        assert!(snapshot(&root)[0].1.contains("DnsOverHttpsTemplates"));
    }

    #[test]
    fn changing_a_setup_then_undoing_restores_the_original() {
        let root = tmp();
        std::fs::create_dir_all(root.join("etc/firefox/policies")).unwrap();
        let original = "{\"policies\": {\"DisablePrivateBrowsing\": false}}";
        std::fs::write(root.join(FF), original).unwrap();
        let first = apply(&root, &sel(&["chrome", "firefox"], &["private", "devtools"]), None);
        let second = apply(&root, &sel(&["firefox"], &["private", "firefoxExtras"]), Some(&first));
        assert!(!root.join("etc/opt/chrome/policies/managed/kairos.json").exists());
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(root.join(FF)).unwrap()).unwrap();
        assert!(doc["policies"].get("DisableDeveloperTools").is_none());
        assert_eq!(doc["policies"]["DisableSafeMode"], true);
        undo(&root, &second).unwrap();
        assert_eq!(std::fs::read_to_string(root.join(FF)).unwrap(), original);
    }

    #[test]
    fn the_password_goes_beside_other_managed_storage_and_undo_restores_it() {
        let hash = |c: &str| format!("pbkdf2$210000${}${}", c.repeat(32), c.repeat(64));
        let root = tmp();
        let ff = root.join("etc/firefox/policies/policies.json");
        std::fs::create_dir_all(ff.parent().unwrap()).unwrap();
        let original = "{\"policies\": {\"3rdparty\": {\"Extensions\": {\"other@example.org\": {\"a\": 1}}}}}\n";
        std::fs::write(&ff, original).unwrap();
        let s = Selection { password: Some(hash("a")), ..sel(&["chrome", "firefox"], &[]) };
        let first = apply(&root, &s, None);
        let read = |p: &Path| serde_json::from_str::<Value>(&std::fs::read_to_string(p).unwrap()).unwrap();
        let ext = |v: Value| v["policies"]["3rdparty"]["Extensions"].clone();
        assert_eq!(ext(read(&ff))["other@example.org"]["a"], 1);
        assert_eq!(ext(read(&ff))["kairos@rileyeldridge.com"]["passwordHash"], hash("a").as_str());
        let chrome = read(&root.join("etc/opt/chrome/policies/managed/kairos.json"));
        assert_eq!(chrome["3rdparty"]["extensions"]["jfgfnaajlfliffbgoonabobnpghkkknp"]["passwordHash"], hash("a").as_str());
        // A new password replaces it; nothing counts as changed by someone else.
        let second = apply(&root, &Selection { password: Some(hash("b")), ..s }, Some(&first));
        assert!(check(&root, &second).unwrap().is_empty());
        assert_eq!(ext(read(&ff))["kairos@rileyeldridge.com"]["passwordHash"], hash("b").as_str());
        undo(&root, &second).unwrap();
        assert_eq!(std::fs::read_to_string(&ff).unwrap(), original);
        assert!(!root.join("etc/opt/chrome/policies/managed/kairos.json").exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
