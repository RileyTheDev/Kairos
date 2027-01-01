//! Windows only: who owns a file, and the folder the state record lives in.
//!
//! Any account can create folders in %ProgramData%, and whoever makes one owns
//! it. So Kairos Locker's folder and the files in it count only when
//! administrators (or the system) own them; anything else there was put there
//! by someone else, and is never read or written through.

use crate::Result;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use windows_sys::Win32::Foundation::{LocalFree, ERROR_SUCCESS};
use windows_sys::Win32::Security::Authorization::{GetNamedSecurityInfoW, SE_FILE_OBJECT};
use windows_sys::Win32::Security::{
    IsWellKnownSid, WinBuiltinAdministratorsSid, WinLocalSystemSid, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
use windows_sys::Win32::System::Com::CoTaskMemFree;
use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows_sys::Win32::UI::Shell::{FOLDERID_ProgramData, FOLDERID_ProgramFiles, SHGetKnownFolderPath};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A program that comes with Windows, by its full path: never a file of the
/// same name beside Kairos Locker or on PATH.
pub fn system_tool(name: &str) -> std::process::Command {
    use std::os::windows::ffi::OsStringExt;
    let mut buf = [0u16; 260];
    // SAFETY: the buffer's own length is passed.
    let n = unsafe { GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    let dir = if n == 0 || n > buf.len() {
        PathBuf::from(r"C:\Windows\System32")
    } else {
        PathBuf::from(std::ffi::OsString::from_wide(&buf[..n]))
    };
    let mut c = std::process::Command::new(dir.join(name));
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

/// One of Windows' own folders, from Windows itself: the person can set their
/// own %ProgramFiles% and %ProgramData%, which a program run as administrator
/// gets too.
fn known_folder(id: &windows_sys::core::GUID, usual: &str) -> PathBuf {
    use std::os::windows::ffi::OsStringExt;
    let mut p: windows_sys::core::PWSTR = std::ptr::null_mut();
    // SAFETY: Windows allocates the text, which ends in 0; it's freed once.
    unsafe {
        let ok = SHGetKnownFolderPath(id, 0, std::ptr::null_mut(), &mut p) == 0 && !p.is_null();
        let dir = ok.then(|| {
            let len = (0..).take_while(|i| *p.add(*i) != 0).count();
            PathBuf::from(std::ffi::OsString::from_wide(std::slice::from_raw_parts(p, len)))
        });
        CoTaskMemFree(p.cast());
        dir.unwrap_or_else(|| PathBuf::from(usual))
    }
}

pub fn program_files() -> PathBuf {
    known_folder(&FOLDERID_ProgramFiles, r"C:\Program Files")
}

pub fn program_data() -> PathBuf {
    known_folder(&FOLDERID_ProgramData, r"C:\ProgramData")
}

/// Is this a real file or folder (not a link or junction) that administrators
/// or the system own?
pub fn admin_owned(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return false };
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return false;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut owner: PSID = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    // SAFETY: `owner` points into `sd`, which is freed after its last use.
    unsafe {
        let r = GetNamedSecurityInfoW(
            wide.as_ptr(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut sd,
        );
        if r != ERROR_SUCCESS {
            return false;
        }
        let ok = !owner.is_null()
            && (IsWellKnownSid(owner, WinBuiltinAdministratorsSid) != 0 || IsWellKnownSid(owner, WinLocalSystemSid) != 0);
        LocalFree(sd);
        ok
    }
}

/// Makes `dir` a folder only administrators and the system can change and
/// everyone can read. A folder someone else made first is moved aside, and
/// files someone else put in it are deleted.
pub fn protect_folder(dir: &Path) -> Result<()> {
    let failed = |what: &str, e: std::io::Error| format!("Couldn't {what} {}: {e}", dir.display());
    if std::fs::symlink_metadata(dir).is_ok() && !admin_owned(dir) {
        let aside = dir.with_file_name(format!("Kairos.old-{}", crate::ops::new_run_id()));
        std::fs::rename(dir, aside).map_err(|e| failed("move aside", e))?;
    }
    if std::fs::symlink_metadata(dir).is_err() {
        // Not create_dir_all: that would accept a folder made in between.
        std::fs::create_dir(dir).map_err(|e| failed("create", e))?;
    }
    // Two runs: icacls takes /setowner only on its own.
    let steps: [&[&str]; 2] = [
        &["/setowner", "*S-1-5-32-544", "/L"],
        &[
            "/inheritance:r",
            "/grant:r",
            "*S-1-5-32-544:(OI)(CI)F",
            "*S-1-5-18:(OI)(CI)F",
            "*S-1-5-32-545:(OI)(CI)RX",
            "/L",
        ],
    ];
    for args in steps {
        if !system_tool("icacls.exe").arg(dir).args(args).output().is_ok_and(|o| o.status.success()) {
            return Err(format!("Couldn't protect {}.", dir.display()));
        }
    }
    // Only now can nobody else add to it.
    for f in std::fs::read_dir(dir).map_err(|e| failed("read", e))?.flatten() {
        let p = f.path();
        if !admin_owned(&p) {
            std::fs::remove_file(&p)
                .or_else(|_| std::fs::remove_dir(&p))
                .or_else(|_| std::fs::remove_dir_all(&p))
                .map_err(|e| failed("clear", e))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_folders_do_not_come_from_the_environment() {
        let before = (program_files(), program_data());
        assert!(before.0.is_dir() && before.1.is_dir());
        std::env::set_var("ProgramFiles", r"C:\Users\Public");
        std::env::set_var("ProgramData", r"C:\Users\Public");
        assert_eq!((program_files(), program_data()), before);
    }

    /// Needs an administrator (as the build machines are); skipped otherwise.
    #[test]
    fn a_folder_someone_else_made_is_not_trusted_and_is_replaced() {
        if !crate::elevate::is_admin() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("kairos-locker-win-{}", crate::ops::new_run_id()));
        std::fs::create_dir(&dir).unwrap();
        let record = dir.join("locker-state.json");
        std::fs::write(&record, "planted").unwrap();
        // Guests own them: anyone but administrators and the system.
        let own = |p: &Path| assert!(system_tool("icacls.exe").arg(p).args(["/setowner", "*S-1-5-32-546"]).status().unwrap().success());
        own(&record);
        own(&dir);
        assert!(!admin_owned(&dir) && !admin_owned(&record));
        protect_folder(&dir).unwrap();
        assert!(admin_owned(&dir));
        assert!(!record.exists());
        // Its own files stay; one planted in a trusted folder goes.
        std::fs::write(&record, "ours").unwrap();
        let other = dir.join("other");
        std::fs::write(&other, "planted").unwrap();
        own(&other);
        protect_folder(&dir).unwrap();
        assert!(admin_owned(&record) && !other.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
