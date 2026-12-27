//! The guard: closes a locked browser that runs without Kairos.
//!
//! Browser policy can't stop every way of starting Chrome, Edge or Brave with
//! extensions off, so a small service checks. Kairos sends one request to
//! 127.0.0.1 when its browser starts; the guard finds which browser process
//! sent it. It sleeps until a locked browser starts, keeps no record of what
//! anyone does, and shows something only when Kairos is missing.
//!
//! This file decides; guard_loop.rs waits and acts.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

/// Where Kairos checks in, on this computer only.
pub const PORT: u16 = 47631;

/// Kairos usually checks in within seconds. Before the first message:
const QUIET: Duration = Duration::from_secs(120);
/// From the message to closing: enough for the browser to reinstall Kairos.
const REINSTALL: Duration = Duration::from_secs(300);
/// When extensions are certainly off, waiting won't bring Kairos back.
const CERTAIN: Duration = Duration::from_secs(20);

/// Windows always; Linux where systemd can run it.
pub fn available() -> bool {
    cfg!(windows) || (cfg!(target_os = "linux") && std::path::Path::new("/run/systemd/system").is_dir())
}

/// A process, told apart from a later one with the same number.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Proc {
    pub pid: u32,
    pub started: u64,
}

/// A running browser that has opened a page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Running {
    pub proc: Proc,
    pub browser: String,
    /// Started in a way that turns extensions off.
    pub extensions_off: bool,
    /// Started with no window (Edge and Chrome do this at sign-in to open
    /// faster). It loads no extensions until someone opens it.
    pub preloaded: bool,
    /// Whose desktop it's on.
    pub session: u32,
}

/// A browser program started from outside the browser: someone opened it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opened {
    pub pid: u32,
    pub browser: String,
    pub session: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Tell the person; the browser closes after this long.
    Warn { proc: Proc, browser: String, certain: bool, closes_in: Duration },
    Close { proc: Proc },
}

/// Browsers where Kairos has checked in at least once, kept across restarts.
/// Until then the guard doesn't insist: the installed Kairos may be too old
/// to check in, or still on its way.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    pub browsers: BTreeSet<String>,
}

#[derive(Debug)]
struct Watch {
    running: Running,
    ok: bool,
    /// When to warn, then when to close. None: nothing is due.
    due: Option<Instant>,
    warned: bool,
}

#[derive(Debug, Default)]
pub struct Guard {
    pub seen: Seen,
    watches: Vec<Watch>,
}

impl Guard {
    /// `already`: browsers running before the guard. They're left alone until
    /// they restart: Kairos may have checked in with nobody listening.
    pub fn new(seen: Seen, already: Vec<Running>) -> Guard {
        let watches = already.into_iter().map(|running| Watch { running, ok: true, due: None, warned: false }).collect();
        Guard { seen, watches }
    }

    /// The browsers running now, after one started. Returns those it had
    /// warned about that have closed.
    pub fn update(&mut self, now: Instant, running: Vec<Running>) -> Vec<Running> {
        let (still, closed): (Vec<_>, Vec<_>) =
            std::mem::take(&mut self.watches).into_iter().partition(|w| running.iter().any(|r| r.proc == w.running.proc));
        self.watches = still;
        for r in running {
            if self.watches.iter().any(|w| w.running.proc == r.proc) {
                continue;
            }
            let due = if r.extensions_off {
                Some(now)
            } else if r.preloaded {
                None
            } else {
                self.seen.browsers.contains(&r.browser).then(|| now + QUIET)
            };
            self.watches.push(Watch { running: r, ok: false, due, warned: false });
        }
        closed.into_iter().filter(|w| w.warned).map(|w| w.running).collect()
    }

    /// Someone opened a browser. If it was preloaded, the new program hands
    /// over to that one and ends, and Kairos should start in it now.
    pub fn opened(&mut self, now: Instant, o: &Opened) {
        if !self.seen.browsers.contains(&o.browser) {
            return;
        }
        for w in &mut self.watches {
            let r = &w.running;
            if r.preloaded && !w.ok && w.due.is_none() && r.browser == o.browser && r.session == o.session && r.proc.pid != o.pid {
                w.due = Some(now + QUIET);
            }
        }
    }

    /// Kairos checked in from this browser. True when that's a first, so
    /// `seen` needs saving.
    pub fn check_in(&mut self, running: Running) -> bool {
        let first = self.seen.browsers.insert(running.browser.clone());
        match self.watches.iter_mut().find(|w| w.running.proc == running.proc) {
            // One profile's Kairos doesn't speak for one with extensions off.
            Some(w) if w.running.extensions_off => {}
            Some(w) => (w.ok, w.due) = (true, None),
            None if running.extensions_off => {}
            None => self.watches.push(Watch { running, ok: true, due: None, warned: false }),
        }
        first
    }

    pub fn is_warned(&self, proc: Proc) -> bool {
        self.watches.iter().any(|w| w.warned && w.running.proc == proc)
    }

    pub fn is_ok(&self, pid: u32) -> bool {
        self.watches.iter().any(|w| w.ok && w.running.proc.pid == pid)
    }

    /// When to call `act` next; None: sleep until something happens.
    pub fn next(&self) -> Option<Instant> {
        self.watches.iter().filter_map(|w| w.due).min()
    }

    pub fn act(&mut self, now: Instant) -> Vec<Action> {
        let mut out = vec![];
        for w in &mut self.watches {
            if !w.due.is_some_and(|d| d <= now) {
                continue;
            }
            let Running { proc, browser, extensions_off: certain, .. } = w.running.clone();
            if w.warned {
                out.push(Action::Close { proc });
                // Closing can fail; try again rather than give up.
                w.due = Some(now + CERTAIN);
            } else {
                let closes_in = if certain { CERTAIN } else { REINSTALL };
                out.push(Action::Warn { proc, browser, certain, closes_in });
                w.warned = true;
                w.due = Some(now + closes_in);
            }
        }
        out
    }
}

/// One command line from separate arguments (Linux), quoted where needed so
/// the functions below read it like Windows' own.
pub fn join_arguments(args: impl Iterator<Item = String>) -> String {
    args.filter(|a| !a.is_empty())
        .map(|a| if a.contains(char::is_whitespace) { format!("\"{a}\"") } else { a })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Does this command line turn extensions off?
pub fn turns_extensions_off(command_line: &str) -> bool {
    let c = command_line.to_ascii_lowercase();
    // Chromium takes -x, --x and (on Windows) /x; quotes may surround it.
    c.split(|ch: char| ch.is_whitespace() || ch == '"')
        .map(|a| a.trim_start_matches(['-', '/']).split('=').next().unwrap_or(""))
        .any(|a| a == "disable-extensions" || a == "disable-extensions-except")
}

pub fn is_preloaded(command_line: &str) -> bool {
    command_line.to_ascii_lowercase().contains("-no-startup-window")
}

/// Does this Chromium profile's Preferences file turn extensions off?
pub fn prefs_turn_extensions_off(preferences: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Prefs {
        extensions: Option<Ext>,
    }
    #[derive(Deserialize)]
    struct Ext {
        disabled: Option<serde_json::Value>,
    }
    serde_json::from_slice::<Prefs>(preferences)
        .ok()
        .and_then(|p| p.extensions?.disabled)
        .is_some_and(|v| v == serde_json::Value::Bool(true))
}

/// The value of `--user-data-dir`, if the command line has one.
pub fn user_data_dir(command_line: &str) -> Option<String> {
    let at = command_line.to_ascii_lowercase().find("-user-data-dir=")? + "-user-data-dir=".len();
    let rest = &command_line[at..];
    // Either "--user-data-dir=C:\a b" or --user-data-dir="C:\a b".
    let whole_quoted = command_line[..at].matches('"').count() % 2 == 1;
    let value = match rest.strip_prefix('"') {
        Some(r) => r.split('"').next(),
        None if whole_quoted => rest.split('"').next(),
        None => rest.split_whitespace().next(),
    }?;
    (!value.is_empty()).then(|| value.to_string())
}

/// What a check-in request says: the Origin its browser put on it. Web pages
/// can't choose theirs, so only an extension's counts.
pub fn origin_of(request: &str) -> Option<&str> {
    let mut lines = request.split("\r\n");
    let first = lines.next()?;
    if !(first.starts_with("POST /kairos ") || first.starts_with("OPTIONS /kairos ")) {
        return None;
    }
    lines
        .take_while(|l| !l.is_empty())
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.eq_ignore_ascii_case("origin"))
        .map(|(_, v)| v.trim())
}

/// Is this Kairos's origin in this browser? Firefox gives every installation
/// its own, so there any extension's counts.
pub fn is_kairos(origin: &str, browser: &str) -> bool {
    if browser == "firefox" {
        return origin.starts_with("moz-extension://");
    }
    crate::lockin::extension_id(browser).is_some_and(|id| origin == format!("chrome-extension://{id}"))
}

/// The message, in plain words.
pub fn message(browser: &str, certain: bool, closes_in: Duration) -> String {
    let s = closes_in.as_secs();
    let time = if s >= 120 { format!("{} minutes", s / 60) } else { format!("{s} seconds") };
    if certain {
        format!(
            "{browser} was started with extensions turned off, so Kairos can't run. It will close in {time}.\n\n\
             Save anything you're working on, then open {browser} the usual way. If this keeps happening, ask the person who manages this computer."
        )
    } else {
        format!(
            "Kairos isn't running in {browser}. {browser} may still be installing it, or waiting for you to finish its setup pages. If Kairos hasn't started in {time}, {browser} will close.\n\n\
             Save anything you're working on. Opening {browser} again usually fixes this; if not, ask the person who manages this computer."
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(pid: u32, off: bool) -> Running {
        Running { proc: Proc { pid, started: 1 }, browser: "chrome".into(), extensions_off: off, preloaded: false, session: 1 }
    }
    fn seen() -> Seen {
        Seen { browsers: ["chrome".to_string()].into() }
    }

    #[test]
    fn a_browser_with_kairos_needs_nothing_more() {
        let t = Instant::now();
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false)]);
        assert!(g.next().is_some());
        assert!(!g.check_in(run(1, false)));
        assert_eq!(g.next(), None);
        // Checking in before the guard noticed the start counts too.
        g.check_in(run(2, false));
        g.update(t, vec![run(1, false), run(2, false)]);
        assert_eq!(g.next(), None);
        assert!(g.is_ok(2));
    }

    #[test]
    fn without_kairos_it_warns_then_closes_and_a_late_check_in_stops_that() {
        let t = Instant::now();
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false), run(2, false)]);
        assert!(g.act(t + QUIET / 2).is_empty());
        let t = t + QUIET;
        assert_eq!(g.act(t).len(), 2);
        g.check_in(run(2, false));
        assert!(g.act(t + REINSTALL / 2).is_empty());
        assert_eq!(g.act(t + REINSTALL), [Action::Close { proc: run(1, false).proc }]);
        // Gone: nothing left to wait for, and its message can go.
        assert_eq!(g.update(t, vec![run(2, false)]), [run(1, false)]);
        assert_eq!(g.next(), None);
    }

    #[test]
    fn extensions_off_is_quick_and_another_profile_cannot_vouch() {
        let t = Instant::now();
        let mut g = Guard::default();
        g.update(t, vec![run(1, true)]);
        assert!(matches!(g.act(t)[..], [Action::Warn { certain: true, .. }]));
        g.check_in(run(1, true));
        assert_eq!(g.act(t + CERTAIN), [Action::Close { proc: run(1, true).proc }]);
    }

    #[test]
    fn it_does_not_insist_before_kairos_has_ever_checked_in() {
        let t = Instant::now();
        let mut g = Guard::new(Seen::default(), vec![run(9, false)]);
        g.update(t, vec![run(9, false), run(1, false)]);
        assert_eq!(g.next(), None);
        assert!(g.check_in(run(1, false)), "the first one is saved");
        g.update(t, vec![run(9, false), run(1, false), run(2, false)]);
        assert_eq!(g.next(), Some(t + QUIET), "from then on it does; browsers from before stay exempt");
    }

    #[test]
    fn a_preloaded_browser_waits_until_someone_opens_it() {
        let t = Instant::now();
        let pre = Running { preloaded: true, ..run(1, false) };
        let open = |pid, session| Opened { pid, browser: "chrome".into(), session };
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![pre.clone()]);
        g.opened(t, &open(1, 1)); // its own start
        g.opened(t, &open(5, 2)); // on someone else's desktop
        assert_eq!(g.next(), None);
        g.opened(t, &open(5, 1));
        assert_eq!(g.next(), Some(t + QUIET));
        g.opened(t + QUIET / 2, &open(6, 1));
        assert_eq!(g.next(), Some(t + QUIET), "opening it again doesn't start the wait over");
        g.check_in(pre.clone());
        g.opened(t + QUIET, &open(7, 1));
        assert_eq!(g.next(), None);
        // Extensions off is still caught at once.
        g.update(t, vec![pre, Running { preloaded: true, ..run(2, true) }]);
        assert_eq!(g.next(), Some(t));
    }

    #[test]
    fn command_lines_and_preferences() {
        for c in [r#""C:\x\chrome.exe" --disable-extensions"#, "chrome.exe /Disable-Extensions x", r#"chrome.exe "--disable-extensions""#, "c -disable-extensions-except=C:\\a"] {
            assert!(turns_extensions_off(c), "{c}");
        }
        for c in ["chrome.exe --disable-extensions-http-throttling", "chrome.exe https://example.com/disable-extensions"] {
            assert!(!turns_extensions_off(c), "{c}");
        }
        assert!(prefs_turn_extensions_off(br#"{"a":1,"extensions":{"disabled":true,"x":{}}}"#));
        for p in [&br#"{"extensions":{"disabled":false}}"#[..], br#"{"other":{"disabled":true}}"#, b"not json"] {
            assert!(!prefs_turn_extensions_off(p));
        }
        assert_eq!(user_data_dir(r#"chrome.exe --user-data-dir="C:\a b" x"#).as_deref(), Some(r"C:\a b"));
        assert_eq!(user_data_dir(r#"chrome.exe "--user-data-dir=C:\a b" x"#).as_deref(), Some(r"C:\a b"));
        assert_eq!(user_data_dir(r"chrome.exe --user-data-dir=C:\a x").as_deref(), Some(r"C:\a"));
        assert_eq!(user_data_dir("chrome.exe"), None);
        let args = ["chrome", "--user-data-dir=/home/a b/x", "", "--disable-extensions"].map(String::from);
        let line = join_arguments(args.into_iter());
        assert_eq!(user_data_dir(&line).as_deref(), Some("/home/a b/x"));
        assert!(turns_extensions_off(&line));
    }

    #[test]
    fn only_kairos_can_check_in() {
        let req = |o: &str| format!("POST /kairos HTTP/1.1\r\nHost: x\r\nOrigin: {o}\r\n\r\nOrigin: chrome-extension://fake");
        let kairos = "chrome-extension://jfgfnaajlfliffbgoonabobnpghkkknp";
        assert!(is_kairos(origin_of(&req(kairos)).unwrap(), "chrome"));
        assert!(!is_kairos(kairos, "edge"));
        assert!(!is_kairos(origin_of(&req("https://example.com")).unwrap(), "chrome"));
        assert!(!is_kairos(origin_of(&req("https://example.com")).unwrap(), "firefox"));
        assert_eq!(origin_of("POST /kairos HTTP/1.1\r\n\r\nOrigin: chrome-extension://fake"), None);
        assert_eq!(origin_of("GET / HTTP/1.1\r\nOrigin: x\r\n\r\n"), None);
    }
}
