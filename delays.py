"""The delays of a venue (docs/projects.md, "Delays"): how late its sound and its light are, and the flashes to measure the
light's by. The sound's clicks and the tapping are the page's (web/venue.js); the engine draws the flashes.

A show on timecode runs light - sound ahead of the code, so that both reach the audience together. The beat clock runs
the light's delay ahead of the microphone, which hears the sound where it is."""

BEAT = 0.6                    # s between two flashes, as between two clicks: 1.67 a second
LIT = 0.1                     # s: how long each is lit
LEAD_IN = 1.5                 # s from the start to the first
FOR = 40.0                    # s: the test ends by itself (20 taps take 12)


def level(t):
    """The level of every light t seconds after the first flash (before it: dark)."""
    return 1.0 if t >= 0 and t % BEAT < LIT else 0.0
