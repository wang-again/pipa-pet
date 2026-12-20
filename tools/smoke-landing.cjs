const { app, BrowserWindow, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const out = path.resolve(__dirname, "../app/.tmp/landing-smoke");
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", path.join(out, "profile"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "pet-state.json"), JSON.stringify({ onboarded:true,settings:{quiet:true} }));
app.on("browser-window-created", (_, win) => {
  const ignore = win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents = () => ignore(true);
  ignore(true);
});
require("../app/src/main");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (predicate, limit = 8000) => {
  const end = Date.now() + limit;
  while (Date.now() < end) { if (await predicate()) return; await delay(12); }
  throw new Error("landing smoke timed out");
};

app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length > 0);
    const pet = BrowserWindow.getAllWindows()[0];
    const evaluate = (code) => pet.webContents.executeJavaScript(code);
    await until(() => evaluate("!!window.__pipaPerf?.drawn"));
    const samples = [];
    const scenes = [
      { name: 'low', percent: 75, elevation: 24, toss: false },
      { name: 'high', percent: 137, elevation: 500, toss: false },
      { name: 'toss', percent: 200, elevation: 600, toss: true },
      { name: 'regrab', percent: 100, elevation: 600, toss: false, regrab: true }
    ];
    const mouse = (type, x, buttons, target = 'window') => evaluate(`${target}.dispatchEvent(new MouseEvent('${type}',{bubbles:true,button:0,buttons:${buttons},screenX:${x},screenY:200,clientX:innerWidth*.54,clientY:innerHeight*.52}))`);
    const grab = async (toss) => {
      await mouse('mousedown', 300, 1, 'document');
      await delay(110);
      for (let i = 1; i <= (toss ? 6 : 1); i++) { await mouse('mousemove', 300+i*(toss ? 45 : 15), 1); await delay(toss ? 5 : 16); }
      await until(async () => (await evaluate('window.__pipaPerf.state')) === 'drag');
      if (!toss) await delay(160);
      await mouse('mouseup', toss ? 570 : 315, 0);
    };
    for (const scene of scenes) {
      await evaluate(`window.petAPI.setSize(${256*scene.percent/100})`);
      const geometry = await evaluate('window.petAPI.getMoveBounds()');
      const floor = geometry.work.y+geometry.work.height-geometry.win.height*230/256;
      await evaluate(`window.petAPI.moveBy(${Math.round(geometry.work.x+300-geometry.win.x)},${Math.round(Math.max(geometry.work.y+20,floor-scene.elevation)-geometry.win.y)})`);
      await evaluate('window.petAPI.getMoveBounds()');
      const start = await evaluate('window.__pipaPerf.transitions.length');
      const initialSize = pet.getBounds().width;
      await grab(scene.toss);
      if (scene.regrab) {
        await until(async () => (await evaluate('window.__pipaPerf.state')) === 'fall');
        await grab(false);
      }
      const snapshots = [];
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        const current = await evaluate('({state:window.__pipaPerf.state,frame:window.__pipaPerf.frame})');
        const key = `${current.state}-${current.frame}`;
        if (['fall','approach','drop'].includes(current.state) && !snapshots.includes(key)) {
          snapshots.push(key);
          const wanted = { fall: [8], approach: [0, 4], drop: [0, 6, 13, 23, 36, 47] };
          if (scene.name === 'high' && wanted[current.state]?.includes(current.frame)) {
            fs.writeFileSync(path.join(out, `preview-${key}.png`), (await pet.capturePage()).toPNG());
          }
        }
        if (current.state === 'idle') break;
        await delay(12);
      }
      assert.equal(await evaluate('window.__pipaPerf.state'), 'idle');
      const transitions = await evaluate(`window.__pipaPerf.transitions.slice(${start})`);
      assert.ok(transitions.some((t) => t.state === 'fall'));
      assert.ok(transitions.some((t) => t.state === 'drop' && t.frame === 0));
      if (scene.elevation >= 500) assert.ok(transitions.some((t) => t.state === 'approach'));
      const landing = pet.getBounds();
      const work = screen.getDisplayMatching(landing).workArea;
      fs.writeFileSync(path.join(out, `${scene.name}-debug.json`), JSON.stringify({ scene, initialSize, landing, work, transitions, snapshots }, null, 2));
      assert.ok(Math.abs(landing.width-initialSize) <= 1 && Math.abs(landing.height-initialSize) <= 1);
      assert.ok(Math.abs(landing.y+landing.height*230/256-work.y-work.height) <= 2);
      samples.push({ ...scene, transitions, snapshots, landing });
    }
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ passed: true, testedAt: new Date().toISOString(), samples }, null, 2));
    fs.rmSync(path.join(out, 'error.txt'), { force: true });
    console.log('LANDING_SMOKE_PASS');
    app.quit();
  } catch (error) {
    fs.writeFileSync(path.join(out, 'error.txt'), error.stack);
    console.error(error);
    app.exit(1);
  }
});
