//! The window. The page (apps/desktop/src) calls these commands; every change
//! still goes through ops (and its administrator step).

use crate::lockin::{self, Selection};
use crate::ops::{self, Ctx};
use crate::{detect, dns, plan, update, Report};
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Overview {
    status: Option<ops::Status>,
    status_error: Option<String>,
    browsers: Vec<detect::Found>,
    accounts: Vec<detect::Account>,
    protections: Vec<lockin::Protection>,
    /// id → { name, family } for every browser in the data.
    browser_info: Value,
    /// Family-safe DNS services: id → { name, blocks, privacy, … }.
    dns: &'static std::collections::BTreeMap<String, lockin::DnsService>,
    /// Whether it can cover the whole computer here, or only its browsers.
    dns_computer: bool,
    /// Whether the guard exists for this system.
    guard_available: bool,
    /// Whether the person turned on the update check.
    update_check: bool,
}

#[tauri::command]
async fn overview() -> Overview {
    tauri::async_runtime::spawn_blocking(|| {
        let (status, status_error) = match ops::status(&Ctx::system()) {
            Ok(s) => (Some(s), None),
            Err(e) => (None, Some(e)),
        };
        let browser_info: serde_json::Map<String, Value> = lockin::browser_ids()
            .into_iter()
            .filter_map(|id| lockin::browser(&id).map(|b| (id, json!({ "name": b.name, "family": b.family }))))
            .collect();
        Overview {
            status,
            status_error,
            browsers: detect::browsers(),
            accounts: detect::accounts(),
            protections: lockin::data().protections.clone(),
            browser_info: Value::Object(browser_info),
            dns: &lockin::data().dns,
            dns_computer: dns::covers_computer(&Ctx::system().root),
            guard_available: crate::guard::available(),
            update_check: update::settings_path().is_some_and(|f| update::enabled(&f)),
        }
    })
    .await
    .expect("overview task")
}

/// The technical details for the review screen: exactly what will be written.
#[tauri::command]
fn details(selection: Selection) -> Result<String, String> {
    let sel = selection.normalized()?;
    Ok(match ops::os() {
        "windows" => plan::reg_text(&sel).replace("\r\n", "\n"),
        _ => plan::linux(&sel, &detect::has_command, dns::manager(&Ctx::system().root))
            .into_iter()
            .map(|c| match c {
                plan::FileChange::Own { path, contents, .. } => format!("{path}\n{contents}"),
                plan::FileChange::FirefoxMerge { path, policies, .. } => format!(
                    "{path}  (added to any policies already there)\n{}",
                    plan::pretty_json(&json!({ "policies": policies }))
                ),
            })
            .collect::<Vec<_>>()
            .join("\n"),
    })
}

/// Checks a settings file chosen in the window, before it's used.
#[tauri::command]
fn check_settings(text: String) -> Result<String, String> {
    lockin::clean_settings(&text)
}

/// Why an apply or undo didn't happen. `cancelled`: the administrator
/// password wasn't given (or was refused), so nothing changed.
#[derive(Serialize)]
struct Failure {
    cancelled: bool,
    message: String,
}

impl From<String> for Failure {
    fn from(message: String) -> Failure {
        Failure { cancelled: message == crate::elevate::CANCELLED, message }
    }
}

#[tauri::command]
async fn apply(selection: Selection) -> Result<Report, Failure> {
    tauri::async_runtime::spawn_blocking(move || {
        let sel = selection.normalized()?;
        ops::apply_elevated(&Ctx::system(), &sel)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(Failure::from)
}

/// Which of the locked browsers this person has open.
#[tauri::command]
async fn open_browsers(browsers: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || crate::open::browsers(&browsers)).await.unwrap_or_default()
}

/// Asks them to close; returns those still open.
#[tauri::command]
async fn close_browsers(browsers: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || crate::open::close(&browsers)).await.unwrap_or_default()
}

#[tauri::command]
async fn remove() -> Result<Report, Failure> {
    tauri::async_runtime::spawn_blocking(|| {
        let ctx = Ctx::system();
        ops::elevated(&ctx, vec!["remove".into()], || ops::remove(&ctx))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(Failure::from)
}

#[tauri::command]
fn set_update_check(on: bool) -> Result<(), String> {
    let file = update::settings_path().ok_or("Couldn't find your settings folder.")?;
    update::set_enabled(&file, on)
}

/// The newer version, if there is one. Refuses to use the network unless the
/// person turned the check on, whatever the page asks.
#[tauri::command]
async fn check_update() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        if !update::settings_path().is_some_and(|f| update::enabled(&f)) {
            return Err("The update check is off.".into());
        }
        update::check()
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens one of Kairos's own pages, or a DNS service's privacy policy, in the
/// default browser.
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    const ALLOWED: [&str; 2] = ["https://kairosblocker.com/", "https://github.com/RileyTheDev/Kairos"];
    let known = ALLOWED.iter().any(|p| url.starts_with(p)) || lockin::data().dns.values().any(|d| d.privacy == url);
    if !known || url.chars().any(|c| c.is_whitespace() || c == '"') {
        return Err("That link can't be opened.".into());
    }
    #[cfg(windows)]
    let r = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &url])
            .creation_flags(0x0800_0000)
            .spawn()
    };
    #[cfg(not(windows))]
    let r = std::process::Command::new("xdg-open").arg(&url).spawn();
    r.map(|_| ()).map_err(|e| format!("Couldn't open the link: {e}"))
}

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![overview, details, check_settings, apply, remove, open_browsers, close_browsers, set_update_check, check_update, open_link, quit])
        .run(tauri::generate_context!())
        .expect("Kairos Locker's window couldn't start");
}
