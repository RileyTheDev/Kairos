//! The guard's loop, the same on every system: sleep until a locked browser
//! starts, Kairos checks in, or a wait runs out. guard_windows.rs and
//! guard_linux.rs supply what only the system knows.

use crate::guard::{self, Action, Guard, Opened, Proc, Processor, Running, Seen};
use crate::lockin;
use crate::{state, Result};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// A browser's own processes follow it within moments; look once they're
/// there. Each later one brings another look, until Kairos checks in.
const SETTLE: Duration = Duration::from_secs(1);
/// Only if the system won't report program starts.
const FALLBACK: Duration = Duration::from_secs(15);

pub enum Event {
    /// A process of a locked browser started, by this parent.
    Started { parent: u32, it: Opened },
    CheckIn(Running),
    /// The guard has its port at last.
    Listening,
    Stop,
}

/// The processes of locked browsers: pid → (parent, browser).
pub type Processes = HashMap<u32, (u32, String)>;

pub trait System: Send + Sync + 'static {
    fn processes(&self) -> Processes;
    /// The browsers among them that a person could be using.
    fn running(&self, all: &Processes) -> Vec<Running>;
    fn details(&self, pid: u32, browser: &str) -> Option<Running>;
    /// The process at the other end of a connection on this computer.
    fn owner(&self, peer: SocketAddr, all: &Processes) -> Option<u32>;
    /// Not one of a browser's helper processes.
    fn is_main(&self, pid: u32) -> bool;
    /// Is Kairos in the profile this browser uses? None: can't tell.
    fn installed(&self, r: &Running) -> Option<bool>;
    fn processor(&self) -> Option<Processor>;
    /// Starts reporting program starts through `send`. False if it can't.
    fn watch(&self) -> bool;
    fn warn(&self, proc: Proc, text: &str, closes_in: Duration);
    fn close(&self, proc: Proc);
    /// A browser this warned about has closed, or Kairos started in it.
    fn gone(&self, _: Proc, _person: u32) {}
    /// Can only administrators have written this file?
    fn trusted(&self, file: &Path) -> bool;
}

static EVENTS: OnceLock<Sender<Event>> = OnceLock::new();

pub fn send(e: Event) {
    if let Some(tx) = EVENTS.get() {
        let _ = tx.send(e);
    }
}

pub fn seen_path() -> PathBuf {
    state::path(Path::new("/")).with_file_name("guard.json")
}

fn save_seen(s: &Seen) {
    if let Ok(b) = serde_json::to_vec(s) {
        let _ = crate::fsutil::write_atomic(&seen_path(), &b);
    }
}

/// Check-ins answered at once. More wait their turn.
const TOGETHER: usize = 64;
/// Before trying again for a port another program has.
const RETRY: Duration = Duration::from_secs(5);

fn bind() -> std::io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, guard::PORT))
}

/// Each check-in gets its own thread, so one that says nothing holds up nobody.
fn listen(sys: Arc<impl System>, listener: TcpListener) {
    let slots = Arc::new((Mutex::new(0), Condvar::new()));
    for s in listener.incoming() {
        let Ok(s) = s else {
            std::thread::sleep(Duration::from_secs(1));
            continue;
        };
        let (busy, freed) = &*slots;
        *freed.wait_while(busy.lock().unwrap(), |n| *n >= TOGETHER).unwrap() += 1;
        let (sys, mine) = (sys.clone(), slots.clone());
        let started = std::thread::Builder::new().stack_size(256 << 10).spawn(move || {
            // However it ends.
            struct Slot(Arc<(Mutex<usize>, Condvar)>);
            impl Drop for Slot {
                fn drop(&mut self) {
                    *self.0 .0.lock().unwrap() -= 1;
                    self.0 .1.notify_one();
                }
            }
            let _slot = Slot(mine);
            if let Some(r) = answer(&*sys, s) {
                send(Event::CheckIn(r));
            }
        });
        if started.is_err() {
            *busy.lock().unwrap() -= 1;
        }
    }
}

fn answer(sys: &dyn System, mut s: TcpStream) -> Option<Running> {
    let peer = s.peer_addr().ok()?;
    // The connection belongs to the browser or one of its helpers. Anyone
    // else's is dropped before waiting for what it says.
    let all = sys.processes();
    let mut pid = sys.owner(peer, &all)?;
    let browser = all.get(&pid)?.1.clone();
    let limit = Instant::now() + Duration::from_secs(2);
    s.set_read_timeout(Some(Duration::from_millis(500))).ok()?;
    s.set_write_timeout(Some(Duration::from_millis(500))).ok()?;
    let mut buf = [0u8; 4096];
    let mut n = 0;
    while n < buf.len() && Instant::now() < limit && !buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
        match s.read(&mut buf[n..]) {
            Ok(k) if k > 0 => n += k,
            _ => return None,
        }
    }
    let text = String::from_utf8_lossy(&buf[..n]);
    let origin = guard::origin_of(&text)?;
    if !guard::is_kairos(origin, &browser) {
        return None;
    }
    for _ in 0..4 {
        match all.get(&pid) {
            Some((parent, _)) if !sys.is_main(pid) && all.get(parent).is_some_and(|p| p.1 == browser) => pid = *parent,
            _ => break,
        }
    }
    let _ = write!(
        s,
        "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\n\r\n"
    );
    if text.starts_with("OPTIONS") {
        return None;
    }
    sys.details(pid, &browser)
}

/// The browsers locked in on this computer.
pub fn locked_browsers() -> Result<Vec<String>> {
    Ok(selection()?.browsers)
}

fn selection() -> Result<lockin::Selection> {
    Ok(state::load(&state::path(Path::new("/")))?.ok_or("Kairos isn't locked in.")?.selection)
}

/// Runs until `Event::Stop`.
pub fn work(sys: impl System, ready: impl FnOnce()) -> Result<()> {
    let sys = Arc::new(sys);
    // Another program may have the port. Go on without it, and keep trying.
    let listener = bind();
    let (tx, rx) = channel();
    let _ = EVENTS.set(tx);
    let watching = sys.watch();
    let file = seen_path();
    let seen = if sys.trusted(&file) {
        std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    } else {
        Seen::default()
    };
    let mut g = Guard::new(seen, sys.running(&sys.processes()));
    g.first_run = Duration::from_secs(60 * u64::from(selection()?.guard_first_run));
    g.deaf = listener.is_err();
    let listening = sys.clone();
    std::thread::spawn(move || {
        let listener = listener.unwrap_or_else(|_| loop {
            std::thread::sleep(RETRY);
            if let Ok(l) = bind() {
                send(Event::Listening);
                break l;
            }
        });
        listen(listening, listener);
    });
    ready();
    // When to look at the running browsers.
    let mut look: Option<Instant> = None;
    let mut starts: Vec<(u32, Opened)> = vec![];
    loop {
        if !watching && look.is_none() {
            look = Some(Instant::now() + FALLBACK);
        }
        let event = match look.into_iter().chain(g.next()).min() {
            Some(t) => rx.recv_timeout(t.saturating_duration_since(Instant::now())),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match event {
            Ok(Event::Stop) | Err(RecvTimeoutError::Disconnected) => return Ok(()),
            // Another page in a browser that has Kairos.
            Ok(Event::Started { parent, .. }) if g.is_ok(parent) => continue,
            Ok(Event::Started { parent, it }) => {
                starts.push((parent, it));
                look = look.or(Some(Instant::now() + SETTLE));
            }
            Ok(Event::Listening) => g.deaf = false,
            Ok(Event::CheckIn(r)) => {
                let (proc, person) = (r.proc, r.session);
                if g.is_warned(proc) {
                    sys.gone(proc, person);
                }
                if g.check_in(r) {
                    save_seen(&g.seen);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
        let now = Instant::now();
        let due = look.into_iter().chain(g.next()).any(|t| t <= now);
        let processor = if due { sys.processor() } else { None };
        if look.is_some_and(|t| t <= now) || g.next().is_some_and(|t| t <= now) {
            look = None;
            let all = sys.processes();
            for r in g.update(now, sys.running(&all), processor) {
                sys.gone(r.proc, r.session);
            }
            for (parent, it) in starts.drain(..) {
                // Started by a browser, or still running as one of its helpers.
                let helper = all.contains_key(&parent) || (all.contains_key(&it.pid) && !sys.is_main(it.pid));
                if !helper {
                    g.opened(now, &it, processor);
                }
            }
        }
        for a in g.act(now, processor, |r| sys.installed(r)) {
            match a {
                Action::Warn { proc, browser, certain, closes_in } => {
                    let name = lockin::browser(&browser).map(|b| b.name).unwrap_or(browser);
                    sys.warn(proc, &guard::message(&name, certain, closes_in), closes_in);
                }
                Action::Close { proc } => sys.close(proc),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake;
    impl System for Fake {
        fn processes(&self) -> Processes {
            HashMap::from([(10, (1, "chrome".to_string()))])
        }
        fn running(&self, _: &Processes) -> Vec<Running> {
            vec![]
        }
        fn details(&self, _: u32, _: &str) -> Option<Running> {
            None
        }
        fn owner(&self, _: SocketAddr, _: &Processes) -> Option<u32> {
            Some(10)
        }
        fn is_main(&self, _: u32) -> bool {
            true
        }
        fn installed(&self, _: &Running) -> Option<bool> {
            None
        }
        fn processor(&self) -> Option<Processor> {
            None
        }
        fn watch(&self) -> bool {
            true
        }
        fn warn(&self, _: Proc, _: &str, _: Duration) {}
        fn close(&self, _: Proc) {}
        fn trusted(&self, _: &Path) -> bool {
            false
        }
    }

    #[test]
    fn silent_connections_do_not_hold_up_a_check_in() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let to = listener.local_addr().unwrap();
        std::thread::spawn(move || listen(Arc::new(Fake), listener));
        let silent: Vec<_> = (0..100).map(|_| TcpStream::connect(to).unwrap()).collect();
        let t = Instant::now();
        let mut s = TcpStream::connect(to).unwrap();
        s.write_all(b"POST /kairos HTTP/1.1\r\nOrigin: chrome-extension://jfgfnaajlfliffbgoonabobnpghkkknp\r\n\r\n").unwrap();
        let mut b = [0; 12];
        s.read_exact(&mut b).unwrap();
        assert_eq!(&b, b"HTTP/1.1 204");
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        drop(silent);
    }
}
