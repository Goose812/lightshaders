The Library has every effect the lights can show. Here you play them, choose which ones Music sync may use, and share them as files.

## Play an effect

1. Open the [Library](#library).
2. Press **Play**. The lights crossfade to the effect in 0.3 seconds, or 0.5 from Music sync or another mode.

The effect stays on until someone plays another one or turns on Music sync. The filters at the top show the effects in the pool, the **3D** ones (they use where each LED hangs), **Yours** (made here) and **Live data**.

| Kind | Effects |
|---|---|
| Classic | Glow, Aurora, Fireflies, Bloom, Rain, Embers, Confetti, Comets |
| 3D | Ripples, Sweep, Radar, Inward, Spiral, Orbit, Bounce, Corners, Curtains, Breathe, Lanterns, Tide |
| Live data | Weather (updated every 10 minutes), Northern lights (15), Electricity price (5), Daylight (2) |

## The music pool

The pool is for Music sync, so it is only there in an installation that has Music sync.

Music sync only picks effects that are in the pool. The switch **In the pool** on each effect adds or removes it, and [Music pool](#library/pool) shows the whole list.

For each song, Music sync makes a list and picks one effect from it:

1. With Calm on, only effects marked **calm** take part, as long as there are any.
2. The list is the classic effect for the song's genre, every effect that has the genre, and every effect without genres that people or Claude made. Built-in effects without genres, such as Glow and Confetti, are not on it.
3. Only if that list is empty, anything in the pool is used.

The effects on the list take turns, song by song: a number made from the song's id picks one. An effect of your own without genres is on every song's list, so it is picked as often as the genre's own effects.

You choose genres for a quick effect in its editor. The node studio has no field for genres, and neither does Claude, so those effects have none. A developer can set them with the [API](#docs/api/genres). Live data effects can't be in the pool.

## Make a quick effect

A quick effect is an existing animation with your settings. Press **New quick effect**.

> **Warning:** Every change in the quick effect editor shows on the lights right away. To work without showing anything, use the [node studio](#docs/editor).

1. Choose a **Base animation**.
2. Choose **Colours**: the album cover, your own, or live data (updated every 10 minutes).
3. Set **Speed** and **Energy**. Speed 0 to 100 is 40 to 180 beats a minute when you play the effect. In Music sync the song decides the tempo: Speed 50 is the song's own, 0 is 60 % of it and 100 is 140 %.
4. **React to sound** makes it follow the [microphone](#docs/inputs/people-and-music) when you play it. It does nothing while Music sync plays the effect.
5. **Music sync can pick it** is off from the start, so a new effect is only played by hand. Turn it on and choose the genres it suits, or leave the genres empty to let it take part for every song.
6. Write a name and press **Save to library**.

The copy button on a built-in effect, **Make your own**, opens the same editor with that effect's settings. That also shows on the lights.

## Change and delete

**Edit** opens an effect of your own in the editor it was made in. Built-in effects can be taken out of the pool but not changed or deleted.

Anyone can change and delete the effects people have made. If a show uses the effect, the site asks first; the clips then stay in the show as "Missing effect" and are dark.

## Share as a file

An effect can be saved as a `.ledshader` file and opened in another Lightshaders installation.

- **Export:** the download button, **Export as .ledshader**.
- **Import:** **Import an effect…**, from the same network as Lightshaders. The effect is added as a new one. It doesn't start playing and isn't put in the pool.

The file is JSON, at most 256 kB, with one effect and the names of the groups and controls it uses. At import they are matched by name. The ones that don't exist are listed, and marked "Missing: …" in the editor. A video isn't included in the file, only a reference to it. Live data effects can't be exported.
