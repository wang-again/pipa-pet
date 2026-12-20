// Recent pointer/window history and frame-rate independent desktop physics.
class DragTracker {
  constructor() { this.samples = []; }
  add(x, y, at) {
    this.samples.push({ x, y, at });
    this.samples = this.samples.filter((sample) => at - sample.at <= 140).slice(-12);
  }
  release(x, y, at) {
    const last = this.samples.at(-1);
    if (!last || at - last.at > 100) return { vx: 0, vy: 0 };
    this.add(x, y, at);
    const first = this.samples[0];
    const seconds = (at - first.at) / 1000;
    if (seconds < 0.012) return { vx: 0, vy: 0 };
    const vx = (x - first.x) / seconds, vy = (y - first.y) / seconds;
    const speed = Math.hypot(vx, vy);
    if (speed < 430) return { vx: 0, vy: 0 };
    const freshness = Math.min(1, (100 - (at - last.at)) / 60);
    const gain = freshness * Math.max(0.38, Math.min(0.82, (speed - 430) / 850));
    return { vx: Math.max(-1750, Math.min(1750, vx * gain)), vy: Math.max(-1350, Math.min(1100, vy * gain)) };
  }
}

function stepMotion(body, work, size, elapsed) {
  const next = { ...body, landed: false, impact: false, approach: false };
  const right = Math.max(work.x, work.x + work.width - size.width);
  const floor = Math.max(work.y, work.y + work.height - size.height * (size.footRatio ?? 1));
  let remaining = Math.min(0.1, Math.max(0, elapsed));
  while (remaining > 0.000001) {
    const dt = Math.min(remaining, 1 / 120);
    remaining -= dt;
    next.vy += 1600 * dt;
    next.vx *= Math.exp(-0.25 * dt);
    next.x += next.vx * dt;
    next.y += next.vy * dt;
    if (next.x < work.x) { next.x = work.x; next.vx = Math.abs(next.vx) * 0.5; }
    if (next.x > right) { next.x = right; next.vx = -Math.abs(next.vx) * 0.5; }
    if (next.y < work.y) { next.y = work.y; next.vy = Math.abs(next.vy) * 0.3; }
    if (next.y >= floor) {
      next.y = floor;
      if (!next.contacted) {
        next.impact = true;
        next.impactSpeed = next.vy;
        next.contacted = true;
      }
      if (size.stopOnImpact) {
        next.vx = next.vy = 0;
        next.landed = true;
        break;
      }
      if (!next.bounced && next.vy > 450) {
        next.vy *= -0.28;
        next.vx *= 0.6;
        next.bounced = true;
      } else {
        next.vx = next.vy = 0;
        next.landed = true;
        break;
      }
    }
  }
  if (!next.contacted && !next.approached && next.vy > 0 && floor - next.y <= Math.max(8, next.vy * 0.125)) {
    next.approach = true;
    next.approached = true;
  }
  return next;
}

module.exports = { DragTracker, stepMotion };
