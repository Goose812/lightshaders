# MediaPipe for the web (vendored)

Hand tracking, served by the app so nothing loads from a CDN.

- `vision_bundle.mjs`, `wasm/vision_wasm_internal.{js,wasm}`, `LICENSE`, `NOTICE`, `package.json`: from npm
  `@mediapipe/tasks-vision` 1.4.0 (Apache-2.0), tarball sha1 `754956c9b81a46afe24315aae176853dec754bdf`.
- `models/gesture_recognizer.task`: Google's Gesture Recognizer (float16, includes the hand landmarker), from
  `storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/latest/`, sha256
  `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482`.

Downloaded 2026-12-14. Update by replacing the files and these hashes, and set `MEDIAPIPE` in `web/hands.js` to the new
version: every URL of these files carries `?v=<that>`, so browsers never use a copy cached from before.

## MediaPipe sends nothing to Google

`vision_bundle.mjs` contains a usage logger that posts statistics (the task, OS, library version, timings) to
`https://odml.pa.googleapis.com/v1/log` every 60 seconds while a recognizer exists. `web/hands.js` (`blockTelemetry`)
wraps `fetch` and `navigator.sendBeacon` before the bundle is imported, so any request to `*.googleapis.com` is answered
in the browser with a 403 and never leaves it; the logger then stops its timer. The recognizer is closed whenever
tracking stops. `tests/hands_features.js` checks the wrapper.
