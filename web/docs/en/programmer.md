In **Programmer** you pick lights in the room and say what they should do: this level, this colour, point there. It lies over what plays. You see it on the page first, and put it on the lights when you want to.

The page is in the menu under Live, and only on the same network as Lightshaders.

## Pick lights

Click a light in the plan or the 3D view. Shift-click or Ctrl-click adds one, or takes it out again. With **Lasso** on, drag round the lights you want; in 3D, a drag with Shift does the same. Esc picks none.

- **All**, **Same kind** and **Every other** pick from the lights you have. **Every other** once more takes the others.
- **Near a point…** picks every light within so many metres of the place you click, seen from above.
- **Groups** picks a group from **Setup › Groups**, also one that has only some of a strip's LEDs.
- **List** has all lights by name, with a search field. Everything can be picked there with the keyboard.

## Set values

The values of the picked lights are to the right of the room. A value you haven't set says **as it plays** or **from the Patch**. **mixed** means that the lights have different ones; they keep them until you change that value. The **×** beside a value lets go of it.

- **Level** alone is a share of what plays: at 50 % the effect goes on at half strength.
- **Colour** takes the place of what plays on those lights. Without a level of its own it is at 100 %.
- **Fixture** has what the fixtures' profile gives: zoom, gobo, prism and so on. Strobe ranges and functions such as reset or lamp aren't there, as the programmer never sends them.

**Fade** at the top is how long a change takes on the lights. **Undo** (Ctrl+Z) takes back your changes on this page, the last one first, also a palette, a look you loaded or **Clear all**. If someone else has changed the same thing since, it stays, and the page says so. In the colour picker, **Cancel** puts back what each light had.

## Aim moving heads

Pick the heads, press **Aim**, and click or drag in the room. Every head points at that place, however it hangs or stands. **Height** says how high above the floor the place is: **1.5 m** is about a face.

- **Flip** turns the heads the other way round to the same place. They stay that way round when you move the point.
- A head that can't reach the place turns as near as it can, and is named under the button.
- A fixture with several light cells can't aim yet. Set its **Pan** and **Tilt**.
- A head without a place in the room can't aim. Set **Pan** and **Tilt**, or place it in **Setup › Mapping**.

Heads never jump: they move over the fade, in half a second at least, and in two seconds with Calm on.

## Let the heads move

**Where they point** has three ways to aim:

- **Point:** the heads stand still, as above.
- **Path:** the heads move along a **Circle**, a **Line** or **Points** by themselves. Drag the round handles on the plan to change the shape, or the cross to move it. **One lap** is how long one time round takes. **Spread** 100 % puts the heads evenly along the path, 0 % keeps them together.
- **Person:** the heads follow somebody the sensor sees: the one **Nearest** to a place, or the one who was **First here**. When the person leaves, the heads wait for 4 seconds and then stay, or go to a place you choose. The page says how many people the sensor sees now.

In Blind the page shows where the movement begins. It starts when you put it on the lights. All three can be saved as palettes and looks, so a cue can start a movement.

A head turns only as fast as it can. If a path is too quick, the head falls behind and cuts the corners: give it a longer lap. With Calm on, heads turn at a third of the speed.

An effect can aim heads too, with the node **Aim** in the editor. It only moves heads that have **Effects may aim this head** on in **Outputs › Patch**.

## Blind and on the lights

The bar at the top says which it is. In **Blind** only this page shows what you do. **Put it on the lights** fades it in over what plays, and from then on each change shows at once. **Back to Blind** gives the lights back to what plays; your values stay on the page.

It starts in Blind, each time Lightshaders starts and each time another project goes on the lights. **Turn off**, Night, the brightness and Locate still decide over it.

There is one programmer for each project. Others who have the page open see and change the same values, and the top of the page says who changed something last. It is empty after a restart: save what you want to keep as a look.

**Clear the picked** lets go of the picked lights, **Clear all** of everything. **Keep in the Patch…** makes the pan, tilt and other fixture values the fixtures' own, which they hold whatever plays.

## Palettes

A palette is a colour, a position or a beam (zoom, gobo and so on) with a name. Pick lights that have the value and press **Save** in its column. Click a palette to give it to the lights you have picked. The lights you saved it from use it from then on.

What uses a palette follows when it changes. Aim the heads at the new place, choose **Update from the picked** in the menu of the position "Singer", and every look that uses it points there. If one of them is on the lights, the page asks first.

## Looks

A look is everything the programmer holds, with a name. **Save** under **Looks** makes one, and the play button puts it on the lights with its own fade. One look plays at a time, until you stop it. It comes back after a restart.

- What you hold in the programmer lies over the look.
- While a show plays, the look's level and colour wait. Its positions stay.
- To change a look: **Load into the programmer** in its menu, change it, and **Record again…**. Loading takes the place of what the programmer held; **Undo** brings that back.
- **Live** says when a look or the programmer lies over what you pick there, and can turn it off.
- Only the project that is on the lights can play a look.

## Cue lists

A cue list plays looks in an order, one **GO** at a time. The tab **Cue lists** makes them, and **Live** plays them. The two rows beside the tabs have a cell for each light: **Now** is what is on the lights, **Next** is what the next GO gives. The fuller a cell, the brighter the light. Point at a cell for the light's name, colour and level.

**Move heads in the dark** is for moving heads. A head that a cue leaves dark turns to its next cue in the list before that cue comes, so nobody sees it swing. It is off until you turn it on for a list.

- A head that a cue fades out stands still until it is dark, unless the cue has a position for it.
- The head goes when the cue has faded in and the head has been dark for half a second, and more slowly with Calm on. A whole mark under its cell in **Next** means that it is in place, half a mark that it is on its way.
- Position, zoom, gobo and colour wheel go ahead. A colour mixed from red, green and blue comes with its cue.
- A head that another list or the programmer uses is left alone.
- If something else lights a head that has gone ahead, or one that is still fading out, it first turns back in the dark. That light can come a few seconds late, once for each cue, so a short flash may not show at all. A dashed cell in **Now** is such a head, or one that is dark because of an area that is off limits.
- If you press GO before the head is in place, it goes on from where it is, and you see the rest of its turn.
