//! Lightshaders as an app: a window for the site, an icon by the clock, and a server that is started if none runs.
//! docs/desktop.md says how it works; docs/product/phase-16.md why.
#![windows_subsystem = "windows"]

mod files;
mod http;
mod place;
mod route;
mod setup;
mod text;
mod tray;
mod watch;
mod win;
mod windows;

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{Manager, RunEvent};

/// What is known about the server just now.
#[derive(Clone)]
pub struct Now {
    pub status: watch::Status,
    /// This app started it, and ends it when it quits.
    pub ours: bool,
    /// Something else is starting it: it is waited for.
    pub waits: Option<&'static str>,
    pub brief: Option<Value>,
    pub sv: bool,
    pub log: String,
    /// The data folder, when it is on a drive that isn't there.
    pub gone: Option<String>,
}

pub struct App {
    pub port: u16,
    /// The app's own folder: window.json and the browser's data. Never the rooms or the effects.
    pub dir: PathBuf,
    pub program: Mutex<Result<watch::Program, String>>,
    pub background: bool,
    /// Nothing was ever started from here: Python makes its compiled files, which takes longer.
    pub first: AtomicBool,
    pub now: Mutex<Now>,
    pub job: Mutex<Option<win::Job>>,
    pub wake: Mutex<mpsc::Sender<watch::Wake>>,
    pub tray: Mutex<Option<tray::Tray>>,
    pub pending: Mutex<Vec<files::Opened>>,
    pub last_mode: Mutex<Option<String>>,
    pub own_page: AtomicBool,
    pub may_own: AtomicBool,
    pub delivering: AtomicBool,
    pub asking: AtomicBool,
    /// The windows that are asking whether they may close.
    pub closing: Mutex<std::collections::HashSet<String>>,
    /// The page the big window showed when the server went away: it goes back there.
    pub back: Mutex<Option<tauri::Url>>,
    /// When the big window was sent to the site: not again while that is on its way.
    pub sent: Mutex<Option<std::time::Instant>>,
    /// The windows are being made again (the browser's process ended).
    pub remaking: AtomicBool,
    /// When pages last opened windows (windows::too_many).
    pub opened: Mutex<Vec<std::time::Instant>>,
    settings: Mutex<(Value, bool)>,
}

impl App {
    pub fn setting(&self, key: &str) -> Value {
        self.settings.lock().unwrap().0[key].clone()
    }

    pub fn set(&self, key: &str, v: Value) {
        let mut s = self.settings.lock().unwrap();
        if s.0[key] != v {
            s.0[key] = v;
            s.1 = true;
        }
    }

    pub fn remember(&self, window: &str, place: Value) {
        let mut s = self.settings.lock().unwrap();
        if !s.0["windows"].is_object() || s.0["windows"].as_object().is_some_and(|w| w.len() > 200) {
            s.0["windows"] = json!({});
        }
        if s.0["windows"][window] != place {
            s.0["windows"][window] = place;
            s.1 = true;
        }
    }

    /// Written whole beside the old one and then put in its place.
    pub fn save(&self) {
        let mut s = self.settings.lock().unwrap();
        if std::mem::take(&mut s.1) {
            let (new, file) = (self.dir.join("window.json.tmp"), self.dir.join("window.json"));
            if std::fs::write(&new, s.0.to_string()).and_then(|_| std::fs::rename(&new, &file)).is_err() {
                s.1 = true;
            }
        }
    }

    pub fn logs(&self) -> Option<PathBuf> {
        let p = self.program.lock().unwrap().clone();
        p.ok()?.logs()
    }

    pub fn data(&self) -> Option<PathBuf> {
        let p = self.program.lock().unwrap().clone();
        p.ok()?.data()
    }

    pub fn run_name(&self) -> String {
        if self.port == 8080 {
            "Lightshaders".into()
        } else {
            format!("Lightshaders-{}", self.port)
        }
    }
}

/// For tests: what would have been shown or opened.
#[cfg(feature = "hooks")]
pub fn hook(line: &str) {
    use std::io::Write;
    if let Some(p) = std::env::var_os("LIGHTSHADERS_HOOK_LOG") {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
            let _ = writeln!(f, "{}", line.replace('\n', " "));
        }
    }
}

fn opened(app: &tauri::AppHandle, args: &[String], cwd: &str) {
    if args.iter().any(|a| a == "--quit") {
        return windows::quit_now(app); // (the installer has asked already)
    }
    #[cfg(feature = "hooks")]
    if let Some(i) = args.iter().position(|a| a == "--menu") {
        if let Some(id) = args.get(i + 1) {
            return tray::act(app, id);
        }
    }
    let paths = files::named(args, std::path::Path::new(cwd));
    if paths.is_empty() && !args.iter().any(|a| a == "--background") {
        windows::open_main(app);
    }
    windows::open_files(app, paths);
}

fn main() {
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    if let (Some(what @ ("--setup-stop" | "--setup-remove")), Some(folder)) = (args.first().map(String::as_str), std::env::args_os().nth(2)) {
        let folder = std::path::Path::new(&folder);
        std::process::exit(if what == "--setup-stop" { setup::stop(folder) } else { setup::remove(folder) });
    }
    let port = std::env::var("LIGHTSHADERS_PORT").ok().and_then(|p| p.parse().ok()).filter(|p| *p > 0).unwrap_or(8080);
    let mut context = tauri::generate_context!();
    if port != 8080 {
        context.config_mut().identifier = format!("app.lightshaders.desktop.p{port}");
        // (one app for each port: sandboxes and tests)
    }
    if tauri::webview_version().is_err() {
        if win::ask(text::say(win::swedish(), "no_webview", &[]).as_str()) {
            win::browse(&"https://go.microsoft.com/fwlink/p/?LinkId=2124703".parse().expect("an address"));
        }
        return;
    }
    let started = args.clone();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| opened(app, args.get(1..).unwrap_or(&[]), &cwd)))
        .setup(move |app| {
            if started.iter().any(|a| a == "--quit") {
                std::process::exit(0); // (none was running: the one that was has been told by now)
            }
            let dir = match std::env::var_os("LIGHTSHADERS_APP_DATA").filter(|v| !v.is_empty()) {
                Some(d) => PathBuf::from(d),
                None => app.path().app_local_data_dir()?,
            };
            std::fs::create_dir_all(&dir)?;
            let settings = std::fs::read(dir.join("window.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).filter(Value::is_object);
            let first = settings.is_none();
            let settings: Value = settings.unwrap_or_else(|| json!({}));
            let sv = settings["lang"].as_str().map_or_else(win::swedish, |l| l == "sv");
            let (tx, rx) = mpsc::channel();
            app.manage(App {
                port,
                dir,
                program: Mutex::new(watch::Program::find()),
                background: started.iter().any(|a| a == "--background"),
                first: AtomicBool::new(first),
                now: Mutex::new(Now { status: watch::Status::Starting, ours: false, waits: None, brief: None, sv, log: String::new(), gone: None }),
                job: Mutex::new(None),
                wake: Mutex::new(tx),
                tray: Mutex::new(None),
                pending: Default::default(),
                last_mode: Default::default(),
                own_page: AtomicBool::new(false),
                may_own: AtomicBool::new(false),
                delivering: AtomicBool::new(false),
                asking: AtomicBool::new(false),
                closing: Default::default(),
                back: Default::default(),
                sent: Default::default(),
                remaking: AtomicBool::new(false),
                opened: Default::default(),
                settings: Mutex::new((settings, false)),
            });
            let handle = app.handle().clone();
            *app.state::<App>().tray.lock().unwrap() = Some(tray::build(&handle)?);
            let cwd = std::env::current_dir().unwrap_or_default();
            opened(&handle, &started, &cwd.to_string_lossy());
            let saver = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(2));
                saver.state::<App>().save();
            });
            std::thread::spawn(move || watch::run(handle, rx));
            Ok(())
        })
        .build(context)
        .expect("Lightshaders' window couldn't be started");
    app.run(|app, event| match event {
        // (no window is open: the icon is still there)
        RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
        RunEvent::Exit => {
            if let Some(state) = app.try_state::<App>() {
                state.save();
            }
        }
        _ => {}
    });
}
