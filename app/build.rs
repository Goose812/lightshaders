/// The site's own mark and fonts, for the app's page. They are copied, not kept twice (app/.gitignore).
fn main() {
    let web = std::path::Path::new("../web");
    for (from, to) in [
        ("brand/lightshaders-mark.svg", "mark.svg"),
        ("vendor/fonts/inter-400-700-latin.woff2", "inter.woff2"),
        ("vendor/fonts/space-grotesk-400-700-latin.woff2", "space-grotesk.woff2"),
    ] {
        println!("cargo:rerun-if-changed=../web/{from}");
        std::fs::copy(web.join(from), std::path::Path::new("pages").join(to)).unwrap_or_else(|e| panic!("web/{from}: {e}"));
    }
    println!("cargo:rerun-if-changed=pages");
    tauri_build::build()
}
