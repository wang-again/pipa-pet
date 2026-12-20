// Measure the actual idle canvas against its source PNGs in a disposable profile.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { animations, version } = require("../app/src/renderer/config.json");
const out = path.join(__dirname, "../app/.tmp/idle-breath-smoke");
const profile = path.join(out, "profile");
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
fs.writeFileSync(path.join(profile, "pet-state.json"), JSON.stringify({ onboarded:true, settings:{quiet:true} }));
const ready = new Promise(resolve => ipcMain.once("renderer-ready", (_event, report) => resolve(report)));
require("../app/src/main");
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
const result = { passed:false, version, samples:[] };
const save = () => fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(result, null, 2));
const timeout = setTimeout(() => app.exit(1), 25000);
app.whenReady().then(async () => {
  const report = await ready;
  const {frameCount} = animations.idle;
  assert.equal(report.frames.idle, frameCount);
  const pet = BrowserWindow.getAllWindows()[0];
  const ev = code => pet.webContents.executeJavaScript(code);
  const bounds = pet.getBounds();
  result.bounds = bounds;
  result.scaleFactor = screen.getDisplayMatching(bounds).scaleFactor;
  result.dpr = await ev("devicePixelRatio");
  const started = Date.now();
  const seen = new Set();
  let wraps = 0, last = -1;
  while (Date.now() - started < 9000 && (seen.size < frameCount || wraps < 2)) {
    const frame = await ev("__pipaPerf.frame");
    if (frame < last) wraps++;
    last = frame;
    if (!seen.has(frame)) {
      const sample = await ev(`(async () => {
        const original = new Image();
        original.src = __pipaPerf.image;
        await original.decode();
        if (__pipaPerf.frame !== ${frame}) return null;
        const cv = document.getElementById("cv");
        const raw = document.createElement("canvas");
        raw.width = raw.height = 256;
        raw.getContext("2d").drawImage(original, 0, 0);
        const a = raw.getContext("2d").getImageData(0,0,256,256).data;
        const b = cv.getContext("2d").getImageData(0,0,256,256).data;
        const edges = data => {
          let total = 0;
          for(let y=165;y<=185;y++) {
            let x=255;
            while(x && data[(y*256+x)*4+3] < 60) x--;
            total += x;
          }
          return total / 21;
        };
        let changedOutside = 0;
        for(let y=0;y<256;y++) for(let x=0;x<256;x++) {
          if (x>=139 && y>=131 && y<219) continue;
          const k = (y*256+x)*4;
          if (a[k+3] !== b[k+3]) changedOutside++;
        }
        return {frame:__pipaPerf.frame,state:__pipaPerf.state,original:edges(a),
          current:edges(b),changedOutside,png:cv.toDataURL().split(",")[1]};
      })()`);
      if (sample) {
        assert.equal(sample.state, "idle");
        assert.deepEqual(pet.getBounds(), bounds);
        fs.writeFileSync(path.join(out, "frame_"+String(frame).padStart(3,"0")+".png"), Buffer.from(sample.png, "base64"));
        delete sample.png;
        result.samples.push(sample);
        seen.add(frame);
      }
    }
    await delay(12);
  }
  result.samples.sort((a,b) => a.frame - b.frame);
  const span = k => Math.max(...result.samples.map(s => s[k])) - Math.min(...result.samples.map(s => s[k]));
  result.before = span("original");
  result.after = span("current");
  result.wraps = wraps;
  result.testedAt = new Date().toISOString();
  assert.equal(seen.size,frameCount);
  assert.ok(wraps >= 2);
  assert.ok(result.after > 1 && result.after < result.before * 0.5);
  assert.ok(result.samples.every(s => s.changedOutside === 0));
  result.passed = true;
  save();
  clearTimeout(timeout);
  app.quit();
}).catch(e => { result.error = e.stack; save(); app.exit(1); });
