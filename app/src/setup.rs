//! What the installer asks of the app (installer/lightshaders.nsi): `Lightshaders.exe --setup-stop <folder>` ends everything that runs
//! from an installed copy, so that its files can be replaced or removed. The installer runs it from a folder of its own, so it also
//! works when the installed app is damaged. Nothing outside the folder is ever touched, whatever it is called.
//! `--setup-remove <folder>` removes one of its own folders.

use crate::win;
use std::path::Path;
use std::time::{Duration, Instant};

/// The answers: what ran, so that the installer can start it again.
pub const NOTHING: i32 = 0;
pub const STILL_THERE: i32 = 1;
pub const RAN_WITH_A_WINDOW: i32 = 10;
pub const RAN_BY_THE_CLOCK: i32 = 11;

pub fn stop(folder: &Path) -> i32 {
    let Ok(folder) = std::fs::canonicalize(folder) else { return NOTHING };
    // (never a whole drive, and never the user's folder: that would be a mistake in the installer)
    if folder.components().count() < 5 {
        return STILL_THERE;
    }
    let running = win::running_from(&folder);
    if running.is_empty() {
        return NOTHING;
    }
    let window = win::shows_a_window(&running);
    // asked first, so that it saves where its windows were and takes its icon away
    let app = folder.join("Lightshaders.exe");
    if running.iter().any(|(_, p)| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("Lightshaders.exe"))) {
        let mut quit = std::process::Command::new(&app);
        quit.arg("--quit");
        if !cfg!(feature = "hooks") {
            quit.env_remove("LIGHTSHADERS_PORT"); // (the tests' own must never reach a Lightshaders that is installed here)
        }
        let _ = quit.spawn();
        wait(&folder, 6);
    }
    for _ in 0..3 {
        let left = win::running_from(&folder);
        if left.is_empty() {
            break;
        }
        left.iter().for_each(|(id, _)| win::end(*id, &folder));
        wait(&folder, 3);
    }
    match win::running_from(&folder).is_empty() {
        false => STILL_THERE,
        true if window => RAN_WITH_A_WINDOW,
        true => RAN_BY_THE_CLOCK,
    }
}

/// The folders the installer may ask to have removed, and what has to be in them: a wrong word in the installer's script must not cost
/// anybody their files. (A "program" isn't looked into, since a damaged installation must be removable: the installer only names its own.)
const MINE: [(&str, &str); 8] =
    [(".old", ""), (".new", ""), (".gone", ""), ("program", ""), ("python", ""), ("licences", ""), ("Lightshaders", "lightshaders.json"), ("app.lightshaders.desktop", "")];

/// `--setup-remove <folder>`: the folder and what is in it. A link to another folder is removed itself, never what it leads to
/// (NSIS's own RMDir /r empties that one). Tried until nothing more has gone for five seconds: the browser and virus scanners let go of
/// files a moment late, and a slow disk may need longer than that for all of it.
pub fn remove(folder: &Path) -> i32 {
    let Ok(what) = std::fs::symlink_metadata(folder) else { return NOTHING };
    let name = folder.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let Some((_, inside)) = MINE.iter().find(|(n, _)| *n == name) else { return STILL_THERE };
    if !what.is_dir() && !what.is_symlink()
        || !folder.is_absolute()
        || folder.components().count() < 5
        || folder.components().any(|c| c == std::path::Component::ParentDir)
        || !(inside.is_empty() || folder.join(inside).is_file())
    {
        return STILL_THERE;
    }
    let (mut end, mut left) = (Instant::now(), usize::MAX);
    loop {
        let files = if what.is_symlink() { 0 } else { writable(folder) };
        // (a link is one thing to remove; remove_dir_all doesn't go through those it finds either)
        let done = if what.is_symlink() { std::fs::remove_dir(folder) } else { std::fs::remove_dir_all(folder) };
        if done.is_ok() || std::fs::symlink_metadata(folder).is_err() {
            return NOTHING;
        }
        if files < left {
            (end, left) = (Instant::now() + Duration::from_secs(5), files);
        } else if Instant::now() > end {
            return STILL_THERE;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Files that are marked as read-only can't be removed. -> how many things there are in the folder
fn writable(folder: &Path) -> usize {
    let mut n = 0;
    for f in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        n += 1;
        let Ok(m) = f.metadata() else { continue }; // (of the link itself)
        if m.is_symlink() {
            continue;
        }
        if m.is_dir() {
            n += writable(&f.path());
        } else if m.permissions().readonly() {
            let mut p = m.permissions();
            #[allow(clippy::permissions_set_readonly_false)] // (Windows: only the one mark)
            p.set_readonly(false);
            let _ = std::fs::set_permissions(f.path(), p);
        }
    }
    n
}

fn wait(folder: &Path, seconds: u64) {
    let end = Instant::now() + Duration::from_secs(seconds);
    while !win::running_from(folder).is_empty() && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    /// A folder with a program of its own that runs for a while.
    fn running(name: &str) -> (std::path::PathBuf, std::process::Child) {
        let dir = std::env::temp_dir().join(format!("lightshaders-setup-{}-{name}", std::process::id())).join("deep").join("er");
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("ping.exe");
        std::fs::copy(Path::new(&std::env::var("SystemRoot").unwrap()).join("System32").join("ping.exe"), &exe).unwrap();
        let p = Command::new(&exe).args(["-n", "60", "127.0.0.1"]).stdout(std::process::Stdio::null()).creation_flags(0x0800_0000).spawn().unwrap();
        (dir, p)
    }

    #[test]
    fn only_what_runs_from_the_folder_is_ended() {
        let (here, mut a) = running("a");
        let (there, mut b) = running("ab"); // (its name begins with the other's)
        assert_eq!(stop(&here), RAN_BY_THE_CLOCK);
        assert!(a.try_wait().unwrap().is_some() && b.try_wait().unwrap().is_none());
        assert_eq!(stop(&here), NOTHING);
        assert_eq!(stop(&there), RAN_BY_THE_CLOCK);
        assert!(b.wait().is_ok() && a.wait().is_ok());
        for d in [here, there] {
            let _ = std::fs::remove_dir_all(d.parent().unwrap().parent().unwrap());
        }
    }

    #[test]
    fn a_link_is_removed_and_never_what_it_leads_to() {
        let top = std::env::temp_dir().join(format!("lightshaders-remove-{}", std::process::id()));
        let (mine, theirs) = (top.join("a").join("Lightshaders"), top.join("theirs"));
        for d in [mine.join("deep").join("er"), theirs.clone()] {
            std::fs::create_dir_all(d).unwrap();
        }
        let link = |from: &Path| assert!(Command::new("cmd").args(["/c", "mklink", "/J"]).args([from, &theirs]).stdout(std::process::Stdio::null()).status().unwrap().success());
        let film = theirs.join("film.mp4");
        std::fs::write(&film, "x").unwrap();
        link(&mine.join("media"));
        link(&mine.join("deep").join("er").join("media"));
        assert_eq!(remove(&mine), STILL_THERE); // (nothing says that it is ours)
        std::fs::write(mine.join("lightshaders.json"), "{}").unwrap();
        let mut p = std::fs::metadata(mine.join("lightshaders.json")).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(mine.join("lightshaders.json"), p).unwrap();
        assert_eq!(remove(&mine), NOTHING);
        assert!(!mine.exists() && film.is_file());
        // the folder is a link itself: not even a mark on a file behind it is changed
        std::fs::write(theirs.join("lightshaders.json"), "{}").unwrap();
        let mut p = std::fs::metadata(&film).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(&film, p).unwrap();
        link(&mine);
        assert_eq!(remove(&mine), NOTHING);
        assert!(std::fs::symlink_metadata(&mine).is_err() && std::fs::metadata(&film).unwrap().permissions().readonly());
        std::fs::create_dir_all(top.join("a").join("program")).unwrap();
        assert_eq!(remove(&top.join("theirs").join("..").join("a").join("program")), STILL_THERE);
        writable(&theirs);
        assert_eq!((remove(&theirs), remove(&mine)), (STILL_THERE, NOTHING));
        std::fs::remove_dir_all(top).unwrap();
    }

    #[test]
    fn a_folder_that_is_too_much_is_refused() {
        assert_eq!(stop(Path::new("C:\\")), STILL_THERE);
        assert_eq!(stop(&std::env::temp_dir().join("lightshaders-not-there")), NOTHING);
    }
}
