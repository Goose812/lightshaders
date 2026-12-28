//! Looks after the server: finds one that runs, or starts lights.pyw (which keeps server.py going, as at the office). The app
//! only ever ends what it started itself.

use crate::http::{self, Fail};
use crate::text::say;
use crate::win::{self, Job};
use crate::{tray, windows, App};
use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::mpsc::Receiver;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const SLOW: u64 = 60; // s until a start is called slow (it goes on)

fn slow() -> u64 {
    #[cfg(feature = "hooks")]
    if let Some(n) = std::env::var("LIGHTSHADERS_SLOW").ok().and_then(|n| n.parse().ok()) {
        return n;
    }
    SLOW
}
const OTHERS: u64 = 120; // s to wait at logon for what ran the lights here last time

#[derive(Clone, Debug, PartialEq)]
pub enum Status {
    Starting,
    On,
    /// It answered before, and doesn't now: lights.pyw starts it again.
    Hung,
    Stopped,
    Slow,
    /// What was started ended before it ever answered.
    Fell,
    Blocked,
    Missing(String),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Probe {
    Good,
    /// It answers, but no frames are finished (yet).
    NoFrames,
    Nobody,
    Silent,
    Strange,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Ours {
    None,
    Runs,
    /// The launcher the app started has ended; what it started may still run.
    Ended,
}

/// What is known when a decision is made.
#[derive(Clone, Copy, Debug)]
pub struct Seen {
    pub probe: Probe,
    pub ours: Ours,
    /// Somebody else's lights.pyw runs for this port.
    pub other: bool,
    /// It has been on since the last start.
    pub was_on: bool,
    /// Seconds in the present wait: since it last was on, since the start, or since the app began to look.
    pub waited: u64,
    /// The user (or opening the app) wants it started here.
    pub wanted: bool,
    /// Something else ran the lights last time: it is given time to come first.
    pub patient: bool,
}

#[derive(Debug, PartialEq)]
pub enum Do {
    Be(Status),
    Start,
}

pub fn decide(s: Seen) -> Do {
    use Status::*;
    let waiting = || {
        Do::Be(match s.waited >= slow() {
            true => Slow,
            false if s.was_on => Hung,
            false => Starting,
        })
    };
    match s.probe {
        Probe::Good => Do::Be(On),
        Probe::NoFrames if s.was_on => waiting(),
        Probe::NoFrames => Do::Be(if s.waited >= 10 { On } else { Starting }),
        Probe::Strange => Do::Be(Blocked),
        _ if s.ours == Ours::Runs || s.other || (s.probe == Probe::Silent && s.was_on) => waiting(),
        // (somebody has the port and says nothing: a Lightshaders that hangs, or another program)
        Probe::Silent => Do::Be(if s.waited >= 15 { Blocked } else { Starting }),
        Probe::Nobody if s.ours == Ours::Ended => Do::Be(if s.was_on { Stopped } else { Fell }),
        Probe::Nobody if s.was_on || !s.wanted => Do::Be(Stopped),
        Probe::Nobody if s.patient && s.waited < OTHERS => Do::Be(Starting),
        Probe::Nobody => Do::Start,
    }
}

pub fn look(port: u16) -> Probe {
    match http::request(port, "GET", "/api/health", None, Duration::from_secs(4)) {
        Err(Fail::Nobody) => Probe::Nobody,
        Err(Fail::Silent) => Probe::Silent,
        Err(Fail::Strange) => Probe::Strange,
        Ok((status, body)) => match serde_json::from_slice::<Value>(&body) {
            Ok(v) if v.get("frame_age").is_some() && status == 200 => Probe::Good,
            Ok(v) if v.get("frame_age").is_some() && status == 503 => Probe::NoFrames,
            _ => Probe::Strange,
        },
    }
}

/// The program's folder and its Python: in an installation both lie beside the app; in a checkout the app is somewhere under it.
#[derive(Clone)]
pub struct Program {
    pub dir: PathBuf,
    pub pythonw: PathBuf,
}

impl Program {
    pub fn find() -> Result<Program, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let beside = exe.parent().unwrap_or(Path::new("."));
        let given = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
        let whole = |d: &Path| d.join("lights.pyw").is_file() && d.join("server.py").is_file();
        let dir = given("LIGHTSHADERS_PROGRAM")
            .or_else(|| Some(beside.join("program")).filter(|d| whole(d)))
            .or_else(|| beside.ancestors().find(|d| whole(d) && d.join("app").join("Cargo.toml").is_file()).map(Path::to_path_buf))
            .filter(|d| whole(d))
            .ok_or("lights.pyw")?;
        if beside.join("python").join("pythonw.exe").is_file() {
            // (the Python that came along has everything it needs: another one's settings would only break it)
            std::env::remove_var("PYTHONHOME");
            std::env::remove_var("PYTHONPATH");
        }
        let pythonw = given("LIGHTSHADERS_PYTHON")
            .into_iter()
            .chain([beside.join("python").join("pythonw.exe"), dir.join(".venv").join("Scripts").join("pythonw.exe")])
            .find(|p| p.is_file())
            .ok_or("Python")?;
        Ok(Program { dir, pythonw })
    }

    /// server.py always listens on 8080. With another port (a test, a sandbox) only what ROOMLIGHTS_SCRIPT names may be started:
    /// lights.pyw would start the real one.
    fn may_start(port: u16) -> bool {
        port == 8080 || std::env::var_os("ROOMLIGHTS_SCRIPT").is_some_and(|v| !v.is_empty())
    }

    fn start(&self) -> std::io::Result<Job> {
        Job::start(&self.pythonw, &["-s".as_ref(), self.dir.join("lights.pyw").as_os_str()], &self.dir)
    }

    pub fn logs(&self) -> Option<PathBuf> {
        match std::env::var_os("ROOMLIGHTS_LOGS").filter(|v| !v.is_empty()) {
            Some(d) => Some(self.dir.join(d)),
            None => self.data().map(|p| p.join("logs")),
        }
    }

    /// The folder with the rooms, the effects and the logs. paths.py knows where it is; it is asked, so that the rule is written once.
    pub fn data(&self) -> Option<PathBuf> {
        use std::os::windows::process::CommandExt;
        let mut child = std::process::Command::new(self.pythonw.with_file_name("python.exe"))
            .args(["-s", "-B", "-c", "import sys, paths; sys.stdout.buffer.write(str(paths.DATA).encode('utf-8'))"])
            .current_dir(&self.dir)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .creation_flags(0x0800_0000)
            .spawn()
            .ok()?;
        let end = Instant::now() + Duration::from_secs(10);
        while child.try_wait().ok()?.is_none() {
            if Instant::now() > end {
                let _ = child.kill();
                return None;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let mut out = String::new();
        child.stdout.take()?.read_to_string(&mut out).ok()?;
        Some(PathBuf::from(out)).filter(|p| p.is_absolute())
    }
}

/// The folder's name, if the drive it should be on isn't there.
pub fn no_drive(folder: &Path) -> Option<String> {
    let there = folder.ancestors().last().is_some_and(|root| root.exists());
    (!there).then(|| folder.display().to_string())
}

/// The last lines of a log.
pub fn tail(path: &Path, lines: usize) -> String {
    let read = || -> std::io::Result<String> {
        let mut f = std::fs::File::open(path)?;
        let size = f.metadata()?.len();
        f.seek(SeekFrom::Start(size.saturating_sub(16 * 1024)))?;
        let mut b = Vec::new();
        f.take(64 * 1024).read_to_end(&mut b)?;
        Ok(String::from_utf8_lossy(&b).into_owned())
    };
    let s = read().unwrap_or_default();
    let all: Vec<&str> = s.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n").trim().to_string()
}

pub enum Wake {
    /// Look again now: something was changed from here.
    Look,
    /// Start it (the button, or a file that was opened).
    Start,
}

/// Starts lights.pyw. The program is looked for each time: what was missing may be back.
fn start(app: &App) -> Status {
    let program = Program::find();
    *app.program.lock().unwrap() = program.clone();
    let done = program.and_then(|p| p.start().map_err(|e| format!("{} ({e})", p.pythonw.display())));
    match done {
        Ok(j) => {
            *app.job.lock().unwrap() = Some(j);
            Status::Starting
        }
        Err(what) => Status::Missing(what),
    }
}

/// Remembers who runs the lights: something else, which then gets to come first the next time. It is forgotten when this app has had to
/// start them three times in a row.
fn usually(app: &App, other: bool, asked: bool) {
    let missed = app.setting("missed").as_u64().unwrap_or(0) + 1;
    let known = app.setting("other") == Value::Bool(true);
    if !other && asked && known && missed < 3 {
        return app.set("missed", Value::from(missed));
    }
    app.set("other", Value::Bool(other));
    app.set("missed", Value::from(0));
}

pub fn run(handle: AppHandle, wake: Receiver<Wake>) {
    let app = handle.state::<App>();
    let mut since = Instant::now();
    let (mut was_on, mut wanted, mut patient) = (false, true, app.setting("other") == Value::Bool(true));
    // started with the button, or because what usually runs the lights didn't come: that says nothing about who does the next time
    let mut asked = false;
    let mut last = Instant::now();
    let mut pressed: Option<Instant> = None;
    let (mut nobody, mut other) = (0u32, false);
    loop {
        if last.elapsed() > Duration::from_secs(20) {
            since = Instant::now(); // (the computer slept)
        }
        last = Instant::now();
        let probe = look(app.port);
        let ours = match app.job.lock().unwrap().as_ref() {
            None => Ours::None,
            Some(j) if j.runs() => Ours::Runs,
            Some(_) => Ours::Ended,
        };
        if ours != Ours::None {
            other = false;
        } else if matches!(probe, Probe::Nobody | Probe::Silent) {
            other = win::launcher_runs(app.port);
        }
        nobody = if probe == Probe::Nobody && !other { nobody + 1 } else { 0 };
        if ours == Ours::None && (other || matches!(probe, Probe::Good | Probe::NoFrames | Probe::Silent)) {
            wanted = false; // somebody else runs the lights, or tries to. If that one is stopped it stays so until the user asks
        }
        let status = match decide(Seen { probe, ours, other, was_on, waited: since.elapsed().as_secs(), wanted, patient }) {
            // (one look that finds nobody may be a chance, or somebody else's restart)
            Do::Be(Status::Stopped) if was_on && ours == Ours::None && nobody == 1 => Status::Hung,
            Do::Be(s) => s,
            Do::Start if !Program::may_start(app.port) => Status::Stopped,
            // (seen twice: a server that is just being started again by something else is not in the way of one of ours)
            Do::Start if nobody < 2 => Status::Starting,
            Do::Start => {
                *app.job.lock().unwrap() = None;
                (since, was_on, asked, patient) = (Instant::now(), false, asked || patient, false);
                start(&app)
            }
        };
        if let Status::Missing(_) = status {
            wanted = false; // (until Try again)
        }
        if matches!(status, Status::Stopped | Status::Fell) && ours == Ours::Ended {
            if let Some(j) = app.job.lock().unwrap().take() {
                j.end(); // (what a launcher that is gone left behind would hold the port)
            }
            wanted = false;
        }
        if probe == Probe::Good {
            since = Instant::now();
            if !was_on {
                (was_on, patient) = (true, false);
                usually(&app, ours == Ours::None, asked);
            }
        }
        let brief = if status == Status::On { brief(app.port) } else { None };
        if let Some(m) = brief.as_ref().and_then(|b| b["mode"].as_str()).filter(|m| lit(m)) {
            *app.last_mode.lock().unwrap() = Some(m.to_string()); // (what "Turn the lights on" goes back to, whoever turned them off)
        }
        let started = app.job.lock().unwrap().is_some();
        let (status, changed) = {
            let mut now = app.now.lock().unwrap();
            let keep = now.brief.take();
            // why it didn't start stays on the screen
            let stays = status == Status::Stopped && !was_on && matches!(now.status, Status::Missing(_) | Status::Fell);
            let status = if stays { now.status.clone() } else { status };
            now.brief = if status == Status::On { brief.or(keep) } else { None };
            if matches!(status, Status::On | Status::Stopped) {
                now.log.clear();
            }
            now.ours = started;
            let waits = match status == Status::Starting && !started {
                true if other => Some("waiting_text"),
                true if patient => Some("patient_text"),
                _ => None,
            };
            let changed = now.status != status || now.waits != waits;
            (now.status, now.waits) = (status.clone(), waits);
            (status, changed)
        };
        if changed && matches!(status, Status::Slow | Status::Fell) {
            let log = app.logs().map(|d| tail(&d.join("server.log"), 40)).unwrap_or_default();
            let gone = app.data().and_then(|d| no_drive(&d));
            let mut now = app.now.lock().unwrap();
            (now.log, now.gone) = (log, gone);
        }
        tray::paint(&handle);
        windows::follow(&handle, changed);
        let pause = if status == Status::On { 3000 } else { 500 };
        match wake.recv_timeout(Duration::from_millis(pause)) {
            Ok(Wake::Start) if !matches!(status, Status::On | Status::Hung) && pressed.is_none_or(|t| t.elapsed() > Duration::from_secs(1)) => {
                pressed = Some(Instant::now());
                while wake.try_recv().is_ok() {} // (pressed several times is pressed once)
                                                 // from the beginning, also when what was started waits before its next try
                let job = app.job.lock().unwrap().take();
                let ours = job.is_some();
                if let Some(j) = job {
                    j.end();
                }
                // (while somebody else's launcher is there it is waited for, and nothing of ours is started when it goes;
                // the marker of one of ours may outlive it by a moment)
                (since, was_on, wanted, patient, asked) = (Instant::now(), false, ours || !win::launcher_runs(app.port), false, true);
                {
                    let mut now = app.now.lock().unwrap();
                    (now.status, now.waits) = (Status::Starting, None);
                    app.first.store(false, SeqCst);
                    now.log.clear();
                }
                tray::paint(&handle);
                windows::follow(&handle, true); // (the button is seen to do something at once)
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
            _ => {}
        }
    }
}

/// A mode that "Turn the lights on" can go back to.
pub fn lit(mode: &str) -> bool {
    !matches!(mode, "off" | "show")
}

pub fn brief(port: u16) -> Option<Value> {
    let (status, body) = http::request(port, "GET", "/api/brief", None, Duration::from_secs(3)).ok()?;
    serde_json::from_slice(&body).ok().filter(|v: &Value| status == 200 && v.is_object())
}

/// What the app's own page shows now (pages/page.js).
pub fn page(app: &App) -> Value {
    let now = app.now.lock().unwrap();
    let sv = now.sv;
    let port = app.port.to_string();
    let t = |k: &str| say(sv, k, &[("port", &port), ("n", &SLOW.to_string())]);
    let (title, text, retry) = match &now.status {
        Status::Slow if now.gone.is_some() => (t("slow"), say(sv, "gone_text", &[("folder", now.gone.as_deref().unwrap_or_default())]), t("retry")),
        Status::Slow => (t("slow"), t("slow_text"), t("retry")),
        Status::Fell => (t("slow"), t("fell_text"), t("retry")),
        Status::Stopped => (t("stopped"), t("stopped_text"), t("start_here")),
        Status::Blocked => (t("blocked"), t("blocked_text"), t("retry")),
        Status::Missing(what) => (t("missing"), say(sv, "missing_text", &[("what", what)]), t("retry")),
        _ if now.waits.is_some() => (t("starting"), t(now.waits.unwrap_or_default()), if now.waits == Some("patient_text") { t("start_here") } else { String::new() }),
        _ => (t("starting"), t(if app.first.load(SeqCst) { "first_text" } else { "starting_text" }), String::new()),
    };
    let logs = if matches!(now.status, Status::Slow | Status::Fell | Status::Stopped) { t("open_logs") } else { String::new() };
    serde_json::json!({"lang": if sv { "sv" } else { "en" }, "title": title, "text": text, "retry": retry, "logs": logs, "more": t("log_end"), "log": now.log, "wait": matches!(now.status, Status::Starting | Status::Hung | Status::On)})
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: Seen = Seen { probe: Probe::Nobody, ours: Ours::None, other: false, was_on: false, waited: 0, wanted: true, patient: false };

    #[test]
    fn a_drive_that_is_not_there_is_named() {
        let free = ('D'..='Z').rev().map(|c| format!("{c}:\\")).find(|r| !Path::new(r).exists()).unwrap();
        assert_eq!(no_drive(&Path::new(&free).join("Lights")), Some(format!("{free}Lights")));
        assert_eq!(no_drive(&std::env::temp_dir().join("not here")), None);
    }

    #[test]
    fn it_starts_only_when_nobody_is_there() {
        assert_eq!(decide(S), Do::Start);
        for probe in [Probe::Good, Probe::NoFrames, Probe::Silent, Probe::Strange] {
            for waited in [0, 5, 30, 1000] {
                for was_on in [false, true] {
                    assert_ne!(decide(Seen { probe, waited, was_on, ..S }), Do::Start);
                }
            }
        }
        for waited in [0, 1000] {
            assert_ne!(decide(Seen { other: true, waited, ..S }), Do::Start); // another launcher is starting it
            assert_ne!(decide(Seen { was_on: true, waited, ..S }), Do::Start); // somebody else's, that was stopped
            assert_ne!(decide(Seen { ours: Ours::Runs, waited, ..S }), Do::Start);
            assert_ne!(decide(Seen { ours: Ours::Ended, waited, ..S }), Do::Start);
            assert_ne!(decide(Seen { wanted: false, waited, ..S }), Do::Start);
        }
    }

    #[test]
    fn what_ran_the_lights_last_time_comes_first_at_logon() {
        assert_eq!(decide(Seen { patient: true, waited: 119, ..S }), Do::Be(Status::Starting));
        assert_eq!(decide(Seen { patient: true, waited: 120, ..S }), Do::Start);
    }

    #[test]
    fn a_start_and_a_hang_are_told_apart() {
        let ours = Seen { ours: Ours::Runs, ..S };
        assert_eq!(decide(ours), Do::Be(Status::Starting));
        assert_eq!(decide(Seen { probe: Probe::NoFrames, waited: 2, ..ours }), Do::Be(Status::Starting));
        assert_eq!(decide(Seen { probe: Probe::NoFrames, waited: 10, ..ours }), Do::Be(Status::On));
        assert_eq!(decide(Seen { waited: 60, ..ours }), Do::Be(Status::Slow));
        assert_eq!(decide(Seen { probe: Probe::Good, waited: 90, ..ours }), Do::Be(Status::On));
        for probe in [Probe::Nobody, Probe::Silent, Probe::NoFrames] {
            assert_eq!(decide(Seen { probe, was_on: true, waited: 59, ..ours }), Do::Be(Status::Hung));
            assert_eq!(decide(Seen { probe, was_on: true, waited: 60, ..ours }), Do::Be(Status::Slow));
            // (then the window says so)
        }
        assert_eq!(decide(Seen { ours: Ours::Ended, was_on: true, ..S }), Do::Be(Status::Stopped));
        assert_eq!(decide(Seen { ours: Ours::Ended, ..S }), Do::Be(Status::Fell));
    }

    #[test]
    fn another_program_on_the_port_is_named() {
        assert_eq!(decide(Seen { probe: Probe::Strange, ..S }), Do::Be(Status::Blocked));
        assert_eq!(decide(Seen { probe: Probe::Silent, waited: 15, ..S }), Do::Be(Status::Blocked));
    }

    #[test]
    fn the_end_of_a_log() {
        let p = std::env::temp_dir().join(format!("lightshaders-log-{}.log", std::process::id()));
        std::fs::write(&p, (0..5000).map(|i| format!("line {i} å\r\n")).collect::<String>()).unwrap();
        let t = tail(&p, 3);
        assert_eq!(t, "line 4997 å\nline 4998 å\nline 4999 å");
        std::fs::remove_file(&p).unwrap();
        assert_eq!(tail(&p, 3), "");
    }
}
