This tutorial goes from an empty graph to a saved effect: soft patches of light that drift slowly through the room in the effect's colours. It takes about ten minutes. Nothing shows on the lights until the last step.

Have the editor open in a second window beside this page, or switch between the tabs: the Docs tab opens where you left it.

![Panner goes into Noise. Noise goes into Palette and Smoothstep. Palette goes into Output Color, Smoothstep into Output Brightness.](img/graph.svg)

A graph is read from left to right. It is calculated for every LED, 40 times a second, and **Output** gives the LED its colour and brightness.

## Start with an empty graph

1. Open the [Library](#library) and press **New in the node studio**. This gives you a new effect, and the button at the top right says **Save to library**. If it says **Save changes**, you are changing an effect that already exists.
2. In **Start from…**, choose **Empty graph (just Output)**. The preview is white: every LED is fully lit.
3. Drag the **Output** node to the right by its title, to make room.

## Make patches of light

1. Drag from Output's **Brightness** pin to an empty place on the left. A menu opens. Type `smoothstep` and press Enter. The node is wired to Output by itself, and the room goes dark.
2. In the details panel on the right, set **Min** to `0.5` and **Max** to `0.8`. Values under 0.5 become dark, values over 0.8 become full light, and between them the edge is soft.
3. Drag from Smoothstep's **X** pin to an empty place. Type `noise` and press Enter. Still patches of white light appear.
4. Set **Octaves** to `1`. The patches lose their fine detail and become softer.

Noise gives each point in the room a value from 0 to 1, and points near each other get similar values. Smoothstep only lets the highest ones through, so most of the room stays dark.

## Make them move

1. Drag from Noise's **Position** pin to an empty place. Type `panner` and press Enter.
2. Set **Speed** to `0.15`, `0` and `0.1`.

Panner moves the positions before Noise reads them. The first number drifts the pattern along x at 0.15 m/s, or 0.09 m/s with Calm on. The third moves through the noise in height, which makes the patches change shape as they drift.

## Give them colour

1. Click an empty place and press **Home** to see the whole graph.
2. Drag from Output's **Color** pin to an empty place. Type `palette` and press Enter. All patches get the same colour.
3. Drag from Noise's output pin to Palette's **X** pin. The colour now changes inside each patch.

Palette has the colours of the album cover, so the effect changes colour with the music. In an installation without Music sync it has a fixed set of colours. When Music sync plays the effect and **My own colours** is on, your colours are used instead.

## Save and play

1. Write a name, for example `Slow drift`.
2. Turn on **Calm-safe**. If you don't see it, press **Options** first. It marks the effect as calm.
3. Turn on **Music sync can pick it** if Music sync may play it too. It is off from the start. An effect [without genres](#docs/library/the-music-pool) takes turns with the other effects in the pool, song by song.
4. Press **Save to library**.
5. Open the [Library](#library), find the effect under **Yours** and press **Play**. Now it shows on the lights.

Calm-safe is a promise from the person who made the effect, not a measurement. This one keeps it: with Calm on, no LED changes by more than about 10 % of full in a tenth of a second, and the limit is 30 %. [What works on these lights](#docs/calm) has the other guidelines.

## Change it

Press **Edit** on the effect in the Library and try one value at a time:

| Change | Result |
|---|---|
| Smoothstep **Min** `0.4` | More of the room is lit |
| Noise **Scale** `0.5` | Patches twice as large |
| Panner **Speed** `0.05, 0, 0.05` | Slower drift |
| Noise **Octaves** `3` | More detail in the patches, and quicker changes |
