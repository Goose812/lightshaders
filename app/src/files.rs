//! Files that were double-clicked: read here, and handed to the page's own import. Nothing goes the other way.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};

pub const MOST_FILES: usize = 5; // (as the page: web/appwindow.js)

pub struct Opened {
    /// One for each file that was opened, so that a page that was slow to say it has it doesn't take it twice.
    pub id: u64,
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, PartialEq)]
pub enum Bad {
    TooBig(String, u64),
    Unreadable(String),
}

/// The size the page's own import allows (projects.MAX_IMPORT, ledshader.MAX_BYTES), or None for another kind of file.
fn limit(path: &Path) -> Option<u64> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "roomlights" => Some(5 * 1024 * 1024),
        "ledshader" => Some(256 * 1024),
        _ => None,
    }
}

/// The files among a command line's arguments (without the program itself). Relative ones are taken from `cwd`.
pub fn named(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter().filter(|a| !a.starts_with("--")).map(|a| cwd.join(a)).filter(|p| limit(p).is_some()).take(MOST_FILES).collect()
}

pub fn read(path: &Path) -> Result<Opened, Bad> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let most = limit(path).ok_or_else(|| Bad::Unreadable(name.clone()))?;
    let no = |_| Bad::Unreadable(name.clone());
    let f = std::fs::File::open(path).map_err(no)?;
    let meta = f.metadata().map_err(no)?;
    if !meta.is_file() {
        return Err(Bad::Unreadable(name));
    }
    let mut bytes = Vec::new();
    f.take(most + 1).read_to_end(&mut bytes).map_err(no)?;
    if bytes.len() as u64 > most {
        return Err(Bad::TooBig(name, most));
    }
    static NEXT: AtomicU64 = AtomicU64::new(1);
    Ok(Opened { id: NEXT.fetch_add(1, SeqCst), name, bytes })
}

/// The script that gives the page the files, as if they had been dropped on it. Its value says whether it ran in our page: in the
/// browser's "can't be reached", or in any other page, it does nothing and the files are kept.
pub fn script(files: &[Opened], port: u16) -> String {
    let list: Vec<_> = files.iter().map(|f| serde_json::json!([f.id, f.name, base64(&f.bytes)])).collect();
    format!(
        "(() => {{ if (location.origin !== 'http://127.0.0.1:{port}') return false;
  const took = window[Symbol.for('LightshadersFiles')] ||= new Set();
  const files = {}.filter(([i]) => !took.has(i) && took.add(i)).map(([, n, b]) => new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n));
  if (files.length) (async () => {{ for (;;) {{
    const a = window.AppWindow;
    if (a && a.openFiles && (!a.ready || a.ready())) return a.openFiles(files);
    await new Promise((r) => setTimeout(r, 200));
  }} }})();
  return true; }})()",
        serde_json::Value::from(list)
    )
}

fn base64(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_as_everybody_elses() {
        for (a, b) in [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foobar", "Zm9vYmFy")] {
            assert_eq!(base64(a.as_bytes()), b);
        }
        assert_eq!(base64(&[255, 254, 0]), "//4A");
    }

    #[test]
    fn only_our_files_and_not_too_many() {
        let cwd = Path::new("C:\\here");
        let a = |s: &[&str]| named(&s.iter().map(|x| x.to_string()).collect::<Vec<_>>(), cwd);
        assert_eq!(a(&["--background", "x.exe", "a.ROOMLIGHTS", "C:\\b\\c.ledshader", "d.json"]), [PathBuf::from("C:\\here\\a.ROOMLIGHTS"), PathBuf::from("C:\\b\\c.ledshader")]);
        assert_eq!(a(&["a.ledshader"; 9]).len(), MOST_FILES);
        assert!(a(&[]).is_empty());
    }

    #[test]
    fn too_big_gone_or_a_folder() {
        let d = std::env::temp_dir().join(format!("lightshaders-files-{}", std::process::id()));
        std::fs::create_dir_all(d.join("folder.ledshader")).unwrap();
        std::fs::write(d.join("a.ledshader"), vec![b'x'; 256 * 1024]).unwrap();
        std::fs::write(d.join("b.ledshader"), vec![b'x'; 256 * 1024 + 1]).unwrap();
        assert_eq!(read(&d.join("a.ledshader")).ok().unwrap().bytes.len(), 256 * 1024);
        assert_eq!(read(&d.join("b.ledshader")).err(), Some(Bad::TooBig("b.ledshader".into(), 256 * 1024)));
        assert_eq!(read(&d.join("c.ledshader")).err(), Some(Bad::Unreadable("c.ledshader".into())));
        assert_eq!(read(&d.join("folder.ledshader")).err(), Some(Bad::Unreadable("folder.ledshader".into())));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_name_can_not_become_script() {
        let s = script(&[Opened { id: 7, name: "\"]);alert(1)//\u{2028}</script>.ledshader".into(), bytes: b"{}".to_vec() }], 8080);
        assert!(s.contains(r#"[[7,"\"]);alert(1)//"#) && s.contains("e30="));
    }
}
