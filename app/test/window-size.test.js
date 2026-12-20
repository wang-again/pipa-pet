const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const size = require("../src/size");
const motion = require("../src/motion");

function boot(saved = {}) {
  const handlers = {};
  const display = { scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options;
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      this.webContents = { send() {} };
    }
    getBounds() { return { ...this.bounds }; }
    setPosition(x, y) { this.bounds.x = x; this.bounds.y = y; }
    setBounds(b) { Object.assign(this.bounds, b); this.emit("resize"); }
    setSize(width, height) { Object.assign(this.bounds, { width, height }); this.emit("resize"); }
    isDestroyed() { return false; }
    isVisible() { return true; }
    setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} setIgnoreMouseEvents() {} loadFile() {}
  }
  const app = Object.assign(new EventEmitter(), { requestSingleInstanceLock: () => false, quit() {}, getPath: () => "." });
  const electron = { app, BrowserWindow: Window,
    ipcMain: { on: (name, cb) => { handlers[name] = cb; }, handle() {} },
    screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display],
      getDisplayMatching: () => display, getDisplayNearestPoint: () => display }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8") +
    "\nmodule.exports = { createWindow, registerIpc, showPetContextMenu, syncDisplay, pet: () => win, popup: () => sizeWindow };", {
    module, __dirname: path.join(__dirname, "../src"), console, Buffer,
    require: (name) => ({ electron, path,
      fs: { readFileSync: () => JSON.stringify(saved) },
      "./platform": { windowSize: (d, px) => Math.round(px / d.scaleFactor), alwaysOnTopLevel: () => "floating" },
      "./size": size, "./motion": motion, "./music-monitor": {}
    })[name], setTimeout: () => 1, clearTimeout() {}
  });
  const api = module.exports;
  api.createWindow(); api.registerIpc();
  return { api, handlers, display };
}

test("a scale change preserves the selected percentage and a removed monitor cannot strand the pet", () => {
  const { api, display } = boot({ x: 400, y: 400, scalePercent: 137, compactSizeApplied: true });
  const before = api.pet().getBounds();
  display.scaleFactor = 1.5;
  api.syncDisplay();
  const b = api.pet().getBounds();
  assert.equal(b.width, 234);
  assert.ok(Math.abs(b.y + b.height * 230/256 - before.y - before.height * 230/256) <= 1);
  display.workArea = { x: -1440, y: -80, width: 1440, height: 900 };
  display.scaleFactor = 1.25;
  api.syncDisplay(true);
  const relocated = api.pet().getBounds();
  assert.equal(relocated.width, 281);
  assert.ok(relocated.x >= -1440 && relocated.x + relocated.width <= 0);
});

test("fine slider increments round-trip without cumulative drift", () => {
  const { api, handlers } = boot({ x: 720, y: 450 });
  const before = api.pet().getBounds();
  api.showPetContextMenu(770, 530);
  const event = { sender: api.popup().webContents };
  for (let v=61; v<=200; v++) handlers["size:percent"](event,v);
  handlers["size:percent"](event,60);
  assert.deepEqual(api.pet().getBounds(),before);
});

test("holding/moving cannot resize the pet; the context menu slider can", () => {
  const { api, handlers } = boot();
  const pet = api.pet();
  for (let i = 0; i < 1000; i++) handlers["window:moveBy"]({}, i % 2 ? 1 : -1, 0);
  assert.equal(pet.getBounds().width, 154);
  // Simulate an unsolicited native resize while the mouse is held.
  pet.setBounds({ width: 320, height: 320 });
  assert.equal(pet.getBounds().width, 154);
  api.showPetContextMenu(200, 300);
  const popup = api.popup();
  assert.equal(popup.options.frame, false, "right-click opens a borderless command menu");
  assert.equal(popup.options.x, 200);
  assert.equal(popup.options.width, 220);
  handlers["size:percent"]({ sender: popup.webContents }, 137);
  assert.equal(pet.getBounds().width, 351);
  for (let i = 0; i < 1000; i++) handlers["window:moveBy"]({}, 1, 0);
  assert.equal(pet.getBounds().width, 351, "dragging preserves the slider-selected size");
});

test("the compact default is applied once and preserves the pet's feet", () => {
  const old = { x: 1000, y: 500, scalePercent: 100 };
  assert.deepEqual(boot(old).api.pet().getBounds(), { x: 1051, y: 592, width: 154, height: 154 });
  assert.equal(boot({ width: 256 }).api.pet().getBounds().width, 154);
  assert.equal(boot({ scalePercent: 45 }).api.pet().getBounds().width, 115);
  assert.equal(boot({ ...old, compactSizeApplied: true }).api.pet().getBounds().width, 256);
});

test("a low ceiling scales the whole jump and returns to the original baseline", () => {
  const { api, handlers } = boot({ x: 240, y: 20 });
  for (const [offset, y] of [[30, 10], [60, 0], [15, 15]]) {
    handlers["jump:at"]({}, offset, 60);
    assert.equal(api.pet().getBounds().y, y);
  }
  handlers["jump:end"]();
  assert.equal(api.pet().getBounds().y, 20);
});

test("a measured submenu stays on screen and ignores unrelated IPC senders", () => {
  const { api, handlers } = boot({ x: 50, y: 50 });
  api.showPetContextMenu(1919, 1079);
  const popup = api.popup();
  handlers["pet-menu:measure"]({ sender: {} }, 300);
  assert.equal(popup.getBounds().height, 230);
  handlers["pet-menu:measure"]({ sender: popup.webContents }, 300);
  assert.deepEqual(popup.getBounds(), { x: 1700, y: 780, width: 220, height: 300 });
});

test("a menu opened over the pet clears its bounds while measuring and resizing", () => {
  const { api, handlers } = boot({ x: 1700, y: 855, scalePercent: 60 });
  const pet = api.pet();
  api.showPetContextMenu(1760, 915);
  const popup = api.popup();
  assert.equal(size.overlaps(popup.getBounds(), pet.getBounds()), false);
  handlers["pet-menu:measure"]({ sender: popup.webContents }, 280);
  handlers["size:percent"]({ sender: popup.webContents }, 137);
  assert.equal(size.overlaps(popup.getBounds(), pet.getBounds()), false);
});
