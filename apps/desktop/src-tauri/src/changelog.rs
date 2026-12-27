//! A record of what each setup and undo changed, for the person holding the
//! administrator password. Beside the state record: only administrators can
//! change it. It names settings and files, never values, and is sent nowhere.

use crate::{fsutil, Report};
use std::path::{Path, PathBuf};

/// Plenty for years of changes; the oldest lines go first.
const MOST: usize = 64 * 1024;

pub fn path(state: &Path) -> PathBuf {
    state.with_file_name("changes.log")
}

/// Adds one run. A failure isn't worth stopping for.
pub fn add(state: &Path, what: &str, at: u64, r: &Report) {
    let mut text = read(state);
    text.push_str(&format!("{}  Kairos Locker {}  {what}\n", utc(at), env!("CARGO_PKG_VERSION")));
    let lists = [("changed", &r.changed), ("already set", &r.already), ("left alone", &r.left_alone), ("note", &r.warnings)];
    for (label, list) in lists {
        for x in list {
            text.push_str(&format!("    {label}: {x}\n"));
        }
    }
    if text.len() > MOST {
        let from = text.len() - MOST;
        // From the start of a run.
        let cut = text.match_indices('\n').map(|(i, _)| i + 1).find(|i| *i >= from && !text[*i..].starts_with(' '));
        text = cut.map(|i| text[i..].to_string()).unwrap_or_default();
    }
    let _ = fsutil::write_atomic(&path(state), text.as_bytes());
}

pub fn read(state: &Path) -> String {
    fsutil::read_opt(&path(state)).ok().flatten().unwrap_or_default()
}

/// "2026-12-26 21:05 UTC" from seconds since 1970.
fn utc(secs: u64) -> String {
    let (days, s) = ((secs / 86400) as i64, secs % 86400);
    // Civil date from days, with years starting in March.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02} UTC", s / 3600, s % 3600 / 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_dates_runs_and_drops_the_oldest() {
        assert_eq!(utc(0), "1970-01-01 00:00 UTC");
        assert_eq!(utc(951_782_400), "2000-02-29 00:00 UTC");
        assert_eq!(utc(1_798_319_100), "2026-12-26 21:05 UTC");
        let dir = std::env::temp_dir().join(format!("kairos-log-{}", crate::ops::new_run_id()));
        let state = dir.join("state.json");
        let r = Report { changed: vec!["x".repeat(1000)], ..Default::default() };
        for i in 0..80 {
            add(&state, &format!("run {i}"), i, &r);
        }
        let text = read(&state);
        assert!(text.len() <= MOST && text.starts_with("1970-01-01") && text.contains("run 79\n") && !text.contains("run 1\n"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
