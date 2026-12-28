The **Code** node is a function written in HLSL. It is calculated for every LED in every frame, and can be a whole effect or a part of a graph. This page makes one effect step by step and then lists what the language has.

## Make an effect with code

The result is one soft light, about two metres wide, that wanders slowly around the room. Have the editor open in a second window, or switch between the tabs: the Docs tab opens where you left it.

1. Open the [Library](#library) and press **New in the node studio**. The button at the top right must say **Save to library**: **Save changes** means that you are changing an effect that already exists. Choose **Empty graph (just Output)** in **Start from…**.
2. Drag **Output** to the right. Drag from its **Color** pin to an empty place, type `code` and press Enter. A Code node with a small example is added and wired.
3. Press **Edit code** on the node. The panel on the right gets wider.
4. Select all the text and replace it with this:

   ```hlsl
   float3 main(float3 pos, float time,
               float size = 1.2, float speed = 0.3)
   {
       float t = time * speed;
       float2 centre = float2(1.5 * sin(t), 1.1 * cos(t * 0.7));
       float d = length(pos.xy - centre);
       float light = 1.0 - smoothstep(0.0, size, d);
       return palette(d * 0.2) * light;
   }
   ```

5. The preview changes as you type. `size` and `speed` are now settings on the node, and inputs that other nodes can be wired to.
6. To give the rest of the room a faint light, change the end of the last line from `* light` to `* (0.08 + 0.92 * light)`.
7. Write a name, turn on **Calm-safe**, and press **Save to library**. The switches may be under **Options**.

What it does: `centre` is a point that moves in a wide loop around the middle of the room. `d` is the distance in metres from the LED to that point. `light` is 1 at the point and falls softly to 0 at the distance `size`. `palette(d * 0.2)` takes a colour from the album cover that changes a little with the distance.

## When there is an error

The line turns red, and the message says where it is. With `lihgt` instead of `light` in the last line it is:

```
line 8, column 31: unknown name 'lihgt'
```

The preview keeps showing the last version that worked.

## Inputs and outputs

- **Every parameter of `main` is an input:** `float`, `float2` or `float3`, at most 12.
- **A number with a default value**, such as `float speed = 0.3`, becomes a setting on the node. A `float2` gets its default but no setting.
- **The return value is the output `result`.** `out` parameters add more, at most 4 in all. A `float3` output is a colour.
- **A parameter with the name and type of a built-in value**, such as `float3 pos` or `float time`, gets that value when nothing is wired to it.

## Built-in values

| Name | Type | Value |
|---|---|---|
| `pos` | float3 | The LED's position: metres from the origin, or UV if Output is set to UV |
| `uv` | float2 | 0 to 1 along the tube, and 0 to 1 over the tubes |
| `time` | float | Seconds. Runs at 60 % speed when Calm is on |
| `beats` | float | Beats counted so far |
| `index`, `leds` | float | The LED's number on its tube, and how many the tube has |
| `tube`, `tubes` | float | The tube's number, from 0, and how many there are |
| `PI`, `TAU` | float | 3.14159… and twice that |

## Functions

- **From HLSL:** `abs acos all any asin atan atan2 ceil clamp cos cosh cross degrees distance dot exp exp2 floor fmod frac length lerp log log10 log2 mad max min normalize pow radians rcp reflect round rsqrt saturate sign sin sinh smoothstep sqrt step tan tanh trunc`
- **`noise(p)`:** a soft random value from 0 to 1, for a `float`, `float2` or `float3`.
- **`palette(x)`:** the colours of the album cover. 0 to 1 goes once through all of them.
- **`hsv(h, s, v)`:** a colour from hue, saturation and value, all 0 to 1.

You can write your own functions, and use `if`, `for`, `while`, `?:` and swizzles such as `pos.xy`.

Textures, buffers, structs, arrays, matrices, `uint`, bit operators, `#define` and recursion aren't supported.

## More examples

Drifting fog, wired to Output's **Color**:

```hlsl
float3 main(float3 pos, float time)
{
    float n = noise(float3(pos.xy * 0.5, time * 0.1));
    return palette(n) * smoothstep(0.3, 0.8, n);
}
```

Waves that run along each tube, with a different start on each one:

```hlsl
float3 main(float2 uv, float time)
{
    float x = uv.x * 2.0 - time * 0.1 + uv.y;
    float wave = 0.5 + 0.5 * sin(TAU * x);
    return palette(uv.x) * pow(wave, 3.0);
}
```

Light above a person. Wire `distance` from a **Person** node to `d`, `present` to `present`, and the result to Output's **Brightness**:

```hlsl
float main(float d, float present, float reach = 1.5)
{
    return present * (1.0 - smoothstep(0.0, reach, d));
}
```

## Speed and limits

- The code has at most 8,000 characters, and a graph at most 16 Code nodes.
- A loop's number of rounds must be fixed, at most 64.
- `noise` of a `float3` takes about 1.3 ms a frame, a simple operation on a `float` about 0.01 ms. The whole graph has about 15 ms.
- Both sides of an `if` are calculated, and each LED keeps its own result. An `if` therefore doesn't save any time.

The code is translated to numpy operations that work on all the LEDs of a tube at once. It doesn't run on a graphics card.
