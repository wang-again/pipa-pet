// Run against a disposable profile; never touches the user's saved pet state.
const { app, BrowserWindow, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { overlaps } = require("../app/src/size");
const output = path.resolve(__dirname, "../app/.tmp/runtime-smoke");
fs.mkdirSync(output, { recursive: true });
app.setPath("userData", path.join(output, "profile"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "pet-state.json"), JSON.stringify({ onboarded: true, scalePercent: 100 }));
require("../app/src/main");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (predicate, limit = 8000) => {
  const end = Date.now() + limit;
  while (Date.now() < end) { if (await predicate()) return; await delay(50); }
  throw new Error("runtime smoke timed out");
};
app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length > 0);
    const pet = BrowserWindow.getAllWindows()[0];
    await until(() => pet.webContents.executeJavaScript("!!window.__pipaPerf?.drawn"));
    const evaluate = (code) => pet.webContents.executeJavaScript(code);
    const startDisplay = screen.getDisplayMatching(pet.getBounds());
    const initialWidth = pet.getBounds().width;
    const expectedWidth = Math.round(256 * 0.60 / startDisplay.scaleFactor);
    assert.ok(Math.abs(initialWidth - expectedWidth) <= 1,
      `compact startup width ${initialWidth}, expected ${expectedWidth} at scale ${startDisplay.scaleFactor}; content ${JSON.stringify(pet.getContentBounds())}`);
    fs.writeFileSync(path.join(output, "compact-pet.png"), (await pet.capturePage()).toPNG());
    const workArea = startDisplay.workArea;
    const startBounds = pet.getBounds();
    assert.equal(await evaluate("document.querySelector('#bubble')"), null);
    await evaluate("window.petAPI.setBubble('点我有话说')");
    const findBubble = () => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "噼啪台词");
    await until(() => findBubble()?.isVisible());
    const bubble = findBubble();
    assert.equal(bubble.isFocusable(), false);
    const beforeMove = bubble.getBounds();
    assert.ok(beforeMove.y + beforeMove.height < startBounds.y, "the bubble should start above the pet");
    const moveTo = async (x, y) => {
      const b = pet.getBounds();
      await evaluate(`window.petAPI.moveBy(${x - b.x},${y - b.y})`);
      await until(() => Math.abs(pet.getBounds().x - x) <= 1 && Math.abs(pet.getBounds().y - y) <= 1);
    };
    await moveTo(workArea.x, workArea.y);
    assert.ok(bubble.getBounds().x > pet.getBounds().x + pet.getBounds().width, "the bubble should go beside the pet at the top edge");
    const assertClear = (overlay) => {
      const b = overlay.getBounds();
      assert.equal(overlaps(b, pet.getBounds()), false, "the overlay must clear the entire pet window");
      assert.ok(b.x >= workArea.x && b.y >= workArea.y &&
        b.x + b.width <= workArea.x + workArea.width + 1 && b.y + b.height <= workArea.y + workArea.height + 1,
        "the overlay must stay on the work area");
    };
    assertClear(bubble);
    const bubbleAtTop = bubble.getBounds();
    fs.writeFileSync(path.join(output, "external-bubble.png"), (await bubble.capturePage()).toPNG());
    await moveTo(workArea.x + workArea.width - initialWidth - 1, workArea.y + workArea.height - initialWidth - 1);
    assertClear(bubble);
    const bubbleAtBottom = bubble.getBounds();
    const corner = pet.getBounds();
    await evaluate(`window.petAPI.contextMenu(${corner.x + Math.floor(corner.width / 2)}, ${corner.y + Math.floor(corner.height / 2)})`);
    const findMenu = () => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "桌宠菜单");
    await until(findMenu);
    const menu = findMenu();
    await until(() => menu.webContents.executeJavaScript("!!window.sizeAPI && !document.getElementById('size').disabled"));
    const menuEval = (code) => menu.webContents.executeJavaScript(code);
    const getLayout = () => menuEval(`({
      width: innerWidth, height: innerHeight, content: document.getElementById("menu").offsetHeight,
      page: document.querySelector("[data-page]:not([hidden])").dataset.page
    })`);
    const layoutFor = async (name) => {
      const layout = await getLayout();
      return layout.page === name && Math.abs(layout.height - layout.content) <= 2;
    };
    const openPage = async (name) => {
      await menuEval(`document.querySelector('[data-page]:not([hidden]) [data-open-page="${name}"]').click()`);
      await until(() => layoutFor(name));
    };
    await until(() => layoutFor("home"));
    const layout = await getLayout();
    assertClear(menu);
    assert.equal(bubble.isVisible(), false, "the bubble yields while the menu is open");
    assert.ok(layout.width <= 221 && layout.height <= 240, "the root menu should stay compact");
    assert.equal(await menuEval("document.querySelectorAll('[data-page]:not([hidden]) [data-action]').length"), 3);
    fs.writeFileSync(path.join(output, "menu.png"), (await menu.capturePage()).toPNG());
    const submenus = {};
    for (const name of ["interaction", "movement", "skills", "settings"]) {
      if (name !== "interaction") await openPage("home");
      await openPage(name);
      submenus[name] = await getLayout();
      assertClear(menu);
      const b = menu.getBounds();
      assert.ok(b.x >= workArea.x && b.y >= workArea.y, "submenu must stay inside the top and left edges");
      assert.ok(b.x + b.width <= workArea.x + workArea.width + 1 && b.y + b.height <= workArea.y + workArea.height + 1,
        "submenu must stay inside the right and lower edges");
    }
    assert.equal(await menuEval("document.querySelectorAll('[data-page=settings]:not([hidden]) [data-setting]').length"), 5);
    assert.equal(await menuEval("document.getElementById('size').value"), "60");
    fs.writeFileSync(path.join(output, "menu-settings.png"), (await menu.capturePage()).toPNG());
    await menu.webContents.executeJavaScript("document.getElementById('size').value=137;document.getElementById('size').dispatchEvent(new Event('input'))");
    await delay(150);
    const chosen = pet.getBounds().width;
    const sf = screen.getDisplayMatching(pet.getBounds()).scaleFactor;
    assert.ok(Math.abs(chosen - Math.round(256 * 1.37 / sf)) <= 1);
    assertClear(menu);
    await evaluate("window.petAPI.setBubble(null)");
    menu.close();
    // 把窗口挪到离真实光标最远的角，并朝远离光标的方向拖：
    // 窗口滑到真实光标下方时 Chromium 会补发 buttons=0 的 mousemove，被当成"松手"直接进 fall。
    const cursor0 = screen.getCursorScreenPoint();
    const work0 = screen.getDisplayMatching(pet.getBounds()).workArea;
    const b0 = pet.getBounds();
    const awayRight = cursor0.x < work0.x + work0.width / 2;
    const targetX = awayRight ? work0.x + work0.width - b0.width - 20 : work0.x + 20;
    const targetY = work0.y + 40;
    await evaluate(`window.petAPI.moveBy(${targetX - b0.x},${targetY - b0.y})`);
    await evaluate("window.petAPI.getMoveBounds()");
    // 命中点按窗口实际尺寸取，避免写死 clientX/clientY 后在不同 DPI 下落到透明像素上
    const grab = await evaluate("({x: Math.round(innerWidth*0.5), y: Math.round(innerHeight*0.62)})");
    const start = pet.getBounds();
    const pressX = Math.round(start.x + start.width / 2), pressY = Math.round(start.y + start.height * 0.62);
    const dir = awayRight ? -1 : 1;
    const event = (type, x, buttons) => evaluate(`window.dispatchEvent(new MouseEvent(${JSON.stringify(type)}, {bubbles:true,button:0,buttons:${buttons},screenX:${x},screenY:${pressY},clientX:${grab.x},clientY:${grab.y}}))`);
    await evaluate(`document.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,screenX:${pressX},screenY:${pressY},clientX:${grab.x},clientY:${grab.y}}))`);
    await delay(120);
    for (let i = 0; i < 8; i++) { await event("mousemove", pressX + dir * (i + 1) * 20, 1); await delay(20); }
    assert.ok(Math.abs(pet.getBounds().width - chosen) <= 1);
    assert.equal(await evaluate("window.__pipaPerf.state"), "drag");
    await event("mouseup", pressX + dir * 160, 0);
    await until(async () => (await evaluate("window.__pipaPerf.state")) === "fall");
    await until(async () => (await evaluate("window.__pipaPerf.state")) === "idle", 10000);
    const landed = pet.getBounds();
    const work = screen.getDisplayMatching(landed).workArea;
    fs.writeFileSync(path.join(output, "bounds-debug.json"), JSON.stringify({ chosen, landed, content: pet.getContentBounds(), work, sf }, null, 2));
    assert.ok(Math.abs(landed.y + landed.height * 230 / 256 - work.y - work.height) <= 2);
    assert.ok(Math.abs(landed.width - chosen) <= 1);
    assert.ok(Math.abs(landed.height - chosen) <= 1);
    const perf = await evaluate("JSON.parse(JSON.stringify(window.__pipaPerf))");
    await evaluate("for(let i=0;i<200;i++)window.petAPI.moveBy(i%2 ? 1 : -1,0)");
    await evaluate("window.petAPI.getMoveBounds()");
    const afterMoves = pet.getBounds();
    assert.ok(Math.abs(afterMoves.width - chosen) <= 1 && Math.abs(afterMoves.height - chosen) <= 1);
    const report = { passed: true, testedAt: new Date().toISOString(), menu: layout, submenus, bubbleAtTop, bubbleAtBottom, initialWidth, scaleFactor: sf,
      devicePixelRatio: await evaluate("devicePixelRatio"), chosenWidth: chosen, landed, afterMoves, perf };
    fs.writeFileSync(path.join(output, "result.json"), JSON.stringify(report, null, 2));
    fs.rmSync(path.join(output, "error.txt"), { force: true });
    console.log("RUNTIME_SMOKE_PASS", JSON.stringify({ menu: layout, chosenWidth: chosen, landed }));
    app.quit();
  } catch (error) {
    console.error(error);
    fs.writeFileSync(path.join(output, "error.txt"), error.stack);
    app.exit(1);
  }
});
