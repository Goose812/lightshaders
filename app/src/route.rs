//! Where a link goes: into an app window, out to the browser, or nowhere.

use tauri::Url;

#[derive(Debug, PartialEq)]
pub enum Go {
    /// The site itself.
    Inside,
    /// Another website: the user's own browser.
    Outside,
    /// The app's own page (while it waits for the server), or what its buttons ask for.
    Own(String),
    Nowhere,
}

pub fn decide(url: &Url, port: u16) -> Go {
    let host = url.host_str().unwrap_or("");
    match url.scheme() {
        "about" if url.as_str() == "about:blank" => Go::Inside,
        // (the address the server was found at. "localhost" may be another program, on IPv6)
        "http" if host == "127.0.0.1" && url.port_or_known_default() == Some(port) => Go::Inside,
        "http" | "https" if host == "tauri.localhost" && url.port().is_none() => Go::Own(url.path().trim_matches('/').to_string()),
        "http" | "https" if !host.is_empty() && url.username().is_empty() && url.password().is_none() => Go::Outside,
        _ => Go::Nowhere,
    }
}

/// The windows the icon's menu opens, and their pages.
pub const OWN: [(&str, &str); 4] = [("live", "live"), ("timeline", "timeline"), ("patch", "outputs/patch"), ("programmer", "programmer")];

pub fn own_url(port: u16, page: &str) -> String {
    format!("http://127.0.0.1:{port}/?window=1#{page}")
}

/// A window's name, which its place on the screen is remembered by: the same page gets the same place next time.
pub fn label(url: &Url) -> String {
    let arg = |k: &str| url.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.into_owned());
    let page = url.fragment().unwrap_or("");
    let name = if url.path().ends_with("output.html") {
        format!("output-{}-{}", arg("project").unwrap_or_default(), arg("output").unwrap_or_default())
    } else if let Some(m) = arg("monitor") {
        format!("monitor-{m}")
    } else if let Some((name, _)) = OWN.iter().find(|(_, p)| *p == page) {
        name.to_string()
    } else {
        format!("page-{}", page.split('/').take(2).collect::<Vec<_>>().join("-"))
    };
    // (Tauri takes letters, digits and - / : _ in a label; "main" is the big window's)
    let name: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).take(80).collect();
    if name == "main" {
        "page-main".into()
    } else {
        name
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn go(s: &str) -> Go {
        decide(&s.parse().unwrap(), 8080)
    }

    #[test]
    fn only_the_site_stays_inside() {
        for s in ["http://127.0.0.1:8080/", "http://127.0.0.1:8080/output.html?project=a&output=b", "http://127.0.0.1:8080/#live", "about:blank"] {
            assert_eq!(go(s), Go::Inside, "{s}");
        }
        for s in [
            "https://example.com/",
            "http://localhost:8080/",
            "http://127.0.0.1:8081/",
            "http://localhost/",
            "https://localhost:8080/",
            "http://localhost.evil.example:8080/",
            "http://192.168.1.2:8080/",
            "http://127.0.0.1.nip.example:8080/",
        ] {
            assert_eq!(go(s), Go::Outside, "{s}");
        }
        for s in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "data:text/html,hi",
            "ms-settings:",
            "about:config",
            "mailto:a@example.com",
            "http://localhost:8080@example.com/",
            "https://user:pw@example.com/",
            "search-ms:query=x",
            "blob:http://localhost:8080/x",
        ] {
            assert_eq!(go(s), Go::Nowhere, "{s}");
        }
        assert_ne!(go("http://tauri.localhost:8081/go/retry"), Go::Own("go/retry".into()));
        assert_eq!(go("http://tauri.localhost/go/retry"), Go::Own("go/retry".into()));
    }

    #[test]
    fn a_page_has_a_name_of_its_own() {
        let l = |s: &str| label(&s.parse().unwrap());
        assert_eq!(l(&own_url(8080, "outputs/patch")), "patch");
        assert_eq!(l(&own_url(8080, "live")), "live");
        assert_eq!(l("http://localhost:8080/?window=1&monitor=u:1#outputs/patch"), "monitor-u_1");
        assert_eq!(l("http://localhost:8080/output.html?project=office&output=out-1"), "output-office-out-1");
        assert_eq!(l("http://localhost:8080/?window=1#setup/mapping"), "page-setup-mapping");
        assert_eq!(l("http://localhost:8080/?monitor=../../%00é"), "monitor-________");
        assert!(l(&format!("http://localhost:8080/?monitor={}", "x".repeat(500))).len() <= 80);
    }
}
