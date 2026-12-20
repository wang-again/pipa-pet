// Run through Electron using a disposable profile; never changes the user's pet.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { overlaps } = require("../app/src/size");
const { animations } = require("../app/src/renderer/config.json");
const out = path.resolve(__dirname, "../app/.tmp/behavior-smoke");
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", path.join(out, "profile"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "pet-state.json"), JSON.stringify({ onboarded: true }));
app.on("browser-window-created", (_event, win) => {
  // Ignore OS mouse input throughout this test. sendInputEvent still targets Chromium.
  const ignore = win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents = () => ignore(true);
  ignore(true);
});
let readyReport = null;
ipcMain.on("renderer-ready", (_event, payload) => { readyReport = payload; });
require("../app/src/main");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (predicate, limit = 12000) => {
  const end = Date.now() + limit;
  while (Date.now() < end) { if (await predicate()) return; await delay(20); }
  throw new Error("behavior smoke timed out");
};
let testPet;
app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length > 0);
    const pet = BrowserWindow.getAllWindows()[0];
    testPet = pet;
    const evaluate = (code) => pet.webContents.executeJavaScript(code);
    await until(() => evaluate("!!window.__pipaPerf?.drawn"));
    const state = () => evaluate("window.__pipaPerf.state");
    const waitState = (wanted) => until(async () => (await state()) === wanted);
    const bubble = () => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "噼啪台词" && w.isVisible());
    // Use native Chromium input, including native click-count handling.
    const point = () => {
      const bounds = pet.getContentBounds();
      return { x: Math.round(bounds.width * 0.56), y: Math.round(bounds.height * 0.84) };
    };
    const click = async (count = 1) => {
      const p = point();
      pet.webContents.sendInputEvent({ type: "mouseDown", ...p, button: "left", clickCount: count });
      pet.webContents.sendInputEvent({ type: "mouseUp", ...p, button: "left", clickCount: count });
      await delay(35);
    };
    const doubleClick = async () => { await click(); await click(2); };
    const menuAction = async (action) => {
      await evaluate("window.petAPI.contextMenu(300,200)");
      const findMenu = () => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "桌宠菜单");
      await until(findMenu);
      const menu = findMenu();
      await until(() => menu.webContents.executeJavaScript("!!window.sizeAPI && !document.getElementById('size').disabled"));
      const menuBox = await menu.webContents.executeJavaScript("({scroll: document.body.scrollHeight, inner: innerHeight})");
      console.log(`[menu] content=${menuBox.scroll}px window=${menuBox.inner}px`);
      assert.ok(menuBox.scroll <= menuBox.inner + 1 || await menu.webContents.executeJavaScript(
        "getComputedStyle(document.body).overflowY === 'auto'"),
        "command menu must fit or be scrollable");
      await menu.webContents.executeJavaScript(`document.querySelector('[data-action="${action}"]').click()`);
      await until(() => !findMenu());
    };
    const samples = [];
    const nativeChecks = {
      visible: pet.isVisible(), alwaysOnTop: pet.isAlwaysOnTop(), notFocusable: !pet.isFocusable(),
      inScreen: screen.getAllDisplays().some((display) => {
        const b = pet.getBounds(), w = display.workArea;
        return b.x < w.x + w.width && b.x + b.width > w.x && b.y < w.y + w.height && b.y + b.height > w.y;
      })
    };
    assert.ok(Object.values(nativeChecks).every(Boolean));
    assert.equal(readyReport.frames.sleep, 46);
    assert.equal(readyReport.frames.sleep_enter, 190);
    assert.equal(readyReport.frames.sleep_exit, 120);
    assert.equal(readyReport.frames.interact, animations.interact.frameCount);
    assert.equal(readyReport.frames.happy, animations.happy.frameCount);
    assert.equal(readyReport.frames.satisfied, animations.satisfied.frameCount);
    assert.equal(readyReport.frames.roll, animations.roll.frameCount);
    if (process.argv.includes("--chomp-only") || process.argv.includes("--hungry-only")) {
      const motion=process.argv.includes("--hungry-only") ? "hungry" : "chomp";
      for (const phase of [`${motion}_enter`, motion, `${motion}_exit`]) {
        assert.equal(readyReport.frames[phase], animations[phase].frameCount);
      }
      for(const percent of [75,137,200]) {
        await evaluate(`window.petAPI.setSize(${256*percent/100})`); await delay(100);
        const before=pet.getBounds();
        await menuAction(motion); await waitState(`${motion}_enter`);
        await waitState(motion); await delay(100);
        assert.ok((await evaluate("window.__pipaPerf.image")).includes(`/${motion}/frame_`));
        assert.equal(bubble(), undefined,
          "eating must clear stale idle text");
        fs.writeFileSync(path.join(out,`${motion}-${percent}.png`),(await pet.capturePage({stayHidden:true,stayAwake:true})).toPNG());
        assert.deepEqual(pet.getBounds(),before);
        await waitState(`${motion}_exit`); await waitState("idle");
        assert.deepEqual(pet.getBounds(),before);
        const display=screen.getDisplayMatching(before);
        samples.push({percent,before,after:pet.getBounds(),scaleFactor:display.scaleFactor,devicePixelRatio:await evaluate('devicePixelRatio')});
      }
      await menuAction(motion); await waitState(motion);
      const b=pet.getBounds(),x=Math.round(b.width*.5),y=Math.round(b.height*.6);
      await evaluate(`document.dispatchEvent(new MouseEvent('mousedown',{button:0,buttons:1,screenX:300,screenY:200,clientX:${x},clientY:${y}}));window.dispatchEvent(new MouseEvent('mousemove',{buttons:1,screenX:324,screenY:176,clientX:${x+24},clientY:${y-24}}))`);
      await waitState("drag");
      await evaluate(`window.dispatchEvent(new MouseEvent('mouseup',{button:0,buttons:0,screenX:324,screenY:176,clientX:${x+24},clientY:${y-24}}))`);
      await waitState("idle");
      fs.writeFileSync(path.join(out,`${motion}-result.json`),JSON.stringify({passed:true,testedAt:new Date().toISOString(),readyReport,nativeChecks,samples,transitions:await evaluate('window.__pipaPerf.transitions')},null,2));
      app.quit();return;
    }
    if (process.argv.includes("--early-wake-only")) {
      await menuAction("sleep");
      await waitState("sleep_enter");
      await delay(500);
      await menuAction("sleep");
      assert.equal(await state(), "sleep_enter");
      await waitState("sleep_exit");
      await waitState("idle");
      fs.writeFileSync(path.join(out, "early-wake-result.json"), JSON.stringify({ passed: true,
        testedAt: new Date().toISOString(), readyReport, nativeChecks,
        transitions: await evaluate("window.__pipaPerf.transitions") }, null, 2));
      app.quit();
      return;
    }
    if (process.argv.includes("--interact-only") || process.argv.includes("--happy-only") || process.argv.includes("--satisfied-only") || process.argv.includes("--roll-only")) {
      const responseState = process.argv.includes("--roll-only") ? "roll" : process.argv.includes("--satisfied-only") ? "satisfied" : process.argv.includes("--happy-only") ? "happy" : "interact";
      for (const percent of [75, 137, 200]) {
        await evaluate(`window.petAPI.setSize(${256 * percent / 100})`);
        await delay(100);
        const before = pet.getBounds();
        if (["satisfied","roll"].includes(responseState)) await menuAction(responseState);
        else if (responseState === "happy") await doubleClick(); else await click();
        await waitState(responseState);
        await delay(responseState === "interact" ? 1100 : responseState === "roll" ? 1350 : 1800);
        assert.equal(await state(), responseState);
        if(["satisfied","roll"].includes(responseState)) {
          assert.equal(bubble(), undefined, "authored action clears stale idle text");
        } else {
          assert.ok(bubble(), "the external bubble shows the action's text");
        }
        assert.deepEqual(pet.getBounds(), before, "authored action stays inside a fixed native window");
        const bubbleBounds = bubble()?.getBounds();
        assert.ok(!bubbleBounds || !overlaps(before, bubbleBounds), "the bubble must clear the entire pet window");
        fs.writeFileSync(path.join(out, `${responseState}-${percent}.png`), (await pet.capturePage({ stayHidden: true, stayAwake: true })).toPNG());
        await waitState("idle");
        const after = pet.getBounds();
        assert.deepEqual(after, before);
        const display = screen.getDisplayMatching(after);
        samples.push({percent, before, after, bubbleBounds, scaleFactor: display.scaleFactor,
          devicePixelRatio: await evaluate("devicePixelRatio"), displayFrequency: display.displayFrequency});
      }
      if (["happy","satisfied","roll"].includes(responseState)) {
        if(["satisfied","roll"].includes(responseState)) await menuAction(responseState); else await doubleClick();
        await waitState(responseState); await delay(900);
        const b = pet.getBounds(), x = Math.round(b.width*.56), y = Math.round(b.height*.6);
        await evaluate(`document.dispatchEvent(new MouseEvent('mousedown',{button:0,buttons:1,screenX:300,screenY:200,clientX:${x},clientY:${y}}));window.dispatchEvent(new MouseEvent('mousemove',{buttons:1,screenX:324,screenY:176,clientX:${x+24},clientY:${y-24}}))`);
        await waitState("drag");
        await evaluate(`window.dispatchEvent(new MouseEvent('mouseup',{button:0,buttons:0,screenX:324,screenY:176,clientX:${x+24},clientY:${y-24}}))`);
        await waitState("idle");
      }
      fs.writeFileSync(path.join(out, `${responseState}-result.json`), JSON.stringify({passed:true,
        testedAt:new Date().toISOString(), readyReport, nativeChecks, samples,
        transitions:await evaluate("window.__pipaPerf.transitions")}, null, 2));
      app.quit();
      return;
    }
    for (const percent of [75, 137, 200]) {
      await evaluate(`window.petAPI.setSize(${256 * percent / 100})`);
      await delay(100);
      const before = pet.getBounds();
      await click(); await waitState("interact");
      await until(bubble);
      assert.ok(await bubble().webContents.executeJavaScript("document.getElementById('bubble').textContent.length > 0"));
      await delay(1100);
      assert.equal(await state(), "interact", "authored response must outlast the old timeout");
      assert.match(await evaluate("window.__pipaPerf.image"), /\/interact\/frame_\d+\.png$/);
      fs.writeFileSync(path.join(out, `interact-${percent}.png`), (await pet.capturePage({ stayHidden: true, stayAwake: true })).toPNG());
      await waitState("idle");
      await doubleClick(); await waitState("happy");
      await delay(350);
      assert.equal(await state(), "happy");
      fs.writeFileSync(path.join(out, `happy-${percent}.png`), (await pet.capturePage({ stayHidden: true, stayAwake: true })).toPNG());
      await waitState("idle");
      await menuAction("sleep");
      await waitState("sleep");
      assert.match(await evaluate("window.__pipaPerf.image"), /\/sleep\/frame_\d+\.png$/);
      await until(() => !bubble());
      await delay(300);
      fs.writeFileSync(path.join(out, `sleep-${percent}.png`), (await pet.capturePage({ stayHidden: true, stayAwake: true })).toPNG());
      await doubleClick(); await waitState("sleep_exit"); await waitState("idle");
      const after = pet.getBounds();
      assert.ok(Math.abs(after.width - before.width) <= 1 && Math.abs(after.height - before.height) <= 1);
      assert.ok(Math.abs(after.y - before.y) <= 1, "procedural responses must not move the native window");
      const display = screen.getDisplayMatching(after);
      samples.push({ percent, before, after, scaleFactor: display.scaleFactor,
        devicePixelRatio: await evaluate("devicePixelRatio"), displayFrequency: display.displayFrequency });
    }
    await menuAction("sleep"); await waitState("sleep");
    // Re-grab a sleeping pet and let the existing physics complete a real landing.
    const grabPoint = point();
    await evaluate(`document.dispatchEvent(new MouseEvent('mousedown',{button:0,buttons:1,screenX:300,screenY:200,clientX:${grabPoint.x},clientY:${grabPoint.y}}))`);
    await delay(120);
    await evaluate(`window.dispatchEvent(new MouseEvent('mousemove',{buttons:1,screenX:340,screenY:200,clientX:${grabPoint.x},clientY:${grabPoint.y}}))`);
    await waitState("drag");
    await evaluate(`window.dispatchEvent(new MouseEvent('mouseup',{button:0,buttons:0,screenX:340,screenY:200,clientX:${grabPoint.x},clientY:${grabPoint.y}}))`);
    await waitState("idle");
    const transitions = await evaluate("window.__pipaPerf.transitions");
    assert.ok(transitions.some((t) => t.state === "drop" && t.frame === 0));
    fs.writeFileSync(path.join(out, "result.json"), JSON.stringify({ passed: true, testedAt: new Date().toISOString(),
      readyReport, nativeChecks, sleepArt: "uploaded prone enter/loop/exit at native 24fps", samples, transitions }, null, 2));
    fs.rmSync(path.join(out, "error.txt"), { force: true });
    console.log("BEHAVIOR_SMOKE_PASS");
    app.quit();
  } catch (error) {
    if (testPet && !testPet.isDestroyed()) {
      const perf = await testPet.webContents.executeJavaScript("JSON.parse(JSON.stringify(window.__pipaPerf))");
      fs.writeFileSync(path.join(out, "failure-perf.json"), JSON.stringify(perf, null, 2));
    }
    fs.writeFileSync(path.join(out, "error.txt"), error.stack);
    console.error(error);
    app.exit(1);
  }
});
