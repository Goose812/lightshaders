Every node, with its inputs, outputs, settings, default values and limits. The list comes from the running server, so it always matches the editor.

## How to read the list

- **An input that isn't wired** uses the value set on the node. Some have an automatic value instead: a position input usually takes the LED's own position, and a time input the effect's clock.
- **Types:** float is a number, vec2 and vec3 are two and three numbers, and color is red, green and blue from 0 to 1.
- **"Keeps values between frames"** marks nodes with a memory, such as Trail and Smooth. They need a moment to settle when the effect starts.

| Category | Examples |
|---|---|
| Input | Time, Music, Person, Control, Palette, Video / Image |
| Coordinates | World Position, Distance from Origin, Sphere Mask, Group |
| Math | Add, Multiply, Lerp, Smoothstep, Remap |
| Trig & Waves | Sin, Wave, Pulse Train |
| Noise | Noise, Voronoi, Random per LED |
| Colour | HSV to RGB, Hue Shift, Gradient |
| Vector | Panner, Rotate 2D, Distance |
| Utility | Trail, Smooth, Ring, Slew Limit, Code |
| Output | Output: one in every graph. Aim: points moving heads |

## The nodes

{{nodes}}
