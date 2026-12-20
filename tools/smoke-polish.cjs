// Real Electron checks for direction, interruption, menus and resting resource usage.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const config = require("../app/src/renderer/config.json");
const out = path.resolve(__dirname, "../app/.tmp/polish-smoke");
const profile = path.join(out, "profile");
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
fs.writeFileSync(path.join(profile, "pet-state.json"), JSON.stringify({
  onboarded: true, settings: { musicAuto: false, quiet: true }
}));
const started = Date.now();
const result = { passed: false, samples: [], started: new Date(started).toISOString() };
function save() {
  fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(result, null, 2));
}
app.on("browser-window-created", (_, win) => {
  const ignore = win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents = () => ignore(true);
  ignore(true);
});
ipcMain.on("renderer-ready", (_, {frames,configVersion}) => {
  result.version = configVersion;
  result.readyMs = Date.now() - started;
  result.frames = frames;
});
require("../app/src/main");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, name, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await wait(16);
  }
  throw Error("timeout: " + name);
}
app.whenReady().then(async () => {
  const pet = await until(() => BrowserWindow.getAllWindows()[0], "window");
  const ev = code => pet.webContents.executeJavaScript(code);
  const info = () => ev("({state:__pipaPerf.state,dir:__pipaPerf.direction,frame:__pipaPerf.frame,drawn:__pipaPerf.drawn,ticks:__pipaPerf.raf,cache:__pipaPerf.maskCount})");
  const state = wanted => until(async () => (await info()).state === wanted, wanted);
  const capture = async (w,name) => fs.writeFileSync(path.join(out,name+".png"), (await w.capturePage()).toPNG());
  const menu = () => BrowserWindow.getAllWindows().find(w => w.getTitle() === "桌宠菜单");
  async function openMenu(retry = true) {
    // Let focus settle after the previous popup closes before opening its successor.
    await wait(320);
    await ev("petAPI.contextMenu(440,320)");
    const m = await until(menu, "menu");
    await until(() => m.webContents.executeJavaScript("!!window.sizeAPI && !document.getElementById('size').disabled"), "menu ready");
    await wait(130);
    if (m.isDestroyed() && retry) return openMenu(false);
    assert.ok(!m.isDestroyed(), "menu lost focus twice before inspection");
    return m;
  }
  async function act(name) {
    const m = await openMenu();
    const enabled = await m.webContents.executeJavaScript(`(() => {
      const b = document.querySelector('[data-action="${name}"]');
      if (b.disabled) return false;
      setTimeout(() => b.click(), 30);
      return true;
    })()`);
    assert.ok(enabled, name + " is unavailable");
    await until(() => !menu(), "menu close");
  }
  await until(() => ev("!!window.__pipaPerf?.drawn"), "load");
  result.loadMs = await ev("__pipaPerf.loadMs");
  result.displays = screen.getAllDisplays().map(({scaleFactor,displayFrequency,workArea}) => ({scaleFactor,displayFrequency,workArea}));
  result.dpr = await ev("devicePixelRatio");
  assert.equal(result.version, config.version);
  for (const [name, spec] of Object.entries(config.animations)) {
    if (!spec.source) assert.equal(result.frames[name], spec.frameCount);
  }
  const wa = screen.getPrimaryDisplay().workArea;
  await act("home");
  await wait(150);
  const initial = pet.getBounds();
  await act("run");
  await state("run");
  await until(async () => (await info()).dir === -1 && pet.getBounds().x < initial.x - 5, "reverse");
  result.reversed = { initial, after: pet.getBounds(), ...await info() };
  await capture(pet,"run-left");
  await until(async () => {
    const pose = await info();
    if (pose.state === "run") result.lastRunFrame = pose.frame;
    return pose.state === "idle";
  }, "run recovery");
  assert.ok(config.animations.run.stopFrames.includes(result.lastRunFrame));
  await wait(120);
  await capture(pet, "idle-left");
  await act("slide");
  await state("slide");
  const before = pet.getBounds();
  await wait(1400);
  assert.equal((await info()).dir,-1);
  await capture(pet,"slide-left");
  await state("idle");
  result.leftTravel = before.x - pet.getBounds().x;
  assert.ok(result.leftTravel > 120);
  await act("climb");
  await state("run");
  await state("climb");
  result.wall = pet.getBounds();
  const edge = result.wall.x + result.wall.width;
  assert.ok(Math.abs(edge - wa.x - wa.width) <= 2);
  await state("idle");
  assert.ok(pet.getBounds().y < result.wall.y);
  await act("sleep");
  await state("sleep_enter");
  const m = await openMenu();
  result.sleepMenu = await m.webContents.executeJavaScript(`({
    label:document.querySelector('[data-action="sleep"]').textContent,
    disabled:document.querySelector('[data-action="run"]').disabled
  })`);
  assert.deepEqual(result.sleepMenu,{ label:"唤醒",disabled:true });
  await capture(m,"wake-menu");
  await m.webContents.executeJavaScript("document.querySelector('[data-open-page=movement]').click()");
  await wait(130);
  await capture(m,"disabled");
  m.close();
  await state("sleep");
  await wait(300);
  await capture(pet,"sleep");
  const metrics = async label => {
    const renderer = app.getAppMetrics().find(p => p.pid === pet.webContents.getOSProcessId());
    const sample = { label, t:Date.now()-started, ...await info(),
      rendererMiB: Math.round(renderer.memory.workingSetSize/1024),
      cpu:renderer.cpu.percentCPUUsage };
    result.samples.push(sample);
    assert.ok(sample.cache <= 64);
    save();
    return sample;
  };
  async function rate(label) {
    const a = await metrics(label);
    await wait(5000);
    const b = await metrics(label);
    const fps = (b.drawn - a.drawn) * 1000 / (b.t - a.t);
    result[label+"Fps"] = fps;
    assert.ok(fps >= 21 && fps < 26, label + " fps " + fps);
  }
  await rate("sleep");
  await act("sleep");
  await state("idle");
  await rate("idle");
  pet.hide();
  await wait(300);
  const first = await metrics("hidden");
  await wait(2000);
  const second = await metrics("hidden");
  assert.equal(first.drawn,second.drawn);
  assert.equal(first.ticks,second.ticks);
  pet.showInactive();
  await until(async () => (await info()).drawn > second.drawn + 5, "resume");
  for (let i=0;i<12;i++) {
    await wait(5000);
    await metrics("idle-soak");
  }
  result.trace = await ev("__pipaPerf.transitions");
  result.passed = true;
  result.testedAt = new Date().toISOString();
  save();
  app.quit();
}).catch(e => { result.error = e.stack; save(); app.exit(1); });
