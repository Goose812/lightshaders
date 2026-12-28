Find what you see in the headings. Start in [Live](#live): most causes show as a message there.

## All the lights are dark

| Cause | How it shows | What to do |
|---|---|---|
| Night, 22:00 to 08:00 by default | Live says "Night: dark until …" | **Light up for an hour**. The times are under [Night](#docs/live/night) |
| Turned off | The button next to **Calm** says **Turn on** | Press it |
| Brightness is low | The [Brightness slider](#docs/live/brightness-and-off) | Raise it |
| An effect that is dark by design | An effect that follows people is dark when nobody is there | Play another effect |
| The power supply is off or starting | Live says "Power supply …" | Wait for the warm-up, or **Switch on** in [Outputs](#outputs) > **Power** |
| A show with an empty part or a missing effect | Live says that a show is playing | Stop it in the [Timeline](#timeline), or pick something in Live |

## One tube is dark

1. Live says if a controller is offline. Check that it has power.
2. Open **Settings** > **Lights / controllers**. Controllers are checked every 30 seconds and searched for on the network when one is missing. **Scan again** does it at once.
3. Press **Flash**. If the tube pulses lime, the connection works and the effect is dark there. It may be limited to a group.
4. If other tubes on the same controller work, check the tube's own cable and power.

## The lights have frozen or are jerky

- **All the tubes, with the site working:** something is filling the WiFi. Art-Net or sACN sent as broadcast or multicast is a known cause: it has made the controllers lose almost half of their packets. Look for a light program (Resolume, TouchDesigner, QLC+ or similar) on a computer on the same WiFi and give its output a fixed address, or stop it.
- **One tube:** weak WiFi at that controller, or a power supply that can't keep up. Lower the brightness: if the tube then works, it is the power.
- **The site doesn't answer either:** the PC that runs Lightshaders is off, asleep or restarting, or Lightshaders has hung. A hung Lightshaders is restarted by itself, see [Lightshaders restarted by itself](#docs/troubleshooting/lightshaders-restarted-by-itself).

## Lightshaders restarted by itself

The launcher, the program that starts Lightshaders on the PC, checks it every 10 seconds and starts it again when it:

- has exited, for example after an error;
- has not answered for a minute;
- has answered for a minute that its frames have stopped.

A hung Lightshaders is restarted within about a minute and a half. During a restart the controllers keep the last frame for a few seconds and then show WLED's own look until Lightshaders sends again. The site connects again by itself. Settings and effects are saved files and are kept.

In the first two minutes after a start nothing is checked. Lightshaders has taken 1 to 11 seconds to start; the rest is margin, for example for a slow start just after Windows has started. If it keeps stopping (5 restarts within 10 minutes), the launcher waits a minute before each further start.

Each restart and its reason are written to `logs/lights.log` on the PC that runs Lightshaders: "exited with code N", "not answering for 60 s" or "frames stopped for 60 s". Restarts that come back are worth reporting to the person who runs the lights, with that file.

## Wrong colours or a look nobody chose

| What you see | Cause |
|---|---|
| A look that isn't in Lightshaders | WLED's own. Lightshaders has stopped, **Give back to WLED** was pressed, or [another project is on the lights](#docs/projects/open-or-on-the-lights) |
| Foreign colours in one or two tubes, perhaps flickering | Another program sends Art-Net to the controllers, see above |
| Colours that don't match the album cover | **My own colours** is on, or the song wasn't recognised |
| Brown is orange, grey is white | [LEDs can't show dark colours](#docs/calm/what-can-be-seen-in-the-tubes) |
| The tubes get redder or yellower towards one end | The voltage drops along the tube. Lower the brightness, or feed power at both ends |

## The lights blink

1. Turn on **Calm**.
2. Look in Live at what is playing. Effects made by others are only as calm as they were built. Play another one, and take it out of the pool in the [Library](#library) if Music sync picked it.
3. If it blinks with a still, calm effect too, it isn't the effect. See [The lights have frozen or are jerky](#docs/troubleshooting/the-lights-have-frozen-or-are-jerky).

## The lights don't follow the music

- **Without Music sync:** effects made with sound nodes follow the microphone chosen in [Inputs › Music](#docs/inputs/people-and-music), and so do the others with **React to sound** on. Until one is chosen they keep a steady beat of their own.
- **The wrong song or none, with Music sync:** Lightshaders reads what is playing from one music service, so other players aren't seen.
- **The beat is off:** the beat is calculated from the song's tempo and the effect's **Speed**, not taken from the sound in the room. Speed 50 gives the song's own tempo.
- **No microphone, or it gets the beat wrong:** tap the tempo yourself in [Live](#docs/live/tap-tempo).
- **The same effect every time:** a song always gets the same one while the pool is unchanged. Put more effects with the right genres in the [pool](#library/pool).
- **Nothing reacts to sound:** sound nodes set to `mic` use the microphone that is chosen in [Inputs › Music](#docs/inputs/people-and-music). **React to sound** does too, but only when you play the effect yourself, not in Music sync. In an installation with a light cube it is the cube's microphone, and the cube must have power.
- **The music has stopped but the lights go on:** the last song's effect stays on until the next song.

## An effect is missing

- Another project is on the lights. Each project has its own Library. The switcher at the top of the menu shows which one.
- Someone has deleted it. An effect made through Claude is still a file on the PC that runs Lightshaders.
- It was never saved. Drafts are only in the browser where they were made.
- It is in the Library, but Music sync doesn't play it: it isn't in the pool (new effects start outside it), it isn't marked calm and Calm is on, or its genres don't match the song's ([how the pick works](#docs/library/the-music-pool)).
- You play it, but see something else: Calm [replaces five of the classic effects](#docs/live/calm).

## An effect is dim or stops

"Too slow for the lights" means that the effect takes too long to calculate, and a dim light is shown instead. In the node studio, use fewer Noise octaves, fewer Code nodes with `noise`, or fewer nodes in all.

## Another project is on the lights

Open the project you want back and press **Run on the lights…** in [Setup](#setup). In an installation with the project **Our office**, **Put Our office back** under the project switcher restores it as it was.

## The Lightshaders program says that something is wrong

The program's window shows the site while Lightshaders runs, and a page of its own when it doesn't. If something in the window isn't saved, the window stays as it is until you open it again from the icon.

| What it says | What to do |
|---|---|
| "Lightshaders isn't running" | Somebody stopped it. Press **Start it**, unless something else on this PC normally runs the lights: then that one should start it |
| "Lightshaders didn't start" | Open **The last lines of the log** under the text: the reason is often in the last one. **Open the logs** shows the files. Press **Try again**. If it names a folder on a drive that isn't there, connect the drive |
| "Another program is in the way" | Another program uses the same port (8080). Close it and press **Try again**. If you don't know which one it is, restart the computer |
| "Lightshaders' files are missing" | Install Lightshaders again. Your rooms and effects are kept |
| "Lightshaders needs Microsoft Edge WebView2" | Press OK to download it from Microsoft, open the file you get and then Lightshaders again. It doesn't start the lights until then |
| "Something else on this computer ran the lights last time" | Wait up to two minutes for that to start them. **Start it** starts it from the program instead |

## The site doesn't open or won't let me change something

- "Only from the same network as Lightshaders": you are connected from outside, or through a VPN. Join the network Lightshaders is on and open the address it has there.
- **The page doesn't open at all:** the PC that runs Lightshaders is off or restarting, or Lightshaders isn't started on it. Where it is set to start with Windows, it starts by itself when the PC is logged in. Ask the person who runs the lights.
- **It opens on that PC, but not on a phone:** use the same network, and the address under **Settings** on the PC. If it still doesn't open, Windows' firewall on the PC is usually in the way. On the PC, do both of these:
  1. In Windows' **Settings** > **Network & internet**, open the network you are on and choose **Private network**. Only do this with a network of your own.
  2. Open **Allow an app through Windows Firewall** from the Start menu, press **Change settings**, and tick **Private** for every line called **python.exe** or **Python**. Lightshaders runs on Python. This may need an administrator's password, and it also lets in other programs on the PC that run on the same Python.
- **Claude can't connect:** see [When it doesn't work](#docs/claude/when-it-doesnt-work).
