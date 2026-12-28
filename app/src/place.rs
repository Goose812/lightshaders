//! Where a window was, and where it goes when the screens have changed since.

use serde_json::{json, Value};

/// A window: its corner in the screens' own pixels, its size in pixels at 100 %.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub w: f64,
    pub h: f64,
    pub max: bool,
}

/// A screen: its area without the taskbar, and its scale.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub scale: f64,
}

/// What to give Windows: the corner and the inner size, both in the screens' own pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

const LEAST: (f64, f64) = (360.0, 300.0);
const FRAME: f64 = 40.0; // the title bar and the edges, at 100 %

impl Place {
    pub fn read(v: &Value) -> Option<Place> {
        let n = |k: &str| v.get(k).and_then(Value::as_f64).filter(|x| x.is_finite() && x.abs() < 1e6);
        Some(Place { x: n("x")? as i32, y: n("y")? as i32, w: n("w")?, h: n("h")?, max: v.get("max") == Some(&json!(true)) })
    }

    pub fn write(&self) -> Value {
        let two = |n: f64| (n * 100.0).round() / 100.0; // (whole ones would lose a pixel each time at 150 %)
        json!({"x": self.x, "y": self.y, "w": two(self.w), "h": two(self.h), "max": self.max})
    }
}

/// `first`: the screen for a window that hasn't been anywhere, or whose own is gone.
pub fn fit(was: Option<Place>, usual: (f64, f64), screens: &[Screen], first: Screen) -> Rect {
    let size = was.map_or(usual, |p| (p.w, p.h));
    // the title bar must be within reach: a point a little in from the window's top left corner, or its top middle
    let on = was.and_then(|p| {
        let points = |s: &Screen| [(p.x + (60.0 * s.scale) as i32, p.y + (15.0 * s.scale) as i32), (p.x + (p.w * s.scale / 2.0) as i32, p.y + (15.0 * s.scale) as i32)];
        screens.iter().find(|s| points(s).iter().any(|(x, y)| *x >= s.x && *x < s.x + s.w && *y >= s.y && *y < s.y + s.h)).copied()
    });
    let s = on.unwrap_or(first);
    let side = |want: f64, least: f64, have: i32| ((want.max(least) * s.scale).round() as i32).min((have as f64 - FRAME * s.scale) as i32).max(100);
    let (w, h) = (side(size.0, LEAST.0, s.w), side(size.1, LEAST.1, s.h));
    let (x, y) = match (was, on) {
        (Some(p), Some(_)) => (p.x.min(s.x + s.w - (100.0 * s.scale) as i32), p.y.max(s.y)),
        _ => (s.x + (s.w - w) / 2, s.y + ((s.h - h) / 2 - (FRAME * s.scale / 2.0) as i32).max(0)),
    };
    Rect { x, y, w: w as u32, h: h as u32 }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: Screen = Screen { x: 0, y: 0, w: 1920, h: 1040, scale: 1.0 };
    const B: Screen = Screen { x: 1920, y: -200, w: 3840, h: 2100, scale: 2.0 };
    const P: Place = Place { x: 2200, y: 100, w: 800.0, h: 600.0, max: false };

    #[test]
    fn it_comes_back_where_it_was() {
        assert_eq!(fit(Some(P), (1.0, 1.0), &[A, B], A), Rect { x: 2200, y: 100, w: 1600, h: 1200 });
        // the same screen at another scale: as big for the eye
        assert_eq!(fit(Some(P), (1.0, 1.0), &[A, Screen { scale: 1.5, ..B }], A), Rect { x: 2200, y: 100, w: 1200, h: 900 });
        // a little outside the left edge, as a snapped window is
        assert_eq!(fit(Some(Place { x: -8, y: 0, ..P }), (1.0, 1.0), &[A, B], A).x, -8);
    }

    #[test]
    fn it_is_as_big_as_before_at_every_scale() {
        for scale in [1.0, 1.25, 1.5, 1.75, 2.25] {
            for h in 700..760u32 {
                let s = Screen { scale, w: 3840, h: 2100, ..A };
                let p = Place { x: 5, y: 5, w: 1201.0 / scale, h: f64::from(h) / scale, max: false };
                assert_eq!(fit(Place::read(&p.write()), (1.0, 1.0), &[s], s), Rect { x: 5, y: 5, w: 1201, h });
            }
        }
    }

    #[test]
    fn a_screen_that_is_gone_gives_the_middle_of_the_first() {
        let r = fit(Some(P), (1.0, 1.0), &[A], A);
        assert_eq!((r.w, r.h), (800, 600));
        assert!(r.x == 560 && r.y > 100 && r.y + 600 < 1040);
        for (x, y) in [(-32000, -32000), (1915, 10), (0, 1039), (i32::MAX - 100000, 0)] {
            let r = fit(Some(Place { x, y, ..P }), (1.0, 1.0), &[A], A);
            assert!(r.x >= 0 && r.x < 1820 && r.y >= 0 && r.y < 1000, "{x} {y}: {r:?}");
        }
        assert!(fit(None, (1280.0, 820.0), &[], A).w == 1280);
    }

    #[test]
    fn never_bigger_than_the_screen_nor_too_small_to_use() {
        let r = fit(Some(Place { x: 10, y: 10, w: 9000.0, h: 9000.0, max: false }), (1.0, 1.0), &[A], A);
        assert!(r.w <= 1920 && r.h <= 1040);
        let r = fit(Some(Place { x: 10, y: 10, w: 1.0, h: -5.0, max: false }), (1.0, 1.0), &[A], A);
        assert_eq!((r.w, r.h), (360, 300));
    }

    #[test]
    fn nonsense_in_the_file_is_no_place() {
        assert_eq!(Place::read(&P.write()), Some(P));
        for v in [json!(null), json!([]), json!({"x": 1}), json!({"x": "1", "y": 1, "w": 1, "h": 1}), json!({"x": 1e300, "y": 1, "w": 1, "h": 1})] {
            assert_eq!(Place::read(&v), None);
        }
    }
}
