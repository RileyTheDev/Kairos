//! The state record: what Kairos Locker wrote and, for every value, what was
//! there before, so undo restores the computer exactly. It is written before
//! the changes (so a failure part-way can still be undone) and again after.
//!
//! Windows: %ProgramData%\Kairos\locker-state.json
//! Linux:   /var/lib/kairos-locker/state.json (root-owned, readable by all)

use crate::dns;
use crate::lockin::{self, Selection};
use crate::plan::{self, RegData};
use crate::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub locker_version: String,
    /// Seconds since 1970 (UTC).
    pub applied_at: u64,
    pub os: String,
    pub selection: Selection,
    pub entries: Vec<Entry>,
    /// Registry keys or files that didn't exist before; undo removes them
    /// when they're empty again.
    #[serde(default)]
    pub created: Vec<String>,
}

/// One value Kairos Locker set. `previous: None` means it wasn't there.
/// When `previous` equals `written`, it was already set: undo leaves it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Entry {
    #[serde(rename_all = "camelCase")]
    Reg { browser: String, key: String, name: String, written: RegData, previous: Option<RegData> },
    #[serde(rename_all = "camelCase")]
    File { browser: String, path: String, written: String, previous: Option<String> },
    /// A policy in Firefox's policies.json: `policy`, or with `sub` the
    /// extension's entry in ExtensionSettings.
    #[serde(rename_all = "camelCase")]
    FirefoxPolicy {
        browser: String,
        path: String,
        policy: String,
        sub: Option<String>,
        written: Value,
        previous: Option<Value>,
    },
}

impl Entry {
    pub fn browser(&self) -> &str {
        match self {
            Entry::Reg { browser, .. } | Entry::File { browser, .. } | Entry::FirefoxPolicy { browser, .. } => browser,
        }
    }
    /// Identifies the value, for matching an earlier setup's entry.
    pub fn target(&self) -> String {
        match self {
            Entry::Reg { key, name, .. } => format!("reg:{}\\{}", key.to_ascii_lowercase(), name.to_ascii_lowercase()),
            Entry::File { path, .. } => format!("file:{path}"),
            Entry::FirefoxPolicy { path, policy, sub, .. } => {
                format!("ff:{path}:{policy}:{}", sub.as_deref().unwrap_or(""))
            }
        }
    }
    pub fn already_set(&self) -> bool {
        match self {
            Entry::Reg { written, previous, .. } => previous.as_ref() == Some(written),
            Entry::File { written, previous, .. } => previous.as_ref() == Some(written),
            Entry::FirefoxPolicy { written, previous, .. } => previous.as_ref() == Some(written),
        }
    }
    /// A short description for reports and logs.
    pub fn describe(&self) -> String {
        match self {
            Entry::Reg { key, name, .. } => format!("HKLM\\{key}\\{name}"),
            Entry::File { path, .. } => path.clone(),
            Entry::FirefoxPolicy { path, policy, sub, .. } => match sub {
                Some(s) => format!("{path}: {policy} → {s}"),
                None => format!("{path}: {policy}"),
            },
        }
    }
}

impl State {
    pub fn new(os: &str, selection: Selection) -> State {
        let applied_at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        State {
            locker_version: env!("CARGO_PKG_VERSION").to_string(),
            applied_at,
            os: os.to_string(),
            selection,
            entries: vec![],
            created: vec![],
        }
    }

    /// Refuses a record naming anything Kairos Locker would never write, so an
    /// edited record can't make undo (which runs as administrator) touch
    /// other keys or files.
    pub fn validate(&self) -> Result<()> {
        self.selection.normalized()?;
        // Every DNS service is written to the same places, so any one will do.
        let all = Selection {
            browsers: lockin::browser_ids(),
            protections: lockin::protection_ids(),
            dns: lockin::data().dns.keys().next().cloned(),
            // Only where it's written matters here.
            password: Some(String::new()),
            settings: Some("{}".into()),
            settings_locked: true,
            guard: true,
            guard_first_run: 5,
        };
        let reg_keys: Vec<String> = plan::windows(&all).iter().map(|c| c.key().to_ascii_lowercase()).collect();
        let files: Vec<String> = dns::MANAGERS
            .iter()
            .flat_map(|m| plan::linux(&all, &|_| true, Some(*m)))
            .map(|c| c.path().to_string())
            .collect();
        let names: Vec<String> = plan::windows(&all)
            .iter()
            .filter_map(|c| match c {
                plan::RegChange::Value { name, .. } => Some(name.to_ascii_lowercase()),
                _ => None,
            })
            .collect();
        // A created key is one of the keys written, or a parent of one that
        // Kairos Locker may create (e.g. SOFTWARE\Policies\Google).
        let ok_key = |k: &str| {
            let k = k.to_ascii_lowercase();
            plan::may_create(&k)
                && reg_keys.iter().any(|r| *r == k || r.starts_with(&format!("{k}\\")))
        };
        for e in &self.entries {
            let fine = match e {
                Entry::Reg { key, name, .. } => {
                    reg_keys.contains(&key.to_ascii_lowercase())
                        && (names.contains(&name.to_ascii_lowercase()) || name.chars().all(|c| c.is_ascii_digit()))
                }
                Entry::File { path, .. } | Entry::FirefoxPolicy { path, .. } => files.contains(path),
            };
            if !fine {
                return Err(format!("The state record names something Kairos Locker doesn't write: {}", e.describe()));
            }
        }
        for c in &self.created {
            if !(ok_key(c) || files.contains(c)) {
                return Err(format!("The state record names something Kairos Locker doesn't create: {c}"));
            }
        }
        Ok(())
    }
}

/// Where the record lives. `root` is a test folder on Linux ("/" otherwise).
pub fn path(root: &Path) -> PathBuf {
    if cfg!(windows) {
        let base = std::env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        base.join("Kairos").join("locker-state.json")
    } else {
        root.join("var/lib/kairos-locker/state.json")
    }
}

pub fn load(file: &Path) -> Result<Option<State>> {
    // Not a record unless administrators wrote it (see winsys.rs).
    #[cfg(windows)]
    if !file.parent().is_some_and(crate::winsys::admin_owned) || !crate::winsys::admin_owned(file) {
        return Ok(None);
    }
    match std::fs::read_to_string(file) {
        Ok(text) => {
            let s: State =
                serde_json::from_str(&text).map_err(|e| format!("The state record {} can't be read: {e}", file.display()))?;
            s.validate()?;
            Ok(Some(s))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Couldn't read {}: {e}", file.display())),
    }
}

pub fn save(file: &Path, state: &State) -> Result<()> {
    let text = plan::pretty_json(&serde_json::to_value(state).map_err(|e| e.to_string())?);
    crate::fsutil::write_atomic(file, text.as_bytes())
}

pub fn delete(file: &Path) -> Result<()> {
    match std::fs::remove_file(file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't delete {}: {e}", file.display())),
    }
}
