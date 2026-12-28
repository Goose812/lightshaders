Tell your own Claude how the lights should look, and it makes the effect in Lightshaders. It can be reused and changed afterwards like any other effect. Making and saving an effect doesn't change the lights.

## Connect your Claude

You need to be on the same network as Lightshaders, with Claude Code or the Claude desktop app on your computer. This is done once. claude.ai in a browser and the phone app can't connect.

{{connect}}

Then ask Claude: "Which effects are in Lightshaders?" If it answers with a list, the connection works.

## What to write

Describe what should be seen, where in the room, and how fast. Examples:

- Make a slow sunrise for the room: deep red at one end of the room that turns into warm yellow over 40 seconds. Call it Sunrise.
- Make an effect with a few soft blue lights that wander around the room. Mostly dark.
- Change Sunrise: make it dimmer and more orange.
- Make one like Sunrise, but slower.
- Play Sunrise on the lights. And later: Put back what was on before.

"Change it" changes the same effect. "Like that one, but slower" makes a new one and leaves the first as it is.

With Calm on, everything in the effect takes about 1.7 times as long: 40 seconds become 67. A preview covers at most 60 seconds.

Claude tests the effect in a preview: pictures of the room from above at eight moments, each tube over time, and a measurement of brightness and flicker. You can ask it to show you the preview or to change something before it saves. Saving usually takes 5 to 40 seconds, because the effect is measured first. So can the first time an effect is played.

Claude saves the effect under your name, so give your first name if it asks. Use the same name next time: an effect can only be changed by a Claude that gives the name it was saved under. The name isn't a login. Anyone can write any name, and it is shown on the site.

## Where the effect ends up

- **In the Library**, under **Yours**, in the project that is on the lights. Where there is Music sync: it is not in the music pool, so Music sync doesn't pick it. If someone turns on **In the pool** it takes turns with the other effects for every song, as it has [no genres](#docs/library/the-music-pool).
- **In the editor.** The link your Claude gives you opens the effect in the [node studio](#docs/editor), where everything can be changed by hand.
- **As a `.ledshader` file** on the Lightshaders PC. The file is updated when the effect is edited, gets a new name when the effect is renamed, and is kept if the effect is deleted from the Library. Claude can give you the file, and it can be [imported again](#docs/library/share-as-a-file).

If the name is already taken, the new effect gets a number after it. There can be at most 200 effects made this way. After that, someone has to delete some in the Library.

## What Claude can and can't do

| | |
|---|---|
| Read | The guide, the nodes, the effects, and what is on the lights now |
| Preview | Any effect except the live data ones, without showing it on the lights |
| Save | New effects, and changes to effects it has made under the same name |
| Play | An effect from the Library, when you ask for it, and put back what was on before |
| Not at all | Delete effects. Change brightness, Calm, settings, devices, projects, shows or outputs |

The server enforces these rules.

### When a change becomes a copy

The original stays as it is, and the change is saved as a new effect, if the original:

- wasn't made through Claude, or was made under another name
- was last saved on the site under another name, or without a name in **Settings**
- is on the lights right now
- is in the music pool, in a layer, in a show, or played by a button in [Inputs](#docs/inputs).

This way a change by Claude never shows on the lights by itself.

If you have edited the effect on the site under the same name, Claude has to fetch the new version before it can save. Your own changes aren't lost.

### When an effect isn't played

- A show is playing, the lights are off, it is night, or WLED is in control.
- The measurement says that the effect flashes. It covers what the picture shows, and 60 seconds of the effect before it is played. The effect is saved, but has to be made calmer before Claude can play it while the project's Calm is on. With Calm off, Claude can play it. The limits are in [What works on these lights](#docs/calm/check-it).
- It is one of the built-in effects Bloom, Embers, Confetti and Comets, which are over the limits, or an effect with live video (NDI), which can't be measured. They can be played from the [Library](#library).
- The measurement couldn't be finished, because the PC was busy or the effect is heavy. Ask Claude to try again or to make the effect simpler.

While an effect that a Claude started is on the lights, Lightshaders also limits how fast each LED may change, in case the measurement missed something. The same effect played from the site isn't limited.

### Put back

Claude can put back what was on before the first effect it played. That is no longer possible if a person has chosen something else in the meantime, or if Lightshaders has restarted. Choose what you want in [Live](#live) or the Library instead; where there is Music sync, that is the usual choice.

## When it doesn't work

| What happens | Reason and what to do |
|---|---|
| Claude can't reach Lightshaders | Your computer isn't on the same network as Lightshaders, or a VPN hides the local network. Open the address above in your browser: if the site doesn't open there, Claude can't connect either |
| The site doesn't open for anyone | The PC that runs Lightshaders is off or restarting. The lights then show the controllers' own look |
| You use claude.ai in a browser, or the phone app | They connect from Anthropic's servers and can't reach your local network. Use Claude Code or the desktop app. The effects can still be played from the phone in the [Library](#library) |
| Claude says it has no Lightshaders tools | Start a new conversation after connecting. In Claude Code, `/mcp` shows the connection. In the desktop app, check that the extension is turned on |
| You ask in a cloud service | It can't reach the PC. Ask your own Claude |
| It worked before, but not now | The address may have changed. Compare it with the one above, and change it in the extension's settings or add it again in Claude Code |
