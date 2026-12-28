//! The windows: the big one, and those a page or the menu opens. They show the site, as a browser does.

use crate::files;
use crate::place::{self, Place, Screen};
use crate::route::{self, Go};
use crate::text::say;
use crate::watch::{self, Status, Wake};
use crate::{win, App};
use serde_json::Value;
use std::sync::atomic::Ordering::SeqCst;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::webview::{Color, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Theme, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};

const MAIN: &str = "main";
/// Asks a page what a browser asks it before it is closed: is there something that isn't saved?
const UNSAVED: &str = "(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()";

fn site(port: u16) -> Url {
    format!("http://127.0.0.1:{port}/").parse().expect("an address")
}

/// What every window has in common. The page gets nothing to call: no commands exist, and no page is allowed any of Tauri's own.
fn dress<'a>(b: WebviewWindowBuilder<'a, Wry, AppHandle>, app: &AppHandle, label: &str) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let b = b.theme(theme(&app.state::<App>()));
    let (nav, new) = (app.clone(), app.clone());
    let main = label == MAIN;
    b.visible(false)
        .min_inner_size(360.0, 300.0)
        .disable_drag_drop_handler() // (the page takes dropped files itself)
        .zoom_hotkeys_enabled(true)
        .devtools(cfg!(feature = "hooks"))
        .initialization_script(format!("Object.defineProperty(window, 'LightshadersApp', {{ value: '{}' }});", env!("CARGO_PKG_VERSION")))
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(&title);
        })
        .on_navigation(move |url| {
            let state = nav.state::<App>();
            match route::decide(url, state.port) {
                Go::Inside => true,
                Go::Outside => {
                    if !too_many(&state) {
                        outside(url);
                    }
                    false
                }
                Go::Own(path) => main && own_page(&nav, &path),
                Go::Nowhere => false,
            }
        })
        .on_new_window(move |url, features| {
            let state = new.state::<App>();
            match route::decide(&url, state.port) {
                Go::Inside if url.scheme() == "http" => {
                    let label = route::label(&url);
                    if let Some(w) = new.get_webview_window(&label) {
                        bring(w, url);
                        return NewWindowResponse::Deny;
                    }
                    if too_many(&state) {
                        return NewWindowResponse::Deny;
                    }
                    let blank = WebviewUrl::External("about:blank".parse().expect("an address"));
                    match dress(WebviewWindowBuilder::new(&new, &label, blank), &new, &label).window_features(features).build() {
                        Ok(window) => {
                            settle(&window, (1100.0, 760.0));
                            NewWindowResponse::Create { window }
                        }
                        Err(_) => NewWindowResponse::Deny,
                    }
                }
                Go::Outside => {
                    if !too_many(&state) {
                        outside(&url);
                    }
                    NewWindowResponse::Deny
                }
                _ => NewWindowResponse::Deny,
            }
        })
        .on_page_load(|w, p| {
            if w.label() == MAIN {
                let app = w.app_handle();
                let state = app.state::<App>();
                let own = matches!(route::decide(p.url(), state.port), Go::Own(_));
                // (left at the first sign of another page: its links are not the app's)
                if p.event() != PageLoadEvent::Finished {
                    return state.own_page.store(state.own_page.load(SeqCst) && own, SeqCst);
                }
                state.own_page.store(own, SeqCst);
                *state.sent.lock().unwrap() = None;
                if own {
                    show_own(app);
                    let _ = state.wake.lock().unwrap().send(Wake::Look); // (a server that is there already is shown at once)
                } else {
                    *state.back.lock().unwrap() = None;
                    deliver(app)
                }
            }
        })
}

/// A page may open windows, but not by the dozen: four in five seconds, as nobody clicks faster.
fn too_many(state: &App) -> bool {
    let mut at = state.opened.lock().unwrap();
    at.retain(|t| t.elapsed() < Duration::from_secs(5));
    at.push(Instant::now());
    at.len() > 4
}

/// A window that is open already, asked for again: to the front, and back to the page it was asked for. If that is another
/// project's and something in the window isn't saved, the user decides.
fn bring(w: WebviewWindow, url: Url) {
    front(&w);
    let app = w.app_handle().clone();
    if !app.state::<App>().closing.lock().unwrap().insert(w.label().to_string()) {
        return; // (it is asking already)
    }
    std::thread::spawn(move || {
        let state = app.state::<App>();
        let label = w.label().to_string();
        let said = |u: &Url| u.query_pairs().find(|(k, _)| k == "project").map(|(_, v)| v.into_owned());
        if let Ok(now) = w.url() {
            // (the project may have been changed in the window: the page knows, its address doesn't)
            let page = answer(&w, "window.Projects && Projects.openId ? Projects.openId() : null", 1500);
            let shown = page.and_then(|a| serde_json::from_str::<Option<String>>(&a).ok().flatten()).or_else(|| said(&now));
            let (at, to) = (now.fragment().unwrap_or(""), url.fragment().unwrap_or(""));
            if said(&url).is_none_or(|p| Some(p) == shown) {
                if !to.is_empty() && at != to && !at.starts_with(&format!("{to}/")) {
                    let _ = w.eval(format!("location.hash = {};", Value::from(to)));
                    // (nothing is loaded anew, so nothing is lost)
                }
            } else if !unsaved(&w) {
                let again = if now.query() == url.query() { "location.reload();" } else { "" }; // (only the part after # differs)
                let _ = w.eval(format!("location.href = {};{again}", Value::from(url.as_str())));
            } else {
                let sv = state.now.lock().unwrap().sv;
                if win::ask(&say(sv, "other_project", &[])) {
                    let _ = w.destroy();
                    std::thread::sleep(Duration::from_millis(300));
                    open_at(&app, &label, url);
                }
            }
        }
        state.closing.lock().unwrap().remove(&label);
    });
}

/// What Tauri doesn't pass on from WebView2: a page that closes itself, and the end of the browser's own process, after which
/// every window is black for good. Then they are made again.
fn listen(w: &WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED};
    use webview2_com::{ProcessFailedEventHandler, WindowCloseRequestedEventHandler};
    let (closes, failed) = (w.clone(), w.app_handle().clone());
    let main = w.label() == MAIN;
    let _ = w.with_webview(move |page| unsafe {
        let Ok(core) = page.controller().CoreWebView2() else { return };
        let mut token = 0;
        if !main {
            let bye = WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                let _ = closes.destroy();
                Ok(())
            }));
            let _ = core.add_WindowCloseRequested(&bye, &mut token);
        }
        let dead = ProcessFailedEventHandler::create(Box::new(move |_, e| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(e) = e {
                e.ProcessFailedKind(&mut kind)?;
            }
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                again(failed.clone());
            }
            Ok(())
        }));
        let _ = core.add_ProcessFailed(&dead, &mut token);
    });
}

fn again(app: AppHandle) {
    if app.state::<App>().remaking.swap(true, SeqCst) {
        return; // (every window says so)
    }
    std::thread::spawn(move || {
        let state = app.state::<App>();
        let seen = app.get_webview_window(MAIN).is_some_and(|w| w.is_visible().unwrap_or(true));
        state.own_page.store(false, SeqCst);
        *state.sent.lock().unwrap() = None;
        let mut own = Vec::new();
        for (label, w) in app.webview_windows() {
            if label != MAIN {
                own.extend(w.url().ok().filter(|u| u.scheme() == "http").map(|u| (label, u)));
            }
            let _ = w.destroy();
        }
        std::thread::sleep(Duration::from_millis(1500)); // (until the old browser has let go of its folder)
        state.remaking.store(false, SeqCst);
        if seen {
            open_main(&app);
        }
        for (label, url) in own {
            open_at(&app, &label, url);
        }
    });
}

fn outside(url: &Url) {
    #[cfg(feature = "hooks")]
    if std::env::var("LIGHTSHADERS_ANSWER").is_ok() {
        return crate::hook(&format!("browse {url}"));
    }
    win::browse(url);
}

/// The app's own page: only the app goes there, and only from it do its buttons count.
fn own_page(app: &AppHandle, path: &str) -> bool {
    let state = app.state::<App>();
    match path {
        "" | "index.html" => state.may_own.swap(false, SeqCst),
        "go/retry" if state.own_page.load(SeqCst) => {
            let _ = state.wake.lock().unwrap().send(Wake::Start);
            false
        }
        "go/logs" if state.own_page.load(SeqCst) => {
            let app = app.clone();
            std::thread::spawn(move || {
                if let Some(d) = app.state::<App>().logs() {
                    win::open_folder(&d);
                }
            });
            false
        }
        _ => false,
    }
}

fn show_own(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.eval(format!("window.show && window.show({});", watch::page(&app.state::<App>())));
    }
}

/// Puts a new window where it was last time, keeps an eye on where it goes, and shows it.
fn settle(w: &WebviewWindow, usual: (f64, f64)) {
    let app = w.app_handle().clone();
    let state = app.state::<App>();
    let was = Place::read(&state.setting("windows")[w.label()]);
    let screen = |m: &tauri::Monitor| {
        let a = m.work_area();
        Screen { x: a.position.x, y: a.position.y, w: a.size.width as i32, h: a.size.height as i32, scale: m.scale_factor() }
    };
    let screens: Vec<Screen> = w.available_monitors().unwrap_or_default().iter().map(screen).collect();
    let first = w.primary_monitor().ok().flatten().as_ref().map(screen).or(screens.first().copied());
    if let Some(first) = first {
        let r = place::fit(was, usual, &screens, first);
        // (first there, then the size: on the way to a screen with another scale Windows changes the size by itself)
        let _ = w.set_position(PhysicalPosition::new(r.x, r.y));
        let _ = w.set_size(PhysicalSize::new(r.w, r.h));
    }
    if was.is_some_and(|p| p.max) {
        let _ = w.maximize();
    }
    let _ = w.set_theme(theme(&state));
    if w.theme().ok() == Some(Theme::Dark) {
        let _ = w.set_background_color(Some(Color(11, 11, 12, 255)));
    }
    listen(w);
    let me = w.clone();
    w.on_window_event(move |e| match e {
        WindowEvent::Moved(_) => remember(&me),
        WindowEvent::Resized(_) => {
            draw(&me, !me.is_minimized().unwrap_or(false));
            remember(&me);
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            close(&me);
        }
        _ => {}
    });
    front(w);
    remember(w); // (the first time too: a window that is maximised at once has a place to go back to)
}

/// The theme chosen in the site; None: as Windows.
fn theme(state: &App) -> Option<Theme> {
    match state.setting("theme").as_str() {
        Some("dark") => Some(Theme::Dark),
        Some("light") => Some(Theme::Light),
        _ => None,
    }
}

fn remember(w: &WebviewWindow) {
    let Ok(hwnd) = w.hwnd() else { return };
    let (max, min) = win::big_or_small(hwnd.0);
    if min || w.is_fullscreen().unwrap_or(true) || !w.is_visible().unwrap_or(false) {
        return;
    }
    let state = w.app_handle().state::<App>();
    let mut p = match (Place::read(&state.setting("windows")[w.label()]), max) {
        (Some(p), true) => p, // (where it goes when it isn't maximized any more stays)
        _ => {
            let (Ok(at), Ok(size), Ok(scale)) = (w.outer_position(), w.inner_size(), w.scale_factor()) else { return };
            Place { x: at.x, y: at.y, w: size.width as f64 / scale, h: size.height as f64 / scale, max }
        }
    };
    p.max = max;
    state.remember(w.label(), p.write());
}

/// A page nobody can see is told so (document.hidden) and stops drawing: Windows doesn't say it by itself.
fn draw(w: &WebviewWindow, on: bool) {
    let page: &tauri::Webview = w.as_ref();
    let _ = if on { page.show() } else { page.hide() };
}

pub fn front(w: &WebviewWindow) {
    draw(w, true);
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
}

/// The cross. The big window only goes away from the screen: what is being edited in it stays, and it is back at once.
fn close(w: &WebviewWindow) {
    let app = w.app_handle().clone();
    let state = app.state::<App>();
    if w.label() == MAIN {
        let _ = w.hide();
        draw(w, false);
        let now = state.now.lock().unwrap().clone();
        let runs = matches!(now.status, Status::On | Status::Hung);
        if state.setting("told") != Value::Bool(true) {
            if runs {
                state.set("told", Value::Bool(true)); // (said once; that nothing runs the lights is another thing)
            }
            let key = match (runs, now.ours) {
                (false, _) => "still_icon",
                (true, true) => "still_here",
                (true, false) => "still_here_other",
            };
            std::thread::spawn(move || win::inform(&say(now.sv, key, &[])));
        }
        return;
    }
    if !state.closing.lock().unwrap().insert(w.label().to_string()) {
        return; // (it is asking already)
    }
    let w = w.clone();
    std::thread::spawn(move || {
        let state = w.app_handle().state::<App>();
        let sv = state.now.lock().unwrap().sv;
        if !unsaved(&w) || win::ask(&say(sv, "close_unsaved", &[])) {
            let _ = w.destroy();
        }
        state.closing.lock().unwrap().remove(w.label());
    });
}

fn answer(w: &WebviewWindow, js: &str, ms: u64) -> Option<String> {
    let (tx, rx) = mpsc::channel();
    w.eval_with_callback(js, move |a| {
        let _ = tx.send(a);
    })
    .ok()?;
    rx.recv_timeout(Duration::from_millis(ms)).ok()
}

/// Whether something in the window isn't saved. A page that doesn't answer may have something: better one question too many. A window
/// that is put away gets the page back meanwhile, because Windows gives a hidden one next to no time on a busy computer. Never on the main thread.
fn unsaved(w: &WebviewWindow) -> bool {
    perhaps(w, UNSAVED)
}

fn perhaps(w: &WebviewWindow, js: &str) -> bool {
    let away = !w.is_visible().unwrap_or(true) || w.is_minimized().unwrap_or(false);
    if away {
        draw(w, true);
    }
    let said = answer(w, js, 5000);
    if away && (!w.is_visible().unwrap_or(false) || w.is_minimized().unwrap_or(false)) {
        draw(w, false);
    }
    said.as_deref() != Some("false")
}

pub fn open_main(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let app = &handle;
        let state = app.state::<App>();
        let status = state.now.lock().unwrap().status.clone();
        if let Some(w) = app.get_webview_window(MAIN) {
            front(&w);
            if gone(&status) && !state.own_page.load(SeqCst) {
                to_own(app.clone(), w, true);
            }
            return;
        }
        let on = status == Status::On;
        let url = if on { WebviewUrl::External(back(&state)) } else { WebviewUrl::App("index.html".into()) };
        state.may_own.store(!on, SeqCst);
        let b = WebviewWindowBuilder::new(app, MAIN, url).title("Lightshaders").data_directory(state.dir.join("browser"));
        if let Ok(w) = dress(b, app, MAIN).build() {
            settle(&w, (1360.0, 860.0));
        }
    });
}

/// Nothing runs the lights, and nothing is on its way.
fn gone(s: &Status) -> bool {
    !matches!(s, Status::On | Status::Hung | Status::Starting)
}

/// The site, at the page the window showed when the server went away.
fn back(state: &App) -> Url {
    state.back.lock().unwrap().clone().unwrap_or_else(|| site(state.port))
}

/// Nothing runs: the app's own page, which can start it. Not if something in the window isn't saved: then `ask`, when the user
/// opened the window, whether to start it.
fn to_own(app: AppHandle, w: WebviewWindow, ask: bool) {
    std::thread::spawn(move || {
        let state = app.state::<App>();
        // (also something that is only being made or typed: this isn't the user leaving the page)
        if perhaps(&w, &format!("!!(window.AppWindow && AppWindow.busy && AppWindow.busy()) || {UNSAVED}")) {
            if ask && !state.asking.swap(true, SeqCst) {
                let sv = state.now.lock().unwrap().sv;
                if win::ask(&say(sv, "stopped_unsaved", &[])) {
                    let _ = state.wake.lock().unwrap().send(Wake::Start);
                }
                state.asking.store(false, SeqCst);
            }
            return;
        }
        if let Some(u) = w.url().ok().filter(|u| u.scheme() == "http" && route::decide(u, state.port) == Go::Inside) {
            *state.back.lock().unwrap() = Some(u);
        }
        state.may_own.store(true, SeqCst);
        if let Ok(u) = "http://tauri.localhost/index.html".parse() {
            let _ = w.navigate(u);
        }
    });
}

pub fn open_own(app: &AppHandle, name: &str, page: &str) {
    if let Ok(url) = route::own_url(app.state::<App>().port, page).parse() {
        open_at(app, name, url);
    }
}

fn open_at(app: &AppHandle, label: &str, url: Url) {
    let (handle, label) = (app.clone(), label.to_string());
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window(&label) {
            return bring(w, url);
        }
        let b = WebviewWindowBuilder::new(&handle, &label, WebviewUrl::External(url)).title("Lightshaders").data_directory(handle.state::<App>().dir.join("browser"));
        if let Ok(w) = dress(b, &handle, &label).build() {
            settle(&w, (1100.0, 760.0));
        }
    });
}

/// After each look at the server: the big window says what is going on, and gives way to the site when it is there.
pub fn follow(app: &AppHandle, changed: bool) {
    let state = app.state::<App>();
    let status = state.now.lock().unwrap().status.clone();
    let on = status == Status::On;
    let own = state.own_page.load(SeqCst);
    if let Some(main) = app.get_webview_window(MAIN) {
        if own && on {
            // (a page that takes long is left to come: asking again would begin again)
            let on_its_way = state.sent.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_secs(30));
            if !on_its_way {
                *state.sent.lock().unwrap() = Some(Instant::now());
                let _ = main.navigate(back(&state));
            }
        } else if own && changed {
            show_own(app);
        } else if !own && changed && gone(&status) {
            to_own(app.clone(), main, false);
        } else if on && !state.pending.lock().unwrap().is_empty() {
            deliver(app);
        }
    }
    if on {
        follow_site(app, own);
        others(app, changed);
    }
}

/// The language and theme chosen in the site are the app's too. Any window can tell: they follow each other.
fn follow_site(app: &AppHandle, own: bool) {
    let Some((_, w)) = app.webview_windows().into_iter().find(|(l, _)| l != MAIN || !own) else { return };
    let handle = app.clone();
    let _ = w.eval_with_callback("window.AppWindow ? [document.documentElement.lang, window.theme ? window.theme.choice() : ''] : null", move |a| {
        let state = handle.state::<App>();
        let Ok(Value::Array(v)) = serde_json::from_str(&a) else { return };
        if let Some(l @ ("sv" | "en")) = v.first().and_then(Value::as_str) {
            let sv = l == "sv";
            if std::mem::replace(&mut state.now.lock().unwrap().sv, sv) != sv {
                state.set("lang", Value::from(l));
                crate::tray::paint(&handle);
            }
        }
        if let Some(t @ ("system" | "dark" | "light")) = v.get(1).and_then(Value::as_str) {
            if state.setting("theme") != t {
                state.set("theme", Value::from(t));
                for w in handle.webview_windows().values() {
                    let _ = w.set_theme(theme(&state));
                }
            }
        }
    });
}

/// The server is back: a window that shows the browser's "can't be reached" is loaded again. The site finds it again by itself.
fn others(app: &AppHandle, back: bool) {
    if !back {
        return;
    }
    for (_, w) in app.webview_windows() {
        let again = w.clone();
        let _ = w.eval_with_callback("location.protocol === 'chrome-error:'", move |a| {
            if a == "true" {
                let w = again.clone();
                std::thread::spawn(move || w.url().map(|u| w.navigate(u)));
            }
        });
    }
}

/// Files that were double-clicked. Read at once, given to the page as soon as it is there.
pub fn open_files(app: &AppHandle, paths: Vec<std::path::PathBuf>) {
    if paths.is_empty() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<App>();
        open_main(&app); // (first: a file on a network drive that is away takes long to be missing)
        for p in paths {
            match files::read(&p) {
                Ok(f) => state.pending.lock().unwrap().push(f),
                Err(bad) => {
                    let sv = state.now.lock().unwrap().sv;
                    let text = match bad {
                        files::Bad::TooBig(name, most) => {
                            let n = if most >= 1 << 20 { format!("{} MB", most >> 20) } else { format!("{} kB", most >> 10) };
                            say(sv, "too_big", &[("name", &name), ("n", &n)])
                        }
                        files::Bad::Unreadable(name) => say(sv, "unreadable", &[("name", &name)]),
                    };
                    win::inform(&text);
                }
            }
        }
        state.pending.lock().unwrap().truncate(files::MOST_FILES);
        deliver(&app);
    });
}

/// Gives the page the files, once the site is there. They are kept until it has said that it got them.
fn deliver(app: &AppHandle) {
    let state = app.state::<App>();
    if state.own_page.load(SeqCst) || state.now.lock().unwrap().status != Status::On || state.delivering.swap(true, SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<App>();
        // (looked at again just now: a page whose server has stopped would take the files with it when it goes)
        let there = !state.pending.lock().unwrap().is_empty() && watch::look(state.port) == watch::Probe::Good;
        let list = if there { std::mem::take(&mut *state.pending.lock().unwrap()) } else { vec![] };
        if !list.is_empty() {
            let got = app.get_webview_window(MAIN).and_then(|w| answer(&w, &files::script(&list, state.port), 10_000));
            if got.as_deref() != Some("true") {
                let mut now = state.pending.lock().unwrap();
                let later = std::mem::replace(&mut *now, list);
                now.extend(later);
            }
        }
        state.delivering.store(false, SeqCst);
    });
}

/// Without a question: the installer is about to replace the files.
pub fn quit_now(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<App>();
        state.save();
        if let Some(j) = state.job.lock().unwrap().take() {
            j.end();
        }
        app.exit(0);
    });
}

pub fn quit(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<App>();
        if state.asking.swap(true, SeqCst) {
            return; // (the question is on the screen already)
        }
        let now = state.now.lock().unwrap().clone();
        let edits = app.webview_windows().values().any(unsaved);
        let mut text = Vec::new();
        if edits {
            text.push(say(now.sv, "quit_unsaved", &[]));
        }
        if now.ours {
            text.push(say(now.sv, "quit_ask", &[]));
        }
        if text.is_empty() || win::ask(&text.join("\n\n")) {
            state.save();
            if let Some(j) = state.job.lock().unwrap().take() {
                j.end();
            }
            app.exit(0);
        }
        state.asking.store(false, SeqCst);
    });
}
