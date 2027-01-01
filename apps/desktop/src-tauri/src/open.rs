//! The browsers this person has open, and closing them so new policies apply.
//! Runs as the person, never as administrator: other people's stay open.

use std::time::{Duration, Instant};

#[cfg(target_os = "linux")]
use crate::guard_linux as system;
#[cfg(windows)]
use crate::guard_windows as system;

#[cfg(any(windows, target_os = "linux"))]
pub fn browsers(ids: &[String]) -> Vec<String> {
    system::open_browsers(ids)
}

/// Asks them to close and waits a little. Returns the ones still open: a page
/// may be asking about unsaved work, so nothing is forced.
#[cfg(any(windows, target_os = "linux"))]
pub fn close(ids: &[String]) -> Vec<String> {
    for b in browsers(ids) {
        system::ask_to_close(&b);
    }
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        let open = browsers(ids);
        if open.is_empty() || Instant::now() > end {
            return open;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn browsers(_: &[String]) -> Vec<String> {
    vec![]
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn close(_: &[String]) -> Vec<String> {
    let _ = (Instant::now(), Duration::ZERO);
    vec![]
}
