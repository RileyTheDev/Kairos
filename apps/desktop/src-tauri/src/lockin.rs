//! The policy data from `packages/lockin` (its generated `lockin.json`), and
//! the selection a person makes: which browsers, which protections.
//!
//! Everything Kairos Locker writes comes from this data. Names that aren't in
//! it are refused, so a selection passed to the elevated process can't make it
//! write anything else.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;

const JSON: &str = include_str!("../../../../packages/lockin/lockin.json");

#[derive(Debug, Deserialize)]
pub struct Data {
    pub browsers: Map<String, Value>,
    pub protections: Vec<Protection>,
    /// browser → protection → { PolicyName: value }
    pub policies: Map<String, Value>,
    /// Family-safe DNS services, by id.
    pub dns: BTreeMap<String, DnsService>,
    /// service → browser → { PolicyName: value }
    #[serde(rename = "dnsPolicies")]
    pub dns_policies: Map<String, Value>,
    pub golden: Golden,
    /// The same with every protection and Cloudflare's DNS.
    #[serde(rename = "goldenDns")]
    pub golden_dns: Golden,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct DnsService {
    pub name: String,
    pub blocks: String,
    /// Addresses, IPv4 first.
    pub servers: Vec<String>,
    /// The name its DNS-over-TLS certificate carries.
    pub tls: String,
    pub https: String,
    /// Its privacy policy.
    pub privacy: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Protection {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub ask: bool,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub family: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Golden {
    pub reg: String,
    pub undo_reg: String,
    pub chromium_json: Map<String, Value>,
    pub firefox_json: String,
}

/// One browser's entry in the data.
#[derive(Debug, Clone)]
pub struct Browser {
    pub id: String,
    pub name: String,
    pub family: String,
    /// Key under HKEY_LOCAL_MACHINE.
    pub windows: String,
    pub linux: Vec<LinuxDir>,
}

#[derive(Debug, Clone)]
pub struct LinuxDir {
    pub dir: String,
    /// Written only when one of these commands exists (Chromium builds);
    /// empty: always.
    pub if_command: Vec<String>,
}

pub fn data() -> &'static Data {
    static DATA: OnceLock<Data> = OnceLock::new();
    DATA.get_or_init(|| serde_json::from_str(JSON).expect("lockin.json is valid"))
}

pub fn browser_ids() -> Vec<String> {
    data().browsers.keys().cloned().collect()
}

pub fn browser(id: &str) -> Option<Browser> {
    let b = data().browsers.get(id)?;
    let s = |k: &str| b[k].as_str().unwrap_or_default().to_string();
    Some(Browser {
        id: id.to_string(),
        name: s("name"),
        family: s("family"),
        windows: s("windows"),
        linux: b["linux"]
            .as_array()
            .map(|dirs| {
                dirs.iter()
                    .map(|d| LinuxDir {
                        dir: d["dir"].as_str().unwrap_or_default().to_string(),
                        if_command: d["ifCommand"].as_array().into_iter().flatten().filter_map(|c| c.as_str()).map(str::to_string).collect(),
                    })
                    .collect()
            })
            .unwrap_or_default(),
    })
}

pub fn protection_ids() -> Vec<String> {
    data().protections.iter().map(|p| p.id.clone()).collect()
}

/// What the person chose. Order doesn't matter: `normalized` puts it in the
/// data's order, so the files come out the same as `packages/lockin`'s.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Selection {
    pub browsers: Vec<String>,
    pub protections: Vec<String>,
    /// The family-safe DNS service, if chosen (off by default).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dns: Option<String>,
    /// Kairos's password for the locked browsers, as the hash the extension
    /// checks. It goes to managed storage, so erasing Kairos's own data or
    /// starting a new profile doesn't get rid of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// A copy of Kairos's settings (its own export, as compact JSON) for the
    /// same place, so an erased Kairos comes back with them. None keeps the
    /// one already set, "" takes it away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<String>,
    /// Kairos may be made stricter than that copy, not looser.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub settings_locked: bool,
    /// The guard service (guard.rs).
    #[serde(default)]
    pub guard: bool,
    /// Minutes the guard gives a new browser for its welcome pages, one of
    /// guard::FIRST_RUN_CHOICES.
    #[serde(default = "crate::guard::first_run_default")]
    pub guard_first_run: u32,
}

/// `pbkdf2$<iterations>$<16-byte salt>$<32-byte hash>`, as the extension's
/// crypto.js writes it.
pub fn is_password_hash(s: &str) -> bool {
    let hex = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    match s.split('$').collect::<Vec<_>>()[..] {
        ["pbkdf2", n, salt, hash] => {
            matches!(n.len(), 6 | 7) && n.bytes().all(|b| b.is_ascii_digit()) && hex(salt, 32) && hex(hash, 64)
        }
        _ => false,
    }
}

/// The largest settings copy taken. An ordinary export is about 3 KB; full
/// word and site lists come to some 60 KB.
pub const MAX_SETTINGS: usize = 256 * 1024;

/// Checks that a text is a Kairos settings export and makes it compact.
/// Passwords and codes never go along: anyone on the computer can read it.
/// The extension checks the rest itself, as for any imported file.
pub fn clean_settings(text: &str) -> Result<String, String> {
    const NOT: &str = "That isn't a Kairos settings file. In Kairos's settings, use General → Backup → Export.";
    if text.is_empty() {
        return Ok(String::new());
    }
    if text.len() > MAX_SETTINGS {
        return Err("That settings file is too large.".into());
    }
    let mut v: Map<String, Value> = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| NOT)?;
    if v.get("kairosSettings") != Some(&json!(1)) {
        return Err(NOT.into());
    }
    for k in ["passwordHash", "recoveryHash", "commitUntil", "managedCopy"] {
        v.shift_remove(k);
    }
    serde_json::to_string(&v).map_err(|e| e.to_string())
}

/// Kairos's ID in a browser: the extension's, from its install policy.
pub fn extension_id(browser: &str) -> Option<String> {
    let install = &data().policies.get(browser)?["install"];
    match install.get("ExtensionInstallForcelist") {
        Some(list) => Some(list[0].as_str()?.split(';').next()?.to_string()),
        None => install["ExtensionSettings"].as_object()?.keys().next().cloned(),
    }
}

impl Selection {
    /// The CLI arguments that name this selection, for the administrator step.
    pub fn args(&self) -> Vec<String> {
        let mut v = vec!["--browsers".into(), self.browsers.join(","), "--protections".into(), self.protections.join(",")];
        if let Some(d) = &self.dns {
            v.extend(["--dns".into(), d.clone()]);
        }
        if let Some(p) = &self.password {
            v.extend(["--password-hash".into(), p.clone()]);
        }
        // The copy itself goes in a file (ops::apply_elevated): it can be longer than a command line.
        if self.settings.as_deref() == Some("") {
            v.extend(["--settings".into(), "none".into()]);
        }
        v.extend(["--settings-lock".into(), if self.settings_locked { "on" } else { "off" }.into()]);
        v.extend(["--guard".into(), if self.guard { "on" } else { "off" }.into()]);
        v.extend(["--guard-new-browser".into(), self.guard_first_run.to_string()]);
        v
    }

    /// Checks every name against the data, sorts both lists into the data's
    /// order, drops duplicates, and adds `install` (always on).
    pub fn normalized(&self) -> Result<Selection, String> {
        for b in &self.browsers {
            if !data().browsers.contains_key(b) {
                return Err(format!("Unknown browser: {b}"));
            }
        }
        let known = protection_ids();
        for p in &self.protections {
            if !known.contains(p) {
                return Err(format!("Unknown protection: {p}"));
            }
        }
        if let Some(d) = &self.dns {
            if !data().dns.contains_key(d) {
                return Err(format!("Unknown DNS service: {d}"));
            }
        }
        if self.password.as_deref().is_some_and(|p| !is_password_hash(p)) {
            return Err("That isn't a Kairos password hash.".into());
        }
        if !crate::guard::FIRST_RUN_CHOICES.contains(&self.guard_first_run) {
            return Err(format!("The guard's time for a new browser is 0, 2, 5 or 10 minutes, not {}.", self.guard_first_run));
        }
        if self.browsers.is_empty() {
            return Err("Choose at least one browser.".into());
        }
        Ok(Selection {
            browsers: browser_ids().into_iter().filter(|b| self.browsers.contains(b)).collect(),
            protections: known
                .into_iter()
                .filter(|p| p == "install" || self.protections.contains(p))
                .collect(),
            dns: self.dns.clone(),
            password: self.password.clone(),
            settings: self.settings.as_deref().map(clean_settings).transpose()?,
            settings_locked: self.settings_locked,
            guard: self.guard,
            guard_first_run: self.guard_first_run,
        })
    }
}

/// The policies for one browser, in the order `packages/lockin` writes them.
pub fn policies_for(browser: &str, selection: &Selection) -> Map<String, Value> {
    let mut out = Map::new();
    let Some(table) = data().policies.get(browser).and_then(Value::as_object) else {
        return out;
    };
    for p in protection_ids() {
        if p != "install" && !selection.protections.contains(&p) {
            continue;
        }
        if let Some(Value::Object(policies)) = table.get(&p) {
            for (k, v) in policies {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    if let Some(Value::Object(policies)) = selection.dns.as_ref().and_then(|d| data().dns_policies.get(d)?.get(browser)) {
        out.extend(policies.clone());
    }
    // Managed storage: Chromium's name for the section is "extensions", Firefox's "Extensions".
    let mut managed = Map::new();
    if let Some(hash) = &selection.password {
        managed.insert("passwordHash".into(), json!(hash));
    }
    if let Some(copy) = selection.settings.as_ref().filter(|s| !s.is_empty()) {
        managed.insert("settings".into(), json!(copy));
        if selection.settings_locked {
            managed.insert("settingsLocked".into(), json!(1));
        }
    }
    if selection.guard {
        managed.insert("guard".into(), json!(crate::guard::PORT));
    }
    if let (false, Some(id)) = (managed.is_empty(), extension_id(browser)) {
        let section = if out.contains_key("ExtensionInstallForcelist") { "extensions" } else { "Extensions" };
        out.insert("3rdparty".into(), json!({ section: { id: managed } }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_refuses_unknown_names() {
        let s = Selection { browsers: vec!["netscape".into()], protections: vec![], dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec!["chrome".into()], protections: vec!["registry".into()], dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec![], protections: vec![], dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec!["chrome".into()], protections: vec![], dns: Some("8.8.8.8".into()), password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 };
        assert!(s.normalized().is_err());
    }

    #[test]
    fn selection_is_ordered_and_install_is_always_on() {
        let s = Selection {
            browsers: vec!["firefox".into(), "chrome".into(), "chrome".into()],
            protections: vec!["devtools".into(), "private".into()],
            dns: None,
            password: None,
            settings: None,
            settings_locked: false,
            guard: false,
            guard_first_run: 5,
        };
        let n = s.normalized().unwrap();
        assert_eq!(n.browsers, ["chrome", "firefox"]);
        assert_eq!(n.protections, ["install", "private", "devtools"]);
    }

    #[test]
    fn brave_uses_the_chrome_web_store_and_disables_tor() {
        let all = Selection { browsers: vec!["brave".into()], protections: protection_ids(), dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 };
        let p = policies_for("brave", &all);
        assert!(p["ExtensionInstallForcelist"][0].as_str().unwrap().starts_with("jfgfnaajlfliffbgoonabobnpghkkknp;"));
        assert_eq!(p["TorDisabled"], Value::Bool(true));
    }

    #[test]
    fn only_a_kairos_password_hash_is_accepted() {
        let good = format!("pbkdf2$210000${}${}", "ab".repeat(16), "cd".repeat(32));
        assert!(is_password_hash(&good));
        for bad in ["", "letmein", "pbkdf2$1$00$00", &good.to_uppercase(), &format!("{good}\" /x"), &good.replace("210000", "-10000")] {
            assert!(!is_password_hash(bad), "{bad}");
        }
        let s = Selection { browsers: vec!["edge".into()], password: Some(good.clone()), ..Default::default() }.normalized().unwrap();
        assert!(s.args().windows(2).any(|w| w == ["--password-hash".to_string(), good.clone()]));
        assert_eq!(
            policies_for("edge", &s)["3rdparty"],
            json!({ "extensions": { "gnejdmmphcmlonfchikkonagphnfhakl": { "passwordHash": good } } })
        );
        assert_eq!(policies_for("firefox", &s)["3rdparty"]["Extensions"]["kairos@rileyeldridge.com"]["passwordHash"], good.as_str());
    }

    #[test]
    fn a_settings_copy_goes_beside_the_password() {
        let hash = format!("pbkdf2$600000${}${}", "a".repeat(32), "b".repeat(64));
        let file = format!("\u{feff}{{ \"kairosSettings\": 1, \"passwordHash\": \"{hash}\", \"recoveryHash\": \"x\", \"enabled\": true }}");
        let s = Selection { browsers: vec!["edge".into(), "firefox".into()], password: Some(hash), settings: Some(file), settings_locked: true, ..Default::default() };
        let s = s.normalized().unwrap();
        // Compact, and without the password or the code.
        assert_eq!(s.settings.as_deref(), Some(r#"{"kairosSettings":1,"enabled":true}"#));
        assert_eq!(s.normalized().unwrap(), s);
        let ff = &policies_for("firefox", &s)["3rdparty"]["Extensions"]["kairos@rileyeldridge.com"];
        assert_eq!(ff["settings"], r#"{"kairosSettings":1,"enabled":true}"#);
        assert_eq!(ff["settingsLocked"], 1);
        for bad in ["[]", "{}", "nonsense", r#"{"kairosSettings":2}"#, &" ".repeat(MAX_SETTINGS + 1)] {
            assert!(Selection { settings: Some(bad.into()), ..s.clone() }.normalized().is_err());
        }
        let none = Selection { settings: Some(String::new()), ..s }.normalized().unwrap();
        assert!(policies_for("firefox", &none)["3rdparty"]["Extensions"]["kairos@rileyeldridge.com"].get("settings").is_none());
    }
}
