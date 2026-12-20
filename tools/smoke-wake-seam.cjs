const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const out = path.resolve(__dirname,'../app/.tmp/wake-seam-smoke');
fs.mkdirSync(out,{recursive:true});
app.setPath('userData',path.join(out,'profile'));
fs.mkdirSync(app.getPath('userData'),{recursive:true});
fs.writeFileSync(path.join(app.getPath('userData'),'pet-state.json'),JSON.stringify({onboarded:true}));
app.on('browser-window-created',(_event,win)=>{
  const ignore=win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents=()=>ignore(true); ignore(true);
});
require('../app/src/main');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,limit=12000){
  const end=Date.now()+limit;
  while(Date.now()<end){const value=await fn(); if(value)return value; await delay(6);}
  throw Error('Wake seam timed out');
}
app.whenReady().then(async()=>{
  try{
    await until(()=>BrowserWindow.getAllWindows().length);
    const pet=BrowserWindow.getAllWindows()[0];
    const evaluate=code=>pet.webContents.executeJavaScript(code);
    await until(()=>evaluate('!!window.__pipaPerf?.drawn'));
    const sample=()=>evaluate(`(()=>{
      const d=document.getElementById('cv').getContext('2d').getImageData(0,0,256,256).data;
      let l=256,t=256,r=-1,b=-1;
      for(let y=0;y<256;y++)for(let x=0;x<256;x++)if(d[(y*256+x)*4+3]>60){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);}
      return {state:__pipaPerf.state,frame:__pipaPerf.frame,image:__pipaPerf.image,bbox:[l,t,r+1,b+1]};
    })()`);
    const scenes=[];
    for(const percent of [75,137,200]){
      await evaluate(`window.petAPI.setSize(${256*percent/100})`);
      await delay(150);
      const before=pet.getBounds();
      pet.webContents.send('diag:state','sleep_exit');
      const last=await until(async()=>{const s=await sample();return s.state==='sleep_exit'&&s.frame===119?s:null;});
      fs.writeFileSync(path.join(out,`last-${percent}.png`),(await pet.capturePage()).toPNG());
      const idle=await until(async()=>{const s=await sample();return s.state==='idle'?s:null;});
      fs.writeFileSync(path.join(out,`idle-${percent}.png`),(await pet.capturePage()).toPNG());
      const after=pet.getBounds();
      assert.ok(Math.abs((last.bbox[3]-last.bbox[1])-(idle.bbox[3]-idle.bbox[1]))<=2);
      assert.ok(Math.abs(last.bbox[3]-idle.bbox[3])<=1);
      assert.deepEqual(after,before,'native window bounds must remain exactly unchanged');
      scenes.push({percent,last,idle,before,after,scaleFactor:screen.getDisplayMatching(after).scaleFactor});
    }
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({passed:true,testedAt:new Date().toISOString(),scenes},null,2));
    app.quit();
  }catch(error){fs.writeFileSync(path.join(out,'error.txt'),error.stack); app.exit(1);}
});
