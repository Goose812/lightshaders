Effects can follow people in the room. This page says where the positions come from, how to build a light that follows someone, and how to connect another sensor.

## Where the positions come from

| Source | How it works |
|---|---|
| Shelly presence sensor | A radar sensor. Lightshaders reads it by itself in an installation that has one. It reports once a second, so the light is 1 to 2 seconds behind |
| Kinect | A depth camera on a computer that runs `kinect_sender.py`, downloaded in [Inputs](#inputs) under **People**. 12 reports a second |
| Simulated people | **+ Person** in the node studio's preview |
| Your own sensor | Any program on the same network, see below |

Effects only get positions, and nobody is identified. No camera pictures are sent to Lightshaders. The Kinect sender also sends a coarse map of heights from above once a second, for the view in Inputs. At most 4 people are followed at a time. One sensor works at a time: the Shelly sensor pauses while another one reports.

A new person counts after two reports from the Shelly sensor, and stays for 4 seconds after the last one. If a sensor stops sending, its people are removed after 1.5 seconds.

## The Person node

| Output | Value |
|---|---|
| `distance` | Metres from each LED to the person, measured on the floor plan |
| `present` | 0 to 1. Rises over 0.6 seconds when someone arrives and falls over 1.2 seconds when they leave |
| `position` | The point above the person |
| `speed` | Metres a second |
| `count` | How many people there are |

**Index** chooses the person: 0 is the first who arrived. Everyone keeps their number until they leave.

## A light that follows someone

1. Press **New in the node studio** in the [Library](#library), and choose **Empty graph (just Output)** in **Start from…**.
2. Add a **Person**, a **Remap** and a **Multiply** node.
3. Wire Person **distance** to Remap **X**. Set Remap to In min `0`, In max `1.5`, Out min `1`, Out max `0`, and turn on **Clamp**. An LED straight above the person gets 1, and one 1.5 m away gets 0.
4. Wire Remap to Multiply **A**, and Person **present** to Multiply **B**. The light now fades in and out instead of jumping.
5. Wire Multiply to Output **Brightness**.
6. Press **+ Person** in the preview and drag the person around.

The room is dark when nobody is there. Add a weak light with an **Add** node before Output if that isn't wanted.

## Connect another sensor

Post the positions to `/api/people/sensor`, about 10 times a second, from a computer or microcontroller on the same network as Lightshaders:

```json
{"source": "my-sensor",
 "people": [{"id": "1", "f": 2.4, "r": -0.6}]}
```

- `f` is metres forward from the sensor and `r` metres to its right, along the floor.
- Keep the same `id` for the same person.
- Send an empty list when nobody is there.

Lightshaders also needs to know where the sensor sits. Save that once with `PUT /api/projects/<project id>/sensors`, under the same name as `source`. The id of the project on the lights is `project.id` in `GET /api/state`:

```json
{"sensors": {"my-sensor":
  {"x": 4.8, "y": 1.95, "look_at": [0, 1.95], "mirror": false}}}
```

- `x` and `y` are metres in the room, from the corner where both are 0.
- `look_at` is a point the sensor looks towards. `yaw` can be used instead: 0 degrees is along x and 90 along y.
- Set `mirror` to true if people move the wrong way sideways.

Without a position, or if the name is misspelled, the Kinect's position is used. Other sensors' positions are kept. A project has at most 8. **Where the camera stands** in [Inputs](#inputs) only sets the Kinect.

To check it, stand under a tube you know and compare with `GET /api/people`. A person who always ends up at the edge of the room usually means that the sensor's position or direction is wrong. Positions more than 1 m outside the tubes are moved to that limit.

> **Note:** The Shelly sensor pauses by itself while yours sends, and comes back 2 seconds after the last report. Any other two sensors replace each other's people: stop the Kinect sender before you start yours.
