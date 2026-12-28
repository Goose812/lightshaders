//! One small HTTP request to the server on this PC. No proxy settings, no redirects, no other host.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant};

const MOST: usize = 4 * 1024 * 1024; // bytes of an answer

#[derive(Debug, PartialEq)]
pub enum Fail {
    /// Nobody listens on the port.
    Nobody,
    /// Somebody listens but doesn't answer in time, or hangs up.
    Silent,
    /// An answer that isn't HTTP.
    Strange,
}

pub fn request(port: u16, method: &str, path: &str, body: Option<&str>, wait: Duration) -> Result<(u16, Vec<u8>), Fail> {
    let end = Instant::now() + wait;
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    // (Windows tries a refused connection again for about 2 s: whoever listens here answers at once)
    let mut s = TcpStream::connect_timeout(&addr, wait.min(Duration::from_millis(400))).map_err(|_| Fail::Nobody)?;
    let body = body.unwrap_or("");
    let head = format!("{method} {path} HTTP/1.1\r\nHost: localhost:{port}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n", body.len());
    let _ = s.set_write_timeout(Some(wait));
    s.write_all(head.as_bytes()).and_then(|_| s.write_all(body.as_bytes())).map_err(|_| Fail::Silent)?;
    let (mut all, mut buf) = (Vec::new(), [0u8; 16384]);
    loop {
        if let Some(done) = parse(&all, false)? {
            return Ok(done);
        }
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(Fail::Silent);
        }
        let _ = s.set_read_timeout(Some(left));
        match s.read(&mut buf) {
            Ok(0) => return parse(&all, true)?.ok_or(Fail::Silent),
            Ok(n) if all.len() + n <= MOST => all.extend_from_slice(&buf[..n]),
            Ok(_) => return Err(Fail::Strange),
            Err(_) => return Err(Fail::Silent),
        }
    }
}

/// The status and the body once all of it is there. `ended`: the other side has hung up.
fn parse(all: &[u8], ended: bool) -> Result<Option<(u16, Vec<u8>)>, Fail> {
    if !b"HTTP/1.".iter().zip(all).all(|(a, b)| a == b) {
        return Err(Fail::Strange);
    }
    let Some(at) = all.windows(4).position(|w| w == b"\r\n\r\n") else {
        return if all.len() > 64 * 1024 { Err(Fail::Strange) } else { Ok(None) };
    };
    let head = String::from_utf8_lossy(&all[..at]);
    let mut lines = head.split("\r\n");
    let status = lines.next().and_then(|l| l.split(' ').nth(1)).and_then(|s| s.parse().ok()).ok_or(Fail::Strange)?;
    let length = lines.filter_map(|l| l.split_once(':')).find(|(k, _)| k.eq_ignore_ascii_case("content-length")).and_then(|(_, v)| v.trim().parse::<usize>().ok());
    let body = &all[at + 4..];
    match length {
        Some(n) if body.len() >= n => Ok(Some((status, body[..n].to_vec()))),
        Some(_) => Ok(None),
        None if ended => Ok(Some((status, body.to_vec()))),
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_are_read_whole() {
        let a = b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 4\r\nx: y\r\n\r\nabcd";
        assert_eq!(parse(a, false), Ok(Some((503, b"abcd".to_vec()))));
        assert_eq!(parse(&a[..a.len() - 1], false), Ok(None));
        assert_eq!(parse(&a[..20], false), Ok(None));
        assert_eq!(parse(b"HTTP/1.0 200 OK\r\n\r\nhi", false), Ok(None));
        assert_eq!(parse(b"HTTP/1.0 200 OK\r\n\r\nhi", true), Ok(Some((200, b"hi".to_vec()))));
        assert_eq!(parse(b"SSH-2.0-x\r\n", false), Err(Fail::Strange));
        assert_eq!(parse(b"HTTP/1.1 huh\r\n\r\n", false), Err(Fail::Strange));
        assert_eq!(parse(b"", true), Ok(None));
    }

    #[test]
    fn a_free_port_has_nobody_and_a_quiet_one_is_silent() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        assert_eq!(request(port, "GET", "/", None, Duration::from_millis(200)), Err(Fail::Silent));
        drop(l);
        assert_eq!(request(port, "GET", "/", None, Duration::from_millis(900)), Err(Fail::Nobody));
    }
}
