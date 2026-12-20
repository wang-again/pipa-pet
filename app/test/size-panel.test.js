const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

test("percentage slider restores the current size, previews live and resets", async () => {
  const elements = Object.fromEntries(["size", "percent", "reset"].map((id) => [id, {
    value: "100", disabled: true, handlers: {},
    addEventListener(name, callback) { this.handlers[name] = callback; }
  }]));
  const updates = [];
  let frame;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/renderer/size.js"), "utf8"), {
    document: { getElementById: (id) => elements[id], querySelectorAll: () => [], addEventListener() {} },
    ResizeObserver: class { observe() {} }, URLSearchParams,
    window: { location: { search: "" }, sizeAPI: {
      get: async () => ({ current: 63, defaultPercent: 60 }), settings: async () => ({}), set: (value) => updates.push(value)
    } },
    requestAnimationFrame: (callback) => { frame = callback; return 1; }
  });
  await Promise.resolve();
  assert.equal(elements.size.value, 63);
  assert.equal(elements.percent.value, "63%");
  assert.equal(elements.size.disabled, false);
  elements.size.value = "137";
  elements.size.handlers.input();
  frame();
  assert.equal(elements.percent.value, "137%");
  assert.deepEqual(updates, [137]);
  elements.reset.handlers.click();
  frame();
  assert.deepEqual(updates, [137, 60]);
});

test("a category replaces the root page and Escape returns focus before closing", async () => {
  const actions = [];
  const handlers = {};
  const button = (openPage) => ({
    dataset: { openPage }, addEventListener(_name, callback) { this.click = callback; },
    focus() { actions.push(openPage); }
  });
  const open = button("skills");
  const back = button("home");
  const home = { dataset: { page: "home" }, hidden: false };
  const skills = { dataset: { page: "skills" }, hidden: true, querySelector: () => back };
  const control = { addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/renderer/size.js"), "utf8"), {
    document: {
      getElementById: () => control,
      querySelectorAll: (selector) => ({ "[data-page]": [home, skills], "[data-open-page]": [open, back] })[selector] || [],
      addEventListener(name, callback) { handlers[name] = callback; }
    },
    ResizeObserver: class { observe() {} }, URLSearchParams,
    window: { location: { search: "" }, scrollTo() {}, sizeAPI: {
      get: async () => ({ current: 60, defaultPercent: 60 }), settings: async () => ({}),
      action: (action) => actions.push(action)
    } }
  });
  open.click();
  assert.ok(home.hidden && !skills.hidden);
  handlers.keydown({ key: "Escape", preventDefault() {} });
  assert.ok(!home.hidden && skills.hidden);
  handlers.keydown({ key: "Escape", preventDefault() {} });
  assert.deepEqual(actions, ["home", "skills", "close"]);
});
