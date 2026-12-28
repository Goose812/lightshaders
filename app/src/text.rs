//! What the app says, in English and Swedish. {x} is filled in by say().

pub const ALL: &[(&str, &str, &str)] = &[
    ("starting", "Starting Lightshaders…", "Startar Lightshaders…"),
    ("starting_text", "This usually takes a few seconds.", "Det brukar ta några sekunder."),
    ("first_text", "The first start takes a little longer.", "Första starten tar lite längre tid."),
    ("waiting_text", "Lightshaders is being started by something else on this computer. Waiting for it.", "Något annat på datorn startar Lightshaders. Väntar på det."),
    (
        "patient_text",
        "Something else on this computer ran the lights last time. Waiting up to two minutes for it to start them.",
        "Något annat på datorn körde lamporna förra gången. Väntar i högst två minuter på att det ska starta dem.",
    ),
    ("slow", "Lightshaders didn’t start", "Lightshaders startade inte"),
    (
        "slow_text",
        "It hasn’t answered for {n} seconds. It is still being tried, and opens here as soon as it answers.",
        "Det har inte svarat på {n} sekunder. Försöken fortsätter, och Lightshaders öppnas här så fort det svarar.",
    ),
    (
        "gone_text",
        "The folder with your rooms is {folder}, and that drive isn’t there. Connect it, and Lightshaders opens by itself.",
        "Mappen med dina rum är {folder}, och den enheten finns inte. Anslut den, så öppnas Lightshaders av sig självt.",
    ),
    ("fell_text", "It stopped while it was starting. The log may say why.", "Det stannade under starten. Loggen kan visa varför."),
    ("stopped", "Lightshaders isn’t running", "Lightshaders är inte igång"),
    ("stopped_text", "It was stopped, so nothing is sent to the lights from here.", "Det har stoppats, så inget skickas till lamporna härifrån."),
    ("blocked", "Another program is in the way", "Ett annat program är i vägen"),
    (
        "blocked_text",
        "Something else on this computer uses port {port}, which Lightshaders needs. Close that program and try again. If you don’t know which one it is, restart the computer.",
        "Något annat på datorn använder port {port}, som Lightshaders behöver. Stäng det programmet och försök igen. Om du inte vet vilket det är, starta om datorn.",
    ),
    ("missing", "Lightshaders’ files are missing", "Lightshaders filer saknas"),
    (
        "missing_text",
        "{what} wasn’t found. Install Lightshaders again; your rooms and effects are kept.",
        "{what} hittades inte. Installera Lightshaders igen. Dina rum och effekter finns kvar.",
    ),
    ("retry", "Try again", "Försök igen"),
    ("start_here", "Start it", "Starta det"),
    ("open_logs", "Open the logs", "Öppna loggarna"),
    ("log_end", "The last lines of the log", "Slutet av loggen"),
    ("m_open", "Open Lightshaders", "Öppna Lightshaders"),
    ("m_windows", "Open in a window of its own", "Öppna i eget fönster"),
    ("w_live", "Live", "Live"),
    ("w_timeline", "Timeline", "Tidslinje"),
    ("w_patch", "Patch", "Patch"),
    ("w_programmer", "Programmer", "Programmering"),
    ("m_bright", "Brightness: {n} %", "Ljusstyrka: {n} %"),
    ("m_off", "Turn the lights off", "Släck lamporna"),
    ("m_on", "Turn the lights on", "Tänd lamporna"),
    ("m_night", "Dark at night ({from}–{to})", "Mörkt på natten ({from}–{to})"),
    ("m_lit", "Light up for an hour", "Tänd en timme"),
    ("m_dark", "Go dark now", "Släck igen"),
    ("m_login", "Start with Windows", "Starta med Windows"),
    ("m_data", "Show the folder with my rooms", "Visa mappen med mina rum"),
    ("no_data", "There is no folder yet. It is made when Lightshaders is started for the first time.", "Det finns ingen mapp än. Den skapas när Lightshaders startas första gången."),
    (
        "no_webview",
        "Lightshaders needs Microsoft Edge WebView2 to show its window, and it isn’t on this computer. Download it from Microsoft now? Open the file you get, and then Lightshaders again.",
        "Lightshaders behöver Microsoft Edge WebView2 för att visa sitt fönster, och det finns inte på datorn. Hämta det från Microsoft nu? Öppna filen som hämtas, och sedan Lightshaders igen.",
    ),
    ("m_quit", "Quit", "Avsluta"),
    ("m_quit_stop", "Quit and stop the lights", "Avsluta och stoppa lamporna"),
    ("s_ours", "Runs the lights: {name}", "Kör lamporna: {name}"),
    ("s_other", "Shows {name} (started by something else)", "Visar {name} (startat av något annat)"),
    ("s_starting", "Starting…", "Startar…"),
    ("s_hung", "Not answering", "Svarar inte"),
    ("s_stopped", "Not running", "Inte igång"),
    ("s_blocked", "Another program is in the way", "Ett annat program är i vägen"),
    (
        "quit_ask",
        "Quit Lightshaders and stop the lights?\n\nThe lamps then show what they do on their own. To only close the window, press Cancel and use its cross.",
        "Avsluta Lightshaders och stoppa lamporna?\n\nLamporna visar då det de gör på egen hand. Tryck Avbryt och använd fönstrets kryss om du bara vill stänga fönstret.",
    ),
    ("quit_unsaved", "There are changes that aren’t saved. Quit anyway?", "Det finns ändringar som inte är sparade. Avsluta ändå?"),
    (
        "other_project",
        "This window shows another project, with changes that aren’t saved. Leave them and show the one you asked for?",
        "Fönstret visar ett annat projekt, med ändringar som inte är sparade. Överge dem och visa det du bad om?",
    ),
    ("close_unsaved", "There are changes in this window that aren’t saved. Close it anyway?", "Det finns ändringar i fönstret som inte är sparade. Stäng det ändå?"),
    (
        "still_here",
        "The lights stay as they are.\n\nLightshaders is still there, as an icon by the clock (perhaps under the arrow ^). Open it from there, or quit it with a right-click.",
        "Lamporna fortsätter som de är.\n\nLightshaders finns kvar som en ikon vid klockan (kanske under pilen ^). Öppna det därifrån, eller högerklicka för att avsluta.",
    ),
    (
        "still_here_other",
        "Lightshaders is still there, as an icon by the clock (perhaps under the arrow ^). Quitting it there doesn’t touch the lights: something else runs them.",
        "Lightshaders finns kvar som en ikon vid klockan (kanske under pilen ^). Om du avslutar det därifrån påverkas inte lamporna: något annat kör dem.",
    ),
    (
        "still_icon",
        "Lightshaders is still there, as an icon by the clock (perhaps under the arrow ^). It isn’t running the lights now.",
        "Lightshaders finns kvar som en ikon vid klockan (kanske under pilen ^). Det kör inte lamporna just nu.",
    ),
    (
        "stopped_unsaved",
        "Lightshaders isn’t running, but the window has changes that aren’t saved. Start it, so that they can be saved?",
        "Lightshaders är inte igång, men fönstret har ändringar som inte är sparade. Starta det, så att de kan sparas?",
    ),
    ("too_big", "{name} is too big: at most {n}.", "{name} är för stor: högst {n}."),
    ("unreadable", "{name} couldn’t be read.", "{name} gick inte att läsa."),
    ("failed", "That didn’t work: Lightshaders didn’t answer.", "Det gick inte: Lightshaders svarade inte."),
    ("refused", "Lightshaders didn’t do that.", "Lightshaders gjorde inte det."),
    ("the_office", "Our office", "Vårt kontor"),
];

pub fn say(sv: bool, key: &str, fill: &[(&str, &str)]) -> String {
    let row = ALL.iter().find(|(k, _, _)| *k == key);
    debug_assert!(row.is_some(), "no text {key}");
    let mut s = row.map_or(key, |(_, en, s)| if sv { s } else { en }).to_string();
    for (k, v) in fill {
        s = s.replace(&format!("{{{k}}}"), v);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn holes(s: &str) -> Vec<&str> {
        let mut v: Vec<_> = s.split('{').skip(1).map(|x| x.split('}').next().unwrap()).collect();
        v.sort();
        v
    }

    #[test]
    fn both_languages_have_everything() {
        let mut seen = std::collections::HashSet::new();
        for (k, en, sv) in ALL {
            assert!(seen.insert(k), "{k} twice");
            assert!(!en.is_empty() && !sv.is_empty() && holes(en) == holes(sv), "{k}");
        }
        assert_eq!(say(true, "m_bright", &[("n", "40")]), "Ljusstyrka: 40 %");
    }

    #[test]
    fn every_text_that_is_asked_for_exists() {
        let src = concat!(include_str!("main.rs"), include_str!("watch.rs"), include_str!("tray.rs"), include_str!("windows.rs"));
        let known = |k: &str| ALL.iter().any(|(a, _, _)| *a == k);
        // say(sv, "key"  and the short forms t("key") and s("key"
        let long = src.split("say(").skip(1).filter_map(|p| p.split_once(',')).map(|(_, rest)| rest.trim_start());
        let mut n = 0;
        for rest in long.chain(src.split(" t(").skip(1)).chain(src.split("(t(").skip(1)).chain(src.split("(s(").skip(1)).chain(src.split(" s(").skip(1)) {
            if let Some(k) = rest.strip_prefix('"').and_then(|r| r.split('"').next()) {
                assert!(known(k), "no text {k}");
                n += 1;
            }
        }
        assert!(n > 30, "{n}");
        for (k, _, _) in ALL {
            assert!(src.contains(&format!("\"{k}\"")) || k.starts_with("w_"), "nothing says {k}");
        }
    }
}
