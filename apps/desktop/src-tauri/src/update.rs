//! The opt-in update check (off by default). When it's on, the window fetches
//! one small public file as it opens and says if there's a newer version. It
//! never downloads or installs anything, and nothing runs in the background.
//!
//! The choice is kept for the person using the window, in their own settings
//! folder. The administrator step never reads it and never uses the network.

use crate::{fsutil, plan, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Holds only the latest released version: `{ "version": "0.1.0" }`.
/// Updated by hand after a release (apps/desktop/latest.json).
pub const URL: &str = "https://raw.githubusercontent.com/RileyTheDev/Kairos/main/apps/desktop/latest.json";

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    check_for_updates: bool,
}

/// The person's own settings file, or None when the system names no folder.
pub fn settings_path() -> Option<PathBuf> {
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
    };
    base.map(|b| b.join("kairos-locker").join("settings.json"))
}

/// Off unless the file clearly says otherwise.
pub fn enabled(file: &Path) -> bool {
    fsutil::read_opt(file)
        .ok()
        .flatten()
        .and_then(|t| serde_json::from_str::<Settings>(&t).ok())
        .is_some_and(|s| s.check_for_updates)
}

pub fn set_enabled(file: &Path, on: bool) -> Result<()> {
    let v = serde_json::to_value(Settings { check_for_updates: on }).map_err(|e| e.to_string())?;
    fsutil::write_atomic(file, plan::pretty_json(&v).as_bytes())
}

/// "1.2.3" as numbers; anything else is refused, so the page only ever shows
/// a plain version number from the downloaded file.
fn parse_version(s: &str) -> Option<[u32; 3]> {
    let mut parts = s.split('.').map(|p| {
        let digits = !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
        if digits { p.parse::<u32>().ok() } else { None }
    });
    let v = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(v)
}

/// The version in the downloaded file if it's newer than `current`.
pub fn newer(body: &str, current: &str) -> Result<Option<String>> {
    #[derive(Deserialize)]
    struct Latest {
        version: String,
    }
    let bad = || "The update file couldn't be read.".to_string();
    let latest: Latest = serde_json::from_str(body).map_err(|_| bad())?;
    let theirs = parse_version(&latest.version).ok_or_else(bad)?;
    let ours = parse_version(current).ok_or_else(bad)?;
    Ok((theirs > ours).then_some(latest.version))
}

/// Fetches the file: a plain GET with a fixed, generic user agent and nothing
/// about the computer or the person.
#[cfg(feature = "gui")]
pub fn check() -> Result<Option<String>> {
    let failed = |_| "Kairos Locker couldn't check for a newer version.".to_string();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(std::time::Duration::from_secs(10)))
        .https_only(true)
        .max_redirects(0)
        .user_agent("kairos-locker")
        .build()
        .into();
    let mut res = agent.get(URL).call().map_err(failed)?;
    let body = res.body_mut().with_config().limit(4096).read_to_string().map_err(failed)?;
    newer(&body, env!("CARGO_PKG_VERSION"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_numbers() {
        assert_eq!(newer(r#"{"version":"0.10.0"}"#, "0.9.1").unwrap().as_deref(), Some("0.10.0"));
        assert_eq!(newer(r#"{"version":"0.1.0"}"#, "0.1.0").unwrap(), None);
        assert_eq!(newer(r#"{"version":"0.0.9"}"#, "0.1.0").unwrap(), None);
    }

    #[test]
    fn anything_but_a_version_is_refused() {
        for body in ["", "404: Not Found", r#"{"version":"1.2"}"#, r#"{"version":"1.2.3.4"}"#, r#"{"version":"+1.2.3"}"#, r#"{"version":"9.9.9 <b>"}"#] {
            assert!(newer(body, "0.1.0").is_err(), "{body}");
        }
    }

    #[test]
    fn the_repository_file_is_valid() {
        assert!(newer(include_str!("../../latest.json"), "0.1.0").is_ok());
    }

    #[test]
    fn off_until_turned_on() {
        let dir = std::env::temp_dir().join(format!("kairos-locker-update-{}", crate::ops::new_run_id()));
        let file = dir.join("settings.json");
        assert!(!enabled(&file));
        set_enabled(&file, true).unwrap();
        assert!(enabled(&file));
        set_enabled(&file, false).unwrap();
        assert!(!enabled(&file));
        std::fs::write(&file, "not json").unwrap();
        assert!(!enabled(&file));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
