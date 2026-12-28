"""The microphone of an installation without the office's light cube (audio.py): which one the room is heard through.

Nothing listens until someone chooses a microphone under Inputs > Music. The choice is this computer's, not a project's:
sound.json in the data folder. A microphone that is pulled out is opened again when it is back. What it hears only becomes
the analyzer's numbers: no sound is saved or sent anywhere. While one is open, sound nodes set to `music` follow it too: there
is no music service here whose songs they could follow (Analyzer.is_music)."""

import json
import threading
from pathlib import Path

RETRY, LATER, SOON = 5.0, 30.0, 12                    # s between tries for a microphone that is away: the first SOON, then the rest
MAX_NAME = 200


class Backend:
    """The microphones Windows has (WASAPI, as in audio.open_mic). The sandbox has two made-up ones instead."""

    def names(self, fresh):
        import sounddevice as sd
        if fresh:                                     # PortAudio reads the list once. Only while nothing is open: it closes all
            try:
                sd._terminate()
            except Exception:                         # (it didn't start the last time: start it now)
                pass
            sd._initialize()
        return [d["name"] for d in sd.query_devices()
                if d["max_input_channels"] > 0 and sd.query_hostapis(d["hostapi"])["name"] == "Windows WASAPI"]

    def open(self, analyzer, name):
        import sounddevice as sd
        from audio import BLOCK, SR
        for i, d in enumerate(sd.query_devices()):
            if d["name"] == name and d["max_input_channels"] > 0 and sd.query_hostapis(d["hostapi"])["name"] == "Windows WASAPI":
                return sd.InputStream(device=i, samplerate=SR, channels=1, blocksize=BLOCK, dtype="float32", latency="low",
                                      extra_settings=sd.WasapiSettings(auto_convert=True), callback=analyzer.callback)
        raise LookupError(name)


class FakeBackend:
    """For the sandbox and the tests: names only, and a stream that hears nothing."""
    mics = ["Fake Microphone (USB)", "Fake Line In"]

    def names(self, fresh):
        return list(self.mics)

    def open(self, analyzer, name):
        if name not in self.mics:
            raise LookupError(name)

        class Stream:
            active = True
            start = stop = close = staticmethod(lambda: None)
        return Stream()


AWAY = {"en": "That microphone isn't connected. It is used again as soon as it is back.",
        "sv": "Mikrofonen är inte ansluten. Den används igen så fort den är tillbaka."}
FAILED = {"en": "The microphone can't be opened. Another program may be using it, or Windows doesn't let apps use the microphone "
                "(Settings > Privacy & security > Microphone).",
          "sv": "Mikrofonen kan inte öppnas. Ett annat program kanske använder den, eller så låter Windows inte appar använda "
                "mikrofonen (Inställningar > Sekretess och säkerhet > Mikrofon)."}


LIST = {"en": "The microphones can't be listed right now. Windows may be starting its sound; it is tried again.",
        "sv": "Mikrofonerna kan inte listas just nu. Windows kanske håller på att starta ljudet; det provas igen."}


class Sound:
    def __init__(self, folder, analyzer, log=print, backend=None):
        self.file, self.analyzer, self.log = Path(folder) / "sound.json", analyzer, log
        self.backend = backend or Backend()
        self.lock = threading.Lock()                  # one at a time talks to PortAudio
        self.mic, self.stream, self.error = None, None, None
        self._stop = threading.Event()
        self.unread = True                            # sound.json couldn't be read yet (held open by a backup): tried again
        self._read()

    def _read(self):
        try:
            v = json.loads(self.file.read_text(encoding="utf-8"))
            self.mic = v["mic"][:MAX_NAME] if isinstance(v, dict) and isinstance(v.get("mic"), str) and v["mic"].strip() else None
        except (FileNotFoundError, ValueError, RecursionError):
            pass
        except OSError:
            return
        self.unread = False

    def start(self):
        threading.Thread(target=self._run, daemon=True, name="microphone").start()

    def stop(self):
        self._stop.set()
        with self.lock:
            self._close()

    def _run(self):
        away = 0
        while not self._stop.is_set():
            self._tick()
            away = away + 1 if self.error else 0
            self._stop.wait(RETRY if away <= SOON else LATER)     # (each new list costs Windows a handle: not every 5 s for days)

    def _tick(self):
        """Keeps the chosen microphone open."""
        with self.lock:
            if self.unread:
                self._read()
            if self.mic is None or self._stop.is_set() or (self.stream is not None and self.stream.active):
                return
            self._open(fresh=True)

    def _close(self):
        s, self.stream = self.stream, None
        if s is not None:
            try:
                s.close()
            except Exception as e:
                self.log(f"! the microphone didn't close properly ({e!r})")
            self.analyzer.is_music = False
            self.analyzer.silence()

    def _open(self, fresh):
        self._close()
        was = self.error
        try:
            if fresh:
                self.backend.names(True)
            s = self.backend.open(self.analyzer, self.mic)
            s.start()
            self.stream, self.error, self.analyzer.is_music = s, None, True
            self.log(f"Listening through {self.mic}")
        except LookupError:
            self.error = AWAY
        except Exception as e:                        # (PortAudioError: taken, or not allowed)
            self.error = FAILED
            if was is not FAILED:
                self.log(f"! the microphone {self.mic} can't be opened ({e!r})")

    def state(self):
        with self.lock:
            error = self.error
            try:
                names = self.backend.names(self.stream is None)
            except Exception as e:
                self.log(f"! the microphones can't be listed ({e!r})")
                names, error = [], error or LIST
            return {"choose": True, "mic": self.mic, "mics": sorted(set(names), key=str.lower), "error": error}

    def choose(self, mic):
        """A microphone's name, or None: nothing listens. Saved first; one that can't be opened stays chosen and is tried again."""
        if mic is not None and (not isinstance(mic, str) or not mic.strip() or len(mic) > MAX_NAME):
            raise ValueError("Give the name of a microphone, or null.")
        import projects
        with self.lock:
            projects._write(self.file, {"mic": mic})
            self.mic, self.error, self.unread = mic, None, False
            self._close()
            if mic is not None:
                self._open(fresh=True)
        return self.state()
