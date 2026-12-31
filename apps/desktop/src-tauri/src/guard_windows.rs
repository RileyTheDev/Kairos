//! The guard on Windows, as a service. Windows reports program starts through
//! event tracing. See guard.rs and guard_loop.rs.

use crate::guard::{self, CommandLine, Found, Opened, Proc, Processor, Running};
use crate::guard_loop::{self, seen_path, send, Event, Processes, System};
use crate::winsys::{admin_owned, system_tool};
use crate::Result;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;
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

fn command_line(h: &Handle) -> Option<CommandLine> {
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
        Some(CommandLine::from_windows(&String::from_utf16_lossy(std::slice::from_raw_parts(s.Buffer, s.Length as usize / 2))))
    }
}

/// Every process of a locked browser: pid → (parent, browser).
fn browser_processes() -> Processes {
    processes_of(BROWSERS.get().map(Vec::as_slice).unwrap_or_default())
}

fn processes_of(browsers: &[(String, &'static str)]) -> Processes {
    let mut out = HashMap::new();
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
    let dir = if browser == "firefox" { None } else { data_dir(&h, browser, &line) };
    let extensions_off = browser != "firefox" && (line.turns_extensions_off() || dir.as_ref().is_some_and(|d| guard::profiles_off(std::slice::from_ref(d), read_plain)));
    let mut session = 0;
    // SAFETY: a valid place for the answer.
    unsafe { ProcessIdToSessionId(pid, &mut session) };
    Some(Running {
        proc: Proc { pid, started: started(&h)? },
        browser: browser.into(),
        extensions_off,
        preloaded: browser != "firefox" && line.is_preloaded(),
        first_run: !line.skips_first_run() && dir.is_some_and(|d| first_run(&d, browser)),
        session,
        person: home_of(&h).map(|p| p.to_string_lossy().to_lowercase()).unwrap_or_default(),
    })
}

/// The browsers running now. A browser counts once it has a page process:
/// Edge waits in the background with none, and Firefox starts itself twice.
fn running(all: &Processes) -> Vec<Running> {
    let mut mains: Vec<u32> = vec![];
    for (pid, (parent, browser)) in all {
        if mains.contains(parent) || all.get(parent).map(|p| &p.1) != Some(browser) {
            continue;
        }
        let page = open(*pid, PROCESS_QUERY_LIMITED_INFORMATION)
            .and_then(|h| command_line(&h))
            .is_some_and(|c| c.is_page(browser));
        if page {
            mains.push(*parent);
        }
    }
    mains.into_iter().filter_map(|pid| details(pid, &all[&pid].1)).collect()
}

/// Where this browser keeps its profiles.
fn data_dir(h: &Handle, browser: &str, line: &CommandLine) -> Option<PathBuf> {
    let dir = line.user_data_dir().map(PathBuf::from).or_else(|| {
        let local = home_of(h)?.join(r"AppData\Local");
        Some(local.join(match browser {
            "chrome" => r"Google\Chrome\User Data",
            "firefox" => r"..\Roaming\Mozilla\Firefox\Profiles",
            "edge" => r"Microsoft\Edge\User Data",
            _ => r"BraveSoftware\Brave-Browser\User Data",
        }))
    });
    // A drive on this computer only: the system must not sign in to a share
    // someone else names.
    dir.filter(|d| on_a_drive(d))
}

/// Reads a file someone else controls: never a link or more than `most`.
fn read_plain(path: &Path, most: u64) -> Found {
    use std::io::Read;
    let Ok(m) = std::fs::symlink_metadata(path) else { return Found::Nothing };
    if !m.is_file() || m.len() > most {
        return Found::Odd;
    }
    let mut out = vec![];
    match std::fs::File::open(path).and_then(|f| f.take(most).read_to_end(&mut out)) {
        Ok(_) => Found::File(out),
        // The browser may be writing it.
        Err(_) => Found::Nothing,
    }
}

/// May this browser still be showing its first-run pages?
fn first_run(dir: &Path, browser: &str) -> bool {
    guard::is_new(dir).unwrap_or(true)
        || (browser == "chrome" && matches!(read_plain(&dir.join("Local State"), 64 << 20), Found::File(b) if guard::first_run_unfinished(&b)))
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

/// Not one of a browser's helper processes.
fn is_main(pid: u32, browser: &str) -> bool {
    open(pid, PROCESS_QUERY_LIMITED_INFORMATION)
        .and_then(|h| command_line(&h))
        .is_some_and(|c| !c.is_helper(browser))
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

/// Which of these browsers are open on this person's desktop?
pub fn open_browsers(ids: &[String]) -> Vec<String> {
    let list: Vec<_> = ids.iter().filter_map(|b| Some((b.clone(), exe_of(b)?))).collect();
    let session_of = |pid| {
        let mut s = u32::MAX;
        // SAFETY: a valid place for the answer.
        unsafe { ProcessIdToSessionId(pid, &mut s) };
        s
    };
    let here = session_of(std::process::id());
    let all = processes_of(&list);
    ids.iter().filter(|b| all.iter().any(|(pid, p)| p.1 == **b && session_of(*pid) == here)).cloned().collect()
}

/// Asks the browser's windows to close, as their own X does.
pub fn ask_to_close(id: &str) {
    if let Some(exe) = exe_of(id) {
        let _ = system_tool("taskkill.exe").args(["/IM", exe]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
    }
}

struct Windows;

impl System for Windows {
    fn processes(&self) -> Processes {
        browser_processes()
    }
    fn running(&self, all: &Processes) -> Vec<Running> {
        running(all)
    }
    fn details(&self, pid: u32, browser: &str) -> Option<Running> {
        details(pid, browser)
    }
    fn owner(&self, peer: SocketAddr, _: &Processes) -> Option<u32> {
        owner(peer)
    }
    fn is_main(&self, pid: u32) -> bool {
        browser_processes().get(&pid).is_some_and(|(_, b)| is_main(pid, b))
    }
    fn watch(&self) -> bool {
        start_trace()
    }
    fn installed(&self, r: &Running) -> Option<bool> {
        let h = open(r.proc.pid, PROCESS_QUERY_LIMITED_INFORMATION)?;
        let dir = data_dir(&h, &r.browser, &command_line(&h)?)?;
        guard::has_kairos(&[dir], &r.browser)
    }

    fn processor(&self) -> Option<Processor> {
        let mut t = [FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 }; 3];
        let p = t.as_mut_ptr();
        // SAFETY: three valid FILETIMEs.
        let ok = unsafe { GetSystemTimes(p, p.add(1), p.add(2)) };
        let [idle, kernel, user] = t.map(|t| (t.dwHighDateTime as u64) << 32 | t.dwLowDateTime as u64);
        // The kernel's time includes the idle time.
        (ok != 0).then_some(Processor { idle, total: kernel + user })
    }

    fn warn(&self, proc: Proc, text: &str, closes_in: Duration) {
        warn(proc, text, closes_in);
    }
    fn close(&self, proc: Proc) {
        close(proc);
    }
    fn trusted(&self, file: &Path) -> bool {
        admin_owned(file)
    }
}

fn work() -> Result<()> {
    let browsers = guard_loop::locked_browsers()?.into_iter().filter_map(|b| exe_of(&b).map(|x| (b, x))).collect();
    let _ = BROWSERS.set(browsers);
    let r = guard_loop::work(Windows, || report(SERVICE_RUNNING, 0));
    stop_trace();
    r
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
    let r = work();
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

/// Lets the guard run in Safe Mode with Networking, which anyone at the
/// computer can start from Windows' recovery menu. Plain Safe Mode has no
/// network, so it's left as it is.
fn set_in_safe_mode(on: bool) -> std::io::Result<()> {
    let key = format!(r"SYSTEM\CurrentControlSet\Control\SafeBoot\Network\{SERVICE}");
    let hklm = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE);
    if on {
        return hklm.create_subkey(key)?.0.set_value("", &"Service");
    }
    hklm.delete_subkey(key).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) })
}

pub fn is_running() -> bool {
    let out = system_tool("sc.exe").args(["query", SERVICE]).output();
    // The state's number is the same in every language: 4 is running.
    out.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).lines().any(|l| l.split_once(':').is_some_and(|(_, v)| v.trim().starts_with("4 "))))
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
        let _ = set_in_safe_mode(false);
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
    let _ = set_in_safe_mode(true);
    sc(&["failure", SERVICE, "reset=", "86400", "actions=", "restart/5000/restart/5000/restart/60000"]);
    // Also when it ends with an error, not only when it crashes.
    sc(&["failureflag", SERVICE, "1"]);
    if sc(&["start", SERVICE]) != Some(0) {
        return Err(failed("started"));
    }
    Ok(())
}
