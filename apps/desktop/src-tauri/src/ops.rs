//! Status, apply and remove on this computer: what the CLI and the window
//! call. Apply and remove need administrator rights (or a test root).

use crate::lockin::{self, Selection};
use crate::state::{self, Entry, State};
use crate::{apply_linux, apply_windows, changelog, detect, dns, fsutil, managed, plan, Report, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Where changes go: "/" on a real system, a temporary folder in tests
/// (Linux only; the registry has no such thing).
#[derive(Debug, Clone)]
pub struct Ctx {
    pub root: PathBuf,
}

impl Ctx {
    pub fn system() -> Ctx {
        Ctx { root: PathBuf::from("/") }
    }
    pub fn is_test_root(&self) -> bool {
        self.root != Path::new("/")
    }
}

pub fn os() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn unsupported() -> String {
    "On a Mac, lock Kairos in with a configuration profile: open Kairos's settings, then General → Security → Lock Kairos in.".into()
}

#[cfg(windows)]
fn with_registry<T>(f: impl FnOnce(&mut dyn crate::registry::Registry) -> Result<T>) -> Result<T> {
    let mut reg = crate::registry::WinRegistry::new();
    f(&mut reg)
}

#[cfg(not(windows))]
fn with_registry<T>(_f: impl FnOnce(&mut dyn crate::registry::Registry) -> Result<T>) -> Result<T> {
    Err("The registry exists only on Windows.".into())
}

// ── Status ───────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub os: String,
    pub version: String,
    pub admin: bool,
    /// Present when Kairos Locker has locked Kairos in on this computer.
    pub locked: Option<Locked>,
    /// Browsers with policies Kairos Locker didn't write: an organization's,
    /// another tool's, or the lock-in file from Kairos's settings.
    pub other_policies: Vec<String>,
    /// How an organization manages this computer, if one does.
    pub managed_by: Option<String>,
    /// What earlier runs changed.
    pub log: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Locked {
    pub applied_at: u64,
    pub locker_version: String,
    pub selection: Selection,
    pub browsers: Vec<BrowserStatus>,
    pub dns: Option<DnsStatus>,
    /// Whether the guard is running, when it was chosen.
    pub guard_running: Option<bool>,
}

/// Family-safe DNS, when it was chosen.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsStatus {
    pub name: String,
    /// The whole computer, or (false) only its browsers.
    pub computer: bool,
    pub changed: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub browser: String,
    pub name: String,
    /// Values that are no longer what Kairos Locker wrote.
    pub changed: Vec<String>,
}

pub fn status(ctx: &Ctx) -> Result<Status> {
    let os = os();
    let mut status = Status {
        os: os.into(),
        version: env!("CARGO_PKG_VERSION").into(),
        admin: crate::elevate::is_admin(),
        locked: None,
        other_policies: vec![],
        managed_by: managed::by(&ctx.root).map(str::to_string),
        log: changelog::read(&state::path(&ctx.root)),
    };
    if os == "macos" {
        return Ok(status);
    }
    let st = state::load(&state::path(&ctx.root))?;
    let changed = match (&st, os) {
        (Some(s), "windows") => with_registry(|reg| apply_windows::check(reg, s))?,
        (Some(s), _) => apply_linux::check(&ctx.root, s)?,
        (None, _) => vec![],
    };
    status.other_policies = other_policies(ctx, st.as_ref())?;
    if let Some(s) = st {
        let changed_for = |owner: &str| -> Vec<String> {
            s.entries.iter().filter(|e| e.browser() == owner).map(Entry::describe).filter(|d| changed.contains(d)).collect()
        };
        status.locked = Some(Locked {
            dns: s.selection.dns.as_deref().and_then(dns::service).map(|d| DnsStatus {
                name: d.name.clone(),
                computer: s.entries.iter().any(|e| e.browser() == dns::OWNER),
                changed: changed_for(dns::OWNER),
            }),
            guard_running: (s.selection.guard && !ctx.is_test_root()).then(guard_running),
            applied_at: s.applied_at,
            locker_version: s.locker_version.clone(),
            browsers: s
                .selection
                .browsers
                .iter()
                .map(|b| BrowserStatus {
                    browser: b.clone(),
                    name: lockin::browser(b).map(|x| x.name).unwrap_or_default(),
                    changed: changed_for(b),
                })
                .collect(),
            selection: s.selection,
        });
    }
    Ok(status)
}

/// Browsers with policies that aren't in the state record.
fn other_policies(ctx: &Ctx, st: Option<&State>) -> Result<Vec<String>> {
    let ours: Vec<String> = st.map(|s| s.entries.iter().map(Entry::target).collect()).unwrap_or_default();
    let mut out = Vec::new();
    for id in lockin::browser_ids() {
        let b = lockin::browser(&id).unwrap();
        let foreign = if os() == "windows" {
            with_registry(|reg| {
                let mut keys = vec![b.windows.clone()];
                keys.push(format!("{}\\ExtensionInstallForcelist", b.windows));
                for k in keys {
                    for (name, _) in reg.values(&k)? {
                        let target = format!("reg:{}\\{}", k.to_ascii_lowercase(), name.to_ascii_lowercase());
                        if !ours.contains(&target) {
                            return Ok(true);
                        }
                    }
                }
                Ok(false)
            })?
        } else if b.family == "firefox" {
            let path = format!("{}/policies.json", b.linux[0].dir);
            let text = fsutil::read_opt(&ctx.root.join(path.trim_start_matches('/')))?.unwrap_or_default();
            let doc: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
            doc.get("policies").and_then(|p| p.as_object()).is_some_and(|p| {
                p.iter().any(|(k, v)| match v.as_object() {
                    Some(m) if k == "ExtensionSettings" || k == "Preferences" => {
                        m.keys().any(|id| !ours.contains(&format!("ff:{path}:{k}:{id}")))
                    }
                    Some(m) if k == "3rdparty" => {
                        let ids = m.get("Extensions").and_then(|x| x.as_object());
                        ids.is_some_and(|x| x.keys().any(|id| !ours.contains(&format!("ff:{path}:{k}:{id}"))))
                    }
                    _ => !ours.contains(&format!("ff:{path}:{k}:")),
                })
            })
        } else {
            b.linux.iter().any(|d| {
                let dir = ctx.root.join(d.dir.trim_start_matches('/'));
                std::fs::read_dir(&dir).into_iter().flatten().flatten().any(|f| {
                    let path = format!("{}/{}", d.dir, f.file_name().to_string_lossy());
                    path.ends_with(".json") && !ours.contains(&format!("file:{path}"))
                })
            })
        };
        if foreign {
            out.push(b.name);
        }
    }
    Ok(out)
}

// ── Apply and remove ─────────────────────────────────────

fn check_rights(ctx: &Ctx) -> Result<()> {
    let admin = crate::elevate::is_admin();
    if ctx.is_test_root() && admin {
        return Err("--root is for tests and can't be used as administrator.".into());
    }
    if !ctx.is_test_root() && !admin {
        return Err("Applying needs administrator rights.".into());
    }
    if ctx.is_test_root() && os() == "windows" {
        return Err("--root works only on Linux.".into());
    }
    Ok(())
}

pub fn apply(ctx: &Ctx, selection: &Selection) -> Result<Report> {
    if os() == "macos" {
        return Err(unsupported());
    }
    check_rights(ctx)?;
    let selection = selection.normalized()?;
    let file = state::path(&ctx.root);
    if managed::by(&ctx.root).is_some() {
        return Err(managed::REFUSED.into());
    }
    prepare_state_folder(&file)?;
    let _one = one_at_a_time(&file);
    let old = state::load(&file)?;
    // Changing a setup without naming a new password keeps the one it has.
    let mut selection = selection;
    if selection.password.is_none() {
        selection.password = old.as_ref().and_then(|o| o.selection.password.clone());
    }
    // The same for the settings copy, which needs a password beside it.
    if selection.settings.is_none() {
        selection.settings = old.as_ref().and_then(|o| o.selection.settings.clone());
    }
    selection.settings = selection.settings.filter(|s| !s.is_empty());
    selection.settings_locked &= selection.settings.is_some();
    if selection.settings.is_some() && selection.password.is_none() {
        return Err("Keeping Kairos's settings needs a password for Kairos.".into());
    }
    // The record is saved before anything changes (with the entries it
    // replaces, which may still be there), so a failure part-way can be undone.
    let pending = |new: &State| {
        let mut p = new.clone();
        if let Some(o) = &old {
            p.entries.extend(o.entries.iter().filter(|e| !new.entries.contains(e)).cloned());
        }
        p
    };
    let mut report = if os() == "windows" {
        with_registry(|reg| {
            let new = apply_windows::prepare(reg, &selection, old.as_ref())?;
            state::save(&file, &pending(&new))?;
            let report = apply_windows::write(reg, &new, old.as_ref())?;
            state::save(&file, &new)?;
            Ok(report)
        })
        .map(with_guard(selection.guard))?
    } else {
        let new = apply_linux::prepare(&ctx.root, &selection, &detect::has_command, old.as_ref())?;
        state::save(&file, &pending(&new))?;
        let report = apply_linux::write(&ctx.root, &new, old.as_ref())?;
        state::save(&file, &new)?;
        if ctx.is_test_root() { report } else { with_guard(selection.guard)(report) }
    };
    refresh_dns(ctx, &mut report);
    changelog::add(&file, if old.is_some() { "changed the setup" } else { "locked Kairos in" }, now(), &report);
    Ok(report)
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Installs, restarts or removes the guard, once the record it reads is saved.
/// The lock-in stands without it, so a failure is a warning.
fn with_guard(on: bool) -> impl FnOnce(Report) -> Report {
    move |mut report| {
        #[cfg(windows)]
        if let Err(e) = crate::guard_windows::set_installed(on) {
            report.warnings.push(e);
        }
        #[cfg(target_os = "linux")]
        if let Err(e) = crate::guard_linux::set_installed(on) {
            report.warnings.push(e);
        }
        #[cfg(target_os = "macos")]
        let _ = on;
        let _ = &mut report;
        report
    }
}

fn guard_running() -> bool {
    #[cfg(windows)]
    return crate::guard_windows::is_running();
    #[cfg(target_os = "linux")]
    return crate::guard_linux::is_running();
    #[cfg(target_os = "macos")]
    false
}

fn refresh_dns(ctx: &Ctx, report: &mut Report) {
    if !ctx.is_test_root() {
        report.warnings.extend(dns::refresh(&report.changed));
    }
}

pub fn remove(ctx: &Ctx) -> Result<Report> {
    if os() == "macos" {
        return Err(unsupported());
    }
    check_rights(ctx)?;
    let file = state::path(&ctx.root);
    let _one = one_at_a_time(&file);
    let st = state::load(&file)?.ok_or("Kairos Locker hasn't locked Kairos in on this computer, so there's nothing to undo.")?;
    let mut report = if os() == "windows" {
        with_registry(|reg| apply_windows::undo(reg, &st)).map(with_guard(false))?
    } else {
        let report = apply_linux::undo(&ctx.root, &st)?;
        if ctx.is_test_root() { report } else { with_guard(false)(report) }
    };
    state::delete(&file)?;
    report.still_locked = still_locked(ctx, &st.selection.browsers)?;
    if !report.still_locked.is_empty() {
        report.warnings.push(format!(
            "Other policies on this computer still lock Kairos into {}: a lock-in file from Kairos's settings, or another program's. Undo those where they came from.",
            report.still_locked.join(", ")
        ));
    }
    refresh_dns(ctx, &mut report);
    changelog::add(&file, "undid the lock-in", now(), &report);
    Ok(report)
}

/// Of these browsers, the ones where a policy still installs Kairos.
fn still_locked(ctx: &Ctx, browsers: &[String]) -> Result<Vec<String>> {
    let mut out = vec![];
    for id in browsers {
        let (Some(b), Some(kairos)) = (lockin::browser(id), lockin::extension_id(id)) else { continue };
        let there = if os() == "windows" {
            with_registry(|reg| {
                if b.family == "firefox" {
                    return reg.key_exists(&format!("{}\\ExtensionSettings\\{kairos}", b.windows));
                }
                let list = reg.values(&format!("{}\\ExtensionInstallForcelist", b.windows))?;
                Ok(list.iter().any(|(_, d)| matches!(d, plan::RegData::Sz(s) if s.split(';').next() == Some(&kairos))))
            })?
        } else {
            b.linux.iter().any(|d| {
                let dir = ctx.root.join(d.dir.trim_start_matches('/'));
                std::fs::read_dir(dir).into_iter().flatten().flatten().any(|f| {
                    let v: serde_json::Value = std::fs::read(f.path()).ok().and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or_default();
                    if b.family == "firefox" {
                        return f.file_name() == "policies.json" && v["policies"]["ExtensionSettings"][&kairos].is_object();
                    }
                    let list = v["ExtensionInstallForcelist"].as_array();
                    list.is_some_and(|l| l.iter().any(|x| x.as_str().is_some_and(|s| s.split(';').next() == Some(&kairos))))
                })
            })
        };
        if there {
            out.push(b.name);
        }
    }
    Ok(out)
}

/// Two Kairos Lockers changing things at once would mix up their records, so
/// the second waits. Not for ever: anyone who can open the file could hold it.
fn one_at_a_time(state: &Path) -> Option<std::fs::File> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(false);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    std::fs::create_dir_all(state.parent()?).ok()?;
    let f = opts.open(state.with_file_name("lock")).ok()?;
    for _ in 0..300 {
        if f.try_lock().is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Some(f)
}

/// %ProgramData%\Kairos: only administrators and the system can change it,
/// everyone can read it, even if someone made the folder first.
#[cfg(windows)]
fn prepare_state_folder(file: &Path) -> Result<()> {
    crate::winsys::protect_folder(file.parent().ok_or("No folder for the state record.")?)
}

#[cfg(not(windows))]
fn prepare_state_folder(_file: &Path) -> Result<()> {
    Ok(())
}

// ── The elevated run's result ────────────────────────────

/// What an elevated run did, saved beside the state record for the
/// non-elevated window or CLI that started it (it can't read the elevated
/// process's output on Windows).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub run_id: String,
    pub ok: bool,
    pub error: Option<String>,
    pub changed: Vec<String>,
    pub already: Vec<String>,
    pub left_alone: Vec<String>,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub still_locked: Vec<String>,
}

impl RunResult {
    pub fn new(run_id: &str, r: &Result<Report>) -> RunResult {
        match r {
            Ok(rep) => RunResult {
                run_id: run_id.into(),
                ok: true,
                error: None,
                changed: rep.changed.clone(),
                already: rep.already.clone(),
                left_alone: rep.left_alone.clone(),
                warnings: rep.warnings.clone(),
                still_locked: rep.still_locked.clone(),
            },
            Err(e) => RunResult {
                run_id: run_id.into(),
                ok: false,
                error: Some(e.clone()),
                changed: vec![],
                already: vec![],
                left_alone: vec![],
                warnings: vec![],
                still_locked: vec![],
            },
        }
    }
    pub fn into_result(self) -> Result<Report> {
        if self.ok {
            Ok(Report { changed: self.changed, already: self.already, left_alone: self.left_alone, warnings: self.warnings, still_locked: self.still_locked })
        } else {
            Err(self.error.unwrap_or_else(|| "Something went wrong.".into()))
        }
    }
}

fn last_run_path(ctx: &Ctx) -> PathBuf {
    state::path(&ctx.root).with_file_name("last-run.json")
}

pub fn save_last_run(ctx: &Ctx, r: &RunResult) -> Result<()> {
    let file = last_run_path(ctx);
    prepare_state_folder(&state::path(&ctx.root))?;
    fsutil::write_atomic(&file, plan::pretty_json(&serde_json::to_value(r).map_err(|e| e.to_string())?).as_bytes())
}

/// The result of the elevated run with this id, if it got that far.
pub fn read_last_run(ctx: &Ctx, run_id: &str) -> Option<RunResult> {
    let text = fsutil::read_opt(&last_run_path(ctx)).ok()??;
    let r: RunResult = serde_json::from_str(&text).ok()?;
    (r.run_id == run_id).then_some(r)
}

/// An id for one elevated run, so a stale result is never mistaken for it.
pub fn new_run_id() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{:x}-{:x}", t, std::process::id())
}

/// Applies or removes, asking for the administrator password if needed.
/// `args` are the CLI arguments for the elevated run (without --run-id).
pub fn elevated(ctx: &Ctx, args: Vec<String>, direct: impl FnOnce() -> Result<Report>) -> Result<Report> {
    if crate::elevate::is_admin() || ctx.is_test_root() {
        return direct();
    }
    let id = new_run_id();
    let mut args = args;
    args.extend(["--elevated".into(), "--run-id".into(), id.clone()]);
    let code = crate::elevate::run_elevated(&args)?;
    match read_last_run(ctx, &id) {
        Some(r) => r.into_result(),
        None => Err(format!("The administrator step ended without a result (exit code {code}).")),
    }
}

/// Applies, asking for the administrator password if needed. A new settings
/// copy goes to the administrator step in a temporary file.
pub fn apply_elevated(ctx: &Ctx, selection: &Selection) -> Result<Report> {
    let mut args = vec!["apply".to_string()];
    args.extend(selection.args());
    let mut file = None;
    if let Some(copy) = selection.settings.as_ref().filter(|s| !s.is_empty()) {
        if !crate::elevate::is_admin() && !ctx.is_test_root() {
            let path = std::env::temp_dir().join(format!("kairos-settings-{}.json", new_run_id()));
            fsutil::write_new(&path, copy.as_bytes())?;
            args.extend(["--settings".into(), path.to_string_lossy().into_owned()]);
            file = Some(path);
        }
    }
    let r = elevated(ctx, args, || apply(ctx, selection));
    if let Some(path) = file {
        let _ = std::fs::remove_file(path);
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_sees_the_lock_in_scripts_files_as_other_policies() {
        if crate::elevate::is_admin() {
            return;
        }
        let root = std::env::temp_dir().join(format!("kairos-locker-ops-{}", new_run_id()));
        let ctx = Ctx { root: root.clone() };
        let f = root.join("etc/opt/chrome/policies/managed/kairos.json");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(&f, "{}").unwrap();
        let s = status(&ctx).unwrap();
        assert!(s.locked.is_none());
        assert_eq!(s.other_policies, ["Chrome"]);

        let password = Some(format!("pbkdf2$600000${}${}", "a".repeat(32), "b".repeat(64)));
        let sel = Selection { browsers: vec!["chrome".into(), "firefox".into()], protections: vec![], dns: None, password, settings: None, settings_locked: false, guard: false, guard_first_run: 5 };
        apply(&ctx, &sel).unwrap();
        let s = status(&ctx).unwrap();
        assert!(s.other_policies.is_empty(), "{:?}", s.other_policies);
        assert!(s.locked.as_ref().unwrap().browsers.iter().all(|b| b.changed.is_empty()));
        remove(&ctx).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "{}");
        assert!(status(&ctx).unwrap().locked.is_none());
        assert!(remove(&ctx).is_err());
    }

    #[test]
    fn an_interrupted_change_can_still_be_undone() {
        if crate::elevate::is_admin() || os() != "linux" {
            return;
        }
        let root = std::env::temp_dir().join(format!("kairos-locker-ops-{}", new_run_id()));
        let ctx = Ctx { root: root.clone() };
        let chrome = root.join("etc/opt/chrome/policies/managed/kairos.json");
        let firefox = root.join("etc/firefox/policies/policies.json");
        let hash = |c: &str| Some(format!("pbkdf2$600000${}${}", c.repeat(32), c.repeat(64)));
        let sel = |c: &str| Selection { browsers: vec!["chrome".into(), "firefox".into()], password: hash(c), ..Default::default() };
        for step in 0..3 {
            apply(&ctx, &sel("a")).unwrap();
            let before = (std::fs::read(&chrome).unwrap(), std::fs::read(&firefox).unwrap());
            // The record as it is during the change to another password.
            let old = state::load(&state::path(&root)).unwrap().unwrap();
            apply(&ctx, &sel("b")).unwrap();
            let mut pending = state::load(&state::path(&root)).unwrap().unwrap();
            pending.entries.extend(old.entries.iter().filter(|e| !pending.entries.contains(e)).cloned().collect::<Vec<_>>());
            state::save(&state::path(&root), &pending).unwrap();
            // The power went off before, between or after the two files.
            if step < 2 {
                std::fs::write(&firefox, &before.1).unwrap();
            }
            if step < 1 {
                std::fs::write(&chrome, &before.0).unwrap();
            }
            let r = remove(&ctx).unwrap();
            assert!(r.left_alone.is_empty() && r.still_locked.is_empty(), "{step}: {r:?}");
            assert!(!chrome.exists() && !firefox.exists(), "{step}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn undo_says_when_something_else_still_locks_kairos_in() {
        if crate::elevate::is_admin() || os() != "linux" {
            return;
        }
        let root = std::env::temp_dir().join(format!("kairos-locker-ops-{}", new_run_id()));
        let ctx = Ctx { root: root.clone() };
        let sel = Selection { browsers: vec!["chrome".into()], ..Default::default() };
        let f = root.join("etc/opt/chrome/policies/managed/kairos.json");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        // The lock-in script's file.
        std::fs::write(&f, r#"{"ExtensionInstallForcelist":["jfgfnaajlfliffbgoonabobnpghkkknp;x"]}"#).unwrap();
        apply(&ctx, &sel).unwrap();
        let r = remove(&ctx).unwrap();
        assert_eq!(r.still_locked, ["Chrome"]);
        assert_eq!(r.warnings.len(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_settings_copy_stays_until_it_is_taken_away() {
        if crate::elevate::is_admin() || os() != "linux" {
            return;
        }
        let root = std::env::temp_dir().join(format!("kairos-locker-ops-{}", new_run_id()));
        let ctx = Ctx { root: root.clone() };
        let copy = || {
            let text = std::fs::read_to_string(root.join("etc/opt/chrome/policies/managed/kairos.json")).unwrap();
            let v: serde_json::Value = serde_json::from_str(&text).unwrap();
            v["3rdparty"]["extensions"]["jfgfnaajlfliffbgoonabobnpghkkknp"].clone()
        };
        let base = Selection { browsers: vec!["chrome".into()], ..Default::default() };
        let settings = Some(r#"{"kairosSettings":1}"#.to_string());
        assert!(apply(&ctx, &Selection { settings: settings.clone(), ..base.clone() }).is_err(), "needs a password");
        let hash = format!("pbkdf2$600000${}${}", "a".repeat(32), "b".repeat(64));
        apply(&ctx, &Selection { password: Some(hash), settings, settings_locked: true, ..base.clone() }).unwrap();
        assert_eq!((copy()["settings"].as_str(), copy()["settingsLocked"].as_i64()), (Some(r#"{"kairosSettings":1}"#), Some(1)));
        apply(&ctx, &base).unwrap();
        assert_eq!((copy()["settings"].is_string(), copy()["settingsLocked"].is_null()), (true, true));
        apply(&ctx, &Selection { settings: Some(String::new()), ..base }).unwrap();
        assert!(copy()["settings"].is_null() && copy()["passwordHash"].is_string());
        remove(&ctx).unwrap();
        let _ = std::fs::remove_dir_all(root);
    }
}
