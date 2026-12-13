(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const video=$('video'),stage=$('stage'),layer=$('layer'),ctx=layer.getContext('2d');
  const loupe=$('loupe'),zoom=loupe.getContext('2d'),curveHint=$('curveHint').textContent;
  const {clamp,anchors}=Trace;
  const modes=['home','preview','editor'];
  let mode='home',tab='curve',handle=0,model=null,snapshot=null,manualPoint=null;
  let job=null,source=null,output=null,drag=null,clockId=null,notice='';
  let clip=null,details={},cue=0,pausedFrame=null,pose=Motion.identity;
  let returnTime=0,retraceNotice='';
  const time=t=>{
    const digits=details.fps>100?3:2,scale=10**digits;
    const ticks=Math.round(scale*(t||0));
    return Math.floor(ticks/(60*scale))+':'+String(Math.floor(ticks/scale)%60).padStart(2,'0')+'.'+String(ticks%scale).padStart(digits,'0');
  };
  const seconds=t=>Number(t).toFixed(1)+' s';
  const pointNames=()=>['Start',model.rising?'Middle':'Apex',model.truncated?'End':'Landing'];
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
    'Choose a clip with one shot. Keep the club and ball visible around impact. Clear sound helps locate the swing. If the path becomes uncertain, the trace stops early.\n\n'+
    'If the trace is wrong, choose Edit → Path → Retrace. If no trace appears, open Edit. Pause at impact, use the arrows to find the frame and tap the ball. Hold and drag to see a close-up.\n\n'+
    'Use Style to change colour, width and opacity. Moving a point creates a smooth curve through the three handles. End marks the last reliable position if tracking stopped early.\n\n'+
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
    endDrag();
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
    if(model&&mode!=='manual'&&mode!=='analysing')Trace.draw(ctx,model,full?anchors(model)[2].t:frameTime,pose);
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
    if(drag){
      const point=manual?manualPoint:showHandles?points[handle]:null;
      if(point)drawLoupe(point);
      else endDrag();
    }
    $('scrub').value=at;
    $('scrub').style.setProperty('--progress',100*at/video.duration+'%');
    $('current').textContent=time(at);
    glyph('play',paused?'play':'pause',paused?'Play':'Pause');
    glyph('sound',video.muted?'muted':'audio',video.muted?'Unmute':'Mute');
    if(mode==='manual'){
      $('mark').disabled=!manualPoint||!paused||video.seeking||video.currentTime>video.duration-.15;
      $('manualHint').textContent=video.currentTime>video.duration-.15 ?
        'Choose an earlier time to leave room for the flight.' :
        manualPoint?'Drag to fine-tune the start at '+time(at)+'.':
        'Pause at impact, then tap the ball. Hold and drag to zoom in.';
    }
    if(showHandles){
      $('setTime').textContent='Set '+pointNames()[handle].toLowerCase()+' at '+time(at);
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
    if(!rvfc||!video.paused||!model||mode==='exporting'||mode==='analysing')return;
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
    endDrag();
    job?.abort();job=null;
    video.pause();stopClock();video.removeAttribute('src');video.load();
    if(source)URL.revokeObjectURL(source);
    if(output)URL.revokeObjectURL(output);
    source=output=null;
    clip=null;details={};cue=0;pausedFrame=null;
    model=snapshot=manualPoint=null;retraceNotice='';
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
    const example=!file;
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
      await analyse(null,example);
    }catch(e){
      if(task.signal.aborted)return;
      release();show('home');
      dialog('Cannot open this video','Choose a playable clip at least 0.25 seconds long. Try an MP4 file with H.264 video.');
    }
  }
  function noTrace(reason){
    model=manualPoint=null;
    notice=(reason==='swing'?'Swing not confirmed.':reason==='path'?'Unclear ball flight.':'No ball flight found.')+
      ' Open Edit to set the start point.';
    preview(false);
  }
  function cancelManual(){
    manualPoint=null;
    if(!model){preview(false);return}
    show('editor');setTime(returnTime);
  }
  function chooseStart(){
    video.pause();
    returnTime=video.currentTime;
    manualPoint=null;
    $('manualTitle').textContent=model?'Choose a new start':'Set the start point';
    $('mark').textContent=model?'Track again':'Draw trace';
    show('manual');
    if(model)setTime(anchors(model)[0].t);
  }
  $('retrace').onclick=chooseStart;
  $('manualCancel').onclick=cancelManual;
  async function analyse(origin,example=false){
    video.pause();
    const task=job=new AbortController();
    busy('analysing',origin?'Tracing your shot…':'Finding impact…',
      origin?'Following the ball from your start point.':'Checking the sound and motion in your clip.',
      origin&&!model?'Use suggested arc':'Cancel');
    const camera=Motion.create(video);
    let match;
    try{
      if(origin)camera.sample(origin.t);
      const onScan=f=>{
        progress(.04+.35*f);
        if(f>.08){
          $('busyTitle').textContent='Checking the shot…';
          $('busyHint').textContent=origin?'Following the ball.':'Checking the club swing and ball flight.';
        }
      };
      const impact=example?null:await Impact.scan(video,clip,task.signal,onScan,origin,details,camera);
      if(task.signal.aborted)return;
      if(impact)cue=Math.max(0,impact.at-.04);
      if(impact?.reason==='swing'){noTrace('swing');return}
      match=impact?.result;
      if(!match){
        $('busyTitle').textContent='Looking for ball flight…';
        $('busyHint').textContent='Checking movement against the background.';
        const windows=origin||example?null:Impact.visualWindows();
        const report=f=>progress(.39+(origin ? .30 : .21)*f);
        const candidate=await Tracking.analyse(video,origin,task.signal,report,details.times,camera,windows?.observe);
        if(task.signal.aborted)return;
        // The bundled animation shows only a ball. A user clip always
        // needs a visible swing unless the user has set the tee manually.
        if(candidate&&!origin&&!example){
          cue=candidate.start.t;
          const confirmed=await Impact.visualSwing(video,candidate.start,details.times,task.signal);
          if(task.signal.aborted)return;
          if(!confirmed){noTrace('swing');return}
        }
        match=candidate;
        if(match&&!origin)match.referenceTime=match.start.t;
        if(!match&&windows&&!task.signal.aborted){
          const retry=await Impact.scan(video,clip,task.signal,f=>progress(.60+.09*f),null,details,camera,windows.times());
          if(retry&&!task.signal.aborted){
            match=retry.result;
            if(match||!impact||retry.reason)cue=Math.max(0,retry.at-.04);
            if(retry.reason==='swing'){noTrace('swing');return}
          }
        }
      }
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
      const {start,observed,referenceTime}=match;
      const first=referenceTime==null?start:Motion.restore(start,Motion.at(motion,referenceTime));
      const points=observed.map(p=>Motion.restore(p,Motion.at(motion,p.t)));
      finishTrace(first,{...match,observed:points},motion,!!origin);
    }else finishTrace(origin,null,motion);
  }
  $('skip').onclick=()=>{
    job?.abort();
    if(mode==='analysing'&&model)cancelManual();
    else if(mode==='analysing'&&manualPoint)finishTrace(manualPoint);
    else if(mode==='loading'||mode==='analysing'){release();show('home')}
  };
  $('mark').onclick=()=>{
    if(!manualPoint||$('mark').disabled)return;
    // Keep the chosen time even if the user requests the suggested arc
    // while analysis is seeking through other frames.
    manualPoint.t=video.currentTime;
    analyse(manualPoint);
  };
  function finishTrace(origin,match,motion=[],userStart=true){
    const previous=model;
    const checked=match?Trace.checked(origin,video.duration,match.observed,match.landed,match.flight,
      video.videoWidth/video.videoHeight,match.truncated):null;
    if(!checked&&!userStart){cue=Math.max(0,origin.t-.04);noTrace('path');return}
    model=checked??Trace.create(origin,video.duration);
    model.motion=motion;
    const result=model.truncated?'Trace stopped at the last reliable point.':
      model.landed?'Tracked to landing.':
      checked?'Landing estimated. Adjust it in Edit.':
      'Suggested arc from your start point. Adjust the apex and landing in Edit.';
    manualPoint=null;video.playbackRate=1;$('speed').textContent='1×';
    if(previous){
      // Keep style choices, but use only the new flight and camera samples.
      for(const field of Object.keys(Trace.defaults))model[field]=previous[field];
      retraceNotice=result;
      $('curveHint').textContent=!checked?'Ball not found. Suggested arc only. Cancel to restore the original.':
        model.truncated?result:
        model.landed?'Tracked to landing. Press play to review.':'Ball tracked. Landing estimated. Press play to review.';
      show('editor');switchTab('curve');
      return;
    }
    notice=result;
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
  // Sample the original video. A copy of the overlay would hide the ball
  // behind the marker and lose detail on a phone-sized preview.
  function drawLoupe(point){
    if(video.readyState<2)return;
    const viewer=$('viewer').getBoundingClientRect(),r=stage.getBoundingClientRect();
    if(!r.width||!r.height)return;
    loupe.hidden=false;
    const width=loupe.getBoundingClientRect().width,size=loupe.width;
    const x=r.left-viewer.left+point.x*r.width,y=r.top-viewer.top+point.y*r.height;
    // Leave room for the thumb, with a little slack before switching back.
    const nearRight=x>viewer.width-width-46&&y<width+46;
    if(nearRight)loupe.classList.add('left');
    else if(x<viewer.width-width-62||y>width+62)loupe.classList.remove('left');

    // Keep the crosshair centred even when the crop extends past an edge.
    const spanX=width/(4*r.width),spanY=width/(4*r.height);
    const left=point.x-spanX/2,top=point.y-spanY/2;
    const sx=Math.max(0,left),sy=Math.max(0,top);
    const sw=Math.min(1,left+spanX)-sx,sh=Math.min(1,top+spanY)-sy;
    const w=video.videoWidth,h=video.videoHeight;
    zoom.clearRect(0,0,size,size);
    if(sw>0&&sh>0)zoom.drawImage(video,sx*w,sy*h,sw*w,sh*h,
      (sx-left)*size/spanX,(sy-top)*size/spanY,sw*size/spanX,sh*size/spanY);
    zoom.save();
    zoom.translate(size/2,size/2);
    zoom.beginPath();
    for(let i=0;i<4;i++){
      zoom.moveTo(13,0);zoom.lineTo(39,0);zoom.rotate(Math.PI/2);
    }
    zoom.lineCap='round';
    zoom.lineWidth=9;zoom.strokeStyle='#06271acc';zoom.stroke();
    zoom.lineWidth=4;zoom.strokeStyle='#cefc55';zoom.stroke();
    zoom.restore();
  }
  function endDrag(event){
    if(!drag||(event?.pointerId!=null&&event.pointerId!==drag.id))return;
    const id=drag.id;
    drag=null;loupe.hidden=true;loupe.classList.remove('left');
    if(stage.hasPointerCapture(id))stage.releasePointerCapture(id);
  }
  function adjust(changes){
    Trace.adjust(model,handle,changes);
    if(retraceNotice){retraceNotice='';$('curveHint').textContent=curveHint}
    paint();
  }
  function place(event){
    const r=stage.getBoundingClientRect();
    const xy={x:clamp((event.clientX-r.left+drag.dx)/r.width,0,1),
      y:clamp((event.clientY-r.top+drag.dy)/r.height,0,1)};
    if(mode==='manual'){manualPoint=xy;paint()}
    else adjust(Motion.restore(xy,pose));
  }
  stage.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0||drag)return;
    if(!stage.classList.contains('interactive')){if(mode!=='exporting')play();return}
    event.preventDefault();
    const r=stage.getBoundingClientRect(),x=event.clientX,y=event.clientY;
    const points=mode==='manual'?(manualPoint?[manualPoint]:[]):anchors(model).map(p=>Motion.project(p,pose));
    const hits=points.map(p=>Math.hypot(x-r.left-p.x*r.width,y-r.top-p.y*r.height));
    const nearest=Math.min(...hits),index=hits.indexOf(nearest);
    drag={id:event.pointerId,x,y,dx:0,dy:0,moved:nearest>22};
    stage.setPointerCapture(event.pointerId);
    if(drag.moved){place(event);return}
    if(mode==='editor'){
      handle=index;select('points','handle',handle);
    }
    // Grab anywhere within the touch target without snapping the point to
    // the finger or changing the video's current frame.
    drag.dx=r.left+points[index].x*r.width-x;
    drag.dy=r.top+points[index].y*r.height-y;
    paint();
  });
  stage.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    if(!drag.moved && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<2)return;
    drag.moved=true;place(event);
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(name,endDrag);
  window.addEventListener('blur',endDrag);
  document.addEventListener('visibilitychange',endDrag);

  // Editing is transactional. Cancelling restores all coordinates and settings.
  $('edit').onclick=()=>{
    video.pause();
    if(!model){chooseStart();return}
    retraceNotice='';$('curveHint').textContent=curveHint;
    snapshot=structuredClone(model);
    show('editor');switchTab('curve');
  };
  function cancelEdit(){model=snapshot;snapshot=null;preview(false)}
  $('cancel').onclick=cancelEdit;
  $('done').onclick=()=>{
    if(retraceNotice)notice=retraceNotice;
    else if(JSON.stringify(snapshot.points)!==JSON.stringify(model.points))notice='Trace adjusted.';
    snapshot=null;preview(true);
  };
  function pick(i){
    handle=i;select('points','handle',i);setTime(anchors(model)[i].t);
  }
  function switchTab(key){
    tab=key;video.pause();
    select('tabs','tab',key);
    for(const name of ['curve','style','after'])visible(name,name===key);
    if(tab==='curve'){
      const names=pointNames();
      Array.from($('points').children).forEach((el,i)=>el.textContent=names[i]);
      if(model.truncated)$('curveHint').textContent='Trace stopped early. Drag End to adjust it or use Retrace to start again.';
      pick(0);
    }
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
      dialog('Choose another time','Keep the three points in time order. Adjust the other times first.');return;
    }
    adjust({t});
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
