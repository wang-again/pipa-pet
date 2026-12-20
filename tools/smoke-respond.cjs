// skill_response 验收：技能折叠区能点 → 从头播满一个应答周期 → 全程不移窗 → 回到 idle
// 运行：env -u ELECTRON_RUN_AS_NODE ./app/node_modules/electron/dist/electron.exe tools/smoke-respond.cjs
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { frameCount, fps } = require("../app/src/renderer/config.json").animations.skill_response;
const out = path.resolve(__dirname, "../app/.tmp/respond-smoke");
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
  throw new Error("respond smoke timed out");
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
      const fit = await menu.webContents.executeJavaScript("({scroll:document.body.scrollHeight, inner:innerHeight})");
      assert.ok(fit.scroll <= fit.inner + 1 ||
        await menu.webContents.executeJavaScript("getComputedStyle(document.body).overflowY === 'auto'"),
        "command menu must fit or be scrollable");
      assert.ok(await menu.webContents.executeJavaScript(`!!document.querySelector('[data-action="${action}"]')`),
        `menu must expose the ${action} command`);
      if (action === "respond") {
        await menu.webContents.executeJavaScript("document.querySelector('[data-open-page=interaction]').click()");
        await until(() => menu.webContents.executeJavaScript("!document.querySelector('[data-page=interaction]').hidden"));
      }
      await menu.webContents.executeJavaScript(`document.querySelector('[data-action="${action}"]').click()`);
      await until(() => !findMenu());
    };

    assert.equal(readyReport.frames.skill_response, frameCount);
    const wa = screen.getDisplayMatching(pet.getBounds()).workArea;
    await menuAction("home");
    await delay(200);
    const start = pet.getBounds();
    // 放到工作区中间，确认应答全程不碰窗口位置
    pet.setBounds({ x: wa.x + Math.floor((wa.width - start.width) / 2), y: start.y, width: start.width, height: start.height });
    await delay(150);
    const base = pet.getBounds();

    let mediaStarts = 0;
    pet.webContents.on("media-started-playing", () => { mediaStarts++; });
    assert.equal(await evaluate("document.querySelectorAll('audio, video').length"), 0);
    await menuAction("respond");
    await until(async () => (await state()) === "skill_response");
    const firstImg = await evaluate("window.__pipaPerf.image");
    assert.match(firstImg, /\/skill_response\/frame_00[0-4]\.png$/, "应答必须从头播");

    const seen = new Set();
    let peak = 0;
    const sampleLimit = Math.ceil((frameCount / fps * 1000 + 1500) / 45);
    for (let i = 0; i < sampleLimit; i++) {
      await delay(45);
      const img = await evaluate("window.__pipaPerf.image");
      if (img && img.includes("/skill_response/")) {
        const n = Number((img.match(/frame_(\d+)/) || [])[1]);
        if (Number.isFinite(n)) { seen.add(n); peak = Math.max(peak, n); }
      }
      if ((await state()) === "idle") break;
    }
    const moved = Math.abs(pet.getBounds().x - base.x) + Math.abs(pet.getBounds().y - base.y);
    assert.ok(seen.size >= frameCount * 0.6, `应答帧要真的在播，实测只出现 ${seen.size} 帧`);
    assert.ok(peak >= frameCount - 5, `要播到收势段，实测最高帧 ${peak}`);
    assert.equal(moved, 0, `应答是原地动作，窗口不该移动，实测位移 ${moved}px`);
    await until(async () => (await state()) === "idle", 3000);
    assert.ok(!(await evaluate("window.__pipaPerf.image")).includes("/skill_response/"), "收势后不能还停在应答帧上");
    assert.equal(mediaStarts, 0, "应答动画不应触发媒体播放");

    fs.writeFileSync(path.join(out, "respond-result.json"), JSON.stringify({
      passed: true, testedAt: new Date().toISOString(), start: base, frames: seen.size, peak, moved, mediaStarts
    }, null, 2));
    console.log(`RESPOND_SMOKE_PASS frames=${seen.size} peak=${peak} moved=${moved}px`);
    app.quit();
  } catch (error) {
    console.error("RESPOND_SMOKE_FAIL", error && error.stack ? error.stack : error);
    app.exit(1);
  }
});
