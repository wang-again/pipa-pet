const test = require("node:test");
const assert = require("node:assert/strict");
const { resizedBounds, beside, overlaps } = require("../src/size");

const workArea = { x: 0, y: 0, width: 1920, height: 1040 };

test("resizing keeps the pet centered on its feet", () => {
  assert.deepEqual(
    resizedBounds({ x: 1000, y: 700, width: 256, height: 256 }, workArea, 160),
    { x: 1048, y: 796, width: 160, height: 160 }
  );
});

test("resizing stays within the current display's work area", () => {
  assert.deepEqual(
    resizedBounds({ x: 5, y: 5, width: 128, height: 128 }, workArea, 256),
    { x: 0, y: 0, width: 256, height: 256 }
  );
});

test("resizing at the floor keeps the visible feet on the same baseline", () => {
  const ratio = 230 / 256;
  const old = { x: 500, y: 810, width: 256, height: 256 };
  const next = resizedBounds(old, workArea, 128, ratio);
  assert.equal(old.y + old.height * ratio, next.y + next.height * ratio);
});

test("a bubble goes above the pet and falls back to the side or below at the edges", () => {
  const area = { x: -1200, y: 30, width: 1200, height: 900 };
  const bubble = { x: -1030, y: 418, width: 180, height: 40 };
  const directions = ["above", "right", "left", "below"];
  const center = { x: -1000, y: 400, width: 120, height: 120 };
  assert.equal(beside(bubble, center, area, directions).y, 350);
  const corner = { x: -1200, y: 30, width: 120, height: 120 };
  assert.equal(beside({ ...bubble, x: -1230, y: 38 }, corner, area, directions).x, -1070);
  const fullWidth = { ...corner, width: 1200 };
  const below = beside({ ...bubble, y: 38 }, fullWidth, area, directions);
  assert.equal(below.y, 160);
  assert.equal(overlaps(below, fullWidth), false);
});
