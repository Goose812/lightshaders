"""How fast each LED may change while an effect that a Claude started (mcp_server.py's play_effect) is on the lights: the
second layer behind the measurement, for what it can't see (a strobe that starts after ten minutes, or with a fader).
ManualMode runs it on the look's frames, after the graph and before the output, only while its settings say `limited`.

- A LED never changes by more than RATE of full per second.
- A LED that keeps going up and down gets slower. A turn is a change of direction after STEP or more, as in the
  measurement's flicker; `turns` counts each LED's, and forgets with a time constant of 1 s. Above TURNS the rate falls
  steeply.
- Both numbers have two values. The first is for light that moves through the room: few LEDs change fast at a time. The
  second is for a flash: much of the room changes faster than STEEP within the same moment. It holds for a few seconds.
  A strobe then ends as a steady light after its first, softened flash, and a single flash becomes a slow swell.
LEDs within the limits are passed on untouched, so calm effects look the same."""

import numpy as np

RATE = 6.0, 2.2                                  # of full per second (2.2: dark to full in 0.45 s)
TURNS = 6.0, 1.8                                 # 3 times up and down a second; once in two seconds
STEP = 0.08
STEEP, OVER = 2.2, 0.05                          # of full per second, over about so many seconds
SHARE = 0.2, 0.4                                 # of the LEDs at once: up to the first value it's movement, from the second a flash
HOLD = 3.0
POWER = 6


class Limiter:
    def __init__(self, before=None):
        """before: the Limiter of the same look's show before this one (a rebuild goes on from what was lit)."""
        self.out = None
        self.flash = 0.0
        if before is not None:
            self.__dict__.update(before.__dict__)

    def __call__(self, frames, dt):
        x = np.nan_to_num(np.concatenate(frames), nan=0.0, posinf=1.0, neginf=0.0)
        x = np.maximum(x / np.maximum(x.max(1, keepdims=True), 1.0), 0.0)      # as to_leds shows it
        if self.out is None or self.out.shape != x.shape:
            self.out = self.low = self.high = self.slow = x
            self.way, self.turns = np.zeros(x.shape, np.int8), np.zeros(len(x))
        lag = x - self.slow
        self.slow = self.slow + lag * (1 - np.exp(-dt / OVER))
        self.flash = max(self.flash * np.exp(-dt / HOLD), float((np.abs(lag).max(1) > STEEP * OVER).mean()))
        low, high = np.minimum(self.low, x), np.maximum(self.high, x)
        up = (self.way <= 0) & (x >= low + STEP)
        down = (self.way >= 0) & (x <= high - STEP) & ~up
        turned = up | down
        led = turned.any(1)
        if led.any():
            self.way = np.where(up, 1, np.where(down, -1, self.way)).astype(np.int8)
            low, high = np.where(turned, x, low), np.where(turned, x, high)
        self.low, self.high = low, high
        self.turns = np.minimum(self.turns * np.exp(-dt) + led, 12.0)
        rate, turns = (float(np.interp(self.flash, SHARE, v)) for v in (RATE, TURNS))
        most = rate * dt * np.minimum(1.0, turns / np.maximum(self.turns, 1e-6)) ** POWER
        step = x - self.out
        size = np.abs(step).max(1)
        over = size > most
        if not over.any():
            self.out = x
            return frames
        self.out = np.where(over[:, None], self.out + step * (most / np.maximum(size, 1e-9))[:, None], x)
        cut = np.cumsum([len(f) for f in frames])[:-1]
        return [np.where(o[:, None], y, f) for o, y, f in zip(np.split(over, cut), np.split(self.out, cut), frames)]
