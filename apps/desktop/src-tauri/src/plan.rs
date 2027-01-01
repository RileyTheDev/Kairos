//! A selection → the exact changes for one operating system. Pure: no I/O, so
//! the plan for Windows can be shown, exported and tested on any system.

use crate::dns;
use crate::lockin::{self, Selection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

// ── Windows ──────────────────────────────────────────────

/// A registry value's data. Policies use only these two types.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data")]
pub enum RegData {
    Dword(u32),
    Sz(String),
    /// Any other type found in the registry, kept as it was so undo can put
    /// it back exactly. Kairos Locker writes one: the DNS rule's name list.
    Other { vtype: u32, bytes: Vec<u8> },
}

impl RegData {
    fn from_json(v: &Value) -> RegData {
        match v {
            Value::Bool(b) => RegData::Dword(*b as u32),
            Value::Number(n) => RegData::Dword(n.as_u64().unwrap_or(0) as u32),
            Value::String(s) => RegData::Sz(s.clone()),
            other => RegData::Sz(other.to_string()),
        }
    }
}

/// One registry change, under HKEY_LOCAL_MACHINE.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RegChange {
    /// Set `name` in `key`.
    Value { browser: String, key: String, name: String, data: RegData },
    /// Add `data` to the list in `key` (values "1", "2", …): reuse the value
    /// that already holds it, or take the lowest free number.
    ListEntry { browser: String, key: String, data: String },
}

impl RegChange {
    pub fn key(&self) -> &str {
        match self {
            RegChange::Value { key, .. } | RegChange::ListEntry { key, .. } => key,
        }
    }
    pub fn browser(&self) -> &str {
        match self {
            RegChange::Value { browser, .. } | RegChange::ListEntry { browser, .. } => browser,
        }
    }
}

/// The registry changes for a selection, in the order `packages/lockin`'s
/// `.reg` lists them.
pub fn windows(selection: &Selection) -> Vec<RegChange> {
    let mut out = Vec::new();
    for b in &selection.browsers {
        let browser = lockin::browser(b).expect("normalized selection");
        let base = browser.windows.clone();
        for (name, value) in lockin::policies_for(b, selection) {
            match &value {
                // Managed storage. Chromium reads each extension's from a
                // "policy" key below its ID; Firefox from the ID's own key.
                Value::Object(map) if name == "3rdparty" => {
                    for (section, extensions) in map {
                        let end = if browser.family == "chromium" { "\\policy" } else { "" };
                        for (id, settings) in extensions.as_object().into_iter().flatten() {
                            for (k, v) in settings.as_object().into_iter().flatten() {
                                out.push(RegChange::Value {
                                    browser: b.clone(),
                                    key: format!("{base}\\3rdparty\\{section}\\{id}{end}"),
                                    name: k.clone(),
                                    data: RegData::from_json(v),
                                });
                            }
                        }
                    }
                }
                Value::Array(items) => {
                    for item in items {
                        out.push(RegChange::ListEntry {
                            browser: b.clone(),
                            key: format!("{base}\\{name}"),
                            data: item.as_str().unwrap_or_default().to_string(),
                        });
                    }
                }
                // Firefox reads subkeys as nested objects, so ExtensionSettings
                // is a key per extension with a value per setting.
                Value::Object(map) => {
                    for (id, settings) in map {
                        // DNSOverHTTPS: its settings are the key's values.
                        let Some(settings) = settings.as_object() else {
                            out.push(RegChange::Value {
                                browser: b.clone(),
                                key: format!("{base}\\{name}"),
                                name: id.clone(),
                                data: RegData::from_json(settings),
                            });
                            continue;
                        };
                        for (k, v) in settings {
                            out.push(RegChange::Value {
                                browser: b.clone(),
                                key: format!("{base}\\{name}\\{id}"),
                                name: k.clone(),
                                data: RegData::from_json(v),
                            });
                        }
                    }
                }
                _ => out.push(RegChange::Value {
                    browser: b.clone(),
                    key: base.clone(),
                    name: name.clone(),
                    data: RegData::from_json(&value),
                }),
            }
        }
    }
    if let Some(s) = selection.dns.as_deref().and_then(dns::service) {
        out.extend(dns::windows(s));
    }
    out
}

/// Registry keys Kairos Locker may create, and so remove again when empty:
/// below SOFTWARE\Policies, and its DNS rule.
pub fn may_create(key: &str) -> bool {
    let k = key.to_ascii_lowercase();
    (k.starts_with("software\\policies\\") && k.split('\\').count() >= 3) || dns::is_rule_key(&k)
}

fn reg_string(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

fn reg_data(d: &RegData) -> String {
    match d {
        RegData::Dword(n) => format!("dword:{n:08x}"),
        RegData::Sz(s) => reg_string(s),
        RegData::Other { vtype, bytes } => {
            let hex: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
            format!("hex({vtype:x}):{}", hex.join(","))
        }
    }
}

/// (browser, key, [(name, data)])
type KeyValues = (String, String, Vec<(String, RegData)>);

/// Groups changes by key, keeping first-seen order.
fn by_key(changes: &[RegChange]) -> Vec<KeyValues> {
    let mut keys: Vec<KeyValues> = Vec::new();
    for c in changes {
        // Each browser's base key comes first, as in packages/lockin's
        // registryFor; keys left empty are dropped below.
        if !keys.iter().any(|(b, _, _)| b == c.browser()) {
            let base = lockin::browser(c.browser()).map(|b| b.windows).unwrap_or_default();
            keys.push((c.browser().to_string(), base, Vec::new()));
        }
        let idx = match keys.iter().position(|(_, k, _)| k == c.key()) {
            Some(i) => i,
            None => {
                keys.push((c.browser().to_string(), c.key().to_string(), Vec::new()));
                keys.len() - 1
            }
        };
        let values = &mut keys[idx].2;
        match c {
            RegChange::Value { name, data, .. } => values.push((name.clone(), data.clone())),
            RegChange::ListEntry { data, .. } => {
                let n = values.len() + 1;
                values.push((n.to_string(), RegData::Sz(data.clone())))
            }
        }
    }
    keys.retain(|(_, _, values)| !values.is_empty());
    keys
}

fn reg_file(changes: &[RegChange], undo: bool) -> String {
    let mut lines = vec!["Windows Registry Editor Version 5.00".to_string(), String::new()];
    let mut last_browser = String::new();
    // Keys of its own in Firefox's policies.
    let own = |key: &str| key.contains("\\Preferences\\") || key.ends_with(&format!("\\ExtensionSettings\\{}", firefox_id()));
    for (browser, key, values) in by_key(changes) {
        // The base key always gets its browser's heading, even when a list
        // subkey comes first (it never does with today's data).
        if browser != last_browser {
            let name = lockin::browser(&browser).map_or("Family-safe DNS".to_string(), |b| b.name);
            lines.push(format!("; {name}"));
            last_browser = browser;
        }
        let full = format!("HKEY_LOCAL_MACHINE\\{key}");
        if undo && own(&key) {
            lines.push(format!("[-{full}]"));
        } else {
            lines.push(format!("[{full}]"));
            for (name, data) in values {
                let v = if undo { "-".to_string() } else { reg_data(&data) };
                lines.push(format!("{}={v}", reg_string(&name)));
            }
        }
        lines.push(String::new());
    }
    lines.join("\r\n")
}

/// The `.reg` file, as `packages/lockin`'s `toReg` writes it.
pub fn reg_text(selection: &Selection) -> String {
    reg_file(&windows(selection), false)
}

/// The undo `.reg`, as `toUndoReg` writes it.
pub fn undo_reg_text(selection: &Selection) -> String {
    reg_file(&windows(selection), true)
}

pub fn firefox_id() -> String {
    lockin::data().policies["firefox"]["install"]["ExtensionSettings"]
        .as_object()
        .and_then(|m| m.keys().next().cloned())
        .unwrap_or_default()
}

// ── Linux ────────────────────────────────────────────────

/// One file change on Linux. Paths are absolute (before any test root).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileChange {
    /// A file Kairos Locker owns whole: Chromium-family browsers read every
    /// file in their managed/ folder, so `kairos.json` sits beside any others.
    Own { browser: String, path: String, contents: String },
    /// Policies merged into Firefox's single policies.json.
    FirefoxMerge { browser: String, path: String, policies: Map<String, Value> },
}

impl FileChange {
    pub fn path(&self) -> &str {
        match self {
            FileChange::Own { path, .. } | FileChange::FirefoxMerge { path, .. } => path,
        }
    }
    pub fn browser(&self) -> &str {
        match self {
            FileChange::Own { browser, .. } | FileChange::FirefoxMerge { browser, .. } => browser,
        }
    }
}

/// The file changes for a selection. `has_command` says whether a program is
/// installed (Chromium's folders are written only when it is); `manager` is
/// what answers the computer's DNS lookups (without one, family-safe DNS
/// covers only the browsers).
pub fn linux(selection: &Selection, has_command: &dyn Fn(&str) -> bool, manager: Option<dns::Manager>) -> Vec<FileChange> {
    let mut out = Vec::new();
    for b in &selection.browsers {
        let browser = lockin::browser(b).expect("normalized selection");
        let policies = lockin::policies_for(b, selection);
        if browser.family == "firefox" {
            let dir = &browser.linux[0].dir;
            out.push(FileChange::FirefoxMerge {
                browser: b.clone(),
                path: format!("{dir}/policies.json"),
                policies,
            });
            continue;
        }
        let contents = chromium_json(&policies);
        for d in &browser.linux {
            if d.if_command.is_empty() || d.if_command.iter().any(|c| has_command(c)) {
                out.push(FileChange::Own {
                    browser: b.clone(),
                    path: format!("{}/kairos.json", d.dir),
                    contents: contents.clone(),
                });
            }
        }
    }
    if let (Some(s), Some(m)) = (selection.dns.as_deref().and_then(dns::service), manager) {
        out.push(dns::linux(s, m));
    }
    out
}

/// JSON as `JSON.stringify(value, null, 2)` writes it, with a final newline.
pub fn pretty_json(value: &Value) -> String {
    let mut buf = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(b"  ");
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, fmt);
    value.serialize(&mut ser).expect("JSON serializes");
    String::from_utf8(buf).expect("UTF-8") + "\n"
}

pub fn chromium_json(policies: &Map<String, Value>) -> String {
    pretty_json(&Value::Object(policies.clone()))
}

pub fn firefox_json(selection: &Selection) -> String {
    let mut root = Map::new();
    root.insert("policies".into(), Value::Object(lockin::policies_for("firefox", selection)));
    pretty_json(&Value::Object(root))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Selection {
        Selection { browsers: lockin::browser_ids(), protections: lockin::protection_ids(), dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 }
            .normalized()
            .unwrap()
    }

    #[test]
    fn reg_matches_packages_lockin() {
        assert_eq!(reg_text(&all()), lockin::data().golden.reg);
        assert_eq!(undo_reg_text(&all()), lockin::data().golden.undo_reg);
    }

    #[test]
    fn linux_json_matches_packages_lockin() {
        let golden = &lockin::data().golden;
        for (b, text) in &golden.chromium_json {
            let p = lockin::policies_for(b, &all());
            assert_eq!(chromium_json(&p), text.as_str().unwrap(), "{b}");
        }
        assert_eq!(firefox_json(&all()), golden.firefox_json);
    }

    #[test]
    fn dns_policies_match_packages_lockin() {
        let sel = Selection { dns: Some("cloudflare".into()), ..all() };
        let golden = &lockin::data().golden_dns;
        // Locker's .reg also has the computer's own DNS rule, after the browsers.
        let reg = reg_text(&sel);
        let (browsers, system) = reg.split_at(golden.reg.len());
        assert_eq!(browsers, golden.reg);
        assert!(system.contains("\"GenericDNSServers\"=\"1.1.1.3;1.0.0.3;"), "{system}");
        assert!(system.contains("\"Name\"=hex(7):2e,00,00,00,00,00"), "{system}");
        assert!(undo_reg_text(&sel).starts_with(&golden.undo_reg));
        assert_eq!(firefox_json(&sel), golden.firefox_json);
        for (b, text) in &golden.chromium_json {
            assert_eq!(chromium_json(&lockin::policies_for(b, &sel)), text.as_str().unwrap(), "{b}");
        }
    }

    #[test]
    fn chromium_folders_only_when_chromium_is_installed() {
        let sel = Selection { browsers: vec!["chrome".into()], protections: vec![], dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 }.normalized().unwrap();
        let without = linux(&sel, &|_| false, None);
        assert_eq!(without.len(), 1);
        assert_eq!(without[0].path(), "/etc/opt/chrome/policies/managed/kairos.json");
        // Fedora calls it chromium-browser and reads /etc/chromium, so either
        // name means both folders.
        for name in ["chromium", "chromium-browser"] {
            let with = linux(&sel, &|c| c == name, None);
            let paths: Vec<&str> = with.iter().map(|c| c.path()).collect();
            assert_eq!(paths[1..], ["/etc/chromium/policies/managed/kairos.json", "/etc/chromium-browser/policies/managed/kairos.json"]);
        }
    }

    #[test]
    fn firefox_settings_are_a_subkey_on_windows() {
        let sel = Selection { browsers: vec!["firefox".into()], protections: vec![], dns: None, password: None, settings: None, settings_locked: false, guard: false, guard_first_run: 5 }.normalized().unwrap();
        let w = windows(&sel);
        assert!(w.iter().all(|c| c.key().ends_with("\\ExtensionSettings\\kairos@rileyeldridge.com") || c.key().contains("\\Preferences\\extensions.")));
        assert!(w.contains(&RegChange::Value {
            browser: "firefox".into(),
            key: "SOFTWARE\\Policies\\Mozilla\\Firefox\\ExtensionSettings\\kairos@rileyeldridge.com".into(),
            name: "private_browsing".into(),
            data: RegData::Dword(1),
        }));
    }
}
