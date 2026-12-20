// Isolated corner-grab diagnostic and regression evidence.
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve(__dirname, '../app/.tmp/corner-smoke');
fs.mkdirSync(out, {recursive:true});
app.setPath('userData', path.join(out, 'profile'));
fs.mkdirSync(app.getPath('userData'), {recursive:true});
fs.writeFileSync(path.join(app.getPath('userData'),'pet-state.json'),JSON.stringify({onboarded:true,settings:{quiet:true,clickThrough:false}}));
require('../app/src/main');
const delay = ms => new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  try {
    while(!BrowserWindow.getAllWindows()[0]) await delay(50);
    const pet=BrowserWindow.getAllWindows()[0];
    const ev=code=>pet.webContents.executeJavaScript(code);
    while(!await ev('!!window.__pipaPerf?.drawn')) await delay(50);
    const work=screen.getPrimaryDisplay().workArea;
    const b=pet.getBounds();
    pet.setBounds({x:work.x+work.width-b.width,y:Math.round(work.y+work.height-b.height*230/256),width:b.width,height:b.height});
    pet.setTitle('噼啪边角诊断');
    await ev(`window.cornerEvents=[]; for(const name of ['mousedown','mousemove','mouseup','contextmenu']) document.addEventListener(name,e=>{if(window.cornerEvents.length<300)window.cornerEvents.push({type:name,x:e.clientX,y:e.clientY,sx:e.screenX,sy:e.screenY,buttons:e.buttons,at:performance.now(),state:window.__pipaPerf.state})});`);
    await delay(300);
    const before=pet.getBounds(), p={x:Math.round(b.width*.56),y:Math.round(b.height*.55)};
    fs.writeFileSync(path.join(out,'before.png'),(await pet.capturePage()).toPNG());
    if(process.argv.includes('--manual')) {
      await delay(55000);
      fs.writeFileSync(path.join(out,'manual-result.json'),JSON.stringify({testedAt:new Date().toISOString(),before,after:pet.getBounds(),
        events:await ev('window.cornerEvents'),transitions:await ev('window.__pipaPerf.transitions')},null,2));
      app.quit(); return;
    }
    const send=(type,x,y,more={})=>pet.webContents.sendInputEvent({type,x,y,globalX:before.x+x,globalY:before.y+y,...more});
    send('mouseDown',p.x,p.y,{button:'left',clickCount:1});
    await delay(35);
    send('mouseMove',p.x-40,p.y-40,{button:'left',modifiers:['leftButtonDown']});
    await delay(220);
    const fastState=await ev('window.__pipaPerf.state');
    // Movement is already complete when the 100ms delay expires.
    send('mouseUp',p.x-40,p.y-40,{button:'left',clickCount:1});
    await delay(4500);
    send('mouseDown',p.x,p.y,{button:'left',clickCount:1});
    await delay(150);
    send('mouseMove',p.x-40,p.y-40,{button:'left',modifiers:['leftButtonDown']});
    await delay(100);
    const heldState=await ev('window.__pipaPerf.state');
    send('mouseUp',p.x-40,p.y-40,{button:'left',clickCount:1});
    await delay(2000);
    const result={testedAt:new Date().toISOString(),before,after:pet.getBounds(),work,fastState,heldState,
      events:await ev('window.cornerEvents'),transitions:await ev('window.__pipaPerf.transitions'),
      scaleFactor:screen.getPrimaryDisplay().scaleFactor,dpr:await ev('devicePixelRatio')};
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));
    app.quit();
  }catch(e){fs.writeFileSync(path.join(out,'error.txt'),e.stack);app.exit(1);}
});
