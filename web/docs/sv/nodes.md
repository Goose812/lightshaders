Alla noder med ingångar, utgångar, inställningar, standardvärden och gränser. Listan hämtas från servern som körs och stämmer därför alltid med editorn. Nodernas namn och beskrivningar är på engelska.

## Så läser du listan

- **En ingång som inte är kopplad** använder värdet som är inställt på noden. Några har ett automatiskt värde i stället: en positionsingång tar oftast lysdiodens egen position, och en tidsingång effektens klocka.
- **Typer:** float är ett tal, vec2 och vec3 är två och tre tal, och color är rött, grönt och blått från 0 till 1.
- **"Sparar värden mellan bildrutor"** markerar noder med minne, till exempel Trail och Smooth. De behöver en stund på sig när effekten startar.

| Kategori | Exempel |
|---|---|
| Input | Time, Music, Person, Control, Palette, Video / Image |
| Coordinates | World Position, Distance from Origin, Sphere Mask, Group |
| Math | Add, Multiply, Lerp, Smoothstep, Remap |
| Trig & Waves | Sin, Wave, Pulse Train |
| Noise | Noise, Voronoi, Random per LED |
| Colour | HSV to RGB, Hue Shift, Gradient |
| Vector | Panner, Rotate 2D, Distance |
| Utility | Trail, Smooth, Ring, Slew Limit, Code |
| Output | Output: en i varje graf. Aim: riktar rörliga huvuden |

## Noderna

{{nodes}}
