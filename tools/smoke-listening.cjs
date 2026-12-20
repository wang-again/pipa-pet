const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

const out = process.env.PIPA_LISTENING_SMOKE_OUT || path.resolve(__dirname, "../app/.tmp/listening-smoke");
const profile = path.join(out, "profile");
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
fs.writeFileSync(path.join(profile, "pet-state.json"), JSON.stringify({ onboarded: true, settings: { musicAuto: false } }));
let ready;
ipcMain.on("renderer-ready", (_event, report) => { ready = report; });
require("../app/src/main");

async function until(condition, label, ms = 12000) {
  const expires = Date.now() + ms;
  while (Date.now() < expires) {
    const result = await condition();
    if (result) return result;
    await delay(20);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

app.whenReady().then(async () => {
  try {
    const pet = await until(() => BrowserWindow.getAllWindows()[0], "pet window");
    const page = (code) => pet.webContents.executeJavaScript(code);
    await until(() => page("Boolean(window.__pipaPerf?.drawn)"), "animation");
    assert.equal(ready.frames.headphone_put_on, 96);
    assert.equal(ready.frames.headphone_listen, 31);
    assert.equal(ready.frames.headphone_take_off, 80);
    assert.equal(await page("document.querySelectorAll('audio,video').length"), 0);
    const bounds = pet.getBounds();
    const state = () => page("window.__pipaPerf.state");
    const waitState = (wanted) => until(async () => await state() === wanted, wanted);
    const screenshotAt = async (name, wanted, frame) => {
      await until(() => page(`window.__pipaPerf.state === '${wanted}' && window.__pipaPerf.frame >= ${frame}`), name);
      fs.writeFileSync(path.join(out, name), (await pet.capturePage()).toPNG());
    };
    const action = async () => {
      await page(`window.petAPI.contextMenu(${bounds.x + 30},${bounds.y + 30})`);
      const menu = await until(() => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "桌宠菜单"), "context menu");
      const evaluate = (code) => menu.webContents.executeJavaScript(code);
      await until(() => evaluate("!!window.sizeAPI && !document.getElementById('size').disabled"), "menu setup");
      await evaluate("document.querySelector('[data-open-page=interaction]').click()");
      assert.equal(await evaluate("document.querySelector('[data-page=interaction]').hidden"), false);
      await evaluate("document.querySelector('[data-action=listen]').click()");
    };

    await action();
    await waitState("headphone_put_on");
    await screenshotAt("put-on-held.png", "headphone_put_on", 43);
    await screenshotAt("put-on-worn.png", "headphone_put_on", 67);
    await waitState("headphone_listen");
    await screenshotAt("listen.png", "headphone_listen", 10);
    assert.deepEqual(pet.getBounds(), bounds);
    await action();
    await waitState("headphone_take_off");
    await screenshotAt("take-off.png", "headphone_take_off", 34);
    await waitState("idle");

    const send = (value) => pet.webContents.send("music:playback", value);
    send("playing");
    await delay(1000);
    assert.equal(await state(), "idle", "brief playback must not trigger the entrance");
    await waitState("headphone_put_on");
    await waitState("headphone_listen");
    send("paused");
    await waitState("headphone_pause");
    await delay(200);
    assert.equal(await page("window.__pipaPerf.frame"), 0);
    await screenshotAt("paused.png", "headphone_pause", 0);
    send("playing");
    await waitState("headphone_listen");
    send("stopped");
    await waitState("headphone_pause");
    await waitState("headphone_take_off");
    await waitState("idle");
    assert.deepEqual(pet.getBounds(), bounds);
    const transitions = await page("window.__pipaPerf.transitions");
    assert.equal(transitions.filter(({ state }) => state === "headphone_put_on").length, 2,
      "resuming playback must not restart the put-on animation");
    const result = { passed: true, testedAt: new Date().toISOString(), bounds, frames: ready.frames,
      devicePixelRatio: await page("devicePixelRatio"), playbackEvents: "injected into the packaged IPC channel", transitions };
    fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(result, null, 2));
    console.log("LISTENING_SMOKE_PASS");
    app.quit();
  } catch (error) {
    fs.writeFileSync(path.join(out, "error.txt"), error.stack);
    console.error(error);
    app.exit(1);
  }
});
