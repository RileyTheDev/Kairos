//! The policy data from `packages/lockin` (its generated `lockin.json`), and
//! the selection a person makes: which browsers, which protections.
//!
//! Everything Kairos Locker writes comes from this data. Names that aren't in
//! it are refused, so a selection passed to the elevated process can't make it
//! write anything else.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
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
    /// Written only when this command exists (Chromium builds).
    pub if_command: Option<String>,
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
                        if_command: d["ifCommand"].as_str().map(str::to_string),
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
}

impl Selection {
    /// The CLI arguments that name this selection, for the administrator step.
    pub fn args(&self) -> Vec<String> {
        let mut v = vec!["--browsers".into(), self.browsers.join(","), "--protections".into(), self.protections.join(",")];
        if let Some(d) = &self.dns {
            v.extend(["--dns".into(), d.clone()]);
        }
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
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_refuses_unknown_names() {
        let s = Selection { browsers: vec!["netscape".into()], protections: vec![], dns: None };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec!["chrome".into()], protections: vec!["registry".into()], dns: None };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec![], protections: vec![], dns: None };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec!["chrome".into()], protections: vec![], dns: Some("8.8.8.8".into()) };
        assert!(s.normalized().is_err());
    }

    #[test]
    fn selection_is_ordered_and_install_is_always_on() {
        let s = Selection {
            browsers: vec!["firefox".into(), "chrome".into(), "chrome".into()],
            protections: vec!["devtools".into(), "private".into()],
            dns: None,
        };
        let n = s.normalized().unwrap();
        assert_eq!(n.browsers, ["chrome", "firefox"]);
        assert_eq!(n.protections, ["install", "private", "devtools"]);
    }

    #[test]
    fn brave_uses_the_chrome_web_store_and_disables_tor() {
        let all = Selection { browsers: vec!["brave".into()], protections: protection_ids(), dns: None };
        let p = policies_for("brave", &all);
        assert!(p["ExtensionInstallForcelist"][0].as_str().unwrap().starts_with("jfgfnaajlfliffbgoonabobnpghkkknp;"));
        assert_eq!(p["TorDisabled"], Value::Bool(true));
    }
}
