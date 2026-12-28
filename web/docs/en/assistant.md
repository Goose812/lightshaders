The Assistant panel lets a Claude help with the whole setup: groups, faders and buttons, layers, shows, fixtures, projection scenes, looks and cue lists, besides effects. You see each change as it is made, and can undo it with one click.

Open it with **Assistant**, last in the menu. It stays beside the page while you work. It is only there on the same network as Lightshaders.

## Connect Claude

Claude Code is a program of its own, from Anthropic. It needs a Claude account of your own: the paid plans include it, the free plan doesn't. There are two ways:

- **Your own Claude.** Open the panel, or **Setup › Assistant**, and follow the steps under **Connect Claude**. They include a setup key, which is what gives Claude the extra tools. The Claude desktop app works too: paste the key in the settings of its extension. Anyone on the same network can see the key there. **Make a new key** in **Setup › Assistant** stops every Claude that uses the old one.
- **The terminal in the panel**, on the PC that runs Lightshaders. See [below](#docs/assistant/the-terminal).

A Claude that is connected without the key can make and play effects, as described in [Ask your Claude for an effect](#docs/claude).

## What to write

- Make a group of the left half of the room and call it Left.
- Make the left side blue and the right side red, swapping back and forth, with the speed on fader 3.
- Make a show of two minutes that starts with that effect and fades slowly to something warm.
- Add eight RGBW fixtures to the universe Front, from address 1.
- Make a look for a speech: the two front heads on the lectern, warm white, and the rest of the room at 20 percent blue.
- What is fader 3 used for?

A fader is numbered as on the screen: fader 3 is the third one of the on-screen controller, unless you say that you mean a MIDI device.

## Live on the lights

This switch at the top of the panel decides whether Claude may change what the lights show. It is off each time Lightshaders starts.

| | Off | On |
|---|---|---|
| Make something new that nothing uses yet | Yes | Yes |
| Change something that isn't in use | Yes | Yes |
| Change something the lights use now, a layer, or fixtures in the project on the lights | No | Yes |
| Make a fader or button that does something by itself, such as the brightness | No | Yes |
| Set lights in the programmer while it is in Blind, and save looks, palettes and cue lists | Yes | Yes |
| Play an effect, a look or a cue list, or put the programmer on the lights | No | Yes |

Other projects can always be changed, as nothing in them reaches the lights. With the switch on, [the rules for playing an effect](#docs/claude/when-an-effect-isnt-played) still apply: nothing that flashes while Calm is on, and nothing at night or during a show.

## What it did

The list in the panel shows what Claude changed, newest first, and what was refused and why. Under **What it was told** you see the exact answer it got. **Show** opens the page where it is. With **Follow** on, the page does that by itself, until you go somewhere else or have something unsaved.

**Undo** puts back what was there before. It isn't possible when:

- the same thing has been changed since, as that change would be lost. If Claude made it, undo the later change first
- something uses what was made: an effect that is on the lights or in a show, a group or a fader that an effect uses, or fixtures that have been placed or put in a group
- the change is too old: the list keeps the last 200 lines.

Claude works in the same [programmer](#docs/programmer) as you. It has to read what is held there before it changes anything, and the list says when it replaced something that was held before. **Undo** puts that back.

It can read which areas are off limits for the moving heads, but not change them.

Claude can't delete anything. Ask it what to remove, and do that yourself.

## When you both change something

If Claude saves a group, a fader or a show that you have open, the page takes the new version. If you have unsaved changes to the groups or the controls, your save keeps both. The page asks only when you have both changed the same thing, or the same show: keep editing, use theirs or save yours. Claude, in turn, can't save over something that has changed since it read it.

## The terminal

On the PC that runs Lightshaders, the panel can also run Claude Code, with your own account. Turn it on under **Setup › Assistant**, where you can also see what is missing. It is off until someone turns it on.

> **Note:** Whoever uses the terminal has the same access to the PC as the person signed in to Windows. Claude itself only gets the tools of Lightshaders there, but a line that you begin with `!` runs as a command on the PC. That is why the terminal can't be opened from another computer.

The keys: Ctrl+C copies marked text and otherwise interrupts, Ctrl+V pastes, and F6 leaves the terminal.
