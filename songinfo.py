"""Everything we can learn about the current song, turned into a "look".

Sources: NOW_PLAYING_URL (what is playing + cover), iTunes (genre, original
release year, album), Deezer (BPM when known, popularity, length).
"""

import colorsys
import hashlib
import io
import re
import time

import numpy as np
import requests
from PIL import Image

from ours import NOW_PLAYING_URL

http = requests.Session()
http.headers["User-Agent"] = "ledsync/2.0 (home WLED music sync)"

# Genre keywords -> scene. First match wins; the last one is the fallback.
SCENE_RULES = [
    ("aurora",    ["classical", "ambient", "soundtrack", "new age", "score", "piano",
                   "easy listening", "chill", "meditat", "lo-fi", "lofi", "instrumental"]),
    ("fireflies", ["folk", "acoustic", "singer", "country", "americana", "bluegrass"]),
    ("bloom",     ["jazz", "soul", "funk", "afro", "world", "reggae", "latin", "blues",
                   "highlife", "gospel", "disco", "bossa", "salsa", "soca", "calypso", "dancehall"]),
    ("embers",    ["rock", "metal", "punk", "grunge", "alternative", "indie", "hardcore", "emo"]),
    ("rain",      ["hip-hop", "hip hop", "rap", "r&b", "trap", "grime", "drill", "urban"]),
    ("comets",    ["electronic", "dance", "house", "techno", "edm", "trance", "dubstep",
                   "drum", "electro", "club", "garage", "breakbeat"]),
    ("confetti",  []),
]

# Words in the song title -> extra motif drawn on top (fire/water swap the scene).
MOTIFS = {
    "storm": ["storm", "thunder", "lightning", "electric", "shock", "rage", "riot"],
    "fire":  ["fire", "burn", "burning", "flame", "flames", "hot", "heat", "inferno", "blaze"],
    "water": ["rain", "water", "ocean", "sea", "river", "wave", "waves", "tears", "cry", "swim", "flood"],
    "stars": ["star", "stars", "night", "moon", "sky", "space", "galaxy", "dream", "dreams",
              "cosmic", "midnight", "planet", "universe", "heaven"],
    "love":  ["love", "heart", "kiss", "baby", "darling", "lover", "romance", "sweet", "sweetest"],
    "sun":   ["sun", "summer", "gold", "golden", "shine", "sunshine", "light", "bright", "morning"],
    "snow":  ["snow", "ice", "winter", "cold", "frozen", "freeze", "december", "frost"],
}

ON = True                                             # (engine.py: only the office has this service)


def now_playing():
    if not ON:
        return None
    try:
        d = http.get(NOW_PLAYING_URL, timeout=8).json()
        return d if isinstance(d, dict) and d.get("artist") and d.get("title") else None
    except (requests.RequestException, ValueError):
        return None


def same_artist(a, b):
    a, b = a.casefold(), b.casefold()
    return a in b or b in a


def itunes_info(artist, title):
    try:
        r = http.get("https://itunes.apple.com/search",
                     params={"term": f"{artist} {title}", "entity": "song", "limit": 10},
                     timeout=8).json()["results"]
    except (requests.RequestException, ValueError, KeyError):
        return {}
    hits = [x for x in r if same_artist(artist, x.get("artistName", ""))]
    if not hits:
        return {}
    years = [int(x["releaseDate"][:4]) for x in hits if x.get("releaseDate")]
    return {"genre": hits[0].get("primaryGenreName"), "album": hits[0].get("collectionName"),
            "year": min(years) if years else None,
            "duration": hits[0].get("trackTimeMillis", 0) / 1000 or None}


def deezer_info(artist, title):
    try:
        r = http.get("https://api.deezer.com/search", params={"q": f"{artist} {title}"},
                     timeout=8).json().get("data", [])
        hit = next((x for x in r if same_artist(artist, x["artist"]["name"])), None)
        if not hit:
            return {}
        t = http.get(f"https://api.deezer.com/track/{hit['id']}", timeout=8).json()
    except (requests.RequestException, ValueError, KeyError):
        return {}
    return {"bpm": t.get("bpm") or None, "rank": t.get("rank"), "duration": t.get("duration")}


# --------------------------------------------------------------- palette ----
def hue_dist(a, b):
    d = abs(a - b)
    return min(d, 1 - d)


class Palette:
    """Album colours made LED-friendly, plus a smooth cyclic gradient through them."""

    def __init__(self, hsv_weighted):
        # hsv_weighted: [(h, s, v, weight)], most prominent first
        self.hsv = [(h, s) for h, s, _, _ in hsv_weighted]
        rgb = [np.array(colorsys.hsv_to_rgb(h, s, 1.0)) for h, s in self.hsv]
        self.colors = np.array(rgb)
        self.dominant = self.colors[0]
        self.accent = self.colors[int(np.argmax([s for _, s in self.hsv]))]
        colored = sorted([c for c in self.hsv if c[1] > 0], key=lambda c: c[0])
        greys = [(colored[-1][0] if colored else 0.1, 0.0) for c in self.hsv if c[1] == 0]
        self.lut = self._gradient(colored + greys or [(0.08, 0.7)])

    @staticmethod
    def _gradient(stops, size=256):
        """Each cover colour holds for a while; neighbours that are close in hue blend,
        distant ones (cyan -> yellow) dip through dark instead of inventing a rainbow
        of colours that are not on the cover."""
        k = len(stops)
        out = np.zeros((size, 3))
        for i in range(size):
            p = i / size * k
            j, f = int(p), p - int(p)
            f = float(np.clip((f - 0.3) / 0.4, 0, 1))  # 60% plateau, 40% transition
            f = f * f * (3 - 2 * f)
            (h1, s1), (h2, s2) = stops[j % k], stops[(j + 1) % k]
            dh = ((h2 - h1 + 0.5) % 1) - 0.5           # shortest way round the hue circle
            if s1 > 0 and s2 > 0 and abs(dh) > 0.12:
                h, s = (h1 if f < 0.5 else h2), (s1 if f < 0.5 else s2)
                v = abs(1 - 2 * f) ** 0.7               # fade out one colour, fade in the next
            else:
                h, s, v = (h1 + dh * f) % 1, s1 + (s2 - s1) * f, 1.0
            out[i] = colorsys.hsv_to_rgb(h, s, v)
        return out

    def __call__(self, x):
        return self.lut[(np.asarray(x) * 256).astype(int) % 256]

    def hex(self):
        return " ".join("#%02x%02x%02x" % tuple(int(v * 255) for v in c) for c in self.colors)


def album_palette(url, n=5):
    """(Palette, cover brightness 0..1) from a weighted k-means of the cover."""
    img = Image.open(io.BytesIO(http.get(url, timeout=10).content)).convert("RGB").resize((64, 64))
    px = np.asarray(img, dtype=np.float32).reshape(-1, 3) / 255
    hsv = np.asarray(img.convert("HSV"), dtype=np.float32).reshape(-1, 3) / 255
    w = 0.08 + hsv[:, 1] * hsv[:, 2]                    # colourful pixels count more
    k = 8
    centers = px[np.random.default_rng(0).choice(len(px), k, replace=False)]
    for _ in range(15):
        lab = np.argmin(((px[:, None] - centers[None]) ** 2).sum(-1), 1)
        for j in range(k):
            m = lab == j
            if m.any():
                centers[j] = np.average(px[m], axis=0, weights=w[m])
    weight = np.array([w[lab == j].sum() for j in range(k)])

    picked = []
    for j in np.argsort(-weight):
        h, s, v = colorsys.rgb_to_hsv(*centers[j])
        if v < 0.12:                                    # black = "off" on LEDs
            continue
        s = 0.0 if s < 0.15 else 0.7 + 0.3 * s          # greys -> white, colours -> vivid
        if any((s == 0 and ps == 0) or (s > 0 and ps > 0 and hue_dist(h, ph) < 0.06)
               for ph, ps, _, _ in picked):
            continue
        picked.append((h, s, v, weight[j]))
        if len(picked) == n:
            break
    if not picked:
        picked = [(0.08, 0.7, 1.0, 1.0)]                # all-black cover: warm amber
    if len(picked) < 3:                                 # monochrome cover: add neighbours
        h, s, _, _ = next((p for p in picked if p[1] > 0), picked[0])
        extra = [((h + 0.06) % 1, max(s * 0.85, 0.6)), ((h - 0.06) % 1, max(s * 0.85, 0.6))] if s \
            else [(0.58, 0.3), (0.08, 0.35)]           # black & white: cool + warm white
        picked += [(eh, es, 1.0, 0.0) for eh, es in extra[: 3 - len(picked)]]
    return Palette(picked), float(hsv[:, 2].mean())


# ------------------------------------------------------------------ look ----
def scene_for(genre):
    g = (genre or "").casefold()
    for name, words in SCENE_RULES:
        if not words or any(wd in g for wd in words):
            return name
    return SCENE_RULES[-1][0]


def motifs_for(text):
    words = set(re.findall(r"[a-z']+", (text or "").casefold()))
    return [m for m, kws in MOTIFS.items() if words & set(kws)][:2]


def build_look(track):
    it = itunes_info(track["artist"], track["title"])
    dz = deezer_info(track["artist"], track["title"])
    genre = it.get("genre")
    scene = scene_for(genre)
    motifs = motifs_for(track["title"]) or motifs_for(it.get("album"))
    if "fire" in motifs:
        scene = "embers"
    elif "water" in motifs:
        scene = "rain"
    try:
        palette, cover_lum = album_palette(track["image"])
    except (requests.RequestException, OSError, KeyError):
        palette, cover_lum = Palette([(0.08, 0.8, 1, 1), (0.95, 0.8, 1, 1), (0.6, 0.8, 1, 1)]), 0.5
    try:
        started = time.mktime(time.strptime(track["created_at"], "%Y-%m-%d %H:%M:%S"))
    except (KeyError, ValueError):
        started = time.time()
    year = it.get("year")
    rank = dz.get("rank") or 0
    return {
        "id": track["id"], "artist": track["artist"], "title": track["title"],
        "album": it.get("album"), "genre": genre, "year": year, "image": track.get("image"),
        "duration": dz.get("duration") or it.get("duration"), "bpm": dz.get("bpm"), "rank": rank,
        "scene": scene, "motifs": motifs, "palette": palette,
        "vintage": bool(year and year < 1985),
        "background": float(np.clip(0.7 + 0.8 * (cover_lum - 0.35), 0.6, 1.4)),  # dark cover = moodier
        "density": 1.3 if rank > 800_000 else 1.0,                                # hits get more sparkle
        "started": started,
        "seed": int(hashlib.md5(str(track["id"]).encode()).hexdigest()[:8], 16),
    }


def describe(look):
    d = look["duration"]
    mins = f"{int(d // 60)}:{int(d % 60):02d}" if d else "?"
    fun = []
    if look["vintage"]:
        fun.append(f"vintage {look['year']} -> warm, flickery film look")
    if d and d > 360:
        fun.append("epic length")
    if look["density"] > 1:
        fun.append("certified banger -> extra sparkle")
    if look["background"] < 0.8:
        fun.append("dark cover -> moody, high contrast")
    elif look["background"] > 1.15:
        fun.append("bright cover -> fuller colour wash")
    return (f"NOW  {look['artist']} - {look['title']}\n"
            f"          genre={look['genre'] or '?'}  year={look['year'] or '?'}  length={mins}  "
            f"bpm={look['bpm'] or 'listening...'}\n"
            f"          scene={look['scene']}  motifs={', '.join(look['motifs']) or '-'}  "
            f"colours={look['palette'].hex()}"
            + (f"\n          {', '.join(fun)}" if fun else ""))


def history_entry(look):
    return {k: v for k, v in look.items() if k != "palette"} | {"colors": look["palette"].hex()}
