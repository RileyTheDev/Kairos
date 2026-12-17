//! What's on this computer: browsers (covered or not) and accounts. Read-only.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// A browser found on the computer.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    /// Display name, e.g. "Firefox (Snap)".
    pub name: String,
    /// The selection entry that covers it ("chrome" also covers Chromium), or
    /// None when Kairos Locker can't lock Kairos in there.
    pub covered_by: Option<String>,
    /// Why it isn't covered, or a caution when it is.
    pub note: Option<String>,
}

/// Is a program on PATH?
pub fn has_command(cmd: &str) -> bool {
    which(cmd).is_some()
}

pub fn which(cmd: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(cmd)).find(|p| is_executable(p))
}

fn is_executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        p.metadata().map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        p.is_file()
    }
}

const NOT_COVERED: &str = "Kairos Locker can't lock Kairos in here. Remove it, or block it with your computer's parental controls.";

#[cfg(not(windows))]
pub fn browsers() -> Vec<Found> {
    // (selection entry or None, name, commands)
    let native: &[(Option<&str>, &str, &[&str])] = &[
        (Some("chrome"), "Chrome", &["google-chrome-stable", "google-chrome"]),
        (Some("chrome"), "Chromium", &["chromium", "chromium-browser"]),
        (Some("edge"), "Edge", &["microsoft-edge-stable", "microsoft-edge"]),
        (Some("brave"), "Brave", &["brave-browser-stable", "brave-browser", "brave"]),
        (Some("firefox"), "Firefox", &["firefox", "firefox-esr"]),
        (None, "Vivaldi", &["vivaldi-stable", "vivaldi"]),
        (None, "Opera", &["opera"]),
        (None, "LibreWolf", &["librewolf"]),
        (None, "Waterfox", &["waterfox"]),
        (None, "Floorp", &["floorp"]),
        (None, "Zen", &["zen-browser", "zen"]),
        (None, "Tor Browser", &["torbrowser-launcher", "tor-browser"]),
        (None, "Mullvad Browser", &["mullvad-browser"]),
        (None, "GNOME Web", &["epiphany", "epiphany-browser"]),
        (None, "Falkon", &["falkon"]),
    ];
    let mut out = Vec::new();
    for (covered, name, cmds) in native {
        let Some(path) = cmds.iter().find_map(|c| which(c)) else { continue };
        let real = std::fs::canonicalize(&path).unwrap_or(path.clone());
        let snap = path.starts_with("/snap") || real.starts_with("/snap");
        let in_home = std::env::var_os("HOME").is_some_and(|h| real.starts_with(h));
        let mut f = Found {
            name: if snap { format!("{name} (Snap)") } else { name.to_string() },
            covered_by: covered.map(str::to_string),
            note: if covered.is_some() { None } else { Some(NOT_COVERED.into()) },
        };
        if covered.is_some() && snap && *name == "Chromium" {
            f.note = Some("The Chromium Snap may not read policy files. Check chrome://policy after restarting it.".into());
        }
        if covered.is_some() && in_home {
            f.note = Some("This copy is in a home folder. Policies still apply, but anyone can download another copy: consider removing it.".into());
        }
        out.push(f);
    }
    // Flatpaks: the sandbox doesn't see /etc, so policy files can't reach them.
    let flatpaks: &[(&str, &str)] = &[
        ("com.google.Chrome", "Chrome"),
        ("org.chromium.Chromium", "Chromium"),
        ("com.microsoft.Edge", "Edge"),
        ("com.brave.Browser", "Brave"),
        ("org.mozilla.firefox", "Firefox"),
        ("io.gitlab.librewolf-community", "LibreWolf"),
        ("com.vivaldi.Vivaldi", "Vivaldi"),
        ("com.opera.Opera", "Opera"),
        ("org.torproject.torbrowser-launcher", "Tor Browser"),
        ("app.zen_browser.zen", "Zen"),
    ];
    let mut dirs = vec![PathBuf::from("/var/lib/flatpak/app")];
    if let Some(h) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(h).join(".local/share/flatpak/app"));
    }
    for (id, name) in flatpaks {
        if dirs.iter().any(|d| d.join(id).is_dir()) {
            out.push(Found {
                name: format!("{name} (Flatpak)"),
                covered_by: None,
                note: Some(
                    "Flatpak browsers can't see this computer's policy files. Install your distribution's package instead, and remove the Flatpak."
                        .into(),
                ),
            });
        }
    }
    out
}

#[cfg(windows)]
pub fn browsers() -> Vec<Found> {
    use winreg::enums::*;
    use winreg::RegKey;
    let list: &[(Option<&str>, &str, &str)] = &[
        (Some("chrome"), "Chrome", "chrome.exe"),
        (Some("edge"), "Edge", "msedge.exe"),
        (Some("brave"), "Brave", "brave.exe"),
        (Some("firefox"), "Firefox", "firefox.exe"),
        (None, "Vivaldi", "vivaldi.exe"),
        (None, "Opera", "opera.exe"),
        (None, "LibreWolf", "librewolf.exe"),
        (None, "Waterfox", "waterfox.exe"),
        (None, "Floorp", "floorp.exe"),
        (None, "Zen", "zen.exe"),
        (None, "Tor Browser", "tor.exe"),
    ];
    let app_path = |exe: &str| -> Option<PathBuf> {
        for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
            let key = format!("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{exe}");
            if let Ok(k) = RegKey::predef(hive).open_subkey(&key) {
                if let Ok(p) = k.get_value::<String, _>("") {
                    let p = PathBuf::from(p.trim_matches('"'));
                    if p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
        None
    };
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let mut out = Vec::new();
    for (covered, name, exe) in list {
        let mut found = app_path(exe);
        if found.is_none() && *exe == "chrome.exe" {
            found = local.as_ref().map(|l| l.join("Google\\Chrome\\Application\\chrome.exe")).filter(|p| p.is_file());
        }
        if found.is_some() {
            out.push(Found {
                name: name.to_string(),
                covered_by: covered.map(str::to_string),
                note: if covered.is_some() { None } else { Some(NOT_COVERED.into()) },
            });
        }
    }
    out
}

/// A local account, for the "who holds the password" screen (4.2).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub name: String,
    pub admin: bool,
    pub current: bool,
}

#[cfg(not(windows))]
pub fn accounts() -> Vec<Account> {
    accounts_from(
        &std::fs::read_to_string("/etc/passwd").unwrap_or_default(),
        &std::fs::read_to_string("/etc/group").unwrap_or_default(),
        &current_user(),
    )
}

#[cfg(not(windows))]
fn current_user() -> String {
    std::env::var("SUDO_USER").or_else(|_| std::env::var("USER")).unwrap_or_default()
}

/// People's accounts (UID 1000 and up, with a login shell); administrators are
/// members of wheel, sudo or admin.
pub fn accounts_from(passwd: &str, group: &str, current: &str) -> Vec<Account> {
    let mut admins: Vec<&str> = Vec::new();
    let mut primary_admin_gids: Vec<&str> = Vec::new();
    for line in group.lines() {
        let f: Vec<&str> = line.split(':').collect();
        if f.len() >= 4 && ["wheel", "sudo", "admin"].contains(&f[0]) {
            admins.extend(f[3].split(',').filter(|s| !s.is_empty()));
            primary_admin_gids.push(f[2]);
        }
    }
    passwd
        .lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.split(':').collect();
            if f.len() < 7 {
                return None;
            }
            let uid: u32 = f[2].parse().ok()?;
            let shell = f[6];
            if !(1000..60000).contains(&uid) || shell.ends_with("nologin") || shell.ends_with("false") {
                return None;
            }
            Some(Account {
                name: f[0].to_string(),
                admin: admins.contains(&f[0]) || primary_admin_gids.contains(&f[3]),
                current: f[0] == current,
            })
        })
        .collect()
}

#[cfg(windows)]
pub fn accounts() -> Vec<Account> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // Local accounts that are enabled, and members of Administrators (by its
    // well-known SID, so it works in every language).
    let script = "$a = @(Get-LocalGroupMember -SID S-1-5-32-544 | ForEach-Object { ($_.Name -split '\\\\')[-1] }); \
                  Get-LocalUser | Where-Object Enabled | ForEach-Object { \"$($_.Name)`t$($a -contains $_.Name)\" }";
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let me = std::env::var("USERNAME").unwrap_or_default();
    let Ok(out) = out else { return vec![] };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let (name, admin) = l.trim().split_once('\t')?;
            Some(Account { name: name.into(), admin: admin == "True", current: name.eq_ignore_ascii_case(&me) })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_flag_administrators() {
        let passwd = "root:x:0:0::/root:/bin/bash\nsam:x:1000:1000::/home/sam:/bin/bash\nkid:x:1001:1001::/home/kid:/bin/bash\nsvc:x:1002:1002::/:/usr/sbin/nologin\n";
        let group = "wheel:x:10:sam\nkid:x:1001:\n";
        let a = accounts_from(passwd, group, "kid");
        assert_eq!(
            a,
            vec![
                Account { name: "sam".into(), admin: true, current: false },
                Account { name: "kid".into(), admin: false, current: true },
            ]
        );
    }
}
