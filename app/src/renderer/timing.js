// Keep animation playback on its declared FPS across different display refresh rates.
function advanceAnimationClock(now, lastAt, fps) {
  const interval = 1000 / fps;
  if (lastAt === null) return { steps: 0, lastAt: now };
  const elapsed = now - lastAt;
  if (elapsed < interval - 0.0001) return { steps: 0, lastAt };
  // A stalled/backgrounded window should resume from its current pose, not race
  // through seconds of missed animation and window moves in a single callback.
  if (elapsed > 250) return { steps: 1, lastAt: now };
  const steps = Math.floor((elapsed + 0.0001) / interval);
  return { steps, lastAt: lastAt + steps * interval };
}

if (typeof module !== "undefined") module.exports = { advanceAnimationClock };
if (typeof window !== "undefined") window.advanceAnimationClock = advanceAnimationClock;
