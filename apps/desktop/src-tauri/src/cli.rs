//! The command line: the same status, plan, apply and remove as the window,
//! for scripting and support.

use crate::lockin::{self, Selection};
use crate::ops::{self, Ctx, RunResult};
use crate::{detect, dns, plan, state, Report, Result};
use std::path::PathBuf;

pub const HELP: &str = "\
Kairos Locker locks Kairos into Chrome, Edge, Brave and Firefox, so it can't be
removed or turned off, and undoes it. Run it without arguments for the window.

Usage:
  kairos-locker status [--json]
  kairos-locker detect [--json]
  kairos-locker plan   [SELECTION] [--os windows|linux] [--json]
  kairos-locker apply  [SELECTION] [--json]
  kairos-locker remove [--json]
  kairos-locker export [SELECTION] --format reg|undo-reg|json [--out DIR]

SELECTION:
  --browsers chrome,edge,brave,firefox   Default: the covered browsers found.
  --devtools lock|allow                  Required: whether to turn off developer
                                         tools (they can edit Kairos's settings).
  --allow private,profiles,firefoxExtras Leave these on: private windows; guest
                                         mode and new profiles; Firefox's
                                         Troubleshoot Mode, about:config and
                                         profile manager.
  --protections LIST                     Or name the protections exactly
                                         (install,private,devtools,profiles,firefoxExtras).
  --dns cloudflare|cleanbrowsing         Also use a family-safe DNS service on the
                                         whole computer. Off unless named.
  --password-hash HASH                   Kairos's password in these browsers, as
                                         the hash the window makes. Left out, the
                                         one already set stays.
  --settings FILE|none                   Keep a copy of Kairos's settings, from its
                                         own export (General, Backup), so erasing
                                         Kairos's data brings them back. Left out,
                                         the copy already set stays.
  --settings-lock on|off                 On: Kairos can be made stricter than that
                                         copy, but not looser. Left out, a copy already
                                         set keeps its choice, and a first one is on.
  --guard on|off                         A small service that closes a
                                         locked browser running without Kairos.
                                         On unless turned off.
  --guard-new-browser 0|2|5|10           Minutes the guard gives a new browser
                                         for its welcome pages. Left out, the time
                                         already set stays, and a first one is 5.

apply and remove ask for the administrator password when needed.

Exit codes: 0 done, 1 failed, 2 wrong arguments, 3 the password wasn't given.
";

struct Args {
    cmd: String,
    browsers: Option<Vec<String>>,
    devtools: Option<bool>,
    allow: Vec<String>,
    protections: Option<Vec<String>>,
    dns: Option<String>,
    password_hash: Option<String>,
    settings: Option<String>,
    settings_lock: Option<bool>,
    guard: Option<bool>,
    guard_first_run: Option<u32>,
    os: Option<String>,
    format: Option<String>,
    out: Option<PathBuf>,
    root: Option<PathBuf>,
    json: bool,
    elevated: bool,
    run_id: Option<String>,
}

fn list(s: &str) -> Vec<String> {
    s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()
}

fn parse(argv: &[String]) -> std::result::Result<Args, String> {
    let mut it = argv.iter();
    let cmd = it.next().cloned().unwrap_or_default();
    let mut a = Args {
        cmd,
        browsers: None,
        devtools: None,
        allow: vec![],
        protections: None,
        dns: None,
        password_hash: None,
        settings: None,
        settings_lock: None,
        guard: None,
        guard_first_run: None,
        os: None,
        format: None,
        out: None,
        root: None,
        json: false,
        elevated: false,
        run_id: None,
    };
    while let Some(arg) = it.next() {
        let mut value = || it.next().cloned().ok_or(format!("{arg} needs a value."));
        match arg.as_str() {
            "--browsers" => a.browsers = Some(list(&value()?)),
            "--devtools" => {
                a.devtools = Some(match value()?.as_str() {
                    "lock" => true,
                    "allow" => false,
                    other => return Err(format!("--devtools is lock or allow, not {other}.")),
                })
            }
            "--allow" => a.allow.extend(list(&value()?)),
            "--protections" => a.protections = Some(list(&value()?)),
            "--dns" => a.dns = Some(value()?),
            "--password-hash" => a.password_hash = Some(value()?),
            "--settings" => {
                let v = value()?;
                a.settings = Some(if v == "none" { String::new() } else { crate::fsutil::read_small(&PathBuf::from(v), lockin::MAX_SETTINGS)? });
            }
            "--settings-lock" => {
                a.settings_lock = Some(match value()?.as_str() {
                    "on" => true,
                    "off" => false,
                    other => return Err(format!("--settings-lock is on or off, not {other}.")),
                })
            }
            "--guard" => {
                a.guard = Some(match value()?.as_str() {
                    "on" => true,
                    "off" => false,
                    other => return Err(format!("--guard is on or off, not {other}.")),
                })
            }
            "--guard-new-browser" => {
                let v = value()?;
                a.guard_first_run = Some(v.parse().map_err(|_| format!("--guard-new-browser is 0, 2, 5 or 10, not {v}."))?)
            }
            "--os" => a.os = Some(value()?),
            "--format" => a.format = Some(value()?),
            "--out" => a.out = Some(PathBuf::from(value()?)),
            "--root" => a.root = Some(PathBuf::from(value()?)),
            "--json" => a.json = true,
            "--elevated" => a.elevated = true,
            "--run-id" => a.run_id = Some(value()?),
            other => return Err(format!("Unknown argument: {other}")),
        }
    }
    Ok(a)
}

/// Without --settings-lock: what was chosen for the copy already set, and on for
/// a first one (owner's decision). `apply` reports a record it can't read.
fn settings_lock_default(a: &Args) -> bool {
    let root = a.root.clone().unwrap_or_else(|| Ctx::system().root);
    match state::load(&state::path(&root)) {
        Ok(Some(old)) if old.selection.settings.is_some() => old.selection.settings_locked,
        _ => true,
    }
}

/// Without --guard-new-browser: the time already set.
fn guard_first_run_default(a: &Args) -> u32 {
    let root = a.root.clone().unwrap_or_else(|| Ctx::system().root);
    match state::load(&state::path(&root)) {
        Ok(Some(old)) => old.selection.guard_first_run,
        _ => crate::guard::first_run_default(),
    }
}

/// The selection from the arguments. Developer tools must be chosen
/// (owner's decision: no default).
fn selection(a: &Args) -> std::result::Result<Selection, String> {
    let browsers = match &a.browsers {
        Some(b) => b.clone(),
        None => {
            let mut found: Vec<String> = detect::browsers().into_iter().filter_map(|f| f.covered_by).collect();
            found.dedup();
            if found.is_empty() {
                return Err("No covered browser was found. Name them with --browsers.".into());
            }
            found
        }
    };
    let protections = match &a.protections {
        Some(p) => p.clone(),
        None => {
            let devtools = a.devtools.ok_or("Choose --devtools lock or --devtools allow.")?;
            for x in &a.allow {
                if !["private", "profiles", "firefoxExtras"].contains(&x.as_str()) {
                    return Err(format!("--allow takes private, profiles or firefoxExtras, not {x}."));
                }
            }
            lockin::protection_ids()
                .into_iter()
                .filter(|p| !a.allow.contains(p) && (p != "devtools" || devtools))
                .collect()
        }
    };
    Selection { browsers, protections, dns: a.dns.clone(), password: a.password_hash.clone(), settings: a.settings.clone(), settings_locked: a.settings_lock.unwrap_or_else(|| settings_lock_default(a)), guard: a.guard.unwrap_or(crate::guard::available()), guard_first_run: a.guard_first_run.unwrap_or_else(|| guard_first_run_default(a)) }.normalized()
}

fn print_json(v: &impl serde::Serialize) {
    println!("{}", plan::pretty_json(&serde_json::to_value(v).unwrap()).trim_end());
}

fn print_report(r: &Report, json: bool, done: &str) {
    if json {
        print_json(r);
        return;
    }
    println!("{done}");
    for x in &r.changed {
        println!("  changed       {x}");
    }
    for x in &r.already {
        println!("  already set   {x}");
    }
    for x in &r.left_alone {
        println!("  left alone    {x} (changed by someone else since)");
    }
    for x in &r.warnings {
        println!("{x}");
    }
}

/// Runs a command; returns the exit code.
pub fn run(argv: &[String]) -> i32 {
    let a = match parse(argv) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}\n\n{HELP}");
            return 2;
        }
    };
    let ctx = match &a.root {
        Some(r) => Ctx { root: r.clone() },
        None => Ctx::system(),
    };
    let result: Result<()> = (|| match a.cmd.as_str() {
        "help" | "--help" | "-h" => {
            print!("{HELP}");
            Ok(())
        }
        "--version" | "version" => {
            println!("kairos-locker {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        "status" => {
            let s = ops::status(&ctx)?;
            if a.json {
                print_json(&s);
                return Ok(());
            }
            match &s.locked {
                None => println!("Kairos isn't locked in by Kairos Locker on this computer."),
                Some(l) => {
                    println!("Kairos is locked in. Protections: {}.", l.selection.protections.join(", "));
                    for b in &l.browsers {
                        if b.changed.is_empty() {
                            println!("  {}: locked", b.name);
                        } else {
                            println!("  {}: changed outside Kairos Locker: {}", b.name, b.changed.join("; "));
                        }
                    }
                    if let Some(d) = &l.dns {
                        let what = if !d.changed.is_empty() {
                            format!("changed outside Kairos Locker: {}", d.changed.join("; "))
                        } else if d.computer {
                            "on for the whole computer".into()
                        } else {
                            "on in the locked browsers only".into()
                        };
                        println!("  Family-safe DNS ({}): {what}", d.name);
                    }
                }
            }
            if let Some(on) = s.locked.as_ref().and_then(|l| l.guard_running) {
                println!("  Guard: {}", if on { "running" } else { "not running" });
            }
            if s.managed_by.is_some() {
                println!("An organization manages this computer.");
            }
            if !s.other_policies.is_empty() {
                println!("Other policies are set for: {}.", s.other_policies.join(", "));
            }
            Ok(())
        }
        "detect" => {
            let found = detect::browsers();
            let accounts = detect::accounts();
            if a.json {
                print_json(&serde_json::json!({ "browsers": found, "accounts": accounts }));
                return Ok(());
            }
            for f in &found {
                let mark = if f.covered_by.is_some() { "covered    " } else { "not covered" };
                println!("{mark}  {}{}", f.name, f.note.as_ref().map(|n| format!(" ({n})")).unwrap_or_default());
            }
            for acc in &accounts {
                println!("account      {}{}", acc.name, if acc.admin { " (administrator)" } else { "" });
            }
            Ok(())
        }
        "plan" => {
            let sel = selection(&a)?;
            let os = a.os.clone().unwrap_or_else(|| ops::os().to_string());
            let v = match os.as_str() {
                "windows" => serde_json::to_value(plan::windows(&sel)),
                "linux" => serde_json::to_value(plan::linux(&sel, &detect::has_command, dns::manager(&ctx.root))),
                other => return Err(format!("--os is windows or linux, not {other}.")),
            }
            .map_err(|e| e.to_string())?;
            if a.json {
                print_json(&serde_json::json!({ "os": os, "selection": sel, "changes": v }));
            } else if os == "windows" {
                print!("{}", plan::reg_text(&sel).replace("\r\n", "\n"));
            } else {
                for c in plan::linux(&sel, &detect::has_command, dns::manager(&ctx.root)) {
                    match c {
                        plan::FileChange::Own { path, contents, .. } => println!("{path}\n{contents}"),
                        plan::FileChange::FirefoxMerge { path, policies, .. } => println!(
                            "{path} (merged with any policies already there)\n{}",
                            plan::pretty_json(&serde_json::json!({ "policies": policies }))
                        ),
                    }
                }
            }
            Ok(())
        }
        "export" => {
            let sel = selection(&a)?;
            let out = a.out.clone().unwrap_or_else(|| PathBuf::from("."));
            let files: Vec<(String, String)> = match a.format.as_deref() {
                Some("reg") => vec![("kairos-lock-in.reg".into(), plan::reg_text(&sel))],
                Some("undo-reg") => vec![("kairos-undo.reg".into(), plan::undo_reg_text(&sel))],
                Some("json") => {
                    let mut v: Vec<(String, String)> = Vec::new();
                    for b in &sel.browsers {
                        let name = if b == "firefox" { "firefox-policies.json".to_string() } else { format!("{b}-kairos.json") };
                        let text = if b == "firefox" {
                            plan::firefox_json(&sel)
                        } else {
                            plan::chromium_json(&lockin::policies_for(b, &sel))
                        };
                        v.push((name, text));
                    }
                    v
                }
                _ => return Err("Choose --format reg, undo-reg or json.".into()),
            };
            for (name, text) in files {
                let path = out.join(&name);
                std::fs::write(&path, text).map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
                println!("Wrote {}", path.display());
            }
            Ok(())
        }
        "apply" | "remove" => {
            let apply = a.cmd == "apply";
            let sel = if apply { Some(selection(&a)?) } else { None };
            let direct = || match &sel {
                Some(s) => ops::apply(&ctx, s),
                None => ops::remove(&ctx),
            };
            if a.elevated {
                // The administrator copy: do it and leave the result for the
                // window or CLI that started it.
                let r = direct();
                if let Some(id) = &a.run_id {
                    ops::save_last_run(&ctx, &RunResult::new(id, &r))?;
                }
                return r.map(|_| ());
            }
            let r = match &sel {
                Some(s) => ops::apply_elevated(&ctx, s)?,
                None => ops::elevated(&ctx, vec![a.cmd.clone()], direct)?,
            };
            let done = if apply {
                "Kairos is locked in. Restart your browsers, then check chrome://policy, edge://policy, brave://policy or about:policies."
            } else if !r.still_locked.is_empty() {
                "Kairos Locker's changes are undone, but something else still locks Kairos in. Restart your browsers."
            } else {
                "Kairos is no longer locked in. Restart your browsers."
            };
            print_report(&r, a.json, done);
            Ok(())
        }
        "" => {
            print!("{HELP}");
            Ok(())
        }
        other => Err(format!("Unknown command: {other}. Try kairos-locker help.")),
    })();
    match result {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("{e}");
            if e == crate::elevate::CANCELLED {
                3
            } else {
                1
            }
        }
    }
}
