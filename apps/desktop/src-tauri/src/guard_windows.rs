//! The guard on Windows: a service that sleeps until Windows reports a locked
//! browser starting, Kairos checks in, or a wait runs out. See guard.rs.

use crate::guard::{self, Action, Guard, Opened, Proc, Running, Seen};
use crate::lockin;
use crate::winsys::{admin_owned, system_tool};
use crate::{state, Result};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, ProcessCommandLineInformation};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID, TCP_TABLE_OWNER_PID_CONNECTIONS,
};
use windows_sys::Win32::System::Diagnostics::Etw::*;
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;
use windows_sys::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSSendMessageW};
use windows_sys::Win32::System::Services::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::UI::Shell::GetUserProfileDirectoryW;
use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MB_OK, MB_SETFOREGROUND};

const SERVICE: &str = "KairosGuard";
const TRACE: &str = "KairosGuard";
/// Renderers follow their browser within moments; look once they're there.
const SETTLE: Duration = Duration::from_secs(3);
/// Only if Windows won't report process starts.
const FALLBACK: Duration = Duration::from_secs(15);

enum Event {
    /// A process of a locked browser started, by this parent.
    Started { parent: u32, it: Opened },
    CheckIn(Running),
    Stop,
}

static EVENTS: OnceLock<Sender<Event>> = OnceLock::new();
static BROWSERS: OnceLock<Vec<(String, &'static str)>> = OnceLock::new();

fn exe_of(browser: &str) -> Option<&'static str> {
    Some(match browser {
        "chrome" => "chrome.exe",
        "edge" => "msedge.exe",
        "brave" => "brave.exe",
        "firefox" => "firefox.exe",
        _ => return None,
    })
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn send(e: Event) {
    if let Some(tx) = EVENTS.get() {
        let _ = tx.send(e);
    }
}

// ── Processes ────────────────────────────────────────────

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: owned, and closed once.
        unsafe { CloseHandle(self.0) };
    }
}

fn open(pid: u32, access: u32) -> Option<Handle> {
    // SAFETY: a null result is handled.
    let h = unsafe { OpenProcess(access, 0, pid) };
    (!h.is_null()).then_some(Handle(h))
}

fn started(h: &Handle) -> Option<u64> {
    let mut t = [FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 }; 4];
    let p = t.as_mut_ptr();
    // SAFETY: four valid FILETIMEs.
    let ok = unsafe { GetProcessTimes(h.0, p, p.add(1), p.add(2), p.add(3)) };
    (ok != 0).then(|| (t[0].dwHighDateTime as u64) << 32 | t[0].dwLowDateTime as u64)
}

fn command_line(h: &Handle) -> Option<String> {
    let mut buf = vec![0u64; 8200]; // 64 KB: the longest command line, aligned
    let mut len = 0;
    // SAFETY: the buffer's own length is passed. Windows fills in a
    // UNICODE_STRING that points into the same buffer.
    unsafe {
        let r = NtQueryInformationProcess(h.0, ProcessCommandLineInformation, buf.as_mut_ptr().cast(), (buf.len() * 8) as u32, &mut len);
        if r < 0 {
            return None;
        }
        let s = &*(buf.as_ptr() as *const UNICODE_STRING);
        if s.Buffer.is_null() {
            return None;
        }
        Some(String::from_utf16_lossy(std::slice::from_raw_parts(s.Buffer, s.Length as usize / 2)))
    }
}

/// Every process of a locked browser: pid → (parent, browser).
fn browser_processes() -> HashMap<u32, (u32, String)> {
    let mut out = HashMap::new();
    let browsers = BROWSERS.get().map(Vec::as_slice).unwrap_or_default();
    // SAFETY: the entry's size is set, and the handle is closed by Handle.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return out;
        }
        let snap = Handle(snap);
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snap.0, &mut e);
        while more != 0 {
            let n = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
            let exe = String::from_utf16_lossy(&e.szExeFile[..n]);
            if let Some((b, _)) = browsers.iter().find(|(_, x)| x.eq_ignore_ascii_case(&exe)) {
                out.insert(e.th32ProcessID, (e.th32ParentProcessID, b.clone()));
            }
            more = Process32NextW(snap.0, &mut e);
        }
    }
    out
}

fn details(pid: u32, browser: &str) -> Option<Running> {
    let h = open(pid, PROCESS_QUERY_LIMITED_INFORMATION)?;
    let line = command_line(&h).unwrap_or_default();
    let extensions_off = browser != "firefox" && (guard::turns_extensions_off(&line) || profiles_off(&h, browser, &line));
    let mut session = 0;
    // SAFETY: a valid place for the answer.
    unsafe { ProcessIdToSessionId(pid, &mut session) };
    Some(Running {
        proc: Proc { pid, started: started(&h)? },
        browser: browser.into(),
        extensions_off,
        preloaded: guard::is_preloaded(&line),
        session,
    })
}

/// The browsers running now. A browser counts once it has a page process:
/// Edge waits in the background with none, and Firefox starts itself twice.
fn running(all: &HashMap<u32, (u32, String)>) -> Vec<Running> {
    let mut mains: Vec<u32> = vec![];
    for (pid, (parent, browser)) in all {
        if mains.contains(parent) || all.get(parent).map(|p| &p.1) != Some(browser) {
            continue;
        }
        let page = open(*pid, PROCESS_QUERY_LIMITED_INFORMATION)
            .and_then(|h| command_line(&h))
            .is_some_and(|c| c.contains("--type=renderer") || c.contains("-contentproc"));
        if page {
            mains.push(*parent);
        }
    }
    mains.into_iter().filter_map(|pid| details(pid, &all[&pid].1)).collect()
}

/// Is any profile set to run without extensions?
fn profiles_off(h: &Handle, browser: &str, line: &str) -> bool {
    let dir = guard::user_data_dir(line).map(PathBuf::from).or_else(|| {
        let local = home_of(h)?.join(r"AppData\Local");
        Some(local.join(match browser {
            "chrome" => r"Google\Chrome\User Data",
            "edge" => r"Microsoft\Edge\User Data",
            _ => r"BraveSoftware\Brave-Browser\User Data",
        }))
    });
    // A drive on this computer only: the system must not sign in to a share
    // someone else names.
    let Some(dir) = dir.filter(|d| on_a_drive(d)) else { return false };
    std::fs::read_dir(dir).into_iter().flatten().flatten().any(|p| {
        let f = p.path().join("Preferences");
        let small = std::fs::metadata(&f).is_ok_and(|m| m.is_file() && m.len() < 64 << 20);
        small && std::fs::read(&f).is_ok_and(|b| guard::prefs_turn_extensions_off(&b))
    })
}

fn on_a_drive(p: &Path) -> bool {
    use std::path::{Component, Prefix};
    p.is_absolute() && matches!(p.components().next(), Some(Component::Prefix(x)) if matches!(x.kind(), Prefix::Disk(_)))
}

fn home_of(h: &Handle) -> Option<PathBuf> {
    let mut token: HANDLE = std::ptr::null_mut();
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    // SAFETY: the token is closed by Handle; the buffer's own length is passed.
    unsafe {
        if OpenProcessToken(h.0, windows_sys::Win32::Security::TOKEN_QUERY, &mut token) == 0 {
            return None;
        }
        let token = Handle(token);
        if GetUserProfileDirectoryW(token.0, buf.as_mut_ptr(), &mut len) == 0 {
            return None;
        }
    }
    let n = buf.iter().position(|c| *c == 0)?;
    Some(PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
}

fn warn(proc: Proc, text: &str, closes_in: Duration) {
    let mut session = 0;
    let (title, text) = (wide("Kairos"), wide(text));
    let mut answer = 0;
    // SAFETY: the lengths are the strings' own, in bytes. The current server
    // is a null handle, and it doesn't wait for an answer.
    unsafe {
        if ProcessIdToSessionId(proc.pid, &mut session) != 0 {
            WTSSendMessageW(
                std::ptr::null_mut(),
                session,
                title.as_ptr(),
                (title.len() * 2) as u32,
                text.as_ptr(),
                (text.len() * 2) as u32,
                MB_OK | MB_ICONWARNING | MB_SETFOREGROUND,
                closes_in.as_secs() as u32,
                &mut answer,
                0,
            );
        }
    }
}

fn close(proc: Proc) {
    if let Some(h) = open(proc.pid, PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION) {
        // Never a newer process that got the same number.
        if started(&h) == Some(proc.started) {
            // SAFETY: the handle is open; its children end with it.
            unsafe { TerminateProcess(h.0, 0) };
        }
    }
}

// ── Check-ins ────────────────────────────────────────────

/// The process at the other end of a connection on this computer.
fn owner(peer: SocketAddr) -> Option<u32> {
    let (ip, port) = match peer {
        SocketAddr::V4(a) => (u32::from_ne_bytes(a.ip().octets()), a.port()),
        _ => return None,
    };
    let mut len = 0u32;
    let mut buf: Vec<u32> = vec![];
    for _ in 0..5 {
        // SAFETY: `len` is the buffer's own size; the table is read only within it.
        unsafe {
            let p = if buf.is_empty() { std::ptr::null_mut() } else { buf.as_mut_ptr().cast() };
            match GetExtendedTcpTable(p, &mut len, 0, 2 /* AF_INET */, TCP_TABLE_OWNER_PID_CONNECTIONS, 0) {
                NO_ERROR if !buf.is_empty() => {
                    let t = buf.as_ptr() as *const MIB_TCPTABLE_OWNER_PID;
                    let rows = std::ptr::addr_of!((*t).table) as *const MIB_TCPROW_OWNER_PID;
                    let rows = std::slice::from_raw_parts(rows, (*t).dwNumEntries as usize);
                    return rows
                        .iter()
                        .find(|r| r.dwLocalAddr == ip && u16::from_be(r.dwLocalPort as u16) == port)
                        .map(|r| r.dwOwningPid);
                }
                ERROR_INSUFFICIENT_BUFFER | NO_ERROR => buf = vec![0; len as usize / 4 + 256],
                _ => return None,
            }
            len = (buf.len() * 4) as u32;
        }
    }
    None
}

fn answer(mut s: TcpStream) -> Option<Running> {
    let peer = s.peer_addr().ok()?;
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
    // The connection belongs to the browser or its network process.
    let all = browser_processes();
    let pid = owner(peer)?;
    let (parent, browser) = all.get(&pid)?;
    if !guard::is_kairos(origin, browser) {
        return None;
    }
    let main = if all.get(parent).is_some_and(|p| &p.1 == browser) && !is_main(pid) { *parent } else { pid };
    let _ = write!(
        s,
        "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\n\r\n"
    );
    if text.starts_with("OPTIONS") {
        return None;
    }
    details(main, browser)
}

/// Not one of a browser's helper processes.
fn is_main(pid: u32) -> bool {
    open(pid, PROCESS_QUERY_LIMITED_INFORMATION)
        .and_then(|h| command_line(&h))
        .is_some_and(|c| !c.contains("--type=") && !c.contains("-contentproc"))
}

// ── Windows' own report of process starts ────────────────

const KERNEL_PROCESS: windows_sys::core::GUID = windows_sys::core::GUID::from_u128(0x22fb2cd6_0e7b_422b_a0c7_2fad1fd0e716);

#[repr(C)]
struct TraceProperties {
    p: EVENT_TRACE_PROPERTIES,
    name: [u16; 64],
}

fn trace_properties() -> TraceProperties {
    // SAFETY: plain data; zero is valid for every field.
    let mut t: TraceProperties = unsafe { std::mem::zeroed() };
    t.p.Wnode.BufferSize = std::mem::size_of::<TraceProperties>() as u32;
    t.p.Wnode.Flags = WNODE_FLAG_TRACED_GUID;
    t.p.Wnode.ClientContext = 1;
    t.p.BufferSize = 8;
    t.p.MinimumBuffers = 2;
    t.p.MaximumBuffers = 4;
    t.p.FlushTimer = 2;
    t.p.LogFileMode = EVENT_TRACE_REAL_TIME_MODE;
    t.p.LoggerNameOffset = std::mem::offset_of!(TraceProperties, name) as u32;
    t
}

unsafe extern "system" fn on_event(r: *mut EVENT_RECORD) {
    let r = &*r;
    if r.EventHeader.EventDescriptor.Id != 1 || r.UserData.is_null() {
        return;
    }
    let data = std::slice::from_raw_parts(r.UserData as *const u8, r.UserDataLength as usize);
    let text: Vec<u16> = data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let lower = |c: &u16| if (65..91).contains(c) { c + 32 } else { *c };
    let ours = BROWSERS.get().and_then(|b| {
        b.iter().find(|(_, exe)| {
            let name: Vec<u16> = format!("\\{exe}\0").encode_utf16().collect();
            text.windows(name.len()).any(|w| w.iter().map(lower).eq(name.iter().copied()))
        })
    });
    if let Some((browser, _)) = ours {
        let number = |at: usize| data.get(at..at + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        // Places moved when Windows added sequence numbers.
        let (parent, session) = if r.EventHeader.EventDescriptor.Version >= 3 { (20, 32) } else { (12, 16) };
        let it = Opened { pid: number(0), browser: browser.clone(), session: number(session) };
        send(Event::Started { parent: number(parent), it });
    }
}

fn stop_trace() {
    let mut p = trace_properties();
    let h = CONTROLTRACE_HANDLE { Value: 0 };
    // SAFETY: the properties are as large as they say; the name ends in 0.
    unsafe { ControlTraceW(h, wide(TRACE).as_ptr(), &mut p.p, EVENT_TRACE_CONTROL_STOP) };
}

/// Starts listening on its own thread. False if Windows refused.
fn start_trace() -> bool {
    stop_trace(); // one left by a guard that was killed
    let mut p = trace_properties();
    let mut session = CONTROLTRACE_HANDLE { Value: 0 };
    let mut name = wide(TRACE);
    // Only process starts (event 1), so nothing else wakes the guard.
    let mut ids = EVENT_FILTER_EVENT_ID { FilterIn: 1, Reserved: 0, Count: 1, Events: [1] };
    // SAFETY: every pointer outlives its call; `name` lives through OpenTraceW.
    unsafe {
        if StartTraceW(&mut session, name.as_ptr(), &mut p.p) != ERROR_SUCCESS {
            return false;
        }
        let mut filter = EVENT_FILTER_DESCRIPTOR {
            Ptr: std::ptr::addr_of_mut!(ids) as u64,
            Size: std::mem::size_of::<EVENT_FILTER_EVENT_ID>() as u32,
            Type: EVENT_FILTER_TYPE_EVENT_ID,
        };
        let mut params: ENABLE_TRACE_PARAMETERS = std::mem::zeroed();
        params.Version = ENABLE_TRACE_PARAMETERS_VERSION_2;
        params.EnableFilterDesc = &mut filter;
        params.FilterDescCount = 1;
        const PROCESS_KEYWORD: u64 = 0x10;
        let r = EnableTraceEx2(
            session,
            &KERNEL_PROCESS,
            EVENT_CONTROL_CODE_ENABLE_PROVIDER,
            TRACE_LEVEL_INFORMATION as u8,
            PROCESS_KEYWORD,
            0,
            0,
            &params,
        );
        let mut log: EVENT_TRACE_LOGFILEW = std::mem::zeroed();
        log.LoggerName = name.as_mut_ptr();
        log.Anonymous1.ProcessTraceMode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD;
        log.Anonymous2.EventRecordCallback = Some(on_event);
        let h = OpenTraceW(&mut log);
        if r != ERROR_SUCCESS || h.Value == u64::MAX {
            stop_trace();
            return false;
        }
        std::thread::spawn(move || {
            // Returns when the trace is stopped.
            ProcessTrace(&h, 1, std::ptr::null(), std::ptr::null());
            CloseTrace(h);
        });
    }
    true
}

// ── The service ──────────────────────────────────────────

fn seen_path() -> PathBuf {
    state::path(Path::new("/")).with_file_name("guard.json")
}

fn load_seen() -> Seen {
    let f = seen_path();
    if !admin_owned(&f) {
        return Seen::default();
    }
    std::fs::read(&f).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save_seen(s: &Seen) {
    if let Ok(b) = serde_json::to_vec(s) {
        let _ = crate::fsutil::write_atomic(&seen_path(), &b);
    }
}

/// Runs until the service is told to stop.
fn work(ready: impl FnOnce()) -> Result<()> {
    let st = state::load(&state::path(Path::new("/")))?.ok_or("Kairos isn't locked in.")?;
    let browsers = st.selection.browsers.iter().filter_map(|b| Some((b.clone(), exe_of(b)?))).collect();
    let _ = BROWSERS.set(browsers);
    // Without this no check-in can arrive, so nothing may be closed either.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, guard::PORT)).map_err(|e| e.to_string())?;
    let (tx, rx) = channel();
    let _ = EVENTS.set(tx);
    let traced = start_trace();
    let mut g = Guard::new(load_seen(), running(&browser_processes()));
    std::thread::spawn(move || {
        for s in listener.incoming() {
            match s {
                Ok(s) => {
                    if let Some(r) = answer(s) {
                        send(Event::CheckIn(r));
                    }
                }
                Err(_) => std::thread::sleep(Duration::from_secs(1)),
            }
        }
    });
    ready();
    // When to look at the running browsers.
    let mut look: Option<Instant> = None;
    let mut starts: Vec<(u32, Opened)> = vec![];
    loop {
        if !traced && look.is_none() {
            look = Some(Instant::now() + FALLBACK);
        }
        let event = match look.into_iter().chain(g.next()).min() {
            Some(t) => rx.recv_timeout(t.saturating_duration_since(Instant::now())),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match event {
            Ok(Event::Stop) | Err(RecvTimeoutError::Disconnected) => break,
            // Another page in a browser that has Kairos.
            Ok(Event::Started { parent, .. }) if g.is_ok(parent) => continue,
            Ok(Event::Started { parent, it }) => {
                starts.push((parent, it));
                look = look.or(Some(Instant::now() + SETTLE));
            }
            Ok(Event::CheckIn(r)) => {
                if g.check_in(r) {
                    save_seen(&g.seen);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
        let now = Instant::now();
        if look.is_some_and(|t| t <= now) || g.next().is_some_and(|t| t <= now) {
            look = None;
            let all = browser_processes();
            g.update(now, running(&all));
            for (parent, it) in starts.drain(..) {
                // Started by a browser: one of its own helpers.
                if !all.contains_key(&parent) {
                    g.opened(now, &it);
                }
            }
        }
        for a in g.act(now) {
            match a {
                Action::Warn { proc, browser, certain, closes_in } => {
                    let name = lockin::browser(&browser).map(|b| b.name).unwrap_or(browser);
                    warn(proc, &guard::message(&name, certain, closes_in), closes_in);
                }
                Action::Close { proc } => close(proc),
            }
        }
    }
    stop_trace();
    Ok(())
}

struct StatusHandle(SERVICE_STATUS_HANDLE);
// SAFETY: a service status handle may be used from any thread.
unsafe impl Send for StatusHandle {}
unsafe impl Sync for StatusHandle {}
static STATUS: OnceLock<StatusHandle> = OnceLock::new();

fn report(state: u32, exit: u32) {
    let s = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: if state == SERVICE_RUNNING { SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN } else { 0 },
        dwWin32ExitCode: exit,
        dwServiceSpecificExitCode: 0,
        dwCheckPoint: 0,
        dwWaitHint: 5000,
    };
    if let Some(h) = STATUS.get() {
        // SAFETY: a valid handle and status.
        unsafe { SetServiceStatus(h.0, &s) };
    }
}

unsafe extern "system" fn on_control(control: u32, _: u32, _: *mut core::ffi::c_void, _: *mut core::ffi::c_void) -> u32 {
    match control {
        SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN => {
            report(SERVICE_STOP_PENDING, 0);
            send(Event::Stop);
            NO_ERROR
        }
        SERVICE_CONTROL_INTERROGATE => NO_ERROR,
        _ => ERROR_CALL_NOT_IMPLEMENTED,
    }
}

unsafe extern "system" fn main_w(_: u32, _: *mut *mut u16) {
    let h = RegisterServiceCtrlHandlerExW(wide(SERVICE).as_ptr(), Some(on_control), std::ptr::null());
    if h.is_null() {
        return;
    }
    let _ = STATUS.set(StatusHandle(h));
    report(SERVICE_START_PENDING, 0);
    let r = work(|| report(SERVICE_RUNNING, 0));
    report(SERVICE_STOPPED, if r.is_ok() { 0 } else { ERROR_SERVICE_NOT_ACTIVE });
}

/// The kairos-guard program. Does nothing unless Windows starts it as a service.
pub fn service_main() {
    let mut name = wide(SERVICE);
    let table = [
        SERVICE_TABLE_ENTRYW { lpServiceName: name.as_mut_ptr(), lpServiceProc: Some(main_w) },
        SERVICE_TABLE_ENTRYW { lpServiceName: std::ptr::null_mut(), lpServiceProc: None },
    ];
    // SAFETY: the table ends with a null entry and outlives the call.
    unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) };
}

// ── Installing it (Kairos Locker's administrator step) ───

fn sc(args: &[&str]) -> Option<i32> {
    system_tool("sc.exe").args(args).stdout(std::process::Stdio::null()).status().ok()?.code()
}

/// Its own folder, so uninstalling Kairos Locker leaves it with the lock-in.
fn folder() -> PathBuf {
    std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files")).join("Kairos Guard")
}

pub fn set_installed(on: bool) -> Result<()> {
    const NOT_THERE: i32 = ERROR_SERVICE_DOES_NOT_EXIST as i32;
    let failed = |what: &str| format!("Kairos is locked in, but its guard couldn't be {what}. Restart the computer, then try again.");
    let dir = folder();
    let exe = dir.join("kairos-guard.exe");
    if sc(&["stop", SERVICE]) != Some(NOT_THERE) {
        sc(&["delete", SERVICE]);
        // Its file is in use until it has stopped.
        for _ in 0..50 {
            if !exe.exists() || std::fs::remove_file(&exe).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
    if !on {
        let _ = std::fs::remove_file(seen_path());
        if exe.exists() {
            return Err("Kairos's guard is still stopping. Restart the computer to finish.".into());
        }
        let _ = std::fs::remove_dir(&dir);
        return Ok(());
    }
    let from = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("kairos-guard.exe");
    std::fs::create_dir_all(&dir).and_then(|_| std::fs::copy(&from, &exe)).map_err(|e| format!("{} ({e})", failed("installed")))?;
    let path = format!("\"{}\"", exe.display());
    let made = (0..25).any(|_| {
        let r = sc(&["create", SERVICE, "binPath=", &path, "start=", "auto", "DisplayName=", "Kairos Guard"]);
        // The old one can take a moment to go.
        if r != Some(0) {
            std::thread::sleep(Duration::from_millis(200));
        }
        r == Some(0)
    });
    if !made {
        return Err(failed("installed"));
    }
    sc(&["description", SERVICE, "Closes a browser that Kairos is locked into if it runs without Kairos. Turn it off in Kairos Locker."]);
    sc(&["failure", SERVICE, "reset=", "86400", "actions=", "restart/5000/restart/5000/restart/60000"]);
    if sc(&["start", SERVICE]) != Some(0) {
        return Err(failed("started"));
    }
    Ok(())
}
