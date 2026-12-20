const test = require("node:test");
const assert = require("node:assert/strict");
const { advanceAnimationClock } = require("../src/renderer/timing");

for (const refreshRate of [60, 120, 144, 240]) {
  for (const fps of [24, 40]) {
    test(`${fps} fps playback on ${refreshRate} Hz`, () => {
      let lastAt = 0;
      let frames = 0;
      for (let refresh = 1; refresh <= refreshRate * 10; refresh++) {
        const now = refresh * 1000 / refreshRate;
        const clock = advanceAnimationClock(now, lastAt, fps);
        frames += clock.steps;
        lastAt = clock.lastAt;
      }
      assert.equal(frames, fps * 10);
    });
  }
}

test("a long pause resumes without a burst of skipped frames", () => {
  assert.deepEqual(advanceAnimationClock(1200, 1000, 24), {
    steps: 4,
    lastAt: 1000 + 4 * 1000 / 24
  });
  assert.deepEqual(advanceAnimationClock(2000, 1000, 24), {
    steps: 1,
    lastAt: 2000
  });
});
