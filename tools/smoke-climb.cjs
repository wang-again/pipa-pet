// climb 验收：菜单触发 → 真的往上移窗 → 两圈后收势回 idle → 触顶提前收势
// 运行：env -u ELECTRON_RUN_AS_NODE ./app/node_modules/electron/dist/electron.exe tools/smoke-climb.cjs
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { animations } = require("../app/src/renderer/config.json");
const out = path.resolve(__dirname, "../app/.tmp/climb-smoke");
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
  throw new Error("climb smoke timed out");
};

app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length > 0);
    const pet = BrowserWindow.getAllWindows()[0];
    const evaluate = (code) => pet.webContents.executeJavaScript(code);
    await until(() => evaluate("!!window.__pipaPerf?.drawn"));
    const state = () => evaluate("window.__pipaPerf.state");
    const waitState = (wanted) => until(async () => (await state()) === wanted);

    const menuAction = async (action) => {
      await evaluate("window.petAPI.contextMenu(300,200)");
      const findMenu = () => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "桌宠菜单");
      await until(findMenu);
      const menu = findMenu();
      await until(() => menu.webContents.executeJavaScript("!!window.sizeAPI && !document.getElementById('size').disabled"));
      assert.ok(await menu.webContents.executeJavaScript(
        "document.body.scrollHeight <= innerHeight + 1 || getComputedStyle(document.body).overflowY === 'auto'"),
        "command menu must fit or scroll");
      const hasClimb = await menu.webContents.executeJavaScript(`!!document.querySelector('[data-action="climb"]')`);
      assert.ok(hasClimb, "menu must expose the climb command");
      // Let the evaluation return before the command closes its own window.
      await menu.webContents.executeJavaScript(`setTimeout(() => document.querySelector('[data-action="${action}"]').click(), 100); void 0`);
      await until(() => !findMenu());
    };

    assert.equal(readyReport.frames.climb, animations.climb.frameCount);

    // 先回右下角，保证上方有足够空间
    await menuAction("home");
    await delay(220);
    const start = pet.getBounds();

    await menuAction("climb");
    await waitState("climb");
    const climbStart = pet.getBounds();
    assert.ok(Math.abs(climbStart.y - start.y) <= 1, "开始攀爬时不应先瞬移");

    const samples = [];
    const seenFrames = new Set();
    for (let i = 0; i < 40; i++) {
      await delay(60);
      const b = pet.getBounds();
      const f = await evaluate("window.__pipaPerf.image");
      if (f) seenFrames.add((f.match(/frame_(\d+)/) || [])[1]);
      samples.push({ at: i * 60, y: b.y, state: await state() });
      if ((await state()) === "idle") break;
    }

    const ys = samples.map((s) => s.y);
    const top = Math.min(...ys);
    const moved = start.y - top;
    assert.ok(moved >= 15, `攀爬必须真的往上移窗，实测只上移 ${moved}px`);
    // 只允许向上：任何一次 y 反弹都说明位移方向和动作相反
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i] <= ys[i - 1] + 1, "攀爬期间窗口不能往下走");
    assert.ok(seenFrames.size >= 10, `攀爬帧要真的在播，实测只出现 ${seenFrames.size} 帧`);
    await waitState("idle");
    assert.ok(!(await evaluate("window.__pipaPerf.image")).includes("/climb/"), "收势后不能还停在攀爬帧上");

    // 触顶：把窗口顶到工作区上沿，再爬一次，应当立刻收势
    const wa = screen.getDisplayMatching(pet.getBounds()).workArea;
    pet.setBounds({ x: pet.getBounds().x, y: wa.y, width: pet.getBounds().width, height: pet.getBounds().height });
    await delay(120);
    await menuAction("climb");
    await waitState("climb");
    await until(async () => (await state()) === "idle", 3000);
    assert.equal(pet.getBounds().y, wa.y, "顶到上沿后不能继续上移");

    fs.writeFileSync(path.join(out, "climb-result.json"),
      JSON.stringify({ passed: true, testedAt: new Date().toISOString(), start, moved, frames: [...seenFrames].length, samples }, null, 2));
    console.log(`CLIMB_SMOKE_PASS moved=${moved}px frames=${seenFrames.size}`);
    app.quit();
  } catch (error) {
    console.error("CLIMB_SMOKE_FAIL", error && error.stack ? error.stack : error);
    app.exit(1);
  }
});
