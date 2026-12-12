// Real-time encoder. No device input, network calls or server-side rendering.
const Exporter=(()=>{
  const sound=new WeakMap();
  function connectAudio(video){
    if(sound.has(video)) return sound.get(video);
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw Error('Your browser does not support export with audio.');
    const context=new Audio(), output=context.createMediaStreamDestination();
    const input=context.createMediaElementSource(video),speaker=context.createGain();
    input.connect(speaker);speaker.connect(context.destination);
    input.connect(output);
    const wiring={context,output,speaker};sound.set(video,wiring);return wiring;
  }
  function resume(video){sound.get(video)?.context.resume().catch(()=>{});}

  async function save(video,model,signal,onProgress){
    if(!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream)
      throw Error('Video export needs a browser that supports MediaRecorder and Canvas.');
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false});
    const factor=Math.min(1,1920/Math.max(video.videoWidth,video.videoHeight),1080/Math.min(video.videoWidth,video.videoHeight));
    canvas.width=Math.max(2,2*Math.round(factor*video.videoWidth/2));
    canvas.height=Math.max(2,2*Math.round(factor*video.videoHeight/2));
    const muted=video.muted, oldTime=video.currentTime;
    const audio=connectAudio(video);
    let recorder,stream,frame,watch,finish,priming,dispose=()=>{};
    const chunks=[];
    function render(t){
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      Trace.draw(ctx,model,t,Motion.at(model.motion,t));
      onProgress(Math.min(1,t/video.duration));
    }
    const useVideoFrames=!!video.requestVideoFrameCallback;
    function tick(now,meta){
      if(signal.aborted)return;
      render(meta?.mediaTime??video.currentTime);
      frame=useVideoFrames?video.requestVideoFrameCallback(tick):requestAnimationFrame(tick);
    }
    try{
      audio.speaker.gain.value=0;
      await audio.context.resume();
      video.pause();video.muted=false;
      await Tracking.seek(video,0,signal);
      render(0);
      stream=canvas.captureStream(30);
      stream.addTrack(audio.output.stream.getAudioTracks()[0]);
      const formats=['video/mp4;codecs=avc1.42E028,mp4a.40.2','video/mp4','video/webm;codecs=vp8,opus','video/webm'];
      for(const mimeType of formats){
        if(!MediaRecorder.isTypeSupported(mimeType))continue;
        try{recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:8000000});break}catch{}
      }
      if(!recorder)throw Error('No compatible video format for export in this browser.');
      const ended=new Promise((resolve,reject)=>{
        let settled=false;
        const fail=()=>finish(Error('Export interrupted. Keep the app open and try again.'));
        const abort=()=>finish(signal.reason);
        const hidden=()=>{if(document.hidden)fail()};
        const complete=()=>{render(video.duration);finish()};
        let error;
        finish=reason=>{
          if(settled)return;
          settled=true;error=reason;
          if(recorder.state!=='inactive')recorder.stop();
          else reject(reason||Error('Recording did not start.'));
        };
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
        recorder.onstop=()=>error?reject(error):resolve();
        recorder.onerror=()=>fail();
        video.addEventListener('ended',complete);
        video.addEventListener('error',fail);
        document.addEventListener('visibilitychange',hidden);
        signal.addEventListener('abort',abort,{once:true});
        watch=setTimeout(fail,(video.duration*1.6+12)*1000);
        dispose=()=>{
          signal.removeEventListener('abort',abort);
          video.removeEventListener('ended',complete);
          video.removeEventListener('error',fail);
          document.removeEventListener('visibilitychange',hidden);
        };
      });
      signal.throwIfAborted?.();
      // Some high-frame-rate clips spend a while at time zero after "play".
      // Start recording as soon as the media clock advances, not during that wait.
      function startWhenPlaying(){
        if(signal.aborted)return;
        if(video.currentTime<=0||video.paused){
          priming=requestAnimationFrame(startWhenPlaying);return;
        }
        try{recorder.start();tick()}catch(error){finish(error)}
      }
      video.play().catch(()=>finish(Error('Playback failed during export. Please try again.')));
      priming=requestAnimationFrame(startWhenPlaying);
      await ended;
      const mp4=(chunks[0]?.type||recorder.mimeType).includes('mp4');
      if(!chunks.length)throw Error('The browser returned an empty video.');
      return new File(chunks,'Slagspor-'+Date.now()+(mp4?'.mp4':'.webm'),{type:mp4?'video/mp4':'video/webm'});
    } finally {
      dispose();clearTimeout(watch);
      if(priming!==undefined)cancelAnimationFrame(priming);
      if(frame!==undefined){
        if(useVideoFrames)video.cancelVideoFrameCallback(frame);else cancelAnimationFrame(frame);
      }
      video.pause();video.muted=muted;
      audio.speaker.gain.value=1;
      stream?.getVideoTracks().forEach(track=>track.stop());
      if(video.readyState)video.currentTime=oldTime;
    }
  }
  return {save,resume};
})();
