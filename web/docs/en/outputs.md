Outputs sends what Lightshaders does to other systems: pixel controllers, sound and light programs, MIDI controllers and power switches. It also has a budget that keeps power supplies from being overloaded. It only works from the same network as Lightshaders, and only the project on the lights sends anything.

Press **Save outputs** after a change in OSC, MIDI, Power or Budget. In **Patch**, each form has its own button to save it, and a held value is saved when it is set.

## Pixels with Art-Net and sACN

WLED controllers get their pixels over DDP and need no settings here. Other pixel controllers are added in [Setup](#setup) > **Devices** > **Add an Art-Net, sACN or USB DMX pixel controller**.

- A universe holds 170 RGB pixels or 128 RGBW pixels. Lightshaders counts out the universes for longer strips. A project has at most 256.
- It sends 40 frames a second. The controllers never answer, so the site can't show whether one receives.
- DMX fixtures with a channel profile (pars, bars, moving heads) are patched in universes: see the next section.
- **Identify** in Outputs shows which lamp is which.

> **Warning:** Give every device its own address. Don't send Art-Net as a broadcast, or sACN as multicast, on the WiFi. WLED controllers receive Art-Net too: a broadcast can take them over and make them lose almost half of their packets.

## DMX fixtures and the patch

A DMX fixture (a par, a wash, an LED bar, a moving head, a fog machine) is added and changed in [Outputs](#outputs/patch) > **Patch**, not in Setup. Each one has a channel profile, a universe and a first channel. It is placed in Mapping like a strip, and the effect sets its dimmer, colour channels, shutter and colour wheel from the colour at that place. Its other attributes (pan, tilt, gobo, zoom and so on) hold a value set in the Patch, or else the profile's home value.

Setup's device list leaves the fixtures out and shows one line with their number and a link to the Patch (on a phone, to the Patch's status), and Setup's header counts them apart from the other devices. A project has at most 512 fixtures and, besides them, 64 other devices.

### Universes and outputs

A universe is 512 DMX channels. In every frame its channels are filled once and the same 512 bytes go to each of its outputs, 1 to 4 per universe:

- **Art-Net:** an address and a universe number from 0 to 32767. Many consoles and nodes count Art-Net universes from 1: their "Universe 1" is universe 0 here.
- **sACN:** an address, or none for multicast, a universe number from 1 to 63999 and a priority from 1 to 200.
- **USB DMX:** the interface type and the interface (see [USB DMX](#docs/outputs/usb-dmx)).

**Add a universe** asks for a name and the outputs. Each universe is one row: its name, the number of fixtures, its outputs (such as "Art-Net 3 · stage-node" or "USB DMX · COM3") with their state (sending, frames a second, or why not), the channels used, and under it a bar of the 512 channels: fixtures white, pixel controllers grey, and the channels two devices use red. Pixel controllers from Setup are listed with their universes too; they are changed in Setup. With more than seven rows the first six show, and **Show all** shows the rest.

- Two universes, or a universe and a pixel controller, that send to the same protocol, address and universe number clash: the second one sends nothing, and both rows say so.
- An output without an address or port sends nothing and says so. One imported without its address says so in the universe's form; saved there, it sends to the address given, and sACN without an address sends by multicast.
- A universe that fixtures use can't be deleted; the message names them. Move them to another universe first.
- A project has at most 256 universes.

Projects from before universes had the protocol and address on each fixture. Such a project is converted once when it is loaded: one universe per distinct output, with the fixtures pointed at it. It sends the same bytes as before, and the old device list is kept as `devices.pre-14a.json` beside the new one.

### The fixture table

All fixtures are in one table: name, profile, channels and universe, held values, state and **Locate**. The address shows the channels first. The universe's name is left out where it tells nothing: with one universe, when every row shown has the same one, and, sorted by address, after the first row of each universe on the page.

- **Filter:** every word typed has to be found in the name, profile, universe, channels or values.
- **Sort:** press a column's heading. The table shows 100 rows at a time, with **Previous** and **Next** under it and beside the filter.
- **Select:** a click selects one fixture (pressed again, none). Ctrl-click (Cmd on a Mac) or the checkbox adds or removes one, and Shift-click selects every row between the last one and this one. **Select all** selects the rows the filter shows, and no others.
- **Keyboard:** the table is one stop for Tab. In it, the arrow keys move between rows (past the last row of a page, to the next page), Home and End go to the first and last row, Page Up and Page Down change the page, Space selects or deselects, Shift with an arrow extends the selection, Ctrl+A selects all that the filter shows, Escape clears the selection, and Enter goes to the selection's title. Escape in the selection goes back to the row.
- **State:** a mark and a word. A filled dot: OK or shared. A ring: not sent (a universe without an output that sends), waiting for a profile, or "Stays dark" (sent, but its profile holds the shutter closed: the selection says which range to add). An error is red text with "!": overlapping channels, a universe that doesn't exist, a profile that isn't in the project ("Profile missing": it sends nothing until one is chosen), or broken. Sorted by state, errors come first; broken fixtures are last in every order. While any fixture has an error, the Patch tab shows "!", and on a phone the Patch status starts with a line such as "1 fixture: profile missing". Two fixtures with the same universe, first channel, profile, cells and values are shared: one fixture run as two, with the higher of their colours sent. A broken fixture is one the server can't read (after a hand edit of the project's files, for example): it sends nothing, the selection says why, and it can be deleted, or moved to a universe and first channel to repair it. An imported fixture no profile matched shows "Choose a profile": its channels are held at 0 until a profile is chosen for it.

With a window 1440 pixels wide or more, the selection is a panel beside the table. In a narrower window it is held at the bottom edge of the window, under the table, and its title stays in view while it scrolls. The row clicked stays where it is on the screen. If the panel would cover it, the page scrolls until the row is clear of it.

Changes made elsewhere (another window, the API, an import) show within about 2 seconds. While a field of the Patch has the focus, or a dialog is open, they wait and show once it is left; the focus stays on the same field or row.

- **One fixture:** its name and profile, its universe and first channel, its held values, Locate and Delete.
- **Several:** **Re-address** puts them in one universe from a first channel, in the table's order. Without a **Step**, each fixture starts right after the one before, also when their profiles differ in width; with one, each starts Step channels after the one before. Fixtures from several universes start with no universe and no first channel chosen. The summary shows the channels they will take and names any fixtures that would share channels, with others or with each other. Then their held values and Delete. Moving and deleting are one change each: it all happens, or, with an error, nothing does.
- **Locate** lights a fixture lime for 20 seconds and dims the rest; pressed again, it stops. It works when the project is on the lights.

**Add fixtures** adds up to 512 of one profile, named after **Name** (Par 1, Par 2 and so on), from a first channel, each Step channels apart. The first channel offered is the first place with room for the whole run: (how many − 1) × step + one fixture's width. It follows changes in the patch until a channel is typed. One that doesn't fit in the rest of the universe goes to channel 1 of the next universe in the list; without one, the form says how many fit. A run that would share channels with other fixtures asks first, names them and says where all of them would fit or, when no place has room, that another universe or fewer fixtures are needed. The question starts on Cancel. The form shows once the project has a universe.

### Held values and home

Each held attribute of the selected fixtures has a slider and a number (0 to 255, or 0 to 65535 with a fine channel), and a menu of the profile's ranges by name (gobo 3, prism, open, rotation); beside its name is the range the value is in. A channel with a name of its own shows it with the attribute ("Horizontal movement · Pan"). A typed number is sent with Enter, which leaves the focus in the field, or when the field is left. Steps made with the slider or the arrow keys while a change is on its way aren't lost: the latest is sent next. **Home** is one click away and puts the attribute back to the profile's home value. Fixtures with different values show "Mixed" until one value is set for all of them. DMX values are written without a thousands separator (32768).

- Held values are sent in every frame, also while the lights are dark, so **Turn off** and **Night** don't move a moving head. They send 0 on the dimmer and colour channels (a CMY fixture: its filters full), close the shutter if it has a closed range, and keep the held values. When the lights stop sending to a universe, its last packets carry the same values.
- A fixture without a dimmer, colour channels or a shutter can only go dark with a held attribute, such as a gobo wheel with a closed range. It stays lit for 1 second (3 seconds with Calm on) after an effect goes black, and black shorter than that doesn't close it. **Turn off** makes it dark at once.
- **Fog** and **control** (lamp, reset, macros) only ever send their home value; a fixture can't have its own value for them.

### The universe monitor

A universe's name, or **Monitor**, opens its monitor under the universe's row: 32 × 16 cells (16 × 32 in a narrow window), one per channel, each with its value and a fill from the bottom, and each row led by the number of its first channel. Channels a fixture uses are lighter than free ones, and a line marks each fixture's first channel. Pointing at a cell shows the channel, the value, the fixture that owns it and the attribute or colour. With the keyboard: select the grid, then the arrow keys, Home and End; a screen reader announces the channel once the keys rest.

- "Live" shows what was last sent when the project is on the lights; "Not on the lights" shows zeros, with the channels the fixtures use.
- It asks the server at most 10 times a second, and only while it is open and the tab is visible.
- The button with an arrow opens the monitor in a window of its own.
- A pixel controller's universe has a monitor too.
- A monitor whose universe is deleted (in another window, for example) closes.

### Fixture profiles

The built-in profiles are generic: Dimmer, RGB, RGBW, RGBA, RGBAW, RGBWAUV, Dimmer + RGB, RGB + Dimmer, Dimmer + RGB + Strobe, Dimmer + RGBW + Strobe, the 7- and 8-channel modes of most low-cost pars, CMY, **Dimmer/strobe + RGB** (one channel: dimmer from 0 to 127, strobe from 128 to 255) and **Moving spot (8 ch)** (pan, pan fine, tilt, tilt fine, colour wheel, gobo wheel, shutter, dimmer). Check the channel list in the fixture's manual and set the fixture to the DMX mode the profile describes. **View** shows a built-in profile's channels, home values, names and ranges, read only. **Copy** makes an own profile from any profile; **New profile** starts an empty one. Changing an own profile changes every fixture that uses it.

**Import a fixture file** makes a profile from the manufacturer's own file: a GDTF file (`.gdtf`, for example from gdtf-share.com, which needs a free account) or a QLC+ definition (`.qxf`; Open Fixture Library exports them). Choose the file, then the DMX mode the fixture is set to. The table shows what each channel becomes, and **What was translated** lists what was changed or left out, channel by channel. **Add this profile** saves it as one of the project's own profiles and chooses it under Add fixtures; it can be edited like the others. The same safety rules apply as for profiles made by hand: an effect never drives a strobe or rotation range, and fog, lamp and reset channels stay at their home value. A mode whose channels are spread over several addresses, or with more than 512 channels, can't be used.

**Movement and beam**, at the end of an own profile, holds the degrees of pan and tilt at 0 and at full, and the beam's angle, or its angle at both ends of the zoom. They are used to draw the fixture, to aim it and for [Off limits](#docs/projects/off-limits). **Pan speed** and **Tilt speed** say how fast it turns at most, in degrees a second; its data sheet has them. Give them if you can: moving aims keep to them, the 3D view draws the head as fast as it turns, and Off limits then needn't keep the head dark longer than it must. An imported file fills in what it knows.

A profile lists every channel in DMX order. A channel is one of:

- **A level from the effect:** dimmer, red, green, blue, white, amber, UV, cyan, magenta, yellow. A fine channel carries the low byte of a 16-bit level.
- **An attribute driven by the effect:** dimmer, shutter, colour wheel.
- **A held attribute:** pan, tilt, pan/tilt speed, colour wheel 2, gobo wheel, gobo wheel 2, gobo rotation, zoom, focus, iris, prism, prism rotation, frost, effect, effect speed, fog, control. Each attribute once per profile. **Fine** adds the low byte of the attribute above it; its home and held values are then 0 to 65535.
- **A fixed value**, such as a mode channel at 0.

An attribute channel has a **Home value** and up to 64 **Ranges**: from, to, kind (dimmer, open, closed, strobe, slot, rotation, off, none, other), a name and, on the slots of a colour wheel, a colour. Ranges are sorted and must not overlap; gaps are allowed. Without a home value, home is the start of the first open, slot, off or none range, else 0; pan and tilt default to the middle.

- **Dimmer with a dimmer range:** the effect's brightness goes onto that range only (on the built-in Dimmer/strobe channel, 0 to 127), so a fade never reaches the strobe part. Dark sends the start of the range.
- **Shutter:** lit, it sends the start of its first open range; dark, the start of its first closed range. Without a closed range it stays open, and the dimmer or the colours go to 0. A shutter that is the fixture's only control of its light (no dimmer, no colours and no dimmer range) opens when the effect is at least 10 % bright and closes at black. A shutter with a dimmer range carries the brightness like a dimmer, when the profile has no dimmer.
- **Colour wheel**, in a profile without colour-mixing channels: the slot whose colour is nearest the effect's colour. The wheel moves to the slot that has been the nearest for most of the lit time over a second (3 seconds with Calm on), and stays put unless that slot has clearly more of the time than its own. After that long without light, a new colour takes a quarter of a second of light. Less light than that doesn't move the wheel from one colour to another: not a single very short flash, nor different colours that flash in turn, each shorter than that. Two colours in turn, each lit for less than a second with less than a second of dark between (red 0.7 seconds, dark 0.7, blue 0.7), are a pattern the wheel can't keep up with: it moves in the dark after each and mostly shows the previous colour. It may move while the fixture is lit, dim or black from the effect, never while the lights are off (**Turn off**, **Night**). In a profile with colour channels it holds its value like the other held attributes.
- **For the technician:** the dimmer gets gamma-encoded values, so set the fixture's dimmer curve to linear. White is the part of the colour all three share, amber is taken from red and green, UV only lights for blue to violet, and CMY is 255 minus the colour. A 16-bit level or attribute sends its high byte on its own channel and its low byte on the fine channel. The exact formulas are in `docs/outputs.md`.

## USB DMX

A USB DMX interface sends one DMX universe (512 channels) from the computer Lightshaders runs on, without a network. For DMX fixtures it is an output of a universe: in [Outputs](#outputs/patch) > **Patch**, edit the universe and choose **USB DMX**, then the interface type and the interface itself. For a pixel controller, in [Setup](#setup) > **Devices** choose **Protocol** > **USB DMX**. Identify and Locate work as for Art-Net.

- **Open DMX (FTDI):** a simple cable or box with an FTDI chip, such as the Enttec Open DMX USB and its clones. The computer makes the DMX signal. It is chosen by its FTDI serial number; the form lists the ones connected. It needs FTDI's D2XX driver (below).
- **Enttec DMX USB Pro or compatible:** an interface with its own processor, which makes the DMX signal itself. It is chosen by its COM port (COM3, for example) and needs no extra driver.
- It sends about 40 frames a second and repeats the last frame while nothing changes, so the fixtures keep a steady signal. With Open DMX the real rate depends on the driver and the computer, roughly 28 to 40: Outputs > **Pixels** shows it for each device, and the Patch for each universe output ("Sending, N DMX frames/s").
- **Unplugged or in use:** Outputs > **Pixels**, or the universe in the Patch, shows why it isn't sending (not connected, in use by another program, lost), and Lightshaders tries again every 3 seconds. Plugged in again, it sends again without anything else to do. Another program that uses the interface (a DMX program, for example) has to be closed first.
- When the project leaves the lights, the interface gets dark frames and is then released.
- An exported project keeps the device or universe output but not the interface: choose it again after an import.
- USB DMX works only when Lightshaders runs on Windows.

**Installing FTDI's D2XX driver** (only for Open DMX): download the Windows driver from [FTDI's D2XX driver page](https://ftdichip.com/drivers/d2xx-drivers/) and run its setup on the computer Lightshaders runs on. Windows Update installs the same driver for many FTDI devices when they are first plugged in. Without it, the status reads "FTDI's D2XX driver isn't installed." Lightshaders finds the driver at its next try, without a restart.

**Example: the SH-RS09B**, a low-cost USB to DMX cable with an FT232R chip, is an Open DMX interface. Choose **USB DMX**, **Open DMX (FTDI)**, and its serial number from the list (described as "FT232R USB UART"). Its timing comes from the computer, so a heavily loaded computer can make the frames uneven.

## OSC

**Add an OSC target** sends messages to programs such as TouchDesigner, Resolume or QLab. A project can have 16 targets, with at most 200 messages a second each. **Send a test message** checks the address.

| Address | Content |
|---|---|
| `/roomlights/beat`, `/roomlights/bpm` | Every beat, and the tempo |
| `/roomlights/show/cue`, `/roomlights/show/state` | The current cue, and whether the show plays |
| `/roomlights/control/<name>` | A control, 0 to 1 |
| `/roomlights/group/<id>/rgb`, `/roomlights/group/<id>/level` | A group's mean colour, and the largest of its three values. `room` is the whole room |
| `/roomlights/brightness`, `/roomlights/mode`, `/roomlights/calm` | The state of the lights |

## TouchDesigner

**OSC:** add an OSC target with the TouchDesigner computer's address and a port, for example 7000. In TouchDesigner, add an **OSC In CHOP** with Protocol **Messaging (UDP)** and **Network Port** 7000. Each address with a number becomes a channel, such as `/roomlights/beat` or `/roomlights/group/room/level`; **Strip Prefix Segments** 1 removes `/roomlights`. Cue names, the show state and the mode are text: an **OSC In DAT** shows them, on a second target with its own port.

**Art-Net or sACN:** add a device with the TouchDesigner computer's address, and in TouchDesigner a **DMX In CHOP** with **Interface** Art-Net or sACN (for sACN by multicast, a device without an address, turn **Multicast** on). Lightshaders' universe is one number; the CHOP takes it as **Art-Net Net**, **Art-Net Subnet** and **Art-Net Universe** (universe 17 is 0, 1, 1), for sACN too (sACN universe 1 is 0, 0, 1). With **Format** Packet Per Channel each universe is a channel of 512 values from 0 to 255, one per DMX channel. **Patch** shows which channels each fixture uses.

## MIDI

**Output ports** turns on the ports. **MIDI controller feedback** lights buttons and moves motor faders, so that they match the controls in Inputs. **Cue messages** sends a MIDI message when a show reaches a cue, for example to start a song in another program. There can be 32.

## Power switches

A power switch turns off the power supply when the lights have been off for a while. WLED controllers and LEDs use power even when they are black.

1. Press **Add a power switch** and choose Shelly (Gen 1 or Gen 2+), Tasmota or HTTP.
2. Choose which groups it **Feeds**.
3. Set **Switch off when the lights have been off for**, from 30 seconds to 24 hours.
4. Set **Warm-up before fade-in**, 0 to 30 seconds: the time the supply and the controllers need to start.

When the lights come on, the switch is turned on first. The LEDs it feeds stay dark until it has answered and the warm-up is over, and then fade in over 1 second. If it doesn't answer, they wait at most 5 seconds plus the warm-up, unless it has said that it is off.

The switch is never turned off during a show, or within 60 seconds of its last change. A failed call is tried again after 10, 30 and 60 seconds. There can be 16 switches.

> **Warning:** Don't put a controller that other lights need on the same switch. The PC that runs Lightshaders and the network must always have power.

## Power budget

A budget keeps the LEDs below what their power supply can give. Press **Add a budget**, choose what it **Covers** and set the **Limit** in amperes.

For every LED, the current is calculated as:

```
(red + green + blue) / (3 × 255)
    × mA at full white
    + mA at black
```

If the sum is over the limit, the LEDs in the group are dimmed in the same frame. The light comes back over about a second when there is room again. There can be 32 budgets.

- **LED at full white** and **LED at black** depend on the LED type. Measure them, or use the data sheet.
- It is a calculation, not a measurement, and doesn't replace a fuse.
- It only limits what Lightshaders sends. When WLED shows its own look, the limit in WLED applies.

If the outputs file can't be read, the last good copy is used. Without one, the lights are kept at about 20 % until the file is fixed.
