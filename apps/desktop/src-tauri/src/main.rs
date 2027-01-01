// No console window on Windows when the window opens (the CLI attaches to
// the terminal it was started from instead; see attach_console).
#![cfg_attr(all(windows, feature = "gui", not(debug_assertions)), windows_subsystem = "windows")]

fn main() {
    // Exit quietly when output is piped into something that stops reading
    // (e.g. `kairos-locker status --json | head`), like other command-line tools.
    #[cfg(unix)]
    // SAFETY: restores the default action for one signal before any threads start.
    unsafe {
        libc::signal(libc::SIGPIPE, libc::SIG_DFL);
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        #[cfg(feature = "gui")]
        {
            kairos_locker::gui::run();
            return;
        }
    }
    attach_console();
    std::process::exit(kairos_locker::cli::run(&args));
}

#[cfg(all(windows, feature = "gui"))]
fn attach_console() {
    use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
    // SAFETY: no pointers; fails harmlessly when there's no parent console.
    unsafe {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

#[cfg(not(all(windows, feature = "gui")))]
fn attach_console() {}
