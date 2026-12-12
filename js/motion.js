// Register each frame against one reference. Coordinates in the trace are
// relative to the course, not to the moving edges of the video.
const Motion=(()=>{
  const identity=Object.freeze({a:1,b:0,c:0,d:1,e:0,f:0});
  function project(p,m=identity){
    return {...p,x:m.a*p.x+m.c*p.y+m.e,y:m.b*p.x+m.d*p.y+m.f};
  }
  function restore(p,m=identity){
    const x=p.x-m.e,y=p.y-m.f,det=m.a*m.d-m.b*m.c;
    return {...p,x:(m.d*x-m.c*y)/det,y:(m.a*y-m.b*x)/det};
  }
  function compose(m,n){
    return {a:m.a*n.a+m.c*n.b,b:m.b*n.a+m.d*n.b,c:m.a*n.c+m.c*n.d,d:m.b*n.c+m.d*n.d,
      e:m.a*n.e+m.c*n.f+m.e,f:m.b*n.e+m.d*n.f+m.f};
  }
  // Map a location in one video frame directly into another.
  function between(from=identity,to=identity){
    if(from===to)return identity;
    const det=from.a*from.d-from.b*from.c;
    return compose(to,{a:from.d/det,b:-from.b/det,c:-from.c/det,d:from.a/det,
      e:(from.c*from.f-from.d*from.e)/det,f:(from.b*from.e-from.a*from.f)/det});
  }

  function pyramid(gray,w,h){
    const levels=[{gray,w,h}];
    for(let i=0;i<2;i++){
      const width=w>>1,height=h>>1,next=new Uint8Array(width*height);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const k=2*(y*w+x);
        next[y*width+x]=(gray[k]+gray[k+1]+gray[k+w]+gray[k+w+1]+2)>>2;
      }
      gray=next;w=width;h=height;
      levels.push({gray,w,h});
    }
    return levels;
  }

  // Spread textured corners across the picture. Outer regions get priority
  // because the golfer and moving club often dominate the middle.
  function corners({gray:g,w,h}){
    const cells=new Array(7*7);
    for(let y=15;y<h-15;y+=3)for(let x=15;x<w-15;x+=3){
      let xx=0,yy=0,xy=0;
      for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
        const k=(y+j)*w+x+i,dx=g[k+1]-g[k-1],dy=g[k+w]-g[k-w];
        xx+=dx*dx;yy+=dy*dy;xy+=dx*dy;
      }
      const score=(xx*yy-xy*xy)/(xx+yy+1);
      const col=Math.floor(7*x/w),row=Math.floor(7*y/h),cell=row*7+col;
      if(score>460&&score>(cells[cell]?.score||0))cells[cell]={x,y,score,col};
    }
    return cells.filter(Boolean).sort((a,b)=>Math.abs(b.col-3)-Math.abs(a.col-3)).slice(0,32);
  }

  // Mean squared patch difference, allowing a small exposure change.
  function error(ref,img,x,y,dx,dy){
    const {w,h,gray:g}=ref;
    if(x+dx<3||x+dx>=w-3||y+dy<3||y+dy>=h-3)return Infinity;
    const shift=dy*w+dx;
    let sum=0,squares=0;
    for(let j=-3;j<=3;j++){
      let i=(y+j)*w+x-3;
      for(let k=0;k<7;k++,i++){
        const d=g[i]-img[i+shift];
        sum+=d;squares+=d*d;
      }
    }
    return (squares-.85*sum*sum/49)/49;
  }
  function match(ref,frame,p,hint){
    const {w,h}=ref[0];
    let dx=0,dy=0,best=Infinity;
    if(hint){
      dx=Math.round(((hint.a-1)*p.x+(hint.c*p.y/h+hint.e)*w)/4);
      dy=Math.round(((hint.d-1)*p.y+(hint.b*p.x/w+hint.f)*h)/4);
    }
    for(let l=hint?1:2;l>=0;l--){
      const x=p.x>>l,y=p.y>>l,r=l===2?6:l===1&&hint?4:2;
      const cx=dx*2,cy=dy*2;
      best=Infinity;
      for(let j=cy-r;j<=cy+r;j++)for(let i=cx-r;i<=cx+r;i++){
        const cost=error(ref[l],frame[l].gray,x,y,i,j);
        if(cost<best){dx=i;dy=j;best=cost}
      }
    }
    if(best>320)return null;
    const cost=(x,y)=>error(ref[0],frame[0].gray,p.x,p.y,x,y);
    function subpixel(a,b){
      const curvature=a+b-2*best;
      if(!Number.isFinite(curvature)||curvature<3)return 0;
      return Math.max(-.5,Math.min(.5,(a-b)/(2*curvature)));
    }
    return {x:p.x,y:p.y,dx:dx+subpixel(cost(dx-1,dy),cost(dx+1,dy)),
      dy:dy+subpixel(cost(dx,dy-1),cost(dx,dy+1))};
  }

  // Fit a small translation, roll and scale by consensus. A person moving
  // independently must not pull the whole trace along.
  function estimate(matches,w,h){
    if(matches.length<5)return null;
    const span=Math.min(w,h)*.28;
    let best=0,inliers=[];
    for(let i=0;i<matches.length;i++)for(let j=0;j<i;j++){
      const p=matches[i],q=matches[j],x=q.x-p.x,y=q.y-p.y,d=x*x+y*y;
      if(d<span*span)continue;
      const u=q.dx-p.dx,v=q.dy-p.dy,a=(x*u+y*v)/d,b=(x*v-y*u)/d;
      if(Math.abs(a)>.065||Math.abs(b)>.08)continue;
      const agree=[];
      let score=0;
      for(const s of matches){
        const sx=s.x-p.x,sy=s.y-p.y;
        const err=(s.dx-p.dx-a*sx+b*sy)**2+(s.dy-p.dy-b*sx-a*sy)**2;
        if(err<1.6){score+=1-err*.35;agree.push(s)}
      }
      if(score>best){best=score;inliers=agree}
    }
    const n=inliers.length;
    if(n<Math.max(5,matches.length*.38))return null;
    let x=0,y=0,u=0,v=0;
    for(const p of inliers){x+=p.x;y+=p.y;u+=p.dx;v+=p.dy}
    x/=n;y/=n;u/=n;v/=n;
    let dot=0,cross=0,d=0;
    for(const p of inliers){
      const sx=p.x-x,sy=p.y-y;
      dot+=sx*(p.dx-u)+sy*(p.dy-v);
      cross+=sx*(p.dy-v)-sy*(p.dx-u);
      d+=sx*sx+sy*sy;
    }
    if(d<n*(span*.65)**2)return null;
    const a=dot/d,b=cross/d;
    if(Math.hypot(u,v)<.17 && Math.hypot(a,b)*Math.max(w,h)<.35)return identity;
    return {a:1+a,b:b*w/h,c:-b*h/w,d:1+a,e:(u-a*x+b*y)/w,f:(v-b*x-a*y)/h};
  }

  function reference(gray,w,h){
    const levels=pyramid(gray,w,h),features=corners(levels[0]);
    return (current,hint)=>{
      if(features.length<5)return null;
      const frame=pyramid(current,w,h);
      const fit=prior=>estimate(features.map(p=>match(levels,frame,p,prior)).filter(Boolean),w,h);
      return fit(hint)||(hint?fit(null):null);
    };
  }

  // Interpolation keeps playback, paused scrubbing and export on the same
  // time line. Missing or ambiguous frames never reset the trace to zero.
  function at(samples,t){
    if(!samples?.length)return identity;
    if(t<=samples[0].t)return samples[0].pose;
    if(t>=samples.at(-1).t)return samples.at(-1).pose;
    let lo=0,hi=samples.length-1;
    while(hi-lo>1){
      const mid=(lo+hi)>>1;
      if(samples[mid].t<=t)lo=mid;else hi=mid;
    }
    const a=samples[lo],b=samples[hi],f=(t-a.t)/(b.t-a.t);
    const pose={};
    for(const k of Object.keys(identity))pose[k]=a.pose[k]+f*(b.pose[k]-a.pose[k]);
    return pose;
  }

  function create(video){
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,352/Math.max(video.videoWidth,video.videoHeight));
    const w=canvas.width=Math.round(video.videoWidth*scale),h=canvas.height=Math.round(video.videoHeight*scale);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const samples=[];
    let register=null,origin=identity,hint=identity,previous=null;
    function reset(){
      samples.length=0;register=previous=null;origin=hint=identity;
    }
    function sample(t,source=video,record=true){
      const last=samples.at(-1);
      if(record&&last&&t<=last.t+.0001)return last.pose;
      ctx.drawImage(source,0,0,w,h);
      const rgba=ctx.getImageData(0,0,w,h).data,gray=new Uint8Array(w*h);
      for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(rgba[j]+2*rgba[j+1]+rgba[j+2])>>2;
      let local=register?register(gray,hint):identity;
      // Check the tee before and after a sound without altering playback
      // samples or the reference frame for the actual launch.
      if(!record)return local?compose(local,origin):identity;
      if(!register)register=reference(gray,w,h);
      // When the original patches leave the frame, try the most recent
      // reliable image. Never accumulate offsets from failed matches.
      if(!local&&previous&&hint!==identity){
        const recent=reference(previous,w,h);
        local=recent(gray,identity);
        if(local){register=recent;origin=last.pose}
      }
      if(!local)return last.pose;
      const pose=compose(local,origin);
      samples.push({t,pose});
      hint=local;previous=gray;
      // Refresh only after a substantial pan, preserving the original
      // coordinate system and avoiding cumulative drift on steady footage.
      if(Math.hypot(w*local.e,h*local.f)>9||Math.hypot(local.a-1,local.b*h/w)>.022){
        register=reference(gray,w,h);
        origin=pose;hint=identity;
      }
      return pose;
    }
    async function complete(times,signal,progress){
      if(!samples.length)return [];
      const start=samples.at(-1).t,end=video.duration-.002;
      const count=Math.min(48,Math.ceil((end-start)*6));
      for(let i=1;i<=count;i++){
        if(signal.aborted)throw signal.reason;
        const target=start+(end-start)*i/count;
        const t=await Tracking.frameTime(video,target,signal,times);
        sample(t);
        progress(i/count);
      }
      return smooth(samples);
    }
    return {sample,complete,reset};
  }
  // Suppress isolated mismatches and subpixel noise without adding lag.
  function smooth(samples){
    if(samples.length<3||samples.every(s=>s.pose.a===1&&s.pose.b===0&&s.pose.e===0&&s.pose.f===0))return [];
    return samples.map(({t,pose},i)=>{
      if(!i||i===samples.length-1)return {t,pose};
      const a=samples[i-1],b=samples[i+1];
      const f=(t-a.t)/(b.t-a.t),out={};
      for(const k of Object.keys(identity)){
        const x=a.pose[k],y=b.pose[k],expected=x+(y-x)*f;
        const median=Math.max(Math.min(x,y),Math.min(Math.max(x,y),pose[k]));
        out[k]=.45*median+.30*expected+.25*pose[k];
      }
      return {t,pose:out};
    });
  }
  return {create,reference,estimate,identity,project,restore,at,between};
})();
if(typeof module!=='undefined')module.exports=Motion;
