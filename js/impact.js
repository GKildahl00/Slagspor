// Find possible strikes, then verify each against the video.
// Audio alone is never taken as evidence of a particular ball location.
const Impact=(()=>{
  const {clamp}=typeof module==='undefined'?Trace:require('./trace.js');
  const check=signal=>{if(signal.aborted)throw signal.reason};
  const motion=typeof module==='undefined'?Motion:require('./motion.js');
  // Rank short onsets above continuous noise. A louder tap or practice
  // swing must not rule out a quieter real strike elsewhere in the clip.
  function strikeTimes(scores,duration){
    const peaks=[];
    for(let i=25;i<scores.length&&i/100<duration-.28;i++){
      const e=scores[i];
      if(e<.001||e<scores[i-1]||e<=scores[i+1])continue;
      let noise=0;
      for(let j=i-22;j<i-2;j++)noise+=scores[j];
      const ratio=e/(noise/20+.0001);
      if(ratio<4)continue;
      // Check decay separately, keeping the real background level for
      // subsequent peaks (including the end of a sustained tone).
      let later=0;
      for(let j=5;j<10;j++)later+=scores[i+j]||0;
      if(later>2*e)continue;
      peaks.push({t:i/100,score:e*Math.min(4,Math.log2(ratio)/2)});
    }
    const times=[];
    for(const peak of peaks.sort((a,b)=>b.score-a.score)){
      if(times.every(t=>Math.abs(t-peak.t)>.35))times.push(peak.t);
      if(times.length===4)break;
    }
    return times;
  }
  // Two band-pass filters at a fixed 24 kHz. A sharp impact typically
  // excites both bands at once. Wind, a low thump or a sustained tone
  // should not outrank a short, quieter strike. Analyse 10 ms at a time.
  function impactScores(samples){
    function band(centre,width){
      const angle=2*Math.PI*centre/24000;
      const alpha=Math.sin(angle)*width/(2*centre);
      const gain=alpha/(1+alpha),a=2*Math.cos(angle)/(1+alpha),b=(1-alpha)/(1+alpha);
      let prev=0,older=0;
      return diff=>{
        const out=gain*diff+a*prev-b*older;
        older=prev;prev=out;
        return out;
      };
    }
    const mid=band(2300,2100),high=band(6000,3400),scores=[];
    for(let j=0;j+240<=samples.length;j+=240){
      let m=0,h=0,total=0;
      for(let i=j;i<j+240;i++){
        const v=samples[i],diff=v-(i<2?0:samples[i-2]);
        m+=mid(diff)**2;h+=high(diff)**2;total+=v*v;
      }
      const energy=Math.min(total,Math.sqrt(m*h));
      scores.push(energy*Math.min(1,5*energy/(total+1e-8)));
    }
    return scores;
  }
  async function strikes(file,duration,signal){
    if(!file||file.size>96e6||duration>60||!window.OfflineAudioContext)return [];
    try{
      const sampleRate=24000,ctx=new OfflineAudioContext(1,1,sampleRate);
      const data=await file.arrayBuffer();check(signal);
      const audio=await ctx.decodeAudioData(data);
      check(signal);
      if(Math.abs(audio.duration-duration)>.5)return [];
      return strikeTimes(impactScores(audio.getChannelData(0)),duration);
    }catch{check(signal);return []}
  }

  function reader(video,signal,times,camera){
    const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
    const c=document.createElement('canvas'),w=c.width=Math.round(video.videoWidth*scale),h=c.height=Math.round(video.videoHeight*scale);
    const ctx=c.getContext('2d',{willReadFrequently:true});
    async function frame(time,area,measure=true){
      const target=clamp(time,0,video.duration-.001);
      const t=await Tracking.frameTime(video,target,signal,times);
      check(signal);
      ctx.drawImage(video,0,0,w,h);
      const pose=camera?.sample(t,c,measure)??motion.identity;
      const {x,y,width,height}=area||{x:0,y:0,width:w,height:h};
      const img=ctx.getImageData(x,y,width,height).data,g=new Uint8Array(width*height);
      // Blue and green channels highlight even a shaded ball against grass.
      for(let i=0,k=0;i<g.length;i++,k+=4)g[i]=(img[k]+img[k+1]*2+img[k+2]*3)/6;
      return {t,g,pose};
    }
    return {w,h,frame};
  }

  // Compare the same patch of turf in each frame, even when the phone
  // has moved. Exclude patches cut off by a border.
  function indexAt(x,y,w,h,pose,margin){
    const u=Math.round(pose.a*x+pose.c*y*w/h+pose.e*w);
    const v=Math.round(pose.b*x*h/w+pose.d*y+pose.f*h);
    return u<margin||v<margin||u>=w-margin||v>=h-margin?-1:v*w+u;
  }
  function origins(a,b,after,w,h,pre=motion.identity,post=motion.identity){
    const max=Math.max(w,h),r=Math.max(2,Math.round(max*.003)),ring=r*3;
    const proposals=[];
    function mean(img,i){return (img[i]*2+img[i-r]+img[i+r]+img[i-w*r]+img[i+w*r])/6}
    function contrast(img,i){
      let sum=0;
      for(const d of [ring,-ring,w*ring,-w*ring,w*r*2+2*r,w*r*2-2*r,-w*r*2+2*r,-w*r*2-2*r])
        sum+=Math.max(-20,Math.min(135,mean(img,i)-img[i+d]));
      return sum/8;
    }
    const margin=6*r;
    for(let y=Math.max(margin,Math.ceil(.52*h));y<Math.min(.93*h,h-margin);y+=2)
    for(let x=Math.max(margin,Math.ceil(.10*w));x<Math.min(.90*w,w-margin);x+=2){
      const i=y*w+x;
      if(b[i]<62||b[i]-b[i-ring]<8||b[i]-b[i+ring]<8)continue;
      const ia=indexAt(x,y,w,h,pre,margin),ic=indexAt(x,y,w,h,post,margin);
      if(ia<0||ic<0||b[i]-after[ic]<20)continue;
      const cb=contrast(b,i);
      if(cb<22)continue;
      let ca=0;
      for(let dx=-r;dx<=r;dx+=r)for(let dy=-r;dy<=r;dy+=r)ca=Math.max(ca,contrast(a,ia+dy*w+dx));
      const fade=mean(b,i)-mean(after,ic);
      if(ca<20||fade<15)continue;
      // Motion must be local. A golfer crossing a bright background changes
      // most of this outer ring, unlike a ball leaving the ground.
      const gap=r*5;
      let background=0,lo=255,hi=0;
      for(const d of [gap,-gap,w*gap,-w*gap,w*gap+gap,w*gap-gap,-w*gap+gap,-w*gap-gap]){
        background+=Math.abs(mean(b,i+d)-mean(after,ic+d))*.125;
        const val=mean(b,i+d);lo=Math.min(lo,val);hi=Math.max(hi,val);
      }
      const score=Math.min(cb,ca)*.7+Math.min(115,fade)*.45-.18*Math.abs(cb-ca)-Math.abs(.52-x/w)*25-background*1.35-.42*(hi-lo);
      if(score>26){
        const c=centre(b,w,i,r*2,1,cb);
        proposals.push({x:c.x/w,y:c.y/h,score});
      }
    }
    const best=[];
    for(const p of proposals.sort((a,b)=>b.score-a.score)){
      if(best.every(q=>Math.hypot((q.x-p.x)*w,(q.y-p.y)*h)>ring*1.6))best.push(p);
      if(best.length===6)break;
    }
    return best;
  }

  // The club may briefly cover a stationary ball. Check again after it
  // has passed. Allow a small registration error around the original spot.
  function departed(origin,b,later,w,h,pose=motion.identity){
    const r=Math.max(2,Math.round(Math.max(w,h)*.003));
    const x=Math.floor(origin.x*w),y=Math.floor(origin.y*h),i=y*w+x;
    const k=indexAt(x,y,w,h,pose,3*r);
    if(k<0)return false;
    const mean=(g,j)=>(2*g[j]+g[j-r]+g[j+r]+g[j-r*w]+g[j+r*w])/6;
    const before=mean(b,i);
    let remaining=0;
    for(let dx=-r;dx<=r;dx+=r)for(let dy=-r;dy<=r;dy+=r){
      remaining=Math.max(remaining,mean(later,k+dy*w+dx));
    }
    return before-remaining>=12;
  }

  // Look for a moving shaft, on either side of the ball. A shaft is
  // narrow, with contrast on BOTH sides over many rows. Compare each
  // row to the same part of the background before the downswing.
  function shaft(current,reference,origin,w,h){
    const inverse=motion.between(current.pose,reference.pose);
    const tee=motion.project(origin,current.pose),size=Math.max(w,h);
    const gap=Math.max(3,Math.round(size*.005)),step=Math.max(1,Math.round(size*.003));
    const cx=Math.round(tee.x*w),cy=Math.round(tee.y*h);
    const rows=[],left=Math.max(gap,cx-Math.ceil(size*.22)),right=Math.min(w-gap,cx+Math.ceil(size*.22));
    if(right<=left)return null;
    for(let d=Math.round(size*.023);d<size*.157;d+=step){
      const y=cy-d;
      if(y<gap||y>=h-gap)continue;
      const mask=new Uint8Array(right-left),g=current.g,b=reference.g;
      for(let x=left;x<right;x++){
        const i=y*w+x,value=g[i],dl=value-g[i-gap],dr=value-g[i+gap];
        if(dl*dr<=0||Math.min(Math.abs(dl),Math.abs(dr))<12)continue;
        const j=indexAt(x,y,w,h,inverse,gap);
        if(j<0)continue;
        const sign=Math.sign(dl);
        if(sign*(value-b[j])<12)continue;
        const prior=b[j]-(b[j-gap]+b[j+gap])/2;
        if(sign*((dl+dr)/2-prior)<12)continue;
        mask[x-left]=sign>0?1:2;
      }
      rows.push({d,mask});
    }
    // Vote for straight segments that point towards the hitting area.
    // The projected end can be short of the ball between video frames.
    const radius=Math.max(1,Math.round(size*.0016));
    let best=null;
    for(let angle=-32;angle<=32;angle++){
      const slope=angle*.04;
      for(let offset=-.09;offset<=.09;offset+=.002){
        let hits=0,light=0,dark=0,first,last;
        for(const {d,mask} of rows){
          const x=Math.round(cx-left+offset*size+slope*d);
          let found=0;
          for(let j=x-radius;j<=x+radius;j++)found|=mask[j];
          if(!found)continue;
          first??=d;last=d;hits++;
          if(found&1)light++;
          if(found&2)dark++;
        }
        if(hits>=16&&hits>(best?.hits??0)&&last-first>=.065*size&&Math.max(light,dark)>=hits*.65)
          best={offset,slope,hits};
      }
    }
    return best;
  }

  function swingPair(a,b){
    // The club passes close to the tee, then changes its projected
    // position or angle. Reject a static pole or two unrelated edges.
    if(a.slope*b.slope<0||Math.abs(a.offset)>.052||Math.max(a.hits,b.hits)<25)return false;
    const delta=d=>Math.abs(a.offset-b.offset+(a.slope-b.slope)*d);
    return Math.max(delta(.025),delta(.12))>.010&&delta(.10)<.12;
  }

  async function swing(source,at,origin,reference){
    const {w,h,frame}=source;
    const before=[];
    let last=-Infinity;
    for(const dt of [-.032,-.010,-.002,.010,.023,.046,.065]){
      const current=await frame(at+dt,null,false);
      if(current.t<=last+.0001)continue;
      last=current.t;
      const line=shaft(current,reference,origin,w,h);
      if(!line)continue;
      if(current.t<at)before.push(line);
      else if(before.some(a=>swingPair(a,line)))return true;
    }
    return false;
  }

  // The low-resolution tracker returns a tee in the last frame before
  // launch. Check the original frames without changing its camera track.
  async function visualSwing(video,start,times,signal){
    const source=reader(video,signal,times,motion.create(video));
    await source.frame(start.t);
    const reference=await source.frame(start.t-.13,null,false);
    // The last still frame is evidence of the downswing, not the follow-through.
    return swing(source,start.t+.008,start,reference);
  }

  // A peak pixel is often on the edge of a blurred ball. Locate its centre
  // using the contrast of the surrounding pixels, with pixel-centre coordinates.
  function centre(img,w,i,r,sign,contrast){
    let sx=0,sy=0,total=0;
    for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++){
      if(x*x+y*y>r*r)continue;
      const weight=Math.max(0,contrast*.78+sign*(img[i+y*w+x]-img[i]));
      sx+=weight*x;sy+=weight*y;total+=weight;
    }
    return {x:i%w+.5+sx/total,y:Math.floor(i/w)+.5+sy/total};
  }

  // Compare both light and dark dots. A ball in silhouette against the sky
  // often changes polarity a few frames after leaving the ground.
  function moving(img,old,w,h,origin,pose){
    const inverse=motion.between(pose,motion.identity);
    const points=[],small=Math.max(2,Math.round(Math.max(w,h)*.0035));
    const minY=Math.max(2*small,Math.floor((origin.y-.76)*h));
    for(let y=minY;y<(origin.y-.02)*h;y++){
      const dy=origin.y-y/h,dx=.018+dy*.68;
      const r=dy<.20?2*small:small;
      const xmin=Math.max(r*2,Math.floor((origin.x-dx)*w)),xmax=Math.min(w-2*r,(origin.x+dx)*w);
      for(let x=xmin;x<xmax;x++){
        const i=y*w+x,j=indexAt(x,y,w,h,inverse,0);
        if(j<0)continue;
        const value=img[i],diff=value-old[j],sign=Math.sign(diff);
        if(Math.abs(diff)<23 || sign*(value-img[i-1])<0 || sign*(value-img[i+1])<0)continue;
        let min=255,max=0,sum=0;
        for(const d of [r,-r,r*w,-r*w,r*w+r,r*w-r,-r*w+r,-r*w-r]){
          const v=sign*(value-img[i+d]);
          min=Math.min(min,v);max=Math.max(max,v);sum+=v;
        }
        if(min<11||sum<212)continue;
        const q=Math.min(155,Math.abs(diff),sum/8)+min*.35-.2*(max-min);
        if(q>25)points.push({x,y,q,sign,r,contrast:sum/8});
      }
    }
    // Reserve room for small distant dots even when there are many stronger
    // features around the club and the turf.
    const best=[],cells=new Uint8Array(36);
    for(const p of points.sort((a,b)=>b.q-a.q)){
      const cell=Math.floor(6*p.y/h)*6+Math.floor(6*p.x/w);
      if(cells[cell]>=9)continue;
      if(best.every(q=>(q.x-p.x)**2+(q.y-p.y)**2>2.25*small*small)){
        best.push(p);cells[cell]++;
      }
    }
    return best.map(p=>{
      const c=centre(img,w,p.y*w+p.x,p.r,p.sign,p.contrast);
      return motion.restore({x:c.x/w,y:c.y/h,q:p.q},pose);
    });
  }

  // Early perspective model: rise = height * dt / (dt + k). Try launch
  // directions supported by independent frames, never join arbitrary dots.
  function fit(origin,at,samples,manual,visual=false){
    // Discard texture on trees or clothing that remains in approximately
    // the same place far apart in time, even with a small camera movement.
    const frames=samples.map(f=>({t:f.t,points:f.points.filter(p=>{
      let repeats=0;
      for(const g of samples){
        if(Math.abs(g.t-f.t)<=.095)continue;
        if(g.points.some(q=>Math.abs(p.x-q.x)<.005 && Math.abs(p.y-q.y)<.004)
           && ++repeats>=2)return false;
      }
      return true;
    })}));
    const dirVotes=new Map();
    for(const frame of frames){
      for(const p of frame.points){
        const rise=origin.y-p.y;
        if(rise<.12||p.q<40)continue;
        const slope=(p.x-origin.x)/rise;
        if(Math.abs(slope)>.65)continue;
        const key=Math.round(slope*50)/50;
        if(!dirVotes.has(key))dirVotes.set(key,new Set());
        dirVotes.get(key).add(frame);
      }
    }
    let best=null;
    // Test the most widely supported directions first. Skip hypotheses that
    // cannot catch up even if every remaining frame were a perfect match.
    const directions=[...dirVotes].sort((a,b)=>b[1].size-a[1].size);
    for(const [direction,votes] of directions){
      if(votes.size<2)continue;
      const options=[];
      let maximum=0;
      for(const frame of frames){
        const points=[];
        let limit=0;
        for(const p of frame.points){
          const rise=origin.y-p.y,dx=Math.abs(p.x-origin.x-direction*rise);
          if(dx>.014)continue;
          const quality=1.2+Math.min(.5,p.q/160)-dx*95;
          if(quality<=0)continue;
          points.push({p,rise,quality});
          limit=Math.max(limit,quality);
        }
        if(points.length){
          options.push({t:frame.t,points,limit});
          maximum+=limit;
        }
      }
      if(options.length<4||maximum<=(best?.score??0))continue;
      const steps=manual?0:visual?14:8;
      for(let offset=-steps;offset<=steps;offset++){
        const contact=Math.max(0,at+offset*.004);
        for(let k=.036;k<=.24;k+=.009){
          const heights=new Set();
          for(const f of options){
            const dt=f.t-contact;
            f.scale=dt>0?dt/(dt+k):0;
            if(dt<.06)continue;
            for(const {rise} of f.points){
              const height=rise/f.scale;
              if(height>=.27&&height<origin.y+.10)heights.add(Math.round(height*100)/100);
            }
          }
          heightsLoop: for(const height of heights){
            const measurements=[];
            let score=0,prior=0,remaining=maximum;
            for(const f of options){
              if(best&&score+remaining<=best.score)continue heightsLoop;
              remaining-=f.limit;
              if(!f.scale)continue;
              const expected=height*f.scale;
              let winner=null,quality=0;
              for(const candidate of f.points){
                const dy=Math.abs(expected-candidate.rise);
                if(candidate.rise<prior+.004||dy>.019)continue;
                const q=candidate.quality-dy*44;
                if(q>quality){quality=q;winner=candidate.p}
              }
              if(!winner)continue;
              prior=origin.y-winner.y;
              score+=quality;measurements.push({...winner,t:f.t});
            }
            if(measurements.length<4||prior<.16||prior-(origin.y-measurements[0].y)<.077)continue;
            if(measurements[0].t-contact>.115)continue;
            // A ball follows a continuous heading even if another, brighter
            // object crosses its path. Compare x at equal rise, not equal time.
            for(let i=1;i<measurements.length-1;i++){
              const a=measurements[i-1],p=measurements[i],b=measurements[i+1];
              const expected=a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y);
              score-=Math.min(1,Math.abs(p.x-expected)*150);
              // A fast divot can have similar contrast and heading. Reward
              // candidates that also keep a smooth speed between frames.
              const u=(p.t-a.t)/(b.t-a.t)*(b.t-contact+k)/(p.t-contact+k);
              const error=Math.abs(p.y-a.y-u*(b.y-a.y));
              score-=Math.min(1.5,Math.max(0,error-.002)*140);
            }
            if(!best||score>best.score)best={score,measurements,contact,direction,height,k};
          }
        }
      }
    }
    if(!best)return null;
    const {measurements,height,k}=best;
    let contact=best.contact;
    // Refine the coarse audio offset from the first two positions. A few
    // milliseconds at launch may span an entire ball diameter.
    const [a,b]=measurements;
    if(!manual&&b.t-contact<.12){
      const elapsed=(origin.y-a.y)*(b.t-a.t)/(a.y-b.y)*k/(b.t-contact+k);
      if(Math.abs(a.t-elapsed-contact)<.01)contact=Math.max(0,a.t-elapsed);
    }
    // Recover clear early detections that failed the coarse fit or coincided
    // with a background feature. Never extrapolate this search past b.
    for(const f of samples){
      if(f.t<=contact||f.t>=b.t||f.t===a.t)continue;
      const ratio=(f.t-contact)/(a.t-contact)*(a.t-contact+k)/(f.t-contact+k);
      const x=origin.x+(a.x-origin.x)*ratio,y=origin.y+(a.y-origin.y)*ratio;
      const near=f.points.filter(p=>p.q>60&&Math.abs(p.x-x)<.008&&Math.abs(p.y-y)<.008);
      if(near.length===1)measurements.push({...near[0],t:f.t});
    }
    measurements.sort((p,q)=>p.t-q.t);
    // A weak peak on the background should not put a kink in the trace.
    const observed=measurements.filter((p,i)=>{
      if(p.q>=60||i===0||i===measurements.length-1)return true;
      const a=measurements[i-1],b=measurements[i+1];
      return Math.abs(p.x-a.x-(b.x-a.x)*(p.y-a.y)/(b.y-a.y))<.003;
    }).map(({x,y,t})=>({x,y,t}));
    if(observed.length<4)return null;
    const slopes=observed.map(p=>(p.x-origin.x)/(origin.y-p.y)).sort((a,b)=>a-b);
    const slope=slopes[Math.floor(slopes.length/2)];
    return {
      start:{x:origin.x,y:origin.y,t:contact},observed,landed:false,
      flight:{height:clamp(height,.12,origin.y-.025),slope,k}
    };
  }

  // Once a launch is confirmed the ball may only be one or two pixels
  // across. Search a small area around its predicted position. A line
  // (e.g. the shaft of a club) lacks contrast on a complete ring.
  function nearby(g,area,background,w,h,pred,radius,pose){
    const inverse=motion.between(pose,motion.identity);
    const stride=area.width,r=Math.max(2,Math.round(Math.max(w,h)*.0025));
    const ring=[r,-r,r*stride,-r*stride,r*stride+r,r*stride-r,-r*stride+r,-r*stride-r];
    let best=null,score=0;
    for(let y=r;y<area.height-r;y++)for(let x=r;x<stride-r;x++){
      const u=area.x+x,v=area.y+y;
      if(u<r||u>=w-r||v<r||v>=h-r)continue;
      const distance=Math.hypot(u+.5-pred.x,v+.5-pred.y)/radius;
      if(distance>1)continue;
      const j=indexAt(u,v,w,h,inverse,0);
      if(j<0)continue;
      const i=y*stride+x,delta=g[i]-background[j],sign=Math.sign(delta);
      if(Math.abs(delta)<11)continue;
      let sum=0,min=255,max=0;
      for(const d of ring){
        const c=sign*(g[i]-g[i+d]);
        sum+=c;min=Math.min(c,min);max=Math.max(c,max);
      }
      const contrast=sum/8;
      if(contrast<12||min<Math.max(5,contrast*.36)||max>contrast*1.7)continue;
      const quality=Math.min(45,contrast,Math.abs(delta))*(1-distance*.7);
      if(quality>score){
        const p=centre(g,stride,i,r,sign,contrast);
        best={x:(area.x+p.x)/w,y:(area.y+p.y)/h};score=quality;
      }
    }
    return best;
  }

  async function follow(result,reader,background,duration,signal,progress,poses){
    const {w,h,frame}=reader,{observed,start,flight}=result;
    const count=observed.length,first=observed.at(-1).t;
    if(first-start.t<.26)return;
    const size=Math.max(w,h),until=Math.min(start.t+3.8,duration-.05);
    let misses=0;
    // Successive samples become closer on screen as the ball moves away.
    // Predict the next displacement with the same perspective model as fit().
    const interval=t=>t-first<.35 ? .055 : t-start.t<2 ? .08 : .11;
    for(let time=first+.055;time<until&&misses<2;time+=interval(time)){
      check(signal);
      const last=observed.at(-1);
      let i=observed.length-2;
      while(i>0&&last.t-observed[i].t<.10)i--;
      const before=observed[i],base=start.t-flight.k;
      const predict=(t,pose)=>{
        const factor=(t-last.t)/(last.t-before.t)*(before.t-base)/(t-base);
        const p=motion.project({x:last.x+factor*(last.x-before.x),y:last.y+factor*(last.y-before.y)},pose);
        return {x:w*p.x,y:h*p.y};
      };
      const target=predict(time,poses.get(last.t)),pad=Math.ceil(size*.032);
      const area={x:Math.round(target.x)-pad,y:Math.round(target.y)-pad,width:2*pad,height:2*pad};
      const {g,t,pose}=await frame(time,area);
      if(t<=last.t+.001)continue;
      const pred=predict(t,pose),prior=motion.project(last,pose);
      const step=Math.hypot(pred.x-w*prior.x,pred.y-h*prior.y);
      const radius=Math.min(.014*size,.004*size+.3*step+misses*2);
      const p=nearby(g,area,background,w,h,pred,radius,pose);
      if(p){observed.push(motion.restore({...p,t},pose));poses.set(t,pose);misses=0}
      else misses++;
      progress(.65+.34*Math.sqrt((time-first)/(until-first)));
    }
    // One isolated point is not enough to extend a track.
    if(observed.length===count+1)observed.pop();
  }

  function continuousLaunch(result,samples){
    // Test the density of real observations at the video's own timestamps.
    // A plausible arc through a handful of unrelated highlights is not enough.
    const {start,observed}=result;
    const early=p=>p.t>start.t&&p.t-start.t<=.30;
    const hits=observed.filter(early),available=samples.filter(early).length;
    return hits.length>=Math.max(4,.55*available)&&hits[1].t-start.t<=.14&&
      start.y-hits.at(-1).y>=.14;
  }

  async function checkLaunch(source,at,video,signal,progress,manual,details,visual){
    const {w,h,frame}=source;
    progress(.08);
    const reference=await frame(at-.10),b=reference.g;
    let origin=manual;
    if(!manual){
      const a=await frame(at-.24,null,false),after=await frame(at+.103,null,false);
      const list=origins(a.g,b,after.g,w,h,a.pose,after.pose);
      if(!list.length)return null;
      const later=await frame(at+.25,null,false);
      origin=list.find(p=>departed(p,b,later.g,w,h,later.pose));
      if(!origin)return null;
      await frame(at-.025);
    }
    const slice=[];
    let returns=0;
    const offsets=Array.from({length:12},(_,i)=>.024+i/30);
    // Later samples help separate the ball from divots close to the launch.
    offsets.push(.457,.524,.591);
    // Sample the fast launch more densely where the file actually has frames.
    if(details.fps>45)offsets.push(.024-1/60,.024+1/60,.024+3/60,.024+5/60);
    if(details.fps>100)offsets.push(-.009,-.001,.016,.032,.049);
    offsets.sort((a,b)=>a-b);
    for(const offset of offsets){
      if(at+offset>=video.duration)break;
      const {t,g,pose}=await frame(at+offset);
      if(slice.length&&t<=slice.at(-1).t+.0001)continue;
      if(!manual&&offset>.4&&!departed(origin,b,g,w,h,pose)&&++returns>=2)return null;
      const tee=motion.project(origin,pose);
      slice.push({t,pose,points:moving(g,b,w,h,tee,pose)});
      progress(.25+.4*slice.length/offsets.length);
    }
    const result=fit(origin,at,slice,manual,visual);
    if(!result||(!manual&&!continuousLaunch(result,slice)))return null;
    // With only a visual cue the fit can start at the last still frame.
    const contact=result.start.t+(visual?Math.min(.008,(result.observed[0].t-result.start.t)/2):0);
    if(!manual&&!await swing(source,contact,origin,reference))return {at:result.start.t,reason:'swing'};
    // Fit on the stationary course. The rest of the tracker expects the
    // measured coordinates in the actual frame, including camera motion.
    const poses=new Map(slice.map(f=>[f.t,f.pose]));
    await follow(result,source,b,video.duration,signal,progress,poses);
    result.observed=result.observed.map(p=>motion.project(p,poses.get(p.t)));
    return {at,origin,result};
  }

  // Reuse every third frame of the silent tracker. If the ball turns dark
  // in flight, its disappearance from the tee still gives us a time window
  // to check at full resolution. Keep only four grayscale frames in memory.
  function visualWindows(){
    const frames=[],candidates=[];
    function observe(t,data,w,h,pose){
      const g=new Uint8Array(w*h);
      for(let j=0,k=0;j<g.length;j++,k+=4)g[j]=(data[k]+2*data[k+1]+3*data[k+2])/6;
      frames.push({t,g,pose});
      if(frames.length>4)frames.shift();
      if(frames.length<4)return;
      const [a,b,c,d]=frames;
      if(c.t-b.t>.15||b.t-a.t<.06||d.t-b.t<.14)return;
      const relative=f=>motion.between(b.pose,f.pose);
      const list=origins(a.g,b.g,c.g,w,h,relative(a),relative(c));
      const p=list.find(p=>departed(p,b.g,d.g,w,h,relative(d)));
      if(p)candidates.push({score:p.score,t:(b.t+c.t)/2});
    }
    function times(){
      frames.length=0;
      const selected=[];
      for(const p of candidates.sort((a,b)=>b.score-a.score)){
        if(selected.every(t=>Math.abs(p.t-t)>.25))selected.push(p.t);
        if(selected.length===3)break;
      }
      return selected;
    }
    return {observe,times};
  }

  async function scan(video,file,signal,progress,manual,details={},camera,windows){
    const cues=windows??(manual?[manual.t]:await strikes(file,video.duration,signal));
    if(!cues.length)return null;
    const source=reader(video,signal,details.times,camera);
    let rejected;
    for(let i=0;i<cues.length;i++){
      check(signal);
      if(!manual)camera?.reset();
      const report=f=>progress((i+f)/cues.length);
      const found=await checkLaunch(source,cues[i],video,signal,report,manual,details,!!windows);
      if(found?.result){progress(1);return found}
      if(found)rejected??=found;
    }
    if(!manual)camera?.reset();
    return rejected??{at:cues[0]};
  }
  return {scan,strikeTimes,impactScores,fit,visualWindows,visualSwing,shaft,swingPair,origins,departed,continuousLaunch};
})();
if(typeof module!=='undefined')module.exports=Impact;
