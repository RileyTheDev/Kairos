//! Running as administrator. The window and the CLI run as the person using
//! the computer; changes happen in a short-lived copy of this program started
//! through the system's own prompt (UAC on Windows, polkit on Linux). It is
//! given only the selection (browser and protection names), which it checks
//! against the policy data and turns into changes itself, so nothing it is
//! handed can make it write anything else. It exits when done.

use crate::Result;

/// The elevated run ended without a result: the prompt was cancelled, or
/// the password was refused.
pub const CANCELLED: &str = "The administrator password wasn't given, so nothing was changed.";

#[cfg(unix)]
pub fn is_admin() -> bool {
    // SAFETY: geteuid has no preconditions.
    unsafe { libc::geteuid() == 0 }
}

#[cfg(windows)]
pub fn is_admin() -> bool {
    // SAFETY: no arguments; returns a BOOL.
    unsafe { windows_sys::Win32::UI::Shell::IsUserAnAdmin() != 0 }
}

/// Runs this program again as administrator with `args`, waits, and returns
/// its exit code.
#[cfg(unix)]
pub fn run_elevated(args: &[String]) -> Result<i32> {
    let pkexec = crate::detect::which("pkexec")
        .ok_or("pkexec isn't installed, so Kairos Locker can't ask for the administrator password. Run it with sudo instead.")?;
    // In an AppImage, current_exe is inside a mount only this user can see;
    // the AppImage file itself is what root can run.
    let exe = std::env::var_os("APPIMAGE")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::current_exe().ok())
        .ok_or("Couldn't find this program's own file.")?;
    let status = std::process::Command::new(pkexec)
        .arg(exe)
        .args(args)
        .status()
        .map_err(|e| format!("Couldn't start pkexec: {e}"))?;
    match status.code() {
        // 126: the prompt was dismissed; 127: not authorized.
        Some(126) | Some(127) => Err(CANCELLED.into()),
        Some(c) => Ok(c),
        None => Err("The administrator step stopped unexpectedly.".into()),
    }
}

#[cfg(windows)]
pub fn run_elevated(args: &[String]) -> Result<i32> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
    use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<u16>>();
    let exe = std::env::current_exe().map_err(|e| format!("Couldn't find this program's own file: {e}"))?;
    // Arguments are names from the policy data and fixed flags: no quotes or
    // spaces to escape, but quote each anyway.
    let params = args.iter().map(|a| format!("\"{}\"", a.replace('"', ""))).collect::<Vec<_>>().join(" ");
    let verb = wide("runas".as_ref());
    let file = wide(exe.as_os_str());
    let params = wide(params.as_ref());
    // SAFETY: the info struct is zeroed then filled with pointers to buffers
    // that outlive the call; the process handle is closed below.
    unsafe {
        let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = params.as_ptr();
        info.nShow = SW_HIDE;
        if ShellExecuteExW(&mut info) == 0 {
            return Err(if GetLastError() == ERROR_CANCELLED {
                CANCELLED.into()
            } else {
                "Couldn't start the administrator step.".into()
            });
        }
        if info.hProcess.is_null() {
            return Err("The administrator step didn't start.".into());
        }
        WaitForSingleObject(info.hProcess, INFINITE);
        let mut code: u32 = 1;
        GetExitCodeProcess(info.hProcess, &mut code);
        CloseHandle(info.hProcess);
        Ok(code as i32)
    }
}
