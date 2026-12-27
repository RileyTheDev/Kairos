//! Is this computer an organization's? Then its administrators set browser
//! policy centrally, and Kairos Locker steps aside instead of fighting them.

use std::path::Path;

pub const REFUSED: &str = "An organization manages this computer, so Kairos Locker won't change it. Ask its administrator to add Kairos; `kairos-locker export` writes the exact settings to give them.";

/// The kind of management, or None. `root` is a test folder on Linux.
#[cfg(target_os = "linux")]
pub fn by(root: &Path) -> Option<&'static str> {
    // Joined to a domain with sssd or winbind, or a browser enrolled in an
    // organization's cloud management.
    let sssd = std::fs::read_to_string(root.join("etc/sssd/sssd.conf")).unwrap_or_default();
    if joins_a_domain(&sssd) || root.join("var/lib/samba/private/secrets.tdb").is_file() && smb_joined(root) {
        return Some("domain");
    }
    ["etc/opt/chrome", "etc/chromium", "etc/opt/edge", "etc/brave"]
        .iter()
        .any(|d| root.join(d).join("policies/enrollment/CloudManagementEnrollmentToken").is_file())
        .then_some("browser")
}

#[cfg(any(target_os = "linux", test))]
fn joins_a_domain(sssd: &str) -> bool {
    sssd.lines().filter_map(|l| l.split_once('=')).any(|(k, v)| {
        k.trim() == "id_provider" && matches!(v.trim(), "ad" | "ipa" | "ldap")
    })
}

#[cfg(target_os = "linux")]
fn smb_joined(root: &Path) -> bool {
    std::fs::read_to_string(root.join("etc/samba/smb.conf")).unwrap_or_default().lines().any(|l| {
        l.split_once('=').is_some_and(|(k, v)| k.trim().eq_ignore_ascii_case("security") && v.trim().eq_ignore_ascii_case("ads"))
    })
}

#[cfg(windows)]
pub fn by(_: &Path) -> Option<&'static str> {
    if in_domain() {
        return Some("domain");
    }
    device_management().then_some("device")
}

#[cfg(windows)]
fn in_domain() -> bool {
    use windows_sys::Win32::NetworkManagement::NetManagement::{NetApiBufferFree, NetGetJoinInformation, NetSetupDomainName};
    let (mut name, mut kind) = (std::ptr::null_mut(), 0);
    // SAFETY: Windows allocates the name; it's freed once.
    unsafe {
        let ok = NetGetJoinInformation(std::ptr::null(), &mut name, &mut kind) == 0;
        if !name.is_null() {
            NetApiBufferFree(name.cast());
        }
        ok && kind == NetSetupDomainName
    }
}

/// Enrolled in a device management service (Intune and others). Windows keeps
/// other entries here too; only a real enrollment names a provider and is active.
#[cfg(windows)]
fn device_management() -> bool {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let Ok(all) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\Microsoft\Enrollments") else { return false };
    let found = all.enum_keys().flatten().filter_map(|k| all.open_subkey(k).ok()).any(|k| {
        let provider: String = k.get_value("ProviderID").unwrap_or_default();
        let address: String = k.get_value("DiscoveryServiceFullURL").unwrap_or_default();
        let state: u32 = k.get_value("EnrollmentState").unwrap_or(0);
        !provider.is_empty() && !address.is_empty() && state == 1
    });
    found
}

#[cfg(target_os = "macos")]
pub fn by(_: &Path) -> Option<&'static str> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_domain_is_recognized_and_a_home_computer_is_not() {
        assert!(joins_a_domain("[domain/corp]\nid_provider = ad\n"));
        assert!(!joins_a_domain("[sssd]\nservices = nss\n[domain/x]\nid_provider = files\n#id_provider = ad\n"));
        assert!(!joins_a_domain(""));
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn an_enrolled_browser_counts() {
        let root = std::env::temp_dir().join(format!("kairos-managed-{}", crate::ops::new_run_id()));
        std::fs::create_dir_all(root.join("etc/opt/chrome/policies/enrollment")).unwrap();
        assert_eq!(by(&root), None);
        std::fs::write(root.join("etc/opt/chrome/policies/enrollment/CloudManagementEnrollmentToken"), "x").unwrap();
        assert_eq!(by(&root), Some("browser"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
