"""Live music analysis: loudness, spectrum, drums, tempo, drops.

The ears are either a microphone on this PC (open_mic) or the light cube's microphone: the
Dig-Octa's AudioReactive usermod broadcasts its loudness and 16 frequency bands ~35 times a
second (CubeEars). Both feed the same Analyzer.

Analyzer.f is a fresh dict after every audio block / cube packet. Events (beats, kicks, snares,
hats, drops) are running counters, so a reader at any frame rate can see how many happened
since it last looked.
"""

import socket
import struct
import threading
import time
from collections import deque

import numpy as np
import sounddevice as sd

SR, BLOCK, NFFT = 48000, 1024, 2048
SILENCE_DB = -58          # below this the room counts as quiet
# Rough WLED GEQ channel edges (Hz) for 16 frequency bands.
EDGES = [43, 86, 129, 216, 301, 430, 560, 818, 1120, 1421, 1895, 2412, 3015, 3704,
         4479, 5340, 9259]
CENTRES = np.sqrt(np.array(EDGES[:-1]) * np.array(EDGES[1:]))
SYNC_GROUP, SYNC_PORT = "239.0.0.1", 11988       # WLED AudioReactive UDP sound sync


class Range:
    """Auto-ranging for one feature (in dB): tracks its recent floor and peak and maps
    the value to 0..1 inside them, so quiet bands (hi-hats through a room mic)
    use the full range just like the booming bass does."""

    def __init__(self, min_span=12.0, adapt=0.002):
        self.lo = self.hi = None
        self.min_span, self.adapt = min_span, adapt

    def __call__(self, db):
        if self.lo is None:
            self.lo, self.hi = db - self.min_span, db
        span = max(self.hi - self.lo, self.min_span)
        self.hi = max(db, self.hi - span * self.adapt)
        self.lo = min(db, self.lo + span * self.adapt)
        return float(np.clip((db - self.lo) / max(self.hi - self.lo, self.min_span), 0, 1))


class Onset:
    """A value jumping clearly above its own recent average."""

    def __init__(self, delta, floor, gap):
        self.delta, self.floor, self.gap = delta, floor, gap
        self.avg = 0.0
        self.last = -1.0

    def __call__(self, v, now):
        hit = v - self.avg > self.delta and v > self.floor and now - self.last > self.gap
        if hit:
            self.last = now
        self.avg += (v - self.avg) * 0.1
        return hit


def follow(old, new, up=0.6, down=0.15):
    return old + (new - old) * (up if new > old else down)


CUBE_FPS = 35.5                                  # the cube sends about this many packets a second


class Analyzer:
    is_music = False                                      # True: no music service here, so what this hears is "the music" to node effects (sound.py)
    lead = 0.0                                            # s: how late the lights are; the beat is told that much early (engine._use_delays)
    tapped, ahead = None, None                            # the tapped beat (tap.Beat) while there is one; what follow() left behind

    def __init__(self, fps=SR / BLOCK):
        freqs = np.fft.rfftfreq(NFFT, 1 / SR)
        self.freqs = freqs
        self.masks = [(freqs >= lo) & (freqs < hi) for lo, hi in zip(EDGES, EDGES[1:])]
        self.cmask = (freqs > 80) & (freqs < 8000)
        self.win = np.hanning(NFFT).astype(np.float32)
        self.buf = np.zeros(NFFT, np.float32)
        self.ranges = {k: Range() for k in ("vol", "bass", "mid", "high")}
        self.band_ranges = [Range(18.0) for _ in range(16)]
        self.kick = Onset(0.22, 0.55, 0.20)
        self.snare = Onset(0.25, 0.55, 0.15)
        self.hat = Onset(0.22, 0.50, 0.08)
        self.fps = fps
        self.env = deque(maxlen=int(self.fps * 8))     # onset strength, for tempo
        self.prev_src = 0.0
        self.votes = deque(maxlen=6)
        self.next_beat = None
        self.es = self.el = None                       # short / long loudness (dB)
        self.es_hist = deque(maxlen=int(self.fps * 4))
        self.last_drop = 0.0
        self.blocks = 0
        self.last_packet = None
        self.loud_at = time.time()
        self.silence()

    def silence(self):
        """Nothing is heard (also when the microphone is taken away: no level or beat stays behind)."""
        self.ahead = None
        self.heard = dict(level_db=-120.0, vol=0.0, smooth=0.0, bass=0.0, mid=0.0, high=0.0,
                          centroid=0.5, bands=np.zeros(16), bpm=None, beat_phase=0.0,
                          beats=0, kicks=0, snares=0, hats=0, drops=0, calm=False)

    # -- the features everything reads: what is heard, or the tapped beat in its place (tap.py) ----
    @property
    def f(self):
        tapped, ahead, heard = self.tapped, self.ahead, self.heard            # (another thread may change them meanwhile)
        if tapped is not None:
            return tapped.f
        return heard if ahead is None else {**heard, **{k: heard[k] - n for k, n in ahead.items()}}

    @f.setter
    def f(self, f):
        self.heard = f

    def follow(self, beat):
        """The tapped beat of this frame, or None: what is heard again. It is heard all the while, so its counters may be far
        ahead by then: they go on from the tapped ones, or every beat between would come at once."""
        if beat is None and self.tapped is not None:
            was, heard = self.tapped.f, self.heard
            self.ahead = {k: max(0, heard[k] - was[k]) for k in ("beats", "kicks", "snares", "hats", "drops")}
        self.tapped = beat

    # -- tempo ---------------------------------------------------------------
    def seed_tempo(self, bpm):
        """Start from a known BPM (e.g. from Deezer); the mic refines it."""
        self.votes.clear()
        self.next_beat = None
        if bpm:
            while bpm > 180:                        # databases often list double-time
                bpm /= 2
            while bpm < 70:
                bpm *= 2
            self.votes.extend([int(bpm)] * 3)

    def _tempo(self):
        if len(self.env) < self.env.maxlen:
            return
        e = np.array(self.env)
        e -= e.mean()
        ac = np.correlate(e, e, "full")[len(e) - 1:]
        bpms = np.arange(70, 181)
        score = np.interp(60 * self.fps / bpms, np.arange(len(ac)), ac)
        score *= np.exp(-0.5 * (np.log2(bpms / 115) / 0.6) ** 2)   # gentle preference for ~115
        if score.max() > 0:
            self.votes.append(int(bpms[np.argmax(score)]))

    # -- per block -----------------------------------------------------------
    def callback(self, indata, _frames, _t, _status):
        self.process(indata[:, 0].copy(), time.time())

    def process(self, x, now):
        n = len(x)
        self.buf = np.roll(self.buf, -n)
        self.buf[-n:] = x
        rms = float(np.sqrt(np.mean(x * x)))
        db = 20 * np.log10(rms + 1e-9)
        spec = np.abs(np.fft.rfft(self.buf * self.win))
        power = np.array([(spec[m] ** 2).mean() for m in self.masks]) + 1e-12
        c = spec[self.cmask]
        cf = float((c * self.freqs[self.cmask]).sum() / (c.sum() + 1e-9))
        self.step(db, power, cf, now)

    def process_cube(self, raw, bands, now):
        """One packet from the cube: loudness 0-255 (after its squelch) and 16 GEQ bands 0-255."""
        if self.last_packet is not None:            # the analysis timings follow the real packet rate
            self.fps += (min(60.0, 1 / max(now - self.last_packet, 1e-3)) - self.fps) * 0.02
        self.last_packet = now
        db = 20 * np.log10(max(raw, 0.0) / 255 + 1e-4)    # 255 -> 0 dB; squelched silence -> -80 dB
        b = np.frombuffer(bytes(bands), np.uint8).astype(float)
        power = ((b + 1) / 256) ** 2
        cf = float((b * CENTRES).sum() / (b.sum() + 1e-9)) if b.sum() else 80.0
        self.step(db, power, cf, now)

    def step(self, db, power, cf, now):
        """Loudness (dB), 16 band powers and the spectral centre (Hz) -> drums, tempo, drops."""
        p = self.heard
        quiet = db < SILENCE_DB
        if not quiet:
            self.loud_at = now
        to_db = lambda p: 10 * np.log10(p)                 # noqa: E731
        if quiet:
            nb, vol, bass, mid, high = np.zeros(16), 0.0, 0.0, 0.0, 0.0
        else:
            nb = np.array([r(to_db(pw)) for r, pw in zip(self.band_ranges, power)])
            vol = self.ranges["vol"](db)
            bass = self.ranges["bass"](to_db(power[:4].sum()))
            mid = self.ranges["mid"](to_db(power[4:11].sum()))
            high = self.ranges["high"](to_db(power[11:].sum()))

        centroid = float(np.clip(np.log2(max(cf, 80) / 80) / np.log2(100), 0, 1))

        kick, snare, hat = self.kick(bass, now), self.snare(mid, now), self.hat(high, now)

        # Tempo from onset strength; beats from a phase-locked clock nudged by kicks,
        # so the beat keeps going steadily even when a kick is missed.
        src = bass + 0.5 * mid
        self.env.append(max(0.0, src - self.prev_src))
        self.prev_src = src
        self.blocks += 1
        if self.blocks % int(self.fps * 2) == 0 and not quiet:
            self._tempo()
        bpm = int(np.median(self.votes)) if len(self.votes) >= 3 else None
        beats = p["beats"]
        if bpm:
            period = 60 / bpm
            if self.next_beat is None or self.next_beat < now - period:
                self.next_beat = now + period
            ahead = now + min(self.lead, period / 2)     # (the lights are late: the beat is told that much early)
            while ahead >= self.next_beat:
                if not quiet:
                    beats += 1
                self.next_beat += period
            if kick:
                prev = self.next_beat - period
                err = now - prev if now - prev < period / 2 else now - self.next_beat
                if abs(err) < period * 0.3:
                    self.next_beat += 0.35 * err
            phase = float(np.clip(1 - (self.next_beat - ahead) / period, 0, 1))
        else:
            beats += kick
            phase = float(np.clip((now - self.kick.last) / 0.5, 0, 1))

        # Sections: a drop is loudness jumping >6 dB above the last 4 s and above
        # the long-term level; "calm" is a breakdown well below it.
        if not quiet:
            if self.es is None:
                self.es = self.el = db
            self.es += (db - self.es) / (self.fps * 1.0)
            self.el += (db - self.el) / (self.fps * 12)
        drops = p["drops"]
        if self.es is not None:
            self.es_hist.append(self.es)
            if (not quiet and now - self.last_drop > 10 and len(self.es_hist) == self.es_hist.maxlen
                    and self.es - min(self.es_hist) > 6 and self.es > self.el + 1.5):
                drops += 1
                self.last_drop = now
        calm = self.es is not None and self.es < self.el - 5

        self.heard = dict(
            level_db=db, vol=vol, smooth=follow(p["smooth"], vol, 0.3, 0.08),
            bass=follow(p["bass"], bass), mid=follow(p["mid"], mid), high=follow(p["high"], high, 0.7, 0.2),
            centroid=follow(p["centroid"], centroid, 0.1, 0.1), bands=nb, bpm=bpm, beat_phase=phase,
            beats=beats, kicks=p["kicks"] + kick, snares=p["snares"] + snare, hats=p["hats"] + hat,
            drops=drops, calm=calm,
        )


class CubeEars:
    """The light cube's microphone as the room mic: listens for the Dig-Octa's AudioReactive sound
    sync (V2 packets, 44 bytes, multicast) and feeds them to the analyzer. Same start()/stop()
    as a sounddevice stream."""

    REJOIN = 30.0                                       # s of silence before the group is joined anew

    def __init__(self, analyzer, sender=None, log=print, port=SYNC_PORT):
        self.analyzer, self.sender, self.log, self.port = analyzer, sender, log, port   # sender: () -> cube IP
        self._run = False
        self.heard_at = 0.0

    def start(self):
        self._run = True
        threading.Thread(target=self._listen, daemon=True, name="cube-ears").start()

    def stop(self):
        self._run = False

    @staticmethod
    def _networks():
        """This PC's own addresses, one for each network. (With 0.0.0.0 Windows picks one network by itself, and after some
        starts that was a VPN's or the Wi-Fi's, where the cube is never heard.)"""
        import netin                                    # (on first use: it isn't needed with another microphone)
        return netin._interfaces("")

    def _join(self, s, joined):
        """Joins the cube's group on every network, also again: one that came later, or was away, is then heard too."""
        for ip in joined:
            try:
                s.setsockopt(socket.IPPROTO_IP, socket.IP_DROP_MEMBERSHIP, socket.inet_aton(SYNC_GROUP) + socket.inet_aton(ip))
            except OSError:
                pass
        now = []
        for ip in self._networks():
            try:
                s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(SYNC_GROUP) + socket.inet_aton(ip))
                now.append(ip)
            except OSError:                             # (a network that is just going away, or takes no multicast)
                pass
        return now

    def _socket(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("", self.port))
            s.settimeout(2)
        except OSError:
            s.close()
            raise
        return s

    def _listen(self):
        s, said = None, False
        while self._run and s is None:
            try:
                s = self._socket()
            except OSError as e:
                if not said:
                    self.log(f"! the cube's microphone can't be listened to ({e}): trying again")
                said = True
                time.sleep(2)
        if s is None:
            return
        with s:
            self._hear(s)

    def _hear(self, s):
        joined, hearing = self._join(s, []), False
        heard = deque(maxlen=8)             # (packet, when): with a cable and Wi-Fi in one network each comes twice
        last = joined_at = time.monotonic()             # last: when the cube itself was heard
        while self._run:
            now = time.monotonic()
            if hearing and now - last > 2:
                self.log("! the cube's microphone went quiet (no sound sync packets)")
                hearing = False
            if now - max(last, joined_at) > self.REJOIN:
                joined, joined_at = self._join(s, joined), now
            try:
                d, (ip, _) = s.recvfrom(256)
            except socket.timeout:
                continue
            except OSError:                             # (Windows: a longer packet than we read, or a network that went away)
                time.sleep(0.05)
                continue
            if len(d) < 44 or d[:5] != b"00002" or (self.sender and ip != self.sender()):
                continue
            last = time.monotonic()
            # (byte 17 counts the packets, so that two of them are never the same; older WLED leaves it at 0)
            if any(d == was and last - at < (0.5 if d[17] else 0.02) for was, at in heard):
                continue
            heard.append((d, last))
            if not hearing:
                self.log(f"Listening through the cube's microphone ({ip})")
                hearing = True
            raw = struct.unpack_from("<f", d, 8)[0]
            try:
                self.analyzer.process_cube(raw, d[18:34], time.time())
            except Exception as e:                  # a bad packet must not stop the ears
                self.log(f"! cube sound packet: {e!r}")
            self.heard_at = time.time()


def open_mic(analyzer, name):
    for i, d in enumerate(sd.query_devices()):
        if (d["max_input_channels"] > 0 and name.casefold() in d["name"].casefold()
                and sd.query_hostapis(d["hostapi"])["name"] == "Windows WASAPI"):
            return sd.InputStream(device=i, samplerate=SR, channels=1, blocksize=BLOCK,
                                  dtype="float32", callback=analyzer.callback)
    raise SystemExit(f"Microphone containing '{name}' not found - change MIC_NAME in ledsync.py")
