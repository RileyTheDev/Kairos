//! The guard service (see guard.rs). Kairos Locker installs and removes it.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    kairos_locker::guard_windows::service_main();
    #[cfg(target_os = "linux")]
    kairos_locker::guard_linux::service_main();
}
