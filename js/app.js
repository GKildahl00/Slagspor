(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const video=$('video'),stage=$('stage'),layer=$('layer'),ctx=layer.getContext('2d');
  const {clamp,anchors}=Trace;
  const modes=['home','preview','editor'];
  let mode='home',tab='curve',handle=0,model=null,snapshot=null,manualPoint=null;
  let job=null,source=null,output=null,drag=null,clockId=null,notice='';
  let clip=null,details={},cue=0,pausedFrame=null,pose=Motion.identity;
  const time=t=>{
    const digits=details.fps>100?3:2,scale=10**digits;
    const ticks=Math.round(scale*(t||0));
    return Math.floor(ticks/(60*scale))+':'+String(Math.floor(ticks/scale)%60).padStart(2,'0')+'.'+String(ticks%scale).padStart(digits,'0');
  };
  const seconds=t=>Number(t).toFixed(1)+' s';
  const visible=(id,yes)=>$(id).hidden=!yes;
  const select=(group,attribute,value)=>{
    for(const button of $(group).querySelectorAll('button')){
      button.setAttribute('aria-pressed',String(button.dataset[attribute]===String(value)));
    }
  };
  const glyph=(id,name,label)=>{
    $(id).querySelector('use').setAttribute('href','#'+name+'Icon');
    $(id).setAttribute('aria-label',label);
  };
  function dialog(title,detail,action,callback){
    $('dialogTitle').textContent=title;
    $('dialogText').textContent=detail;
    visible('details',false);
    visible('download',false);visible('action',!!action);
    $('action').textContent=action||'';
    $('action').onclick=callback||null;
    if(!$('dialog').open)$('dialog').showModal();
  }
  $('close').onclick=()=>$('dialog').close();
  $('info').onclick=()=>{
    video.pause();
    dialog('Video details','');
    $('details').replaceChildren();
    for(const [key,value] of VideoInfo.rows(clip,video,details)){
      const row=document.createElement('div'),label=document.createElement('dt'),data=document.createElement('dd');
      label.textContent=key;data.textContent=value;
      row.append(label,data);$('details').append(row);
    }
    visible('details',true);
  };
  $('help').onclick=()=>dialog('How to use Slagspor',
    'Choose a clip of one shot with the sound of impact. Slagspor tracks the ball automatically and compensates for small camera movements.\n\n'+
    'If no trace appears, open Edit. Pause at impact, use the arrows to find the frame, then tap the ball.\n\n'+
    'In Edit, use Style to change the colour, width and opacity. Moving a point replaces the tracked shape with a smooth arc through Start, Apex and Landing. The estimated landing is a visual guide.\n\n'+
    'Save video creates a new copy. Keep the app open during export. Your original stays unchanged.');

  function layout(){
    if(!video.videoWidth)return;
    const ratio=video.videoWidth/video.videoHeight;
    const main=getComputedStyle(document.querySelector('main'));
    const side=getComputedStyle($('workspace')).display==='grid';
    const top=$('workspace').getBoundingClientRect().top+window.scrollY;
    const height=window.innerHeight-top-parseFloat(main.paddingBottom)-2;
    const controls=mode==='exporting'?$('busy').offsetHeight+20:
      side?(mode==='editor'||mode==='manual'?$('controls').offsetHeight:0):$('panel').offsetHeight;
    stage.style.setProperty('--stage-width',Math.max(126,height-controls)*ratio+'px');
    stage.style.setProperty('--ratio',ratio);
  }
  window.addEventListener('resize',layout);
  if(window.ResizeObserver){
    const observer=new ResizeObserver(layout);
    observer.observe($('panel'));observer.observe($('busy'));
  }
  function show(next){
    mode=next;
    for(const id of modes)visible(id,id===mode||(id==='editor'&&mode==='manual'));
    visible('manual',mode==='manual');
    visible('editTools',mode==='editor');
    const workspace=['manual','preview','editor','exporting'].includes(mode);
    visible('workspace',workspace);
    visible('back',workspace&&mode!=='exporting');
    visible('info',workspace&&mode!=='exporting'&&!!clip);
    visible('help',mode!=='exporting');
    visible('panel',mode!=='exporting');
    $('workspace').classList.toggle('exporting',mode==='exporting');
    visible('busy',['analysing','loading','exporting'].includes(mode));
    $('busy').classList.toggle('exporting',mode==='exporting');
    if(workspace){layout();paint()}
    window.scrollTo(0,0);
  }
  function progress(f){
    $('progress').value=clamp(f,0,1);
    $('percent').textContent=Math.round($('progress').value*100)+'%';
  }
  function busy(type,title,hint,skipText){
    $('busyTitle').textContent=title;$('busyHint').textContent=hint;
    progress(0);
    if(type==='loading'){$('progress').removeAttribute('value');$('percent').textContent=''}
    $('skip').textContent=skipText;
    show(type);
  }
  function setTime(t){
    video.pause();
    video.currentTime=clamp(t,0,video.duration);
    paint();
  }
  function paint(at=video.currentTime){
    if(!video.videoWidth||!Number.isFinite(video.duration))return;
    const paused=video.paused,editing=mode==='editor'&&paused;
    const showHandles=editing&&tab==='curve';
    const manual=mode==='manual'&&paused;
    const full=editing&&tab!=='after';
    ctx.clearRect(0,0,layer.width,layer.height);
    // Keep the scrubber at the requested time but draw on the frame on screen.
    const frameTime=paused ? pausedFrame??VideoInfo.frameTime(details.times,at) : at;
    pose=Motion.at(model?.motion,frameTime);
    if(model)Trace.draw(ctx,model,full?anchors(model)[2].t:frameTime,pose);
    visible('handles',showHandles||manual&&!!manualPoint);
    stage.classList.toggle('interactive',manual||showHandles);
    const points=showHandles?anchors(model).map(p=>Motion.project(p,pose)):manual&&manualPoint?[manualPoint]:[];
    [...$('handles').children].forEach((el,i)=>{
      const p=points[i];el.hidden=!p;
      if(p){
        el.style.left=p.x*100+'%';el.style.top=p.y*100+'%';
        el.classList.toggle('on',i===handle||manual);
      }
    });
    $('scrub').value=at;
    $('scrub').style.setProperty('--progress',100*at/video.duration+'%');
    $('current').textContent=time(at);
    glyph('play',paused?'play':'pause',paused?'Play':'Pause');
    glyph('sound',video.muted?'muted':'audio',video.muted?'Unmute':'Mute');
    if(mode==='manual'){
      $('mark').disabled=!manualPoint||!paused||video.currentTime>video.duration-.15;
      $('manualHint').textContent=video.currentTime>video.duration-.15 ?
        'Choose an earlier time to leave room for the flight.' :
        manualPoint?'Drag the marker or draw the trace from '+time(at)+'.':
        'Pause where the club hits the ball, then tap the ball in the video.';
    }
    if(showHandles){
      $('setTime').textContent='Set '+['start','apex','landing'][handle]+' at '+time(at);
    }
  }
  const rvfc=typeof video.requestVideoFrameCallback==='function';
  function stopClock(){
    if(clockId!==null){
      if(rvfc)video.cancelVideoFrameCallback(clockId);else cancelAnimationFrame(clockId);
      clockId=null;
    }
  }
  function clock(_,frame){
    if(!video.paused){
      paint(frame?.mediaTime??video.currentTime);
      clockId=rvfc?video.requestVideoFrameCallback(clock):requestAnimationFrame(clock);
    }
  }
  video.addEventListener('play',()=>{pausedFrame=null;stopClock();clock()});
  video.addEventListener('seeking',()=>{
    pausedFrame=null;
    if(!rvfc||!video.paused||!model||mode==='exporting')return;
    stopClock();
    clockId=video.requestVideoFrameCallback((_,frame)=>{
      clockId=null;
      if(!video.paused)return;
      pausedFrame=frame.mediaTime;paint();
    });
  });
  video.addEventListener('pause',()=>{stopClock();paint()});
  video.addEventListener('seeked',()=>{if(video.paused&&mode!=='analysing')paint()});
  video.addEventListener('volumechange',()=>paint());
  function play(){
    if(!video.paused){video.pause();return}
    if(video.ended||video.currentTime>video.duration-.04||
       (mode==='editor'&&tab==='style'&&video.currentTime>=anchors(model)[2].t-.01))video.currentTime=0;
    Exporter.resume(video);
    video.play().catch(e=>{if(e.name!=='AbortError')dialog('Playback failed','Try a different MP4 video.')});
  }
  $('play').onclick=play;
  $('sound').onclick=()=>{Exporter.resume(video);video.muted=!video.muted};
  $('scrub').oninput=e=>setTime(+e.target.value);
  function step(direction){
    const times=details.times,t=video.currentTime;
    if(!times?.length){setTime(t+direction/(details.fps||30));return}
    const current=t>=video.duration-.0001?times.length:VideoInfo.frameIndex(times,t);
    const i=clamp(current+direction,0,times.length-1);
    // Seek a fraction into the sample, avoiding rounding to its predecessor.
    setTime(times[i]+Math.min(.0003,((times[i+1]??video.duration)-times[i])/4));
  }
  $('prev').onclick=()=>step(-1);
  $('next').onclick=()=>step(1);
  $('speed').onclick=()=>{
    video.playbackRate=video.playbackRate===1 ? .5 : video.playbackRate===.5 ? .25 : 1;
    $('speed').textContent=String(video.playbackRate)+'×';
  };
  function release(){
    job?.abort();job=null;
    video.pause();stopClock();video.removeAttribute('src');video.load();
    if(source)URL.revokeObjectURL(source);
    if(output)URL.revokeObjectURL(output);
    source=output=null;
    clip=null;details={};cue=0;pausedFrame=null;
    model=snapshot=manualPoint=drag=null;
    $('file').value='';
  }
  $('back').onclick=()=>{
    if(mode==='editor'){cancelEdit();return}
    if(mode==='manual'){cancelManual();return}
    video.pause();
    dialog('Choose a new video?','You will lose any unsaved changes.','Choose new video',()=>{
      $('dialog').close();release();show('home');
    });
  };
  $('choose').onclick=()=>$('file').click();
  $('file').onchange=e=>{if(e.target.files.length)openClip(e.target.files[0])};
  $('example').onclick=()=>openClip(null);
  function demo(){
    if(window.slagsporDemo)return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='./images/eksempel.js';script.onload=resolve;script.onerror=reject;document.head.append(script);
    });
  }
  async function openClip(file){
    release();
    const task=job=new AbortController();
    busy('loading','Opening video…','Preparing the clip on your device.','Cancel');
    try{
      if(!file)await demo();
      if(task.signal.aborted)return;
      if(!file){
        const encoded=atob(window.slagsporDemo.split(',')[1]);
        file=new File([Uint8Array.from(encoded,s=>s.charCodeAt(0))],'Slagspor example.mp4',{type:'video/mp4'});
      }
      clip=file;
      source=URL.createObjectURL(file);
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>done(false),20000);
        const done=ok=>{
          clearTimeout(timer);
          video.onloadedmetadata=video.onerror=null;
          ok?resolve():reject(new Error('Could not open video.'));
        };
        video.onloadedmetadata=()=>done(true);
        video.onerror=()=>done(false);
        task.signal.addEventListener('abort',()=>done(false),{once:true});
        video.muted=true;video.src=source;video.load();
      });
      if(task.signal.aborted)return;
      if(!Number.isFinite(video.duration)||video.duration<.25||!video.videoWidth)throw Error('Invalid video');
      const meta=await VideoInfo.read(file);
      if(task.signal.aborted)return;
      details=meta;
      $('scrub').max=video.duration;$('length').textContent=time(video.duration);
      $('speed').textContent='1×';video.playbackRate=1;
      const scale=Math.min(1,1500/Math.max(video.videoWidth,video.videoHeight));
      layer.width=Math.round(video.videoWidth*scale);layer.height=Math.round(video.videoHeight*scale);
      await analyse(null);
    }catch(e){
      if(task.signal.aborted)return;
      release();show('home');
      dialog('Cannot open this video','Choose a playable clip at least 0.25 seconds long. Try an MP4 file with H.264 video.');
    }
  }
  function noTrace(){
    model=manualPoint=null;
    notice='No ball flight found. Open Edit to set the start point.';
    preview(false);
  }
  function cancelManual(){
    manualPoint=null;
    preview(false);
  }
  $('manualCancel').onclick=cancelManual;
  async function analyse(origin){
    video.pause();
    const task=job=new AbortController();
    busy('analysing',origin?'Tracing your shot…':'Finding impact…',
      origin?'Following the ball from your start point.':'Checking the sound and motion in your clip.',
      origin?'Use suggested arc':'Cancel');
    const camera=Motion.create(video);
    if(origin)camera.sample(origin.t);
    let match;
    try{
      const onScan=f=>{
        progress(.04+.65*f);
        if(f>.08){
          $('busyTitle').textContent='Tracing your shot…';
          $('busyHint').textContent='Following the ball across the video.';
        }
      };
      const impact=await Impact.scan(video,clip,task.signal,onScan,origin,details,camera);
      if(task.signal.aborted)return;
      if(impact)cue=Math.max(0,impact.at-.04);
      match=impact ? impact.result : await Tracking.analyse(video,origin,task.signal,onScan,details.times,camera);
      // The audio-assisted start was located on the reference frame.
      if(match&&!impact)match.referenceTime=match.start.t;
    }catch{ /* A playable clip can still be edited if detection fails. */ }
    if(task.signal.aborted)return;
    if(!match&&!origin){noTrace();return}
    $('busyTitle').textContent='Aligning the trace…';
    $('busyHint').textContent='Checking for camera movement.';
    progress(.69);
    let motion=[];
    try{motion=await camera.complete(details.times,task.signal,f=>progress(.69+.31*f))}
    catch{ /* Keep the detected flight if camera tracking is unavailable. */ }
    if(task.signal.aborted)return;
    if(match){
      const {start,observed,landed,flight,referenceTime}=match;
      const first=referenceTime==null?start:Motion.restore(start,Motion.at(motion,referenceTime));
      const points=observed.map(p=>Motion.restore(p,Motion.at(motion,p.t)));
      finishTrace(first,points,landed,flight,motion);
    }else finishTrace(origin,[],false,null,motion);
  }
  $('skip').onclick=()=>{
    job?.abort();
    if(mode==='analysing'&&manualPoint)finishTrace(manualPoint,[],false);
    else if(mode==='loading'||mode==='analysing'){release();show('home')}
  };
  $('mark').onclick=()=>{
    if(!manualPoint||$('mark').disabled)return;
    manualPoint.t=video.currentTime;analyse(manualPoint);
  };
  function finishTrace(origin,observed,landed,flight,motion=[]){
    model=Trace.create(origin,video.duration,observed,landed,flight);
    model.motion=motion;
    notice=model.landed?'Tracked to landing.':
      observed.length?'Landing estimated. Adjust it in Edit.':
      'Suggested arc from your start point. Adjust the apex and landing in Edit.';
    manualPoint=null;video.playbackRate=1;$('speed').textContent='1×';
    preview(true);
  }
  function preview(replay){
    video.pause();
    visible('save',!!model);
    $('edit').classList.toggle('primary',!model);
    $('edit').classList.toggle('secondary',!!model);
    $('status').textContent=notice;
    show('preview');
    if(!model){setTime(cue);return}
    if(replay){
      setTime(Math.max(0,anchors(model)[0].t-1.25));
      const current=model;
      video.play().catch(e=>{if(e.name!=='AbortError'&&mode==='preview'&&model===current)setTime(anchors(model)[2].t)});
    }else setTime(anchors(model)[2].t);
  }
  function place(event){
    const r=stage.getBoundingClientRect();
    const xy={x:clamp((event.clientX-r.left)/r.width,0,1),y:clamp((event.clientY-r.top)/r.height,0,1)};
    if(mode==='manual')manualPoint={...xy,t:video.currentTime};
    else Trace.adjust(model,handle,Motion.restore(xy,pose));
    paint();
  }
  stage.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0)return;
    if(!stage.classList.contains('interactive')){if(mode!=='exporting')play();return}
    event.preventDefault();
    if(mode==='editor'){
      const r=stage.getBoundingClientRect();
      const hit=anchors(model).map(p=>Motion.project(p,pose)).map(p=>Math.hypot(event.clientX-r.left-p.x*r.width,event.clientY-r.top-p.y*r.height));
      const min=Math.min(...hit);
      if(min<=22){
        // Keep the frame still under the finger when the camera has moved.
        handle=hit.indexOf(min);select('points','handle',handle);paint();
        drag={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
        stage.setPointerCapture(event.pointerId);return;
      }
    }
    drag={id:event.pointerId,moved:true};stage.setPointerCapture(event.pointerId);place(event);
  });
  stage.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    if(!drag.moved && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<2)return;
    drag.moved=true;place(event);
  });
  stage.addEventListener('lostpointercapture',()=>drag=null);

  // Editing is transactional. Cancelling restores all coordinates and settings.
  $('edit').onclick=()=>{
    video.pause();
    if(!model){show('manual');return}
    snapshot=structuredClone(model);
    show('editor');switchTab('curve');
  };
  function cancelEdit(){model=snapshot;snapshot=null;preview(false)}
  $('cancel').onclick=cancelEdit;
  $('done').onclick=()=>{
    if(JSON.stringify(snapshot.points)!==JSON.stringify(model.points))notice='Trace adjusted.';
    snapshot=null;preview(true);
  };
  function pick(i){
    handle=i;select('points','handle',i);setTime(anchors(model)[i].t);
  }
  function switchTab(key){
    tab=key;video.pause();
    select('tabs','tab',key);
    for(const name of ['curve','style','after'])visible(name,name===key);
    if(tab==='curve')pick(0);
    else {settings();setTime(anchors(model)[2].t)}
  }
  function bind(group,key,fn){
    $(group).addEventListener('click',e=>{
      const button=e.target.closest('button');
      if(button)fn(button.dataset[key]);
    });
  }
  bind('tabs','tab',switchTab);
  bind('points','handle',v=>pick(+v));
  $('setTime').onclick=()=>{
    const p=anchors(model),t=video.currentTime;
    if((handle>0&&t-p[handle-1].t<.015)||(handle<2&&p[handle+1].t-t<.015)){
      dialog('Choose another time','Start must come before the apex and landing must follow it. Adjust the other times first.');return;
    }
    Trace.adjust(model,handle,{t});paint();
  };
  for(const [name,value] of Object.entries({'Red-orange':Trace.defaults.color,'Red':'#f51a35','Yellow':'#ffe330','Lime':'#bafd32','Blue':'#208bff','White':'#ffffff'})){
    const b=document.createElement('button');b.dataset.color=value;b.style.setProperty('--swatch',value);
    b.setAttribute('aria-label',name);$('colors').append(b);
  }
  function settings(){
    select('colors','color',model.color);select('widths','width',model.width===.58?'.58':model.width);
    $('opacity').value=Math.round(model.opacity*100);
    $('opacityValue').textContent=$('opacity').value+'%';
    select('fades','fade',model.fade?'yes':'no');
    visible('fadeOptions',!!model.fade);
    $('hold').value=model.hold;$('fade').value=model.fade||1;
    $('holdTime').textContent=seconds(model.hold);$('fadeTime').textContent=seconds(model.fade);
    const left=video.duration-anchors(model)[2].t;
    $('fadeHint').textContent=!model.fade?'The trace stays visible until the clip ends.':
      left<=model.hold?'The video ends before the fade starts.':
      left<model.hold+model.fade?'The video ends before the trace fully fades.':'Press play to preview the fade.';
    paint();
  }
  bind('colors','color',v=>{model.color=v;settings()});
  bind('widths','width',v=>{model.width=+v;settings()});
  bind('fades','fade',v=>{model.fade=v==='yes'?model.fade||1:0;setTime(anchors(model)[2].t);settings()});
  for(const field of ['hold','fade'])$(field).oninput=e=>{model[field]=+e.target.value;settings()};
  $('opacity').oninput=e=>{model.opacity=+e.target.value/100;settings()};
  $('resetStyle').onclick=()=>{
    const {width,color,opacity}=Trace.defaults;
    Object.assign(model,{width,color,opacity});settings();
  };

  $('save').onclick=async()=>{
    video.pause();video.playbackRate=1;$('speed').textContent='1×';
    const task=job=new AbortController();
    busy('exporting','Preparing video…','Keep the app open while the clip plays.','Cancel');
    try{
      const file=await Exporter.save(video,model,task.signal,progress);
      if(task.signal.aborted)return;
      if(output)URL.revokeObjectURL(output);
      output=URL.createObjectURL(file);
      const share=!!navigator.share && !!navigator.canShare?.({files:[file]});
      dialog('Your video is ready',share?'Tap Share and save. On iPhone, choose Save Video in the share sheet.':
        'Download your video as '+(file.type==='video/mp4'?'MP4':'WebM')+'. Your original is unchanged.',
        share?'Share and save':null,async()=>{
          try{await navigator.share({files:[file]})}
          catch(e){if(e.name!=='AbortError')$('dialogText').textContent='Sharing failed. Try downloading the file.'}
        });
      $('download').href=output;$('download').download=file.name;visible('download',true);
    }catch(e){
      if(!task.signal.aborted)dialog('Export failed',e.name==='Error'&&e.message?e.message:'Try a shorter clip or a different browser.');
    }finally{if(mode==='exporting')show('preview')}
  };
  if('serviceWorker' in navigator&&location.protocol!=='file:'){
    navigator.serviceWorker.register('./sw.js').catch(()=>{});
  }
})();
