// Real Electron input, disposable profile; physical mouse isolated from this test.
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const out = path.resolve(__dirname, '../app/.tmp/corner-smoke');
fs.mkdirSync(out, {recursive:true});
app.setPath('userData', path.join(out, 'regression-profile'));
fs.mkdirSync(app.getPath('userData'), {recursive:true});
fs.writeFileSync(path.join(app.getPath('userData'),'pet-state.json'),JSON.stringify({onboarded:true,settings:{quiet:true,clickThrough:false}}));
app.on('browser-window-created',(_e,win)=>{
  const ignore=win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents=()=>ignore(true);
  ignore(true);
});
require('../app/src/main');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,limit=6000){
  const end=Date.now()+limit;
  while(Date.now()<end){if(await fn())return;await delay(20);}
  throw Error('corner smoke timeout');
}
app.whenReady().then(async()=>{
  try {
    await until(()=>BrowserWindow.getAllWindows().length>0);
    const pet=BrowserWindow.getAllWindows()[0];
    const ev=code=>pet.webContents.executeJavaScript(code);
    await until(()=>ev('!!window.__pipaPerf?.drawn'));
    const work=screen.getPrimaryDisplay().workArea;
    const samples=[];
    for(const percent of [75,137,200]){
      await ev(`window.petAPI.setSize(${256*percent/100})`);
      await delay(100);
      for(const holdMs of [16,150]){
        const target=Math.round(256*percent/100/screen.getPrimaryDisplay().scaleFactor);
        const size={ width:target, height:target };
        const checkSize=b=>assert.ok(Math.abs(b.width-target)<=1 && Math.abs(b.height-target)<=1,
          `expected ${target} DIP ±1, got ${b.width}×${b.height}`);
        pet.setBounds({x:work.x+work.width-size.width,y:Math.round(work.y+work.height-size.height*230/256),width:size.width,height:size.height});
        pet.webContents.send('pet:home');
        await delay(200);
        const before=pet.getBounds();
        const p={x:Math.round(before.width*.56),y:Math.round(before.height*.55)};
        const send=(type,x,y,more={})=>pet.webContents.sendInputEvent({type,x,y,globalX:before.x+x,globalY:before.y+y,...more});
        send('mouseDown',p.x,p.y,{button:'left',clickCount:1});
        await delay(holdMs);
        send('mouseMove',p.x-40,p.y-40,{button:'left',modifiers:['leftButtonDown']});
        await delay(80);
        assert.equal(await ev('window.__pipaPerf.state'),'drag',`corner ${percent}% ${holdMs}ms must grab`);
        const held=pet.getBounds();
        assert.ok(held.x < before.x && held.y < before.y,'grab moves up and left away from corner');
        checkSize(before);
        checkSize(held);
        fs.writeFileSync(path.join(out,`grab-${percent}-${holdMs}.png`),(await pet.capturePage()).toPNG());
        await delay(180);
        send('mouseUp',p.x-40,p.y-40,{button:'left',clickCount:1});
        await until(()=>ev("window.__pipaPerf.state==='idle'"));
        const landed=pet.getBounds();
        checkSize(landed);
        const display=screen.getDisplayMatching(landed);
        samples.push({percent,holdMs,before,held,landed,scaleFactor:display.scaleFactor,
          devicePixelRatio:await ev('devicePixelRatio')});
      }
    }
    fs.writeFileSync(path.join(out,'regression-result.json'),JSON.stringify({passed:true,testedAt:new Date().toISOString(),work,samples,
      transitions:await ev('window.__pipaPerf.transitions')},null,2));
    app.quit();
  }catch(e){fs.writeFileSync(path.join(out,'regression-error.txt'),e.stack);app.exit(1);}
});
