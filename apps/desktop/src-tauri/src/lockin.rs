//! The policy data from `packages/lockin` (its generated `lockin.json`), and
//! the selection a person makes: which browsers, which protections.
//!
//! Everything Kairos Locker writes comes from this data. Names that aren't in
//! it are refused, so a selection passed to the elevated process can't make it
//! write anything else.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::OnceLock;

const JSON: &str = include_str!("../../../../packages/lockin/lockin.json");

#[derive(Debug, Deserialize)]
pub struct Data {
    pub browsers: Map<String, Value>,
    pub protections: Vec<Protection>,
    /// browser → protection → { PolicyName: value }
    pub policies: Map<String, Value>,
    pub golden: Golden,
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
}

impl Selection {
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
        if self.browsers.is_empty() {
            return Err("Choose at least one browser.".into());
        }
        Ok(Selection {
            browsers: browser_ids().into_iter().filter(|b| self.browsers.contains(b)).collect(),
            protections: known
                .into_iter()
                .filter(|p| p == "install" || self.protections.contains(p))
                .collect(),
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
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_refuses_unknown_names() {
        let s = Selection { browsers: vec!["netscape".into()], protections: vec![] };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec!["chrome".into()], protections: vec!["registry".into()] };
        assert!(s.normalized().is_err());
        let s = Selection { browsers: vec![], protections: vec![] };
        assert!(s.normalized().is_err());
    }

    #[test]
    fn selection_is_ordered_and_install_is_always_on() {
        let s = Selection {
            browsers: vec!["firefox".into(), "chrome".into(), "chrome".into()],
            protections: vec!["devtools".into(), "private".into()],
        };
        let n = s.normalized().unwrap();
        assert_eq!(n.browsers, ["chrome", "firefox"]);
        assert_eq!(n.protections, ["install", "private", "devtools"]);
    }

    #[test]
    fn brave_uses_the_chrome_web_store_and_disables_tor() {
        let all = Selection { browsers: vec!["brave".into()], protections: protection_ids() };
        let p = policies_for("brave", &all);
        assert!(p["ExtensionInstallForcelist"][0].as_str().unwrap().starts_with("jfgfnaajlfliffbgoonabobnpghkkknp;"));
        assert_eq!(p["TorDisabled"], Value::Bool(true));
    }
}
