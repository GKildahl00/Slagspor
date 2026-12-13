// Optional integration test. Requires Playwright and Google Chrome, not a server.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const app=pathToFileURL(path.resolve(__dirname,'../index.html')).href;
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const click=id=>page.locator('#'+id).click();
  const shown=id=>page.locator('#'+id).waitFor({state:'visible',timeout:22000});
  const ready=()=>page.waitForFunction(()=>{
    const v=document.querySelector('video');
    return v.paused&&!v.seeking&&v.readyState>=2;
  });
  const centre=async locator=>{
    const r=await locator.boundingBox();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  };
  try{
    await page.goto(app);
    await click('example');await shown('busy');
    assert.equal(await page.innerText('#skip'),'Cancel');
    assert.ok(await page.locator('#manual').isHidden());
    await shown('preview');
    assert.match(await page.innerText('#status'),/Tracked to landing/);
    await click('info');await shown('details');
    const details=await page.innerText('#details');
    for(const text of ['720 × 768 px','30 fps','6.40 s','192','H.264'])assert.ok(details.includes(text));
    await click('close');
    await click('edit');
    const markers=await page.locator('#handles i:visible').evaluateAll(nodes=>nodes.map(node=>{
      const style=getComputedStyle(node);
      return {size:node.getBoundingClientRect().width,fill:style.backgroundColor};
    }));
    assert.equal(markers.length,3);
    for(const marker of markers){
      assert.equal(marker.size,14);
      assert.match(marker.fill,/^rgba\(.+, 0\.28\)$/);
    }
    assert.match(await page.innerText('#current'),/0:00\.9/);
    await click('next');
    assert.equal(await page.innerText('#current'),'0:00.93');
    await click('prev');
    assert.equal(await page.innerText('#current'),'0:00.90');
    await page.locator('[data-handle="2"]').click();
    assert.match(await page.innerText('#current'),/0:05\.1/);
    await ready();
    const landingTime=await page.innerText('#current');
    await click('retrace');await shown('manual');await ready();
    assert.ok(await page.locator('#mark').isDisabled());
    await click('manualCancel');await ready();
    assert.equal(await page.innerText('#current'),landingTime);

    // Grabbing slightly off centre must not snap the marker to the finger.
    const first=page.locator('#handles i').first(),stage=page.locator('#stage');
    const start=await centre(first),box=await stage.boundingBox();
    const nx=(start.x-box.x)/box.width,ny=(start.y-box.y)/box.height;
    await page.mouse.move(start.x+8,start.y);await page.mouse.down();
    await shown('loupe');
    await page.mouse.move(start.x+17,start.y-10);
    const moved=await centre(first);
    assert.ok(Math.abs(moved.x-start.x-9)<1&&Math.abs(moved.y-start.y+10)<1);
    assert.equal(await page.innerText('#current'),landingTime);
    await page.mouse.move(box.x+box.width-5,box.y+5);
    assert.ok(await page.locator('#loupe.left').isVisible());
    await page.mouse.up();
    assert.ok(await page.locator('#loupe').isHidden());
    await click('cancel');await click('edit');await ready();
    // Introduce a wrong start. Retracing must run detection again, without
    // drawing the old path over the frame used to choose the new start.
    await page.locator('[data-tab=style]').click();await page.locator('#opacity').fill('42');
    await page.locator('[data-tab=curve]').click();await ready();
    await stage.tap({position:{x:50,y:45}});
    await click('retrace');await shown('manual');await ready();
    assert.ok(await page.evaluate(()=>{
      const layer=document.querySelector('#layer');
      return !layer.getContext('2d').getImageData(0,0,layer.width,layer.height).data.some(Boolean);
    }));
    const pick=await stage.boundingBox();
    await page.mouse.move(pick.x+nx*pick.width,pick.y+ny*pick.height);
    await page.mouse.down();await shown('loupe');
    assert.equal((await stage.boundingBox()).height,pick.height);
    await page.mouse.up();await click('mark');await shown('busy');
    assert.equal(await page.innerText('#skip'),'Cancel');
    await shown('editTools');await ready();
    assert.match(await page.innerText('#curveHint'),/Tracked to landing/);
    const tracked=await centre(first),after=await stage.boundingBox();
    assert.ok(Math.abs(tracked.x-after.x-nx*after.width)<1);
    assert.ok(Math.abs(tracked.y-after.y-ny*after.height)<1);
    await page.locator('[data-tab=style]').click();
    assert.equal(await page.innerText('#opacityValue'),'42%');
    await click('cancel');await click('edit');
    console.log('Precision drag, retracking, style retention and cancel passed.');
    await page.locator('[data-tab=style]').click();
    assert.equal(await page.locator('#opacity').inputValue(),'70');
    for(const [width,height] of [[320,568],[844,390],[568,320],[390,844]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(()=>{
        const doc=document.documentElement;
        const done=document.querySelector('#done').getBoundingClientRect();
        return doc.scrollWidth<=innerWidth&&doc.scrollHeight<=innerHeight+1&&done.bottom<=innerHeight;
      },null,{timeout:2500});
    }
    await page.locator('#opacity').fill('42');
    assert.equal(await page.innerText('#opacityValue'),'42%');
    await click('resetStyle');
    assert.equal(await page.innerText('#opacityValue'),'70%');
    await page.locator('#opacity').fill('0');
    await click('cancel');await click('edit');
    await page.locator('[data-tab=style]').click();
    assert.equal(await page.innerText('#opacityValue'),'70%');
    await page.locator('[data-width="1.6"]').click();await page.locator('[aria-label="Blue"]').click();
    await page.locator('[data-tab=after]').click();await page.locator('[data-fade=yes]').click();
    await page.locator('#hold').fill('0.1');
    await click('done');await click('viewZoom');
    const zoomed=await stage.boundingBox();
    await click('save');await shown('busy');
    assert.equal(await stage.evaluate(el=>getComputedStyle(el).transform),'none');
    await shown('download');
    assert.equal((await stage.boundingBox()).width,zoomed.width);
    const blue=await page.evaluate(async()=>{
      const v=document.createElement('video');v.muted=true;
      const canvas=document.createElement('canvas'),c=canvas.getContext('2d',{willReadFrequently:true});
      await new Promise((ok,no)=>{v.onloadeddata=ok;v.onerror=no;v.src=document.getElementById('download').href;v.load()});
      canvas.width=v.videoWidth;canvas.height=v.videoHeight;
      const values=[];
      for(const t of [.4,1.3,3,5.15,6.35]){
        await Tracking.seek(v,t);
        await new Promise(done=>requestAnimationFrame(done));
        c.drawImage(v,0,0);
        let n=0,data=c.getImageData(0,0,canvas.width,canvas.height).data;
        // A translucent blue line is darker over grass than over the sky.
        // Check the colour difference so both backgrounds count.
        for(let i=0;i<data.length;i+=4){
          const r=data[i],g=data[i+1],b=data[i+2];
          if(b-r>95&&b-g>30)n++;
        }
        values.push(n);
      }
      return values;
    });
    console.log('Blue pixels before, just after impact, mid-flight, landing and after fade',blue);
    assert.ok(blue[0]<50&&blue[1]>300&&blue[1]<blue[2]&&blue[2]<blue[3]&&blue[4]<100);
    await click('close');await click('back');await click('action');

    // The animation has a clear ball flight but no club. Importing it as
    // a file must trigger the same swing check as any other silent clip.
    const example=await page.evaluate(()=>window.slagsporDemo.split(',')[1]);
    await page.setInputFiles('#file',{name:'Slagspor example.mp4',mimeType:'video/mp4',
      buffer:Buffer.from(example,'base64')});
    await shown('preview');
    assert.match(await page.innerText('#status'),/Swing not confirmed.*set the start point/);
    assert.ok(await page.locator('#save').isHidden());
    await click('edit');await shown('manual');await ready();
    assert.ok(await page.locator('#mark').isDisabled());
    await click('manualCancel');await click('back');await click('action');
    console.log('Missing swing prompts for a start point even with a visible flight.');

    // Generate a short, portrait MP4 with a test tone, no ball and no camera.
    const file=await page.evaluate(async()=>{
      const c=document.createElement('canvas');c.width=360;c.height=640;
      const x=c.getContext('2d'),audio=new AudioContext(),osc=audio.createOscillator();
      const sound=audio.createMediaStreamDestination(),stream=c.captureStream(30);
      osc.frequency.value=440;osc.connect(sound);osc.start();await audio.resume();
      stream.addTrack(sound.stream.getAudioTracks()[0]);
      const rec=new MediaRecorder(stream,{mimeType:'video/mp4;codecs=avc1.42E028,mp4a.40.2'});
      const parts=[],complete=new Promise(ok=>rec.onstop=ok);
      rec.ondataavailable=e=>parts.push(e.data);
      rec.start();
      for(let i=0;i<80;i++){
        x.fillStyle='rgb(20, '+(90+i)+', 30)';x.fillRect(0,0,360,640);
        await new Promise(r=>setTimeout(r,33));
      }
      rec.stop();await complete;await audio.close();
      const buffer=new Uint8Array(await new Blob(parts).arrayBuffer());
      let data='';for(let i=0;i<buffer.length;i+=8000)data+=String.fromCharCode(...buffer.subarray(i,i+8000));
      return btoa(data);
    });
    await page.setInputFiles('#file',{name:'lyd.mp4',mimeType:'video/mp4',buffer:Buffer.from(file,'base64')});
    await shown('preview');
    assert.ok(await page.locator('#manual').isHidden());
    assert.ok(await page.locator('#save').isHidden());
    await click('edit');await shown('manual');
    await click('manualCancel');await shown('preview');
    await click('edit');await shown('manual');
    await click('next');await ready();
    const manualTime=await page.innerText('#current');
    await page.locator('#stage').tap({position:{x:80,y:265}});
    await click('mark');await shown('busy');
    assert.equal(await page.innerText('#skip'),'Use suggested arc');
    await click('skip');await shown('preview');
    assert.match(await page.innerText('#status'),/Suggested arc/);
    await click('edit');await ready();
    assert.equal(await page.innerText('#current'),manualTime);
    await click('retrace');await ready();
    await page.locator('#stage').tap({position:{x:90,y:270}});
    await click('mark');await shown('busy');await click('skip');
    await shown('editTools');await ready();
    assert.equal(await page.innerText('#current'),manualTime);
    await click('retrace');await ready();
    await page.locator('#stage').tap({position:{x:90,y:270}});
    await click('mark');await shown('editTools');
    assert.match(await page.innerText('#curveHint'),/Ball not found/);
    await page.locator('[data-handle="1"]').click();
    await page.locator('#stage').tap({position:{x:140,y:65}});
    await click('cancel');await click('save');await shown('download');
    const peak=await page.evaluate(async()=>{
      const file=await fetch(document.getElementById('download').href).then(r=>r.arrayBuffer());
      const context=new AudioContext(),decoded=await context.decodeAudioData(file);
      const audio=decoded.getChannelData(0);let peak=0;
      for(let i=0;i<audio.length;i++)peak=Math.max(peak,Math.abs(audio[i]));
      await context.close();return peak;
    });
    assert.ok(peak>.15,'Audio was silent');
    console.log('Manual fallback and exported audio passed. Peak',peak);
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})();
