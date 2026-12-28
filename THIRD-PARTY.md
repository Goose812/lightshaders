# What Lightshaders includes from others

Made by `python tools/third_party.py`, not by hand.

Lightshaders itself is free software under the GNU GPL, version 3 or later (`LICENSE`). What is listed here is other people's, and keeps its own licence.

## In the program's folder

| What | Version | Licence | For | The licence text |
|---|---|---|---|---|
| Space Grotesk, Inter and DM Mono |  | OFL-1.1 | The typefaces | `web/vendor/fonts/OFL-*.txt` |
| MediaPipe Tasks Vision, with Google's Gesture Recognizer model | 1.4.0 | Apache-2.0 | Finds hands in the camera's picture | `web/vendor/mediapipe/LICENSE and NOTICE` |
| xterm.js, with addon-fit 0.11.0 and addon-unicode11 0.9.0 | 6.0.0 | MIT | Draws the Assistant's terminal | `web/vendor/xterm/LICENSE*` |

## Python and its packages

An installed Lightshaders brings Python 3.14 (PSF-2.0) and the packages below, as they are on PyPI. Each has its licence text in its own
`<name>-<version>.dist-info` folder. The only change: of sounddevice's PortAudio libraries only the one for 64-bit Windows comes along, and it has no ASIO in it. PortAudio (MIT), and winpty and
Microsoft's ConPTY (MIT) in pywinpty, have their texts in `THIRD-PARTY-TEXTS.txt`.

| Package | Version | Licence | For |
|---|---|---|---|
| annotated-doc | 0.0.7 | MIT | Needed by the others |
| annotated-types | 0.8.0 | MIT | Needed by the others |
| anyio | 4.16.0 | MIT | Needed by the others |
| certifi | 2026.11.20 | MPL-2.0 | Needed by the others |
| cffi | 2.1.1 | MIT-0 | Needed by the others |
| charset-normalizer | 3.5.3 | MIT | Needed by the others |
| click | 8.5.1 | BSD-3-Clause | Needed by the others |
| fastapi | 0.168.4 | MIT | The web server's routes |
| h11 | 0.16.0 | MIT | Needed by the others |
| idna | 3.22 | BSD-3-Clause | Needed by the others |
| numpy | 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | All calculations with light |
| opencv-python | 5.1.0.95 | Apache-2.0. Its video reader is FFmpeg, LGPL-2.1-or-later, in a DLL of its own that can be replaced | Reads videos and pictures, the LED scan |
| opentelemetry-api | 1.46.2 | Apache-2.0 | Needed by the others |
| pillow | 13.0.0 | MIT-CMU | Reads and draws pictures |
| pycparser | 3.12 | BSD-3-Clause | Needed by the others |
| pydantic | 2.14.4 | MIT | Needed by the others |
| pydantic-core | 2.50.5 | MIT | Needed by the others |
| pywinpty | 3.1.2 | MIT | The Assistant's terminal |
| requests | 2.34.2 | Apache-2.0 | Talks to WLED controllers and weather services |
| sounddevice | 0.5.6 | MIT | Listens to a microphone, with PortAudio |
| starlette | 1.11.2 | BSD-3-Clause | The web server's base |
| typing-extensions | 4.16.0 | PSF-2.0 | Needed by the others |
| typing-inspection | 0.4.5 | MIT | Needed by the others |
| urllib3 | 2.8.1 | MIT | Needed by the others |
| uvicorn | 0.58.0 | BSD-3-Clause | Runs the web server |
| websockets | 17.4 | BSD-3-Clause | Live updates to the pages, and Shelly sensors |

The source of all of them is linked from their pages on pypi.org. OpenCV's: https://github.com/opencv/opencv-python, and its FFmpeg's:
https://github.com/opencv/opencv_3rdparty/tree/7e0f58e459a06b8a9ae6247923d619d24582fe79 (its source and how it was built) and https://ffmpeg.org.

## The installer

Made with NSIS 3.11 (zlib licence, its LZMA part CPL-1.0). It carries Microsoft's own installer for the Edge WebView2 Runtime, unchanged, and runs it only on
a PC that lacks it; Microsoft's terms apply to that.

## The desktop app

`Lightshaders.exe` is built from the Rust packages in `app/Cargo.lock`. They are listed with their licence texts in `app/THIRD-PARTY.txt`, which is
`licences/Lightshaders.exe.txt` where Lightshaders is installed. Microsoft's WebView2 loader is part of it too: `THIRD-PARTY-TEXTS.txt`.

## Data and protocols

- **Weather:** [Open-Meteo.com](https://open-meteo.com), CC BY 4.0. **Northern lights:** NOAA's Space Weather Prediction Center. **Electricity prices:** [Elpriset just nu.se](https://www.elprisetjustnu.se).
- **Art-Net™** Designed by and Copyright Artistic Licence Engineering Ltd.

## Not included

- **NDI:** its runtime is NDI's own and is installed separately, from ndi.video. NDI® is a registered trademark of Vizrt NDI AB.
- **Claude Code:** the Assistant's terminal starts the one that is installed on the computer, if there is one.
- **FTDI's driver** for USB DMX cables comes with Windows or from FTDI.
