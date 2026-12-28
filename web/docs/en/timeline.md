The Timeline plays effects in a fixed order: for an event, an opening or a presentation. You place effects as clips on tracks and add cues to step through them. Shows belong to the open project and only work from the same network as Lightshaders.

## Make a show

1. Open the [Timeline](#timeline), choose **New show**, write a name and press **Create**. It is 5 minutes long and has one track for the whole room.
2. Drag an effect from the **Effects** list to the track, or press it to add it at the playhead. The clip is 30 seconds long. Drag it to move it, and its edges to change its length.
3. Let two clips overlap to crossfade between them. An edge without a fade gets 0.3 seconds, so nothing cuts hard.
4. Press **Add a track** to light a part of the room on its own, and choose a [group](#docs/projects/groups). A track higher up covers the ones below it.
5. Move the playhead and press **Cue** where you want to be able to jump.
6. Press **Play** to watch it in the preview, and **Save show**.

Nothing shows on the lights while the target is **Preview**.

A show can also have one projection track, whose clips recall projection scenes instead of effects. Preview then also drives the project's projector windows: see [Projection](#docs/projection/the-projection-track-on-the-timeline).

## Cues and GO

A cue is a point in the show. **GO** plays on, or jumps to the next cue if the show is already playing. **Back** goes to the cue before.

- **Hold: wait here for GO** stops the playhead at the cue. The effects keep moving while it waits. Use it when a person decides when the next part starts.
- **Crossfade (s)** is how long a jump to the cue takes, 0 to 30 seconds. It is 2 from the start.
- A second press within half a second is ignored, so a double press doesn't skip a cue.

GO, Back and Stop can also be buttons on a MIDI controller, see [Inputs](#docs/inputs/what-a-control-can-do).

## Play it on the lights

1. The show's project must be on the lights.
2. Save the show. The lights always play the saved version.
3. Change the target from **Preview** to **On the lights**, and press **Play** or **GO**.

| Key | Does |
|---|---|
| Space | GO |
| Escape | Stop |

**Stop** fades to what was on before the show in 2 seconds. If someone plays an effect or changes the mode, the show ends, and the Timeline offers to resume from where it was.

Brightness, Calm and Night also apply to shows. At night the lights are dark, even if a show is playing. With Calm on, every clip edge and cue fades for at least 0.3 seconds; with Calm off a fade of 0 is a cut. A cue can turn Calm on or off until the show stops: **Calm from this cue** in the cue editor.

On a phone the Timeline is a remote control with GO, Back and Stop.

## Follow timecode

A show can follow timecode from other gear: a lighting desk, a video player or audio software. Its playhead is then the incoming code minus an offset.

1. Select the show (no clip, track or cue), and in the **Inspector** set **Follow timecode** to **MIDI (MTC)** or **Art-Net**.
2. Write the **Offset**: the code at which the show starts, for example `01:00:00:00`. Choose the **Frame rate** the offset is written in: 24, 25, 29.97 drop-frame or 30.
3. MTC comes from a MIDI device turned on in [Inputs](#docs/inputs). Art-Net timecode needs Art-Net input turned on for the project in Inputs.
4. Save the show, put its project on the lights, and press **Play** with the target **On the lights**.

The line under the offset shows the code that arrives, and **TC** follows the time in the transport while the show follows the code.

- Before the code reaches the offset, and after the end of the show, the lights show what was on before the show.
- A jump in the code of more than 2 frames makes the show jump. With Calm on it crossfades like a jump to a cue; with Calm off it cuts.
- When no code has arrived for half a second, the show stands still at that point. The effects keep moving.
- Hold cues don't stop the show, and GO, Back and Pause do nothing while it follows.
- **Stop** ends the show as usual. Code that arrives afterwards does nothing until the show is played again.

The preview doesn't follow the code: it plays the show by itself.

## When the sound or the light is late

A sound system and a chain of lighting gear both take time. **Settings** > **Delays** holds how late each of them is in this project, from −500 to 1000 milliseconds. A show on timecode is then drawn that much earlier or later so that light and sound meet, and the beat from the microphone is moved for the light.

1. Put the project on the lights, stand where the audience is and choose **Measure…**
2. Press **Start the clicks**. They play from this computer, so connect it to the show's sound system by cable. Bluetooth adds a delay of its own. Tap in time with the space bar or the big button, 20 times.
3. Press **Start the flashes**. All the lights flash white 1.7 times a second, for at most 40 seconds. Tap in time with them. Warn anyone who is sensitive to flashes.
4. Press **Save these**.

Most people tap a little before a beat, about as much for sound as for light. Timecode uses the difference between the two, so most of that cancels out. Expect the result to be 10 to 30 milliseconds off: play a show, look and listen from the same place, and adjust the numbers by hand.

It can measure delays up to 450 milliseconds. Type longer ones in.

## Make a film of the show

**Film…** above the 3D preview makes an MP4 of the whole show in the 3D view, seen from where the camera is then. Turn the view the way you want it first. The film is made on this computer, is not uploaded, and nothing is sent to the lights.

- **Size** is 1280 × 720, 1920 × 1080 or upright 1080 × 1920, with 30 or 60 frames a second.
- **Seconds at each hold** is how long the film stays at a hold cue, where the show would wait for GO. A show that follows timecode has no such stops.
- **Sound** puts a sound file under the film. **The sound starts at (s)** moves it: 2 starts it 2 seconds into the film, and −10 leaves out its first 10 seconds. The sound goes on during a hold.
- The project's Calm and strobe limit apply in the film as on the lights. The film shows the show alone, at full brightness: without the brightness fader, Night, layers from Live, the programmer, cue lists and the projection track.

A film can be 20 minutes at most. It takes about as long to make as it is, and longer in the bigger sizes. The tab may be in the background meanwhile. It needs a browser that can encode H.264: Chrome, Edge or the Lightshaders app.

**CO2 jets in the 3D view (s)** in the cue editor draws a jet from every CO2 fixture when the show reaches the cue, in the preview and in films. It appears in projects with such a fixture, and it is only a drawing: when a real valve may open is decided at the venue.

## Recordings

**Recordings…** at the top of the Timeline saves a show as a file with every value sent to the lights, 40 times a second. It plays back exactly as it was made, however the effects are changed later. That suits an exhibition or a shop window that should look after itself.

- **Record the show** works the open show out from beginning to end. Nothing is sent to the lights meanwhile. It takes about as long as the show. The file is as long as the show, plus **Seconds at each hold** for every hold cue.
- **Record the lights** saves what the lights do from when you start until you stop, up to 3 hours. Use it for effects that listen to music or follow people, and for cue lists and faders.

Press **Play** beside a recording. With **Loop** it starts again without a gap until somebody stops it. Without it, the lights go back to what was on before.

While it plays, the brightness fader, layers, the programmer and cue lists change nothing. Night, Turn off, brightness 0 and areas that are off limits still make the lights dark. Choosing something in Live ends it.

A recording fits the lights it was made for: as many LEDs, and the same fixtures on the same channels. If they have changed, or the project has a stricter strobe limit or Calm now, it isn't played, and the list says why. If it is playing when that happens, it stops. It plays again when the reason is gone, unless you have chosen something else by then: an effect, a show, GO on a cue list or the programmer on the lights.

### Let it run by itself

A recording that plays starts again from its beginning when Lightshaders starts, also after a power cut. For that the computer has to get there without help:

1. Right-click the Lightshaders icon by the clock (it may be behind the small arrow) and turn on **Start with Windows**.
2. Let Windows sign in without a password. Otherwise the computer waits at the sign-in screen after a restart, with the lights off. Press Windows+R, run `netplwiz`, choose your user, clear the box that says a password is needed, press OK and type your password. If there is no such box, first turn off *only allow Windows Hello sign-in* in Windows' sign-in options. Anyone at the computer gets in too, so lock it away.
3. In the computer's BIOS, set it to turn on when the power comes back.
4. Look at [Calm's times](#docs/calm) and Night in this project. A recording made without Calm stops while Calm is on: the lights show what was on before, and the recording plays again afterwards. To have it play then too, record it with Calm on. Night makes the lights dark.
5. **Save as a file**, below, and keep the file somewhere else. An exported project doesn't contain its recordings.
6. Try it: pull the plug, put it back and wait.

The computer doesn't go to sleep by itself while a recording plays or waits to play again.

### Files

Under **More**, **Save as a file** gives a .lsrec file to keep or to import on another computer. **Export as FSEQ** is for players without Lightshaders, such as Falcon Player. Set up its channels there: 512 for each universe in order, then the LEDs.

## Clip and track settings

Select a clip to see its settings in the **Inspector**: **Level (%)**, **Fade in** and **Fade out**. **Mute** turns a track off. **Solo** shows only that track, in the preview. **Loop at the end** starts the show again from the beginning.

If Lightshaders restarts during a show, a looping show without holds plays on by itself. Others wait for GO.

## Limits

| | At most |
|---|---|
| Shows in a project | 32 |
| Tracks in a show | 8 |
| Projection tracks among them | 1 |
| Clips in a show | 400 |
| Cues in a show | 200 |
| Length | 1 second to 4 hours |
| Clips at the same time on a track | 2 |
