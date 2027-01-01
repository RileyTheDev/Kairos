//! The guard on Linux, as a systemd service. The kernel reports program starts
//! through its process connector. See guard.rs and guard_loop.rs.

use crate::guard::{self, CommandLine, Found, Opened, Proc, Processor, Running};
use crate::guard_loop::{self, seen_path, send, Event, Processes, System};
use crate::Result;
use std::collections::HashMap;
use std::io::Read;
use std::net::SocketAddr;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const UNIT: &str = "kairos-guard.service";
const UNIT_FILE: &str = "/etc/systemd/system/kairos-guard.service";
/// Not in the package's folders, so uninstalling Kairos Locker leaves it with
/// the lock-in. (SELinux lets systemd run programs from here.)
const PROGRAM: &str = "/usr/local/libexec/kairos-guard";

const UNIT_TEXT: &str = "\
# Installed by Kairos Locker. Turn it off there.
[Unit]
Description=Kairos guard: closes a browser that Kairos is locked into if it runs without Kairos
Before=display-manager.service

[Service]
ExecStart=/usr/local/libexec/kairos-guard
Restart=always
RestartSec=5
Nice=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=/var/lib/kairos-locker
PrivateDevices=yes
ProtectKernelModules=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
RestrictAddressFamilies=AF_INET AF_NETLINK AF_UNIX
MemoryDenyWriteExecute=yes
LockPersonality=yes
CapabilityBoundingSet=CAP_NET_ADMIN CAP_SYS_PTRACE CAP_KILL CAP_SETUID CAP_SETGID CAP_DAC_READ_SEARCH

[Install]
WantedBy=multi-user.target
";

struct Linux {
    browsers: Vec<String>,
    /// The message shown about each browser, to take it back.
    messages: Arc<Mutex<HashMap<Proc, String>>>,
}

/// Whose program this is, by its file's name. Chromium builds count as Chrome.
fn browser_of(exe: &Path) -> Option<&'static str> {
    // A program replaced by an update while running gets this added.
    let name = exe.file_name()?.to_str()?.trim_end_matches(" (deleted)");
    Some(match name {
        "chrome" | "chromium" | "chromium-browser" => "chrome",
        "msedge" => "edge",
        "brave" | "brave-browser" => "brave",
        "firefox" | "firefox-bin" | "firefox-esr" => "firefox",
        _ => return None,
    })
}

fn proc_file(pid: u32, name: &str) -> PathBuf {
    PathBuf::from(format!("/proc/{pid}/{name}"))
}

fn command_line(pid: u32) -> Option<CommandLine> {
    Some(CommandLine::from_linux(&std::fs::read(proc_file(pid, "cmdline")).ok()?))
}

/// (parent, start time) from /proc/<pid>/stat. The name before them, in
/// brackets, can hold anything.
fn parse_stat(text: &str) -> Option<(u32, u64)> {
    let rest: Vec<&str> = text.rsplit_once(')')?.1.split_whitespace().collect();
    Some((rest.get(1)?.parse().ok()?, rest.get(19)?.parse().ok()?))
}

/// The first line of /proc/stat. Waiting for the disk counts as busy.
fn parse_processor(text: &str) -> Option<Processor> {
    let n: Vec<u64> = text.lines().next()?.strip_prefix("cpu ")?.split_whitespace().take(8).filter_map(|x| x.parse().ok()).collect();
    Some(Processor { idle: *n.get(3)?, total: n.iter().sum() })
}

fn stat(pid: u32) -> Option<(u32, u64)> {
    parse_stat(&String::from_utf8_lossy(&std::fs::read(proc_file(pid, "stat")).ok()?))
}

fn user_of(pid: u32) -> Option<(u32, u32)> {
    std::fs::metadata(format!("/proc/{pid}")).ok().map(|m| (m.uid(), m.gid()))
}

fn home_of(uid: u32) -> Option<PathBuf> {
    let mut entry: libc::passwd = unsafe { std::mem::zeroed() };
    let mut found = std::ptr::null_mut();
    let mut buf = vec![0; 16 * 1024];
    // SAFETY: the buffer's own length is passed, and outlives the entry.
    unsafe {
        libc::getpwuid_r(uid, &mut entry, buf.as_mut_ptr(), buf.len(), &mut found);
        if found.is_null() || entry.pw_dir.is_null() {
            return None;
        }
        Some(PathBuf::from(std::ffi::OsStr::from_bytes(std::ffi::CStr::from_ptr(entry.pw_dir).to_bytes())))
    }
}

/// Reads a file someone else controls: never a link, a pipe or more than `most`.
fn read_plain(path: &Path, most: u64) -> Found {
    let f = match std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path) {
        Ok(f) => f,
        // What O_NOFOLLOW says about a link, and a socket's answer.
        Err(e) if matches!(e.raw_os_error(), Some(libc::ELOOP | libc::ENXIO)) => return Found::Odd,
        Err(_) => return Found::Nothing,
    };
    let Ok(m) = f.metadata() else { return Found::Nothing };
    if !m.is_file() || m.len() > most {
        return Found::Odd;
    }
    let mut out = vec![];
    match f.take(most).read_to_end(&mut out) {
        Ok(_) => Found::File(out),
        Err(_) => Found::Odd,
    }
}

/// Where this browser may keep its profiles.
fn data_dirs(pid: u32, uid: u32, browser: &str, line: &CommandLine) -> Vec<PathBuf> {
    let dirs: Vec<PathBuf> = match line.user_data_dir() {
        Some(d) => vec![PathBuf::from(d)],
        None => {
            let Some(home) = home_of(uid) else { return vec![] };
            let chromium = std::fs::read_link(proc_file(pid, "exe")).is_ok_and(|e| e.to_string_lossy().contains("chromium"));
            match browser {
                "chrome" if chromium => vec![home.join(".config/chromium"), home.join("snap/chromium/common/chromium")],
                "chrome" => vec![home.join(".config/google-chrome")],
                "firefox" => vec![home.join(".mozilla/firefox"), home.join(".config/mozilla/firefox"), home.join("snap/firefox/common/.mozilla/firefox")],
                "edge" => vec![home.join(".config/microsoft-edge")],
                _ => vec![home.join(".config/BraveSoftware/Brave-Browser")],
            }
        }
    };
    dirs.into_iter().filter(|d| d.is_absolute()).collect()
}

/// One of a browser's helper processes? Their rewritten command lines count
/// only below a browser: anyone can start one under a name that looks like it.
fn is_helper(pid: u32, browser: &str, line: &CommandLine) -> bool {
    let parent = |p| stat(p).map(|(parent, _)| parent);
    // Only an administrator can install a program that starts as root.
    let sandbox = |p| std::fs::metadata(proc_file(p, "exe")).is_ok_and(|m| m.uid() == 0 && m.mode() & libc::S_ISUID != 0);
    line.is_helper(browser) && (!line.rewritten || is_below(pid, browser, parent, browser_at, sandbox))
}

/// Did this browser start the process? Where Chromium can't make its sandbox
/// itself, its chrome-sandbox program comes in between.
fn is_below(
    pid: u32,
    browser: &str,
    parent: impl Fn(u32) -> Option<u32>,
    at: impl Fn(u32) -> Option<&'static str>,
    sandbox: impl Fn(u32) -> bool,
) -> bool {
    let Some(above) = parent(pid) else { return false };
    at(above) == Some(browser) || (sandbox(above) && parent(above).and_then(at) == Some(browser))
}

fn browser_at(pid: u32) -> Option<&'static str> {
    browser_of(&std::fs::read_link(proc_file(pid, "exe")).ok()?)
}

/// The socket behind a connection from this computer, from /proc/net/tcp.
/// (its owner, its number)
fn parse_socket(table: &str, port: u16, to: u16) -> Option<(u32, u64)> {
    let (local, remote) = (format!("0100007F:{port:04X}"), format!("0100007F:{to:04X}"));
    table.lines().skip(1).map(|l| l.split_whitespace().collect::<Vec<_>>()).find_map(|f| {
        (f.get(1) == Some(&local.as_str()) && f.get(2) == Some(&remote.as_str())).then(|| Some((f.get(7)?.parse().ok()?, f.get(9)?.parse().ok()?)))?
    })
}

fn has_socket(pid: u32, inode: u64) -> bool {
    let want = format!("socket:[{inode}]");
    std::fs::read_dir(proc_file(pid, "fd"))
        .into_iter()
        .flatten()
        .flatten()
        .any(|f| std::fs::read_link(f.path()).is_ok_and(|t| t.as_os_str() == want.as_str()))
}

/// Runs a program as the person at the desktop, with only their session's bus.
/// What it printed, if it worked.
fn as_user(uid: u32, gid: u32, program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program)
        .args(args)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("DBUS_SESSION_BUS_ADDRESS", format!("unix:path=/run/user/{uid}/bus"))
        .env("XDG_RUNTIME_DIR", format!("/run/user/{uid}"))
        .current_dir("/")
        .gid(gid)
        .uid(uid)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The number in "12" or gdbus's "(uint32 12,)".
fn message_id(printed: &str) -> Option<String> {
    let last = printed.split(|c: char| !c.is_ascii_digit()).rfind(|n| !n.is_empty())?;
    Some(last.to_string())
}

fn own(ids: &[String]) -> Vec<(u32, String)> {
    // SAFETY: no arguments, can't fail.
    let me = unsafe { libc::getuid() };
    let sys = Linux { browsers: ids.to_vec(), messages: Default::default() };
    let all = sys.processes();
    all.into_iter().filter(|(pid, _)| user_of(*pid).is_some_and(|u| u.0 == me) && sys.is_main(*pid)).map(|(pid, p)| (pid, p.1)).collect()
}

/// Which of these browsers does this person have open?
pub fn open_browsers(ids: &[String]) -> Vec<String> {
    let open = own(ids);
    ids.iter().filter(|b| open.iter().any(|o| o.1 == **b)).cloned().collect()
}

/// Asks this person's browser to quit; it saves its session.
pub fn ask_to_close(id: &str) {
    for (pid, _) in own(&[id.to_string()]) {
        // SAFETY: no pointers.
        unsafe { libc::kill(pid as i32, libc::SIGTERM) };
    }
}

impl System for Linux {
    fn processes(&self) -> Processes {
        let mut out = Processes::new();
        for e in std::fs::read_dir("/proc").into_iter().flatten().flatten() {
            let Some(pid) = e.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) else { continue };
            let Some(b) = std::fs::read_link(proc_file(pid, "exe")).ok().and_then(|x| browser_of(&x)) else { continue };
            if self.browsers.iter().any(|x| x == b) {
                if let Some((parent, _)) = stat(pid) {
                    out.insert(pid, (parent, b.to_string()));
                }
            }
        }
        out
    }

    fn running(&self, all: &Processes) -> Vec<Running> {
        all.iter()
            .filter(|(pid, _)| self.is_main(**pid))
            .filter_map(|(pid, (_, b))| self.details(*pid, b))
            .collect()
    }

    fn details(&self, pid: u32, browser: &str) -> Option<Running> {
        let line = command_line(pid)?;
        let (_, started) = stat(pid)?;
        let (uid, _) = user_of(pid)?;
        let dirs = if browser == "firefox" { vec![] } else { data_dirs(pid, uid, browser, &line) };
        Some(Running {
            proc: Proc { pid, started },
            browser: browser.into(),
            extensions_off: browser != "firefox" && (line.turns_extensions_off() || guard::profiles_off(&dirs, read_plain)),
            preloaded: browser != "firefox" && line.is_preloaded(),
            first_run: browser != "firefox" && !line.skips_first_run() && dirs.iter().filter_map(|d| guard::is_new(d)).all(|new| new),
            session: uid,
            person: uid.to_string(),
        })
    }

    fn owner(&self, peer: SocketAddr, all: &Processes) -> Option<u32> {
        let table = std::fs::read_to_string("/proc/net/tcp").ok()?;
        let (uid, inode) = parse_socket(&table, peer.port(), guard::PORT)?;
        all.keys().copied().find(|pid| user_of(*pid).is_some_and(|u| u.0 == uid) && has_socket(*pid, inode))
    }

    fn is_main(&self, pid: u32) -> bool {
        let Some(browser) = browser_at(pid) else { return false };
        command_line(pid).is_some_and(|c| !c.is_empty() && !is_helper(pid, browser, &c))
    }

    fn installed(&self, r: &Running) -> Option<bool> {
        let line = command_line(r.proc.pid)?;
        let (uid, _) = user_of(r.proc.pid)?;
        guard::has_kairos(&data_dirs(r.proc.pid, uid, &r.browser, &line), &r.browser)
    }

    fn processor(&self) -> Option<Processor> {
        parse_processor(&std::fs::read_to_string("/proc/stat").ok()?)
    }

    fn watch(&self) -> bool {
        let Some(fd) = connector() else { return false };
        let browsers = self.browsers.clone();
        std::thread::spawn(move || loop {
            let Some(pid) = next_start(fd) else { continue };
            let Some(b) = std::fs::read_link(proc_file(pid, "exe")).ok().and_then(|x| browser_of(&x)) else { continue };
            if browsers.iter().any(|x| x == b) {
                let parent = stat(pid).map_or(0, |s| s.0);
                let session = user_of(pid).map_or(0, |u| u.0);
                send(Event::Started { parent, it: Opened { pid, browser: b.into(), session } });
            }
        });
        true
    }

    fn warn(&self, proc: Proc, text: &str, _: Duration) {
        let Some((uid, gid)) = user_of(proc.pid) else { return };
        let text = text.to_string();
        // A desktop that doesn't answer mustn't hold up the guard.
        let messages = self.messages.clone();
        std::thread::spawn(move || {
            let shown = as_user(uid, gid, "notify-send", &["-p", "-u", "critical", "-a", "Kairos", "-i", "dialog-warning", "Kairos", &text])
                .or_else(|| as_user(
                    uid,
                    gid,
                    "gdbus",
                    &[
                        "call",
                        "--session",
                        "--dest=org.freedesktop.Notifications",
                        "--object-path=/org/freedesktop/Notifications",
                        "--method=org.freedesktop.Notifications.Notify",
                        "--",
                        "Kairos",
                        "0",
                        "dialog-warning",
                        "Kairos",
                        &text,
                        "[]",
                        "{'urgency': <byte 2>}",
                        "0",
                    ],
                ));
            if let (Some(id), Ok(mut m)) = (shown.as_deref().and_then(message_id), messages.lock()) {
                m.insert(proc, id);
            }
        });
    }

    fn gone(&self, proc: Proc, person: u32) {
        let id = self.messages.lock().ok().and_then(|mut m| m.remove(&proc));
        let (Some(id), Ok(home)) = (id, std::fs::metadata(format!("/run/user/{person}"))) else { return };
        std::thread::spawn(move || {
            let method = "--method=org.freedesktop.Notifications.CloseNotification";
            let to = ["call", "--session", "--dest=org.freedesktop.Notifications", "--object-path=/org/freedesktop/Notifications", method, &id];
            as_user(person, home.gid(), "gdbus", &to);
        });
    }

    fn close(&self, proc: Proc) {
        std::thread::spawn(move || {
            // Ask first: the browser saves its session. Then insist.
            for (signal, wait) in [(libc::SIGTERM, 5), (libc::SIGKILL, 0)] {
                // Never a newer process that got the same number.
                if stat(proc.pid).map(|s| s.1) != Some(proc.started) {
                    return;
                }
                // SAFETY: no pointers.
                unsafe { libc::kill(proc.pid as i32, signal) };
                std::thread::sleep(Duration::from_secs(wait));
            }
        });
    }

    fn trusted(&self, file: &Path) -> bool {
        std::fs::symlink_metadata(file).is_ok_and(|m| m.is_file() && m.uid() == 0 && m.mode() & 0o022 == 0)
    }
}

// ── The kernel's report of program starts ────────────────

const CN_IDX_PROC: u32 = 1;
const PROC_EVENT_EXEC: u32 = 2;
/// Where the event starts: after the netlink (16) and connector (20) headers.
const EVENT: usize = 36;

fn connector() -> Option<i32> {
    // SAFETY: every structure is initialized and passed with its own size.
    unsafe {
        let fd = libc::socket(libc::AF_NETLINK, libc::SOCK_DGRAM | libc::SOCK_CLOEXEC, libc::NETLINK_CONNECTOR);
        if fd < 0 {
            return None;
        }
        // Only program starts wake the guard: the kernel drops the rest
        // (forks, exits, threads) before they're queued.
        let mut code = [
            libc::sock_filter { code: 0x20, jt: 0, jf: 0, k: EVENT as u32 }, // load the event's kind
            libc::sock_filter { code: 0x15, jt: 0, jf: 1, k: PROC_EVENT_EXEC.to_be() }, // is it a start?
            libc::sock_filter { code: 0x06, jt: 0, jf: 0, k: u32::MAX }, // keep it
            libc::sock_filter { code: 0x06, jt: 0, jf: 0, k: 0 },        // drop it
        ];
        let filter = libc::sock_fprog { len: code.len() as u16, filter: code.as_mut_ptr() };
        let mut addr: libc::sockaddr_nl = std::mem::zeroed();
        addr.nl_family = libc::AF_NETLINK as u16;
        addr.nl_groups = CN_IDX_PROC;
        let size = |n: usize| n as libc::socklen_t;
        let ok = libc::setsockopt(fd, libc::SOL_SOCKET, libc::SO_ATTACH_FILTER, (&raw const filter).cast(), size(size_of_val(&filter))) == 0
            && libc::bind(fd, (&raw const addr).cast(), size(size_of_val(&addr))) == 0;
        // nlmsghdr, cn_msg, then PROC_CN_MCAST_LISTEN (1).
        let mut msg = vec![];
        for n in [40u32, libc::NLMSG_DONE as u32, 0, 0, CN_IDX_PROC, 1, 0, 0, 4, 1] {
            msg.extend(n.to_ne_bytes());
        }
        if !ok || libc::send(fd, msg.as_ptr().cast(), msg.len(), 0) != msg.len() as isize {
            libc::close(fd);
            return None;
        }
        Some(fd)
    }
}

/// Sleeps until a program starts; its process, if the message made sense.
fn next_start(fd: i32) -> Option<u32> {
    let mut buf = [0u8; 256];
    // SAFETY: the buffer's own length is passed.
    let n = unsafe { libc::recv(fd, buf.as_mut_ptr().cast(), buf.len(), 0) };
    if n < 0 {
        // Too many at once: carry on, without spinning if it's worse.
        std::thread::sleep(Duration::from_millis(100));
        return None;
    }
    let number = |at: usize| (at + 4 <= n as usize).then(|| u32::from_ne_bytes(buf[at..at + 4].try_into().unwrap()));
    // Event: kind, cpu, time (8), then the thread's and the process's number.
    (number(EVENT)? == PROC_EVENT_EXEC).then(|| number(EVENT + 20))?
}

pub fn service_main() {
    let r = guard_loop::locked_browsers().and_then(|browsers| guard_loop::work(Linux { browsers, messages: Default::default() }, || {}));
    if let Err(e) = r {
        eprintln!("{e}");
        std::process::exit(1);
    }
}

// ── Installing it (Kairos Locker's administrator step) ───

fn systemctl(args: &[&str]) -> bool {
    Command::new("systemctl").args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

pub fn is_running() -> bool {
    systemctl(&["is-active", "--quiet", UNIT])
}

pub fn set_installed(on: bool) -> Result<()> {
    let there = Path::new(UNIT_FILE).exists();
    if there {
        systemctl(&["disable", "--now", UNIT]);
    }
    if !on {
        for f in [Path::new(UNIT_FILE), Path::new(PROGRAM), &seen_path()] {
            crate::fsutil::remove_opt(f)?;
        }
        if there {
            systemctl(&["daemon-reload"]);
        }
        return Ok(());
    }
    if !guard::available() {
        return Err("Kairos is locked in, but its guard needs systemd, which this computer doesn't use.".into());
    }
    let install = || -> Result<()> {
        let from = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("kairos-guard");
        let bytes = std::fs::read(&from).map_err(|e| format!("{}: {e}", from.display()))?;
        crate::fsutil::write_atomic(Path::new(PROGRAM), &bytes)?;
        std::fs::set_permissions(PROGRAM, std::os::unix::fs::PermissionsExt::from_mode(0o755)).map_err(|e| e.to_string())?;
        crate::fsutil::write_atomic(Path::new(UNIT_FILE), UNIT_TEXT.as_bytes())
    };
    install().map_err(|e| format!("Kairos is locked in, but its guard couldn't be installed: {e}"))?;
    systemctl(&["daemon-reload"]);
    if !systemctl(&["enable", "--now", UNIT]) {
        return Err(format!("Kairos is locked in, but its guard couldn't be started. To see why: systemctl status {UNIT}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_helper_can_be_below_the_browsers_sandbox_program() {
        // 10 Chrome → 20 chrome-sandbox → 30 helper; 10 → 21 someone's script → 31; 1 → 22 chrome-sandbox → 32.
        let parent = |p| Some(match p { 30 => 20, 31 => 21, 32 => 22, 40 | 20 | 21 => 10, _ => 1 });
        let at = |p| (p == 10).then_some("chrome");
        let below = |pid, browser| is_below(pid, browser, parent, at, |p| p == 20 || p == 22);
        assert!(below(40, "chrome") && below(30, "chrome"));
        assert!(!below(31, "chrome") && !below(32, "chrome") && !below(30, "brave"));
    }

    #[test]
    fn it_reads_the_kernels_tables() {
        let stat = "1234 (chrome) S) R 77 1 1 0 -1 4194560 1 2 3 4 5 6 7 8 20 0 30 0 987654 1 2 3";
        assert_eq!(parse_stat(stat), Some((77, 987654)));
        assert_eq!(parse_processor("cpu  10 20 30 400 50 6 7 8 90 0\ncpu0 1\n"), Some(Processor { idle: 400, total: 531 }));
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
            0: 0100007F:BA0F 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 111 1\n\
            1: 0100007F:BA0F 0100007F:9C40 01 00000000:00000000 00:00000000 00000000     0        0 222 1\n\
            2: 0100007F:9C40 0100007F:BA0F 01 00000000:00000000 00:00000000 00000000  1000        0 333 1\n";
        assert_eq!(parse_socket(table, 40000, guard::PORT), Some((1000, 333)), "the browser's end, not the guard's");
        assert_eq!(parse_socket(table, 40001, guard::PORT), None);
        assert_eq!(message_id("12\n").as_deref(), Some("12"));
        assert_eq!(message_id("(uint32 7,)\n").as_deref(), Some("7"));
        assert_eq!(message_id(""), None);
    }

    #[test]
    fn it_knows_browsers_by_their_program() {
        for (exe, b) in [
            ("/opt/google/chrome/chrome", Some("chrome")),
            ("/usr/lib64/chromium-browser/chromium-browser", Some("chrome")),
            ("/usr/lib64/firefox/firefox (deleted)", Some("firefox")),
            ("/opt/google/chrome/chrome_crashpad_handler", None),
            ("/usr/bin/bash", None),
        ] {
            assert_eq!(browser_of(Path::new(exe)), b, "{exe}");
        }
    }

    #[test]
    fn only_plain_files_are_read() {
        let dir = std::env::temp_dir().join(format!("kairos-guard-{}", crate::ops::new_run_id()));
        std::fs::create_dir(&dir).unwrap();
        let (file, link) = (dir.join("a"), dir.join("b"));
        std::fs::write(&file, "x").unwrap();
        std::os::unix::fs::symlink(&file, &link).unwrap();
        assert!(matches!(read_plain(&file, 9), Found::File(b) if b == b"x"));
        assert!(matches!(read_plain(&file, 0), Found::Odd));
        assert!(matches!(read_plain(&link, 9), Found::Odd));
        assert!(matches!(read_plain(&dir, 9), Found::Odd));
        assert!(matches!(read_plain(&dir.join("c"), 9), Found::Nothing));
        assert!(matches!(read_plain(&file.join("c"), 9), Found::Nothing));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
