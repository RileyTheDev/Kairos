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
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Where Kairos checks in, on this computer only.
pub const PORT: u16 = 47631;

/// Kairos usually checks in within seconds of its browser starting. Until
/// this long has passed, a missing one can't be told from one still starting.
const STARTING: Duration = Duration::from_secs(15);
/// On an overloaded computer (just signed in, Windows updating) Kairos can take
/// a minute to start: the wait goes on while the processor is busy, up to this.
const OVERLOADED: Duration = Duration::from_secs(120);
/// A browser holds Kairos back while it shows its first-run pages, and nobody
/// can browse until those are done: time to choose, and to sign in.
/// The administrator chooses how long, in minutes; 0 treats it like any other.
pub const FIRST_RUN_CHOICES: [u32; 4] = [0, 2, 5, 10];
pub fn first_run_default() -> u32 {
    5
}
/// While Kairos isn't in the browser's profile it's being downloaded, or can't
/// be: when to stop waiting (owner's decision, 2026-12-28).
const DOWNLOAD: Duration = Duration::from_secs(30);
/// How long after its folder was made a browser may still be on those pages.
const NEW: Duration = Duration::from_secs(600);
/// From the message to closing.
const NOTICE: Duration = Duration::from_secs(30);
/// Closing can fail: before the next try.
const AGAIN: Duration = Duration::from_secs(20);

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
    /// Perhaps still showing its first-run pages.
    pub first_run: bool,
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
/// Until then the guard insists only that Kairos is installed: that one may be
/// too old to check in.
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
    /// When a busy processor is no longer a reason to wait.
    latest: Instant,
    /// The processor's time when this wait began.
    since: Option<Processor>,
    /// When Kairos should have been downloaded.
    download_by: Instant,
    downloading: bool,
}

/// Processor time since the computer started, in any unit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Processor {
    pub idle: u64,
    pub total: u64,
}

impl Processor {
    /// Was there hardly any to spare between then and now?
    fn was_busy(then: Option<Processor>, now: Option<Processor>) -> bool {
        let (Some(a), Some(b)) = (then, now) else { return false };
        let total = b.total.saturating_sub(a.total);
        total > 0 && b.idle.saturating_sub(a.idle) * 5 < total
    }
}

impl Watch {
    fn new(now: Instant, running: Running, ok: bool, due: Option<Instant>, since: Option<Processor>) -> Watch {
        Watch { running, ok, due, warned: false, latest: now + OVERLOADED, since, download_by: now + DOWNLOAD, downloading: false }
    }
}

impl Running {
    /// How long Kairos may take to check in before the message.
    fn patience(&self, first_run: Duration) -> Duration {
        if self.first_run {
            first_run.max(STARTING)
        } else {
            STARTING
        }
    }
}

#[derive(Debug, Default)]
pub struct Guard {
    pub seen: Seen,
    /// Extra time for a browser's first-run pages.
    pub first_run: Duration,
    watches: Vec<Watch>,
}

impl Guard {
    /// `already`: browsers running before the guard. They're left alone until
    /// they restart: Kairos may have checked in with nobody listening.
    pub fn new(seen: Seen, already: Vec<Running>) -> Guard {
        let watches = already.into_iter().map(|running| Watch::new(Instant::now(), running, true, None, None)).collect();
        Guard { seen, first_run: Duration::from_secs(60 * first_run_default() as u64), watches }
    }

    /// The browsers running now, after one started. Returns those it had
    /// warned about that have closed.
    pub fn update(&mut self, now: Instant, running: Vec<Running>, processor: Option<Processor>) -> Vec<Running> {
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
                Some(now + r.patience(self.first_run))
            };
            self.watches.push(Watch::new(now, r, false, due, processor));
        }
        closed.into_iter().filter(|w| w.warned).map(|w| w.running).collect()
    }

    /// Someone opened a browser. If it was preloaded, the new program hands
    /// over to that one and ends, and Kairos should start in it now.
    pub fn opened(&mut self, now: Instant, o: &Opened, processor: Option<Processor>) {
        for w in &mut self.watches {
            let r = &w.running;
            if r.preloaded && !w.ok && w.due.is_none() && r.browser == o.browser && r.session == o.session && r.proc.pid != o.pid {
                w.due = Some(now + r.patience(self.first_run));
                (w.latest, w.since, w.download_by) = (now + OVERLOADED, processor, now + DOWNLOAD);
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
            None => self.watches.push(Watch::new(Instant::now(), running, true, None, None)),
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

    /// `installed`: is Kairos in the profile this browser uses? None: can't tell.
    pub fn act(&mut self, now: Instant, processor: Option<Processor>, installed: impl Fn(&Running) -> Option<bool>) -> Vec<Action> {
        let mut out = vec![];
        for w in &mut self.watches {
            if !w.due.is_some_and(|d| d <= now) {
                continue;
            }
            let Running { proc, browser, extensions_off: certain, .. } = w.running.clone();
            if w.warned {
                out.push(Action::Close { proc });
                w.due = Some(now + AGAIN);
            } else if !certain && now < w.latest && Processor::was_busy(w.since, processor) {
                w.due = Some(now + STARTING);
                w.since = processor;
            } else {
                if !certain {
                    let there = installed(&w.running);
                    if there != Some(false) && !self.seen.browsers.contains(&browser) {
                        // Perhaps a Kairos too old to check in.
                        w.due = None;
                        continue;
                    }
                    let was = std::mem::replace(&mut w.downloading, there == Some(false));
                    // Still on its way, or it has just arrived and is starting.
                    if (w.downloading && now < w.download_by) || (was && !w.downloading) {
                        w.due = Some(now + STARTING);
                        w.since = processor;
                        continue;
                    }
                }
                out.push(Action::Warn { proc, browser, certain, closes_in: NOTICE });
                w.warned = true;
                w.due = Some(now + NOTICE);
            }
        }
        out
    }
}

/// Of a browser's folders, the profile in use: a browser makes files in its
/// profile as it runs, so it's the one that changed last.
fn profile_in_use(roots: &[PathBuf], browser: &str) -> Option<PathBuf> {
    let mark = if browser == "firefox" { "prefs.js" } else { "Preferences" };
    roots
        .iter()
        .filter_map(|r| std::fs::read_dir(r).ok())
        .flatten()
        .flatten()
        .filter(|d| d.file_name() != "System Profile" && d.file_name() != "Guest Profile")
        .map(|d| d.path())
        .filter(|p| p.join(mark).is_file())
        .max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
}

/// Is Kairos in the profile in use? None if there's no profile where one is
/// expected (yet), so nothing can be said.
pub fn has_kairos(roots: &[PathBuf], browser: &str) -> Option<bool> {
    let profile = profile_in_use(roots, browser)?;
    let id = crate::lockin::extension_id(browser)?;
    let extensions = profile.join(if browser == "firefox" { "extensions" } else { "Extensions" });
    Some(if browser == "firefox" {
        extensions.join(format!("{id}.xpi")).is_file()
    } else {
        // One folder per version.
        std::fs::read_dir(extensions.join(id)).is_ok_and(|mut d| d.next().is_some())
    })
}

/// One command line from separate arguments (Linux), quoted where needed so
/// the functions below read it like Windows' own.
pub fn join_arguments(args: impl Iterator<Item = String>) -> String {
    let args: Vec<String> = args.filter(|a| !a.is_empty()).collect();
    // Chrome rewrites its own as a single one with spaces.
    if let [one] = &args[..] {
        if one.contains(" -") {
            return one.clone();
        }
    }
    args.into_iter().map(|a| if a.contains(char::is_whitespace) { format!("\"{a}\"") } else { a }).collect::<Vec<_>>().join(" ")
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

/// Started with a switch that skips the first-run pages.
pub fn skips_first_run(command_line: &str) -> bool {
    command_line.to_ascii_lowercase().contains("-no-first-run")
}

/// Was this Chromium browser's folder made just now, so that it may still show
/// its first-run pages? `None`: there's no folder yet.
pub fn is_new(data_dir: &Path) -> Option<bool> {
    // Made when the browser first starts there.
    let made = std::fs::metadata(data_dir.join("First Run")).or_else(|_| std::fs::metadata(data_dir)).ok()?;
    let at = made.created().or_else(|_| made.modified()).ok()?;
    // A time in the future is a clock that was moved, not a new folder.
    Some(at.elapsed().is_ok_and(|age| age < NEW))
}

/// Chrome on Windows notes when someone has finished its first-run pages;
/// until then it shows them at every start.
pub fn first_run_unfinished(local_state: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct State {
        browser: Option<Browser>,
    }
    #[derive(Deserialize)]
    struct Browser {
        first_run_finished: Option<bool>,
    }
    serde_json::from_slice::<State>(local_state)
        .is_ok_and(|s| s.browser.and_then(|b| b.first_run_finished) != Some(true))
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
    let time = format!("{} seconds", closes_in.as_secs());
    if certain {
        format!(
            "{browser} was started with extensions turned off, so Kairos can't run. It will close in {time}.\n\n\
             Save anything you're working on, then open {browser} the usual way. If this keeps happening, ask the person who manages this computer."
        )
    } else {
        format!(
            "Kairos isn't running in {browser}. If it hasn't started in {time}, {browser} will close.\n\n\
             Save anything you're working on, and finish {browser}'s setup pages if it shows them: Kairos starts after those. Opening {browser} again usually fixes this; if not, ask the person who manages this computer."
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIRST_RUN: Duration = Duration::from_secs(300);

    fn run(pid: u32, off: bool) -> Running {
        Running { proc: Proc { pid, started: 1 }, browser: "chrome".into(), extensions_off: off, preloaded: false, first_run: false, session: 1 }
    }
    fn there(_: &Running) -> Option<bool> {
        Some(true)
    }
    fn seen() -> Seen {
        Seen { browsers: ["chrome".to_string()].into() }
    }

    #[test]
    fn reads_the_command_line_chrome_rewrites_on_linux() {
        let of = |a: &[&str]| user_data_dir(&join_arguments(a.iter().map(|s| s.to_string())));
        assert_eq!(of(&["/opt/chrome --no-first-run --user-data-dir=/home/a/x about:blank"]).unwrap(), "/home/a/x");
        assert_eq!(of(&["/opt/chrome", "--user-data-dir=/home/a/b c", "about:blank"]).unwrap(), "/home/a/b c");
    }

    #[test]
    fn a_browser_with_kairos_needs_nothing_more() {
        let t = Instant::now();
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false)], None);
        assert!(g.next().is_some());
        assert!(!g.check_in(run(1, false)));
        assert_eq!(g.next(), None);
        // Checking in before the guard noticed the start counts too.
        g.check_in(run(2, false));
        g.update(t, vec![run(1, false), run(2, false)], None);
        assert_eq!(g.next(), None);
        assert!(g.is_ok(2));
    }

    #[test]
    fn without_kairos_it_warns_then_closes_and_a_late_check_in_stops_that() {
        let t = Instant::now();
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false), run(2, false)], None);
        assert!(g.act(t + STARTING / 2, None, there).is_empty());
        let t = t + STARTING;
        assert_eq!(g.act(t, None, there).len(), 2);
        g.check_in(run(2, false));
        assert!(g.act(t + NOTICE / 2, None, there).is_empty());
        assert_eq!(g.act(t + NOTICE, None, there), [Action::Close { proc: run(1, false).proc }]);
        // Gone: nothing left to wait for, and its message can go.
        assert_eq!(g.update(t, vec![run(2, false)], None), [run(1, false)]);
        assert_eq!(g.next(), None);
    }

    #[test]
    fn extensions_off_is_warned_at_once_and_another_profile_cannot_vouch() {
        let t = Instant::now();
        let mut g = Guard::default();
        g.update(t, vec![run(1, true)], None);
        assert!(matches!(g.act(t, None, there)[..], [Action::Warn { certain: true, .. }]));
        g.check_in(run(1, true));
        assert!(g.act(t + NOTICE / 2, None, there).is_empty());
        assert_eq!(g.act(t + NOTICE, None, there), [Action::Close { proc: run(1, true).proc }]);
    }

    #[test]
    fn an_older_kairos_that_cannot_check_in_is_left_alone() {
        let t = Instant::now();
        let mut g = Guard::new(Seen::default(), vec![run(9, false)]);
        g.update(t, vec![run(9, false), run(1, false)], None);
        assert!(g.act(t + STARTING, None, there).is_empty());
        assert_eq!(g.next(), None);
        assert!(g.check_in(run(1, false)), "the first one is saved");
        g.update(t, vec![run(9, false), run(1, false), run(2, false)], None);
        assert_eq!(g.act(t + STARTING, None, there).len(), 1, "from then on it insists; browsers from before stay exempt");
        // A browser whose profile can't be found isn't judged either.
        let mut g = Guard::new(Seen::default(), vec![]);
        g.update(t, vec![run(1, false)], None);
        assert!(g.act(t + STARTING, None, |_| None).is_empty());
        assert_eq!(g.next(), None);
    }

    #[test]
    fn a_download_gets_time_and_so_does_kairos_once_it_arrives() {
        let t = Instant::now();
        for before in [seen(), Seen::default()] {
            // It never arrives.
            let mut g = Guard::new(before, vec![]);
            g.update(t, vec![run(1, false)], None);
            let mut s = 0;
            while g.act(t + Duration::from_secs(s), None, |_| Some(false)).is_empty() {
                s += 1;
            }
            assert_eq!(s, DOWNLOAD.as_secs());
            assert_eq!(g.act(t + DOWNLOAD + NOTICE, None, |_| Some(false)).len(), 1);
        }
        // It arrives, but doesn't start.
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false)], None);
        assert!(g.act(t + STARTING, None, |_| Some(false)).is_empty());
        assert!(g.act(t + STARTING * 2, None, there).is_empty());
        assert_eq!(g.act(t + STARTING * 3, None, there).len(), 1);
    }

    #[test]
    fn finds_kairos_in_the_profile_in_use() {
        let root = std::env::temp_dir().join(format!("kairos-profiles-{}", std::process::id()));
        let has = |b: &str| has_kairos(&[root.clone()], b);
        for (browser, mark, file) in [("chrome", "Preferences", "Extensions/jfgfnaajlfliffbgoonabobnpghkkknp/1_0"), ("firefox", "prefs.js", "extensions/kairos@rileyeldridge.com.xpi")] {
            assert_eq!(has(browser), None);
            let old = root.join("Default");
            std::fs::create_dir_all(&old).unwrap();
            std::fs::write(old.join(mark), "").unwrap();
            assert_eq!(has(browser), Some(false));
            std::fs::create_dir_all(old.join(file).parent().unwrap()).unwrap();
            std::fs::write(old.join(file), "").unwrap();
            assert_eq!(has(browser), Some(true));
            std::thread::sleep(Duration::from_millis(20));
            std::fs::create_dir_all(root.join("Profile 1")).unwrap();
            std::fs::write(root.join("Profile 1").join(mark), "").unwrap();
            assert_eq!(has(browser), Some(false), "another profile's copy doesn't count");
            std::fs::remove_dir_all(&root).unwrap();
        }
    }

    #[test]
    fn a_preloaded_browser_waits_until_someone_opens_it() {
        let t = Instant::now();
        let pre = Running { preloaded: true, ..run(1, false) };
        let open = |pid, session| Opened { pid, browser: "chrome".into(), session };
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![pre.clone()], None);
        g.opened(t, &open(1, 1), None); // its own start
        g.opened(t, &open(5, 2), None); // on someone else's desktop
        assert_eq!(g.next(), None);
        g.opened(t, &open(5, 1), None);
        assert_eq!(g.next(), Some(t + STARTING));
        g.opened(t + STARTING / 2, &open(6, 1), None);
        assert_eq!(g.next(), Some(t + STARTING), "opening it again doesn't start the wait over");
        g.check_in(pre.clone());
        g.opened(t + STARTING, &open(7, 1), None);
        assert_eq!(g.next(), None);
        // Extensions off is still caught at once.
        g.update(t, vec![pre, Running { preloaded: true, ..run(2, true) }], None);
        assert_eq!(g.next(), Some(t));
    }

    #[test]
    fn first_run_pages_get_time_but_not_with_extensions_off() {
        let t = Instant::now();
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![Running { first_run: true, ..run(1, false) }], None);
        assert!(g.act(t + STARTING + NOTICE, None, there).is_empty());
        assert_eq!(g.act(t + FIRST_RUN, None, there).len(), 1);
        assert_eq!(g.act(t + FIRST_RUN + NOTICE, None, there), [Action::Close { proc: run(1, false).proc }]);
        g.update(t, vec![Running { first_run: true, ..run(2, true) }], None);
        assert_eq!(g.act(t, None, there).len(), 1);
    }

    #[test]
    fn the_administrator_chooses_the_time_for_first_run_pages() {
        let t = Instant::now();
        for (minutes, wait) in [(2, Duration::from_secs(120)), (0, STARTING)] {
            let mut g = Guard::new(seen(), vec![]);
            g.first_run = Duration::from_secs(60 * minutes);
            g.update(t, vec![Running { first_run: true, ..run(1, false) }], None);
            assert_eq!(g.next(), Some(t + wait));
        }
    }

    #[test]
    fn an_overloaded_computer_gets_more_time_but_not_for_ever() {
        let t = Instant::now();
        // 100 units a second, `spare` percent of them idle.
        let at = |s: u64, spare: u64| Some(Processor { idle: s * spare, total: s * 100 });
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false)], at(0, 0));
        let mut s = 0;
        while g.act(t + Duration::from_secs(s), at(s, 5), there).is_empty() {
            s += 1;
        }
        assert_eq!(s, OVERLOADED.as_secs());
        // An ordinary one doesn't, nor does a browser with extensions off.
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false), run(2, true)], at(0, 0));
        assert_eq!(g.act(t, at(0, 0), there).len(), 1);
        assert_eq!(g.act(t + STARTING, at(15, 60), there).len(), 1);
        // It calms down: warned at the end of that wait.
        let mut g = Guard::new(seen(), vec![]);
        g.update(t, vec![run(1, false)], at(0, 0));
        assert!(g.act(t + STARTING, at(15, 5), there).is_empty());
        assert_eq!(g.act(t + STARTING * 2, Some(Processor { idle: 75 + 900, total: 3000 }), there).len(), 1);
    }

    #[test]
    fn knows_a_new_browser_folder() {
        let dir = std::env::temp_dir().join(format!("kairos-new-{}", std::process::id()));
        assert_eq!(is_new(&dir), None);
        std::fs::create_dir(&dir).unwrap();
        assert_eq!(is_new(&dir), Some(true));
        std::fs::remove_dir(&dir).unwrap();
        assert!(first_run_unfinished(br#"{"browser":{"x":1}}"#));
        assert!(first_run_unfinished(b"{}"));
        assert!(skips_first_run("chrome.exe --No-First-Run x") && !skips_first_run("chrome.exe"));
        assert!(!first_run_unfinished(br#"{"browser":{"first_run_finished":true}}"#));
        assert!(!first_run_unfinished(b"not json"));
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
