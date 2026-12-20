const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { advanceAnimationClock } = require("../src/renderer/timing");
const petBehavior = require("../src/renderer/behavior");

test("click jitter and a missing mouseup cannot start a drag animation", async () => {
  const docEvents = {}, winEvents = {};
  let now = 1000, drawn = "", timer = 0;
  const classes = { add() {}, remove() {}, toggle() {} };
  const context = new Proxy({
    getImageData: () => ({ data: new Uint8Array(256 * 256 * 4).fill(255) }),
    drawImage: (img) => { drawn = img.src; }
  }, { get: (obj, key) => obj[key] || (() => {}) });
  const canvas = { width: 256, height: 256, getContext: () => context };
  const element = { classList: classes, getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }) };
  class Image {
    naturalWidth = 256;
    decode() { return Promise.resolve(); }
    set src(url) {
      this.url = url;
      queueMicrotask(() => fs.existsSync(fileURLToPath(url)) ? this.onload() : this.onerror());
    }
    get src() { return this.url; }
  }
  let land, approach;
  const api = new Proxy({ getSettings: async () => ({}), getOnboarded: async () => true,
    onImpact: (callback) => { land = callback; },
    onApproach: (callback) => { approach = callback; } }, {
    get: (obj, key) => obj[key] || (() => {})
  });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"), {
    URL, Image, Uint8Array, Map, Math, Promise,
    performance: { now: () => now },
    location: { href: pathToFileURL(path.join(__dirname, "../src/renderer/index.html")).href },
    fetch: async (url) => ({ ok: true,
      json: async () => JSON.parse(fs.readFileSync(fileURLToPath(url), "utf8")),
      text: async () => fs.readFileSync(fileURLToPath(url), "utf8") }),
    document: { getElementById: (id) => id === "cv" ? canvas : element,
      createElement: () => canvas, body: element,
      addEventListener: (name, cb) => { docEvents[name] = cb; } },
    window: { advanceAnimationClock, petBehavior, petAPI: api, matchMedia: () => ({ matches: false }),
      addEventListener: (name, cb) => { winEvents[name] = cb; } },
    setTimeout: () => ++timer, clearTimeout() {},
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}
  });
  await new Promise(setImmediate);
  assert.match(drawn, /idle/);
  const mouse = (x, buttons = 1) => ({ button: 0, buttons, screenX: x, screenY: 100, clientX: x, clientY: 100 });
  docEvents.mousedown(mouse(100));
  now += 200;
  winEvents.mousemove(mouse(105));
  winEvents.mouseup(mouse(105, 0));
  assert.match(drawn, /idle/, "minor movement during a click must retain the idle pose");
  docEvents.mousedown(mouse(100));
  now += 200;
  winEvents.mousemove(mouse(140, 0));
  assert.match(drawn, /idle/, "a missed release must not start dragging");
  docEvents.mousedown(mouse(100));
  now += 16;
  winEvents.mousemove(mouse(140));
  assert.match(drawn, /drag/, "a fast intentional pull must start before 100ms, including at a corner");
  winEvents.mouseup(mouse(140, 0));
  assert.match(drawn, /fall/, "airborne uses its dedicated frames before ground contact");
  approach();
  assert.match(drawn, /approach/, "pre-contact frames extend the feet before impact");
  land();
  assert.match(drawn, /drop/);
  assert.match(drawn, /frame_000/, "landing must start at its first frame");
  docEvents.mousedown(mouse(140));
  now += 200;
  winEvents.mousemove(mouse(180));
  assert.match(drawn, /drag/, "grabbing during drop must interrupt it instead of changing pose while held");
});
