//! The icon by the clock and its menu.

use crate::text::say;
use crate::watch::{self, Status, Wake};
use crate::{http, route, win, windows, App};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

const STEPS: [u8; 7] = [100, 80, 60, 40, 20, 10, 5];

/// A line of the menu: what it shows, and how that is set.
type Line<'a> = (String, Box<dyn Fn(&str) + 'a>);

pub struct Tray {
    icon: TrayIcon,
    status: MenuItem<Wry>,
    open: MenuItem<Wry>,
    windows: Submenu<Wry>,
    own: Vec<(&'static str, MenuItem<Wry>)>,
    bright: Submenu<Wry>,
    steps: Vec<(u8, CheckMenuItem<Wry>)>,
    off: MenuItem<Wry>,
    night: CheckMenuItem<Wry>,
    lit: MenuItem<Wry>,
    login: CheckMenuItem<Wry>,
    data: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    /// What the menu shows now, so that only what changed is set again (the menu may be open).
    shown: std::sync::Mutex<Vec<String>>,
}

pub fn build(app: &AppHandle) -> tauri::Result<Tray> {
    let item = |id: &str| MenuItem::with_id(app, id, "…", true, None::<&str>);
    let check = |id: &str, text: &str| CheckMenuItem::with_id(app, id, text, true, false, None::<&str>);
    let status = MenuItem::with_id(app, "status", "Lightshaders", false, None::<&str>)?;
    let own = route::OWN.iter().map(|(n, _)| Ok((*n, item(&format!("w:{n}"))?))).collect::<tauri::Result<Vec<_>>>()?;
    let steps = STEPS.iter().map(|n| Ok((*n, check(&format!("b:{n}"), &format!("{n} %"))?))).collect::<tauri::Result<Vec<_>>>()?;
    let windows = Submenu::with_id_and_items(app, "windows", "…", true, &own.iter().map(|(_, i)| i as &dyn IsMenuItem<Wry>).collect::<Vec<_>>())?;
    let bright = Submenu::with_id_and_items(app, "bright", "…", true, &steps.iter().map(|(_, i)| i as &dyn IsMenuItem<Wry>).collect::<Vec<_>>())?;
    let (open, off, lit, data, quit) = (item("open")?, item("off")?, item("lit")?, item("data")?, item("quit")?);
    let (night, login) = (check("night", "…")?, check("login", "…")?);
    let version = MenuItem::with_id(app, "version", format!("Lightshaders {}", env!("CARGO_PKG_VERSION")), false, None::<&str>)?;
    let line = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(app, &[&status, &line()?, &open, &windows, &line()?, &bright, &off, &night, &lit, &line()?, &login, &data, &version, &quit])?;
    let icon = TrayIconBuilder::with_id("lightshaders")
        .icon(image(false))
        .tooltip("Lightshaders")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| act(app, e.id().as_ref()))
        .on_tray_icon_event(|icon, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                windows::open_main(icon.app_handle());
            }
        })
        .build(app)?;
    Ok(Tray { icon, status, open, windows, own, bright, steps, off, night, lit, login, data, quit, shown: Default::default() })
}

fn image(on: bool) -> Image<'static> {
    if on {
        tauri::include_image!("icons/tray-on.png")
    } else {
        tauri::include_image!("icons/tray-off.png")
    }
}

/// Everything the menu says, from what is known now.
pub fn paint(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<App>();
        let now = state.now.lock().unwrap().clone();
        let guard = state.tray.lock().unwrap();
        let Some(t) = guard.as_ref() else { return };
        let brief = now.brief.clone().unwrap_or(Value::Null);
        let known = now.brief.is_some();
        let s = |k: &str, v: &[(&str, &str)]| say(now.sv, k, v);
        // (the site translates the office's own name too, as long as nobody has changed it)
        let name = match brief["project"]["name"].as_str() {
            Some("Our office") if brief["project"]["id"] == "office" => s("the_office", &[]),
            n => n.unwrap_or("Lightshaders").chars().take(60).collect::<String>(),
        };
        let status = match &now.status {
            Status::On if now.ours => s("s_ours", &[("name", &name)]),
            Status::On => s("s_other", &[("name", &name)]),
            Status::Starting => s("s_starting", &[]),
            Status::Hung => s("s_hung", &[]),
            Status::Blocked => s("s_blocked", &[]),
            Status::Stopped | Status::Slow | Status::Fell | Status::Missing(_) => s("s_stopped", &[]),
        };
        let level = brief["brightness"].as_f64().unwrap_or(0.0).round();
        let dark = brief["mode"] == "off";
        let night = &brief["night"];
        let lit = night["lit"] == json!(true);
        let time = |k: &str| night[k].as_str().unwrap_or("").to_string();
        let login = win::starts_at_login(&state.run_name());
        // (an & in a menu underlines the next letter)
        let mut want: Vec<Line> = vec![
            (
                status.replace('&', "&&"),
                Box::new(|x| {
                    let _ = t.status.set_text(x);
                }),
            ),
            (
                format!("Lightshaders\n{status}"),
                Box::new(|x| {
                    let _ = t.icon.set_tooltip(Some(x.chars().take(120).collect::<String>()));
                }),
            ),
            (
                s("m_open", &[]),
                Box::new(|x| {
                    let _ = t.open.set_text(x);
                }),
            ),
            (
                s("m_windows", &[]),
                Box::new(|x| {
                    let _ = t.windows.set_text(x);
                }),
            ),
            (
                s("m_bright", &[("n", &if known { level.to_string() } else { "–".into() })]),
                Box::new(|x| {
                    let _ = t.bright.set_text(x);
                }),
            ),
            (
                s(if dark { "m_on" } else { "m_off" }, &[]),
                Box::new(|x| {
                    let _ = t.off.set_text(x);
                }),
            ),
            (
                s("m_night", &[("from", &time("start")), ("to", &time("end"))]),
                Box::new(|x| {
                    let _ = t.night.set_text(x);
                }),
            ),
            (
                s(if lit { "m_dark" } else { "m_lit" }, &[]),
                Box::new(|x| {
                    let _ = t.lit.set_text(x);
                }),
            ),
            (
                s("m_login", &[]),
                Box::new(|x| {
                    let _ = t.login.set_text(x);
                }),
            ),
            (
                s("m_data", &[]),
                Box::new(|x| {
                    let _ = t.data.set_text(x);
                }),
            ),
            (
                s(if now.ours { "m_quit_stop" } else { "m_quit" }, &[]),
                Box::new(|x| {
                    let _ = t.quit.set_text(x);
                }),
            ),
            (
                format!("known {known} {}", now.ours),
                Box::new(|_| {
                    let _ = t.windows.set_enabled(known);
                    let _ = t.bright.set_enabled(known);
                    let _ = t.off.set_enabled(known);
                    let _ = t.night.set_enabled(known);
                    let _ = t.data.set_enabled(!known || now.ours);
                    let _ = t.icon.set_icon(Some(image(known)));
                }),
            ),
            (
                format!("night {}", night["on"] == json!(true)),
                Box::new(|_| {
                    let _ = t.night.set_checked(night["on"] == json!(true));
                }),
            ),
            (
                format!("lit {}", lit || night["active"] == json!(true)),
                Box::new(|_| {
                    let _ = t.lit.set_enabled(lit || night["active"] == json!(true));
                }),
            ),
            (
                format!("login {login}"),
                Box::new(|_| {
                    let _ = t.login.set_checked(login);
                }),
            ),
        ];
        for (n, i) in &t.own {
            want.push((
                s(&format!("w_{n}"), &[]),
                Box::new(move |x| {
                    let _ = i.set_text(x);
                }),
            ));
        }
        for (n, i) in &t.steps {
            let on = known && f64::from(*n) == level;
            want.push((
                format!("step {on}"),
                Box::new(move |_| {
                    let _ = i.set_checked(on);
                }),
            ));
        }
        let mut shown = t.shown.lock().unwrap();
        shown.resize(want.len(), String::new());
        for (i, (text, set)) in want.iter().enumerate() {
            if shown[i] != *text {
                set(text);
                shown[i] = text.clone();
            }
        }
    });
}

/// A choice in the menu.
pub fn act(app: &AppHandle, id: &str) {
    let state = app.state::<App>();
    let now = state.now.lock().unwrap().clone();
    // Windows ticks the item itself when it is chosen: paint() says what is true, so it must be set again
    if let Some(t) = state.tray.lock().unwrap().as_ref() {
        t.shown.lock().unwrap().iter_mut().for_each(|x| x.clear());
    }
    let brief = now.brief.unwrap_or(Value::Null);
    let night = &brief["night"];
    match id {
        "open" => windows::open_main(app),
        "quit" => windows::quit(app),
        "login" => {
            let name = state.run_name();
            win::start_at_login(&name, !win::starts_at_login(&name));
            paint(app);
        }
        "data" => {
            let handle = app.clone();
            std::thread::spawn(move || match handle.state::<App>().data() {
                Some(d) if d.is_dir() => win::open_folder(&d),
                d => win::inform(&match d.and_then(|d| watch::no_drive(&d)) {
                    Some(folder) => say(now.sv, "gone_text", &[("folder", &folder)]),
                    None => say(now.sv, "no_data", &[]),
                }),
            });
        }
        "off" if brief["mode"] == "off" => {
            let back = state.last_mode.lock().unwrap().clone().unwrap_or_else(|| "manual".into());
            send(app, "/api/mode", json!({"mode": back, "resume": true})); // (a show that was on goes on)
        }
        "off" => {
            let handle = app.clone();
            std::thread::spawn(move || {
                // (asked just now: it may have changed since the last look)
                let mode = watch::brief(handle.state::<App>().port).and_then(|b| b["mode"].as_str().map(String::from));
                if let Some(m) = mode.filter(|m| watch::lit(m)) {
                    *handle.state::<App>().last_mode.lock().unwrap() = Some(m);
                }
                send(&handle, "/api/mode", json!({"mode": "off"}));
            });
        }
        "night" => send(app, "/api/settings", json!({"night": {"on": night["on"] != json!(true)}})),
        "lit" => send(app, "/api/night/light", json!({"minutes": if night["lit"] == json!(true) { 0 } else { 60 }})),
        _ => {
            if let Some(n) = id.strip_prefix("b:").and_then(|n| n.parse::<u8>().ok()) {
                send(app, "/api/brightness", json!({"value": n.min(100)}));
            } else if let Some((n, page)) = id.strip_prefix("w:").and_then(|n| route::OWN.iter().find(|(a, _)| *a == n)) {
                windows::open_own(app, n, page);
            }
        }
    }
}

fn send(app: &AppHandle, path: &'static str, mut body: Value) {
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<App>();
        body["by"] = json!("Lightshaders");
        let done = http::request(state.port, "POST", path, Some(&body.to_string()), Duration::from_secs(8));
        let _ = state.wake.lock().unwrap().send(Wake::Look);
        let key = match done {
            Ok((200, _)) => return,
            Ok(_) => "refused",
            Err(_) => "failed",
        };
        let sv = state.now.lock().unwrap().sv;
        win::inform(&say(sv, key, &[]));
    });
}
