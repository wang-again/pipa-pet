const test = require("node:test");
const assert = require("node:assert/strict");
const { DragTracker, stepMotion } = require("../src/motion");
const work = { x: 0, y: 0, width: 1920, height: 1080 };
const size = { width: 256, height: 256 };

test("recent fast dragging produces inertia, holding before release cancels it", () => {
  const tracker = new DragTracker();
  tracker.add(100, 100, 0);
  tracker.add(150, 80, 50);
  const fast = tracker.release(200, 60, 100);
  assert.ok(fast.vx > 0 && fast.vy < 0);
  assert.deepEqual(tracker.release(200, 60, 500), { vx: 0, vy: 0 });
});

test("release falls, rebounds once and comes to rest inside the work area", () => {
  let body = { x: 1800, y: 100, vx: 1300, vy: -400, bounced: false };
  let bounced = false;
  for (let i = 0; i < 1000 && !body.landed; i++) {
    body = stepMotion(body, work, size, 1 / 60);
    bounced ||= body.bounced;
    assert.ok(body.x >= 0 && body.x <= 1664);
    assert.ok(body.y >= 0 && body.y <= 824);
  }
  assert.ok(bounced && body.landed);
  assert.equal(body.vy, 0);
  assert.equal(body.y, 824);
});

test("physics has consistent motion across different refresh rates", () => {
  const simulate = (hz) => {
    let body = { x: 300, y: 100, vx: 100, vy: 0 };
    for (let i = 0; i < hz / 2; i++) body = stepMotion(body, work, size, 1 / hz);
    return body;
  };
  const a = simulate(60), b = simulate(120);
  assert.ok(Math.abs(a.x - b.x) < 1);
  assert.ok(Math.abs(a.y - b.y) < 1);
});

test("approach and first impact happen before rebound settles", () => {
  let body = { x: 100, y: 100, vx: 0, vy: 0, bounced: false };
  let approachAt = -1, impactAt = -1, settledAt = -1;
  const geometry = { ...size, footRatio: 230 / 256 };
  for (let i = 0; i < 500; i++) {
    body = stepMotion(body, work, geometry, 1 / 120);
    if (body.approach) approachAt = i;
    if (body.impact) { assert.equal(impactAt, -1, 'impact is emitted once'); impactAt = i; }
    if (body.landed) { settledAt = i; break; }
  }
  assert.ok(approachAt >= 0 && approachAt < impactAt && impactAt < settledAt);
  assert.equal(body.y + size.height * geometry.footRatio, work.height);
});

test("animation handover freezes exactly at first contact, without advancing the bounce", () => {
  const geometry = { ...size, footRatio: 230 / 256, stopOnImpact: true };
  const floor = work.height-size.height*geometry.footRatio;
  const body = stepMotion({ x: 100, y: floor-1, vx: 40, vy: 1200 }, work, geometry, 0.05);
  assert.ok(body.impact && body.landed);
  assert.equal(body.y, floor);
  assert.equal(body.vy, 0);
});

test("a pause after a quick pull fades the throw before it expires", () => {
  function speed(wait) {
    const tracker = new DragTracker();
    tracker.add(0, 0, 0);
    tracker.add(180, 0, 30);
    return tracker.release(180, 0, 30 + wait).vx;
  }
  assert.ok(speed(30) > speed(75) && speed(75) > speed(99));
  assert.equal(speed(100), 0);
});
