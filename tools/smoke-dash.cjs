// dash 验收：菜单触发 → 原地蓄力 → 向右冲刺 → 播完收势回 idle
// 运行：env -u ELECTRON_RUN_AS_NODE ./app/node_modules/electron/dist/electron.exe tools/smoke-dash.cjs
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { frameCount, fps } = require("../app/src/renderer/config.json").animations.skill_dash;
const out = path.resolve(__dirname, "../app/.tmp/dash-smoke");
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", path.join(out, "profile"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "pet-state.json"), JSON.stringify({ onboarded: true }));
app.on("browser-window-created", (_event, win) => {
  const ignore = win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents = () => ignore(true);
  ignore(true);
});
let readyReport = null;
ipcMain.on("renderer-ready", (_event, payload) => { readyReport = payload; });
require("../app/src/main");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (predicate, limit = 15000) => {
  const end = Date.now() + limit;
  while (Date.now() < end) { if (await predicate()) return; await delay(20); }
  throw new Error("dash smoke timed out");
};

app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length > 0);
    const pet = BrowserWindow.getAllWindows()[0];
    const evaluate = (code) => pet.webContents.executeJavaScript(code);
    await until(() => evaluate("!!window.__pipaPerf?.drawn"));
    const state = () => evaluate("window.__pipaPerf.state");

    const menuAction = async (action) => {
      await evaluate("window.petAPI.contextMenu(300,200)");
      const findMenu = () => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "桌宠菜单");
      await until(findMenu);
      const menu = findMenu();
      await until(() => menu.webContents.executeJavaScript("!!window.sizeAPI && !document.getElementById('size').disabled"));
      assert.ok(await menu.webContents.executeJavaScript("document.body.scrollHeight <= innerHeight"), "command menu must fit");
      assert.ok(await menu.webContents.executeJavaScript(`!!document.querySelector('[data-action="${action}"]')`),
        "menu must expose the dash command");
      await menu.webContents.executeJavaScript(`document.querySelector('[data-action="${action}"]').click()`);
      await until(() => !findMenu());
    };

    assert.equal(readyReport.frames.skill_dash, frameCount);

    // 挪到屏幕左侧，留出向右滑的距离
    const wa = screen.getDisplayMatching(pet.getBounds()).workArea;
    await menuAction("home");
    await delay(200);
    const b0 = pet.getBounds();
    pet.setBounds({ x: wa.x + 40, y: b0.y, width: b0.width, height: b0.height });
    await delay(150);

    const start = pet.getBounds();
    await menuAction("dash");
    await until(async () => (await state()) === "skill_dash");

    const samples = [];
    const seenFrames = new Set();
    const sampleLimit = Math.ceil((frameCount / fps * 1000 + 1500) / 45);
    for (let i = 0; i < sampleLimit; i++) {
      await delay(45);
      const b = pet.getBounds();
      const img = await evaluate("window.__pipaPerf.image");
      if (img && img.includes("/skill_dash/")) seenFrames.add((img.match(/frame_(\d+)/) || [])[1]);
      samples.push({ at: i * 45, x: b.x, state: await state() });
      if ((await state()) === "idle") break;
    }

    const travelled = pet.getBounds().x - start.x;
    const peak = Math.max(...Array.from(seenFrames, Number));
    assert.ok(travelled >= 120, `冲刺必须真的横向移出去，实测只走了 ${travelled}px`);
    assert.ok(seenFrames.size >= frameCount * 0.6, `冲刺帧要真的在播，实测只出现 ${seenFrames.size} 帧`);
    assert.ok(peak >= frameCount - 5, `要播到收势段，实测最高帧 ${peak}`);

    // 中段速度 > 前段速度（钟形包络）
    const mid = Math.floor(samples.length / 2);
    const early = (samples[Math.min(6, samples.length - 1)].x - samples[0].x) / Math.max(1, Math.min(6, samples.length - 1)) / 45;
    const middle = (samples[mid + 3].x - samples[mid - 3].x) / 6 / 45;
    assert.ok(middle > early * 1.3, `中段必须明显快于起势：early=${early.toFixed(3)} middle=${middle.toFixed(3)}`);

    await until(async () => (await state()) === "idle", 3000);
    assert.ok(!(await evaluate("window.__pipaPerf.image")).includes("/skill_dash/"), "收势后不能还停在冲刺帧上");

    fs.writeFileSync(path.join(out, "dash-result.json"),
      JSON.stringify({ passed: true, testedAt: new Date().toISOString(), start, end: pet.getBounds(), travelled,
        frames: seenFrames.size, peak, early: +early.toFixed(3), middle: +middle.toFixed(3), samples }, null, 2));
    console.log(`DASH_SMOKE_PASS travelled=${travelled}px frames=${seenFrames.size} early=${early.toFixed(2)}px/f middle=${middle.toFixed(2)}px/f`);
    app.quit();
  } catch (error) {
    console.error("DASH_SMOKE_FAIL", error && error.stack ? error.stack : error);
    app.exit(1);
  }
});
