// Visual fallback for clips without a conclusive sound at impact.
// Only keep coordinates and two small images. No upload or model download.
const Tracking=(()=>{
  const motion=typeof module==='undefined'?Motion:require('./motion.js');
  const trace=typeof module==='undefined'?Trace:require('./trace.js');
  function seek(video,time,signal){
    if(signal?.aborted) return Promise.reject(signal.reason);
    if(Math.abs(video.currentTime-time)<.0001 && !video.seeking && video.readyState>=2) return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const finish=err=>{
        clearTimeout(timer);
        video.removeEventListener('seeked',done);
        signal?.removeEventListener('abort',abort);
        err ? reject(err) : resolve();
      };
      const timer=setTimeout(()=>finish(new Error('The video took too long to load.')),3000);
      // Some decoders signal "seeked" one paint before drawImage switches
      // to the new frame. Give the compositor a chance to publish it first.
      const done=()=>requestAnimationFrame(()=>finish()),abort=()=>finish(signal.reason);
      video.addEventListener('seeked',done);
      signal?.addEventListener('abort',abort,{once:true});
      video.currentTime=time;
    });
  }

  // When available the decoder gives the exact presentation timestamp,
  // including edit lists. Fall back to the file timeline for paused seeks
  // where the browser omits the video frame callback.
  async function frameTime(video,target,signal,times){
    let t=VideoInfo.frameTime(times,target);
    const id=video.requestVideoFrameCallback?.((_,frame)=>{
      if(Math.abs(frame.mediaTime-target)<.08)t=frame.mediaTime;
    });
    try{await seek(video,target,signal)}
    finally{if(id!==undefined)video.cancelVideoFrameCallback(id)}
    return t;
  }

  // Connected components of near-white pixels with a contrasting surround.
  function spots(data,w,h,previous) {
    const mask=new Uint8Array(w*h),queue=new Int32Array(w*h);
    for(let i=0,j=0;i<mask.length;i++,j+=4){
      const r=data[j],g=data[j+1],b=data[j+2];
      if(r>165 && g>165 && b>160 && Math.max(r,g,b)-Math.min(r,g,b)<47) mask[i]=Math.min(r,g,b)>233?2:1;
    }
    const found=[],maxD=Math.max(w,h)*.049;
    for(let k=0;k<mask.length;k++){
      if(!mask[k])continue;
      let n=1,sx=0,sy=0,minX=w,minY=h,maxX=0,maxY=0;
      const level=mask[k];queue[0]=k; mask[k]=0;
      for(let j=0;j<n;j++){
        const s=queue[j],x=s%w,y=Math.floor(s/w);
        sx+=x;sy+=y;minX=Math.min(minX,x);maxX=Math.max(maxX,x);
        minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        for(const v of [s-1,s+1,s-w,s+w])if(mask[v]===level){mask[v]=0;queue[n++]=v}
      }
      const dx=maxX-minX+1,dy=maxY-minY+1,d=Math.max(dx,dy);
      if(n<3||d>maxD||dx>dy*2.7||dy>dx*2.7||n<dx*dy*.4)continue;
      const x=Math.round(sx/n),y=Math.round(sy/n),r=Math.ceil(d*.8)+2;
      if(x<r||x>=w-r||y<r||y>=h-r)continue;
      const lum=(img,i)=>(img[4*i]+img[4*i+1]+img[4*i+2])/3;
      const i=y*w+x,value=lum(data,i);
      const bg=(lum(data,i+r)+lum(data,i-r)+lum(data,i+w*r)+lum(data,i-w*r))/4;
      if(value-bg<20)continue;
      const change=previous?value-lum(previous,i):0;
      found.push({x:(sx/n+.5)/w,y:(sy/n+.5)/h,d,change});
    }
    return found.slice(0,250);
  }

  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function follow(frames,origin,index,aspect) {
    let path=[origin],miss=0,stationary=0,landed=false;
    for(let i=index;i<frames.length;i++){
      const prev=path.at(-1), before=path.length>1 ? path[Math.max(0,path.length-4)] : null;
      const {t,balls}=frames[i],dt=t-prev.t;
      const velocity=k=>before ? (prev[k]-before[k])/(prev.t-before.t) : 0;
      const pred={x:prev.x+dt*velocity('x'),y:prev.y+dt*velocity('y')};
      const speed=Math.hypot(velocity('x'),velocity('y'));
      let best,score=Infinity;
      for(const b of balls){
        if(!before && (b.change<16 || b.y>=origin.y-.006 || dist(b,origin)>.25 || Math.abs(b.x-origin.x)>(origin.y-b.y)*2+.02))continue;
        if(b.d>Math.max(6,prev.d*1.9) || b.d<prev.d*.24)continue;
        const error=dist(pred,b);
        if(before && error>.012+speed*dt*.78+.009*miss) continue;
        const cost=error+.007*Math.abs(Math.log(b.d/prev.d));
        if(cost<score){score=cost;best=b}
      }
      if(!best){if(++miss>5)break;continue}
      // Compression can leave a bright ghost at the previous location.
      // Bridge a short gap if the ball reappears along the same heading.
      if(before && speed>.09 && dist(best,prev)<.0017 &&
          frames.slice(i+1,i+7).some(f=>f.balls.some(b=> {
            const delay=f.t-prev.t;
            return dist(b,{x:prev.x+velocity('x')*delay,y:prev.y+velocity('y')*delay})<.02 &&
              dist(b,prev)>.007 && b.change>8;
          })))continue;
      miss=0;
      if(dist(best,prev)<.0017 && prev.y>Math.min(...path.map(p=>p.y))+.06)stationary++;
      else stationary=0;
      path.push({...best,t});
      if(stationary>=3){path.splice(-stationary);landed=true;break}
    }
    // Rank only the reliable part and never reintroduce a rejected tail
    // as an estimated landing after alignment.
    const count=trace.validPrefix(path,null,aspect);
    const rise=origin.y-Math.min(...path.slice(0,count).map(p=>p.y));
    if(count<5 || rise<.062) return null;
    let length=0;
    for(let i=1;i<count;i++)length+=dist(path[i],path[i-1]);
    if(length>rise*2.9+.08 || path[3].y>origin.y-.012)return null;
    let vertical=0;
    for(let j=1;j<count;j++)vertical+=Math.abs(path[j].y-path[j-1].y);
    if(length>vertical*1.65+.045)return null;
    return {start:path[0],observed:path.slice(1,count),truncated:count<path.length,
      landed:landed&&count===path.length,score:rise+count*.005};
  }

  // A ball must sit on the same spot for several frames and stay gone
  // after launch. Brief occlusion by a practice swing is not a departure.
  function leavesTee(frames,i,ball){
    const t=frames[i-1].t;
    const present=f=>f.balls.some(p=>dist(p,ball)<.008&&p.d>=ball.d*.55&&p.d<=ball.d*1.8);
    let seen=0,span=0;
    for(let j=i-1;j>=0&&t-frames[j].t<=.26;j--){
      if(present(frames[j])){seen++;span=t-frames[j].t}
    }
    if(seen<4||span<.12||!present(frames[i-2]))return false;
    let absent=0;
    for(let j=i;j<frames.length&&frames[j].t-t<=.32;j++){
      if(present(frames[j]))return false;
      absent=frames[j].t-t;
    }
    return absent>=.15;
  }

  function detect(frames,manual,aspect=1){
    let winner=null;
    if(manual){
      const near=frames[0].balls.filter(b=>dist(b,manual)<.045).sort((a,b)=>dist(a,manual)-dist(b,manual))[0];
      return follow(frames,{...manual,d:near?.d||7},1,aspect);
    }
    const stable=frames.map(f=>({t:f.t,balls:f.balls.map(b=>motion.restore(b,f.pose))}));
    for(let i=4;i<stable.length;i++){
      const before=stable[i-1],after=stable[i];
      for(const b of before.balls){
        const screen=motion.project(b,frames[i-1].pose);
        if(screen.y<.53||b.d<3||screen.x<.04||screen.x>.96)continue;
        if(after.balls.some(p=>dist(p,b)<.008)||!leavesTee(stable,i,b))continue;
        const result=follow(stable,{...b,t:before.t},i,aspect);
        if(!result||result.observed[0].t-before.t>.12)continue;
        const rising=result.observed.filter(p=>p.t-before.t<=.23&&p.y<b.y-.012);
        if(rising.length<3||b.y-rising.at(-1).y<.045)continue;
        // A chain of unrelated highlights can look like a flight. Require
        // several genuinely new positions against the aligned background.
        const fresh=rising.filter(p=>p.change>=12&&!stable.slice(Math.max(0,i-5),i)
          .some(f=>f.balls.some(q=>dist(p,q)<.006)));
        if(fresh.length<3)continue;
        if(!winner||result.score>winner.score)winner=result;
      }
    }
    if(winner){
      const poses=new Map(frames.map(f=>[f.t,f.pose]));
      winner.start=motion.project(winner.start,poses.get(winner.start.t));
      winner.observed=winner.observed.map(p=>motion.project(p,poses.get(p.t)));
    }
    return winner;
  }

  async function analyse(video,manual,signal,progress,times,camera,observe){
    const canvas=document.createElement('canvas'),scale=Math.min(1,768/Math.max(video.videoWidth,video.videoHeight));
    const w=canvas.width=Math.round(video.videoWidth*scale),h=canvas.height=Math.round(video.videoHeight*scale);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const from=manual?.t||0,until=Math.min(video.duration-.001,from+(manual?7:13));
    const frames=[],began=performance.now(),fps=manual||video.duration<=7?30:20;
    let previous=null;
    for(let j=0;from+j/fps<=until;j++){
      const t=await frameTime(video,from+j/fps,signal,times);
      if(signal.aborted)throw signal.reason;
      if(frames.length&&t<=frames.at(-1).t+.0001)continue;
      ctx.drawImage(video,0,0,w,h);
      const pose=(!manual||j%3===0)?camera?.sample(t,canvas):undefined;
      const data=ctx.getImageData(0,0,w,h).data;
      if(observe&&j%(fps/10)===0)observe(t,data,w,h,pose);
      frames.push({t,pose,balls:spots(data,w,h,previous)});
      previous=data;
      progress(Math.max((t-from)/(until-from),(performance.now()-began)/14000));
      if(performance.now()-began>14000)break;
    }
    return frames.length>4 ? detect(frames,manual,w/h) : null;
  }
  return {analyse,seek,frameTime,detect,spots};
})();
if(typeof module!=='undefined') module.exports=Tracking;



