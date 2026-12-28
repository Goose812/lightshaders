Live shows what the lights are doing and has the controls for every day: brightness, Calm and night, and Music sync with your own colours where there is Music sync.

## What you see

The preview at the top shows the room in 3D with the colours the LEDs have right now. Drag to turn it, right-drag to move, hold Ctrl and scroll to zoom. Under it is a line with the last change and the name of the person who made it, if they have entered one in **Settings**.

A message appears here when something affects the lights: a controller is offline, WLED is in control, a power supply is waiting, a show is playing, or it is night.

## Music sync

Turn on **Music sync** and the lights follow the song that is playing in the room. Music sync needs a service that says what is playing. An installation without one doesn't show Music sync, and what this page says about it and **My own colours** doesn't apply there.

- **Scene.** The song's genre decides. Music sync picks among the effects in the [music pool](#docs/library/the-music-pool) that suit the genre. The same song gets the same effect as long as the pool is unchanged.
- **Colours.** Up to five strong colours are taken from the album cover.
- **Tempo.** The beat is calculated from the song's tempo (BPM) in Deezer's catalogue, or 100 BPM when it is unknown. The effect's **Speed** raises or lowers it, and at 50 it is the song's own. Music sync doesn't listen to the sound in the room, so the beat has the right speed but isn't locked to the drums.

It asks for the current song every 5 seconds, so a new song shows within a few seconds. Songs from before 1985 get a warmer tint. Until a song has played, the lights have a dim, warm glow. When the music stops, the last song's effect stays on.

To stop Music sync, play an effect in the [Library](#library) or press **Turn off**. [How it works](#docs/how-it-works) has the details.

## My own colours

Turn on **My own colours** to keep the scene and tempo of Music sync but only show the colours you choose, 1 to 5. Black can't be chosen. **Quick palettes** has ready-made sets.

Each LED gets the nearest of your colours, and the scene decides how bright it is. A dark colour therefore lights up at full strength: dark red looks the same as red.

The switch doesn't start Music sync. If another effect is playing, the colours are used the next time Music sync is on.

## Tap tempo

Without a microphone, or when it gets the beat wrong, you can tap the tempo yourself. Press **Tap** in Live on every beat, with the mouse, a finger, or Space or Enter while the button is selected. The first press is the first beat of a bar.

- **From the second tap** there is a tempo, from 40 to 240 beats a minute, and every tap makes it more exact. The square on the button lights on each beat.
- **One more tap a little later** helps the most. The line under the button says for how long the beats between are counted right. Then tap once more after a minute.
- **A new song:** just tap again. Two or three taps are often enough for the old tempo to go, more if the new one is close to it.
- **Half** and **Double** are for when the lights move twice as fast as the music, or half as fast.
- **Listen again** forgets the taps, and the beat comes from the microphone. That also happens when another project goes on the lights and when Lightshaders restarts.

Effects with **React to sound** on, effects made with sound nodes, and Music sync follow the taps. Others keep their own **Speed**. While a tempo is tapped the loudness, bass and drums are made up to fit it, and the microphone isn't used. Buttons and pads can tap too: [What a control can do](#docs/inputs/what-a-control-can-do).

## Layers

**Layers** appears in Live when the project on the lights has groups (the Demo room has them). A layer plays one effect from the library on one group, on top of whatever Live plays.

- **Add a layer** adds a row with a group that has no layer yet (the first group when all have one) and the effect that plays now (Glow when none does). Each row has a group, an effect, a **level** slider, an on/off switch, and buttons to move it up, move it down or remove it. Rows can also be dragged.
- **Order:** the top row is the top layer. A layer covers the layers and the look below it in proportion to its level: at 100 % only the layer shows on its group, at 50 % the two are mixed half and half.
- **Fades:** a layer fades in and out over half a second, when it is added, removed, switched on or off. When its effect changes, the new effect fades in over the old one; when its group changes, it fades out on the old group while it fades in on the new one.
- **At most 8 layers** per project. Each project keeps its own layers, also while another project is on the lights.
- **Paused:** layers are not drawn while a show plays, while the lights are off or while WLED shows its own look. At Night they go dark with everything else, and the section says so.
- A layer whose group or effect was deleted is marked in red and shows nothing.
- **Heavy layers:** when the lights run under 30 frames per second for a few seconds, the section shows the measured rate. Fewer or lighter layers bring it back to 40.
- In the **Library**, the layers button on an effect (**Play on a group…**) adds that effect as a layer on the group you pick.

Layers can only be changed from the same network as Lightshaders. Music sync's choice of effect, **Play** in the Library and Claude's **put back** leave the layers as they are.

## Brightness and off

- **Brightness** applies to everything, including shows (and the light cube, where there is one). Lower it for a film. It stays there until someone changes it.
- **Where it is:** at the bottom of the menu on a computer. On a phone it is above the tabs at the bottom of the screen, together with Calm and Turn off. It is hidden there in Editor and Docs.
- **Turn off** makes the lights go dark. Press it again, **Turn on**, to light it.
- **Give back to WLED**, in **Settings**, stops Lightshaders from sending. The controllers then show their own saved look until someone picks something in Lightshaders.

## Calm

**Calm** is a setting of each project, on from the start and meant for working hours. The button switches it for the project on the lights. It removes flashes and slows things down:

- Music sync only picks effects marked calm, if the pool has any.
- Effects made with nodes run at 60 % speed, and no LED can brighten by more than 25 % of full in a tenth of a second, or dim by more than 20 %.
- Five classic effects are shown as calmer ones, also when you play them yourself: Bloom and Confetti as Fireflies, Embers and Rain as Glow, and Comets as Aurora.
- The 3D effects run at about 60 % speed.

A time window in **Settings** > **Calm**, or the show that is playing, can turn Calm on or off for a while; the Live tab then says so and until when. What Calm off allows is in [What works on these lights](#docs/calm/with-calm-off).

## Night

At night the lights fade to black in about 20 seconds, and a light cube turns off. In the morning everything comes back as it was. The times are in **Settings** > **Night**, 22:00 to 08:00 from the start. In an installation without the project **Our office**, Night is off until you turn it on.

If you are in the room at night, press **Light up for an hour** in Live. **Go dark now** ends it early.

## Settings

**Hover help**: rest the pointer on a setting, button, tab or node pin and a box says what it does. With the keyboard, move to it with Tab. The switch under **Appearance** turns the boxes off in this browser.

The gear at the bottom of the menu opens **Settings**:

| Part | What it does |
|---|---|
| Your name | Shown next to the changes you make |
| Give back to WLED | Hands the lights to the controllers' own look |
| On a phone or another computer | The address to open there (not shown in an installation with the project **Our office**) |
| Lights / controllers | The controllers, with **Flash** (a lime pulse for 3 seconds) and **Scan again**. They are added in [Setup](#setup) > **Devices**, and those of **Our office** here, under **Found on the network** |
| Night | The hours when the lights are dark |
| Place and electricity | Used by the weather, daylight, northern lights and electricity price effects |
