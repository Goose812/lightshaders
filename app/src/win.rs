//! The few things asked of Windows itself.

use std::ffi::{c_void, OsStr, OsString};
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain([0]).collect()
}

pub fn swedish() -> bool {
    unsafe { GetUserDefaultUILanguage() & 0x3ff == 0x1d }
}

fn open(what: impl AsRef<OsStr>) {
    unsafe { ShellExecuteW(null_mut(), wide("open").as_ptr(), wide(what).as_ptr(), null(), null(), SW_SHOWNORMAL) };
}

/// Another website, in the user's own browser. Only http and https: Windows would start a program for anything else.
pub fn browse(url: &tauri::Url) {
    if matches!(url.scheme(), "http" | "https") {
        open(url.as_str());
    }
}

pub fn open_folder(dir: &Path) {
    if dir.is_dir() {
        open(dir);
    }
}

fn message(text: &str, kind: u32) -> i32 {
    unsafe { MessageBoxW(null_mut(), wide(text).as_ptr(), wide("Lightshaders").as_ptr(), kind | MB_SETFOREGROUND | MB_TOPMOST) }
}

/// OK or Cancel; Cancel is what Enter, Escape and the cross give. Waits for the answer: never on the main thread.
pub fn ask(text: &str) -> bool {
    #[cfg(feature = "hooks")]
    if let Ok(a) = std::env::var("LIGHTSHADERS_ANSWER") {
        crate::hook(&format!("ask {a} {text}"));
        return a == "yes";
    }
    message(text, MB_OKCANCEL | MB_DEFBUTTON2 | MB_ICONQUESTION) == IDOK
}

pub fn inform(text: &str) {
    #[cfg(feature = "hooks")]
    if std::env::var("LIGHTSHADERS_ANSWER").is_ok() {
        return crate::hook(&format!("inform {text}"));
    }
    message(text, MB_OK | MB_ICONINFORMATION);
}

// ---- start with Windows: one value under the user's own Run key
const RUN: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
/// Where Task Manager writes that somebody has turned one of them off: 12 bytes, the first one odd.
const TURNED_OFF: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";

fn turned_off(name: &str) -> bool {
    let (mut buf, mut size) = ([0u8; 64], 64u32);
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, wide(TURNED_OFF).as_ptr(), wide(name).as_ptr(), RRF_RT_REG_BINARY, null_mut(), buf.as_mut_ptr() as *mut c_void, &mut size) };
    r == ERROR_SUCCESS && buf[0] & 1 == 1
}

fn at_login_line() -> Option<String> {
    Some(format!("\"{}\" --background", std::env::current_exe().ok()?.display()))
}

pub fn starts_at_login(name: &str) -> bool {
    let (mut buf, mut size) = ([0u16; 1024], 2048u32);
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, wide(RUN).as_ptr(), wide(name).as_ptr(), RRF_RT_REG_SZ, null_mut(), buf.as_mut_ptr() as *mut c_void, &mut size) };
    let n = (size as usize / 2).saturating_sub(1).min(1023);
    r == ERROR_SUCCESS && !turned_off(name) && Some(OsString::from_wide(&buf[..n]).to_string_lossy().into_owned()) == at_login_line()
}

pub fn start_at_login(name: &str, on: bool) -> bool {
    let (key, name) = (wide(RUN), wide(name));
    let r = unsafe {
        if on {
            let Some(line) = at_login_line().map(wide) else { return false };
            RegDeleteKeyValueW(HKEY_CURRENT_USER, wide(TURNED_OFF).as_ptr(), name.as_ptr());
            RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), REG_SZ, line.as_ptr() as *const c_void, (line.len() * 2) as u32)
        } else {
            RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr())
        }
    };
    r == ERROR_SUCCESS || (!on && r == ERROR_FILE_NOT_FOUND)
}

/// Whether a window fills the screen or is minimised, from Windows itself: Tauri learns it a moment too late.
pub fn big_or_small(hwnd: *mut c_void) -> (bool, bool) {
    unsafe { (IsZoomed(hwnd) != 0, IsIconic(hwnd) != 0) }
}

/// Whether somebody's lights.pyw runs for this port (it holds a mutex with this name).
pub fn launcher_runs(port: u16) -> bool {
    unsafe {
        let h = OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, 0, wide(format!("Local\\Lightshaders-launcher-{port}")).as_ptr());
        if h.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED;
        }
        CloseHandle(h);
        true
    }
}

const SYNCHRONIZATION_SYNCHRONIZE: u32 = 0x0010_0000;

/// The program file of a process, if this user may ask.
fn program_of(process: HANDLE) -> Option<PathBuf> {
    let (mut buf, mut n) = (vec![0u16; 32768], 32768u32);
    let ok = unsafe { QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut n) };
    (ok != 0).then(|| PathBuf::from(OsString::from_wide(&buf[..n as usize])))
}

fn is_in(folder: &Path, file: &Path) -> bool {
    std::fs::canonicalize(file).is_ok_and(|f| f.starts_with(folder))
}

/// Every process whose program file is in this folder (canonical), except this one and the uninstaller, which may be waiting for it.
pub fn running_from(folder: &Path) -> Vec<(u32, PathBuf)> {
    let mut found = Vec::new();
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if all == INVALID_HANDLE_VALUE {
            return found;
        }
        let mut one: PROCESSENTRY32W = std::mem::zeroed();
        one.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(all, &mut one) != 0;
        while more {
            let id = one.th32ProcessID;
            let h = if id == GetCurrentProcessId() { null_mut() } else { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id) };
            if !h.is_null() {
                let mut code = 0u32;
                let alive = GetExitCodeProcess(h, &mut code) != 0 && code == STILL_ACTIVE as u32;
                if let Some(p) = program_of(h).filter(|p| alive && is_in(folder, p) && !p.ends_with("uninstall.exe")) {
                    found.push((id, p));
                }
                CloseHandle(h);
            }
            more = Process32NextW(all, &mut one) != 0;
        }
        CloseHandle(all);
    }
    found
}

/// Ends one of them. It is looked at once more: its number may be somebody else's by now.
pub fn end(id: u32, folder: &Path) {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, 0, id);
        if !h.is_null() {
            if program_of(h).is_some_and(|p| is_in(folder, &p)) {
                TerminateProcess(h, 0);
            }
            CloseHandle(h);
        }
    }
}

/// Whether one of these processes has a window of the app's that is seen. (It has others that Windows calls visible: helpers without a size.)
pub fn shows_a_window(processes: &[(u32, PathBuf)]) -> bool {
    struct Look {
        ids: Vec<u32>,
        seen: bool,
    }
    unsafe extern "system" fn one(h: HWND, look: LPARAM) -> i32 {
        let look = &mut *(look as *mut Look);
        let mut id = 0;
        GetWindowThreadProcessId(h, &mut id);
        if look.ids.contains(&id) && IsWindowVisible(h) != 0 {
            let mut class = [0u16; 32];
            let n = GetClassNameW(h, class.as_mut_ptr(), class.len() as i32).max(0) as usize;
            look.seen |= String::from_utf16_lossy(&class[..n]) == "Tauri Window";
        }
        1
    }
    let mut look = Look { ids: processes.iter().map(|p| p.0).collect(), seen: false };
    unsafe { EnumWindows(Some(one), &mut look as *mut _ as LPARAM) };
    look.seen
}

/// A process and everything it starts. When this app ends, however it ends, Windows closes the job's last handle and ends them all.
pub struct Job {
    job: HANDLE,
    process: HANDLE,
}
unsafe impl Send for Job {}

impl Job {
    /// The process is in the job from its first moment, so there is no gap in which the app could die and leave it behind.
    pub fn start(exe: &Path, args: &[&OsStr], dir: &Path) -> io::Result<Job> {
        let mut line = Vec::new();
        for a in std::iter::once(exe.as_os_str()).chain(args.iter().copied()) {
            // (only paths and switches come here: a quote can't be in a path)
            if a.to_string_lossy().contains('"') || a.to_string_lossy().ends_with('\\') {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            line.extend(OsStr::new("\"").encode_wide().chain(a.encode_wide()).chain(OsStr::new("\" ").encode_wide()));
        }
        line.push(0);
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return Err(io::Error::last_os_error());
            }
            let mut me = Job { job, process: null_mut() };
            let mut limit: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
            if SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit as *const _ as *const c_void, size) == 0 {
                return Err(io::Error::last_os_error());
            }
            let mut need = 0usize;
            InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut need);
            let mut store = vec![0usize; need.div_ceil(size_of::<usize>())];
            let list = store.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
            if InitializeProcThreadAttributeList(list, 1, 0, &mut need) == 0 {
                return Err(io::Error::last_os_error());
            }
            let jobs = [job];
            let mut info: STARTUPINFOEXW = std::mem::zeroed();
            info.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            info.lpAttributeList = list;
            let mut out: PROCESS_INFORMATION = std::mem::zeroed();
            let ok = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST as usize, jobs.as_ptr() as *const c_void, size_of::<HANDLE>(), null_mut(), null()) != 0
                && CreateProcessW(
                    wide(exe).as_ptr(),
                    line.as_mut_ptr(),
                    null(),
                    null(),
                    0,
                    CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
                    null(),
                    wide(dir).as_ptr(),
                    &info.StartupInfo,
                    &mut out,
                ) != 0;
            let err = io::Error::last_os_error();
            DeleteProcThreadAttributeList(list);
            if !ok {
                return Err(err);
            }
            CloseHandle(out.hThread);
            me.process = out.hProcess;
            Ok(me)
        }
    }

    /// Whether the process that was started still runs (what it started may outlive it).
    pub fn runs(&self) -> bool {
        unsafe { WaitForSingleObject(self.process, 0) == WAIT_TIMEOUT }
    }

    /// How many processes are left in the job.
    pub fn left(&self) -> u32 {
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            let size = size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32;
            if QueryInformationJobObject(self.job, JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut c_void, size, null_mut()) == 0 {
                return 0;
            }
            info.ActiveProcesses
        }
    }

    pub fn end(&self) {
        unsafe { TerminateJobObject(self.job, 0) };
        for _ in 0..50 {
            if self.left() == 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        unsafe { WaitForSingleObject(self.process, 1000) }; // (it is counted out a moment before it is really gone)
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            if !self.process.is_null() {
                CloseHandle(self.process);
            }
            CloseHandle(self.job);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn cmd() -> std::path::PathBuf {
        Path::new(&std::env::var("SystemRoot").unwrap()).join("System32").join("cmd.exe")
    }

    #[test]
    fn a_job_ends_with_what_it_started() {
        let here = std::env::temp_dir();
        let j = Job::start(&cmd(), &["/c".as_ref(), "ping -n 30 127.0.0.1".as_ref()], &here).unwrap();
        let t = Instant::now();
        while j.left() < 2 && t.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(j.runs() && j.left() >= 2);
        j.end();
        assert!(!j.runs() && j.left() == 0);
    }

    #[test]
    fn what_can_not_be_started_says_so() {
        assert!(Job::start(Path::new("C:\\nowhere\\x.exe"), &[], &std::env::temp_dir()).is_err());
        assert!(Job::start(&cmd(), &["a\"b".as_ref()], &std::env::temp_dir()).is_err());
    }

    #[test]
    fn nobody_launches_on_a_port_nobody_uses() {
        assert!(!launcher_runs(1));
    }
}
