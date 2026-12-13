// All positions are fractions of the original video. Time is in media seconds.
const Trace = (() => {
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
  const defaults = {color:'#ff4925', width:1, opacity:.7, fade:0, hold:0.5};

  // Keep the measured path in both axes. Only the part beyond the last
  // confirmed position needs an estimated apex or landing.
  function trackedFlight(start,duration,observed,{height,slope,k}){
    const finish=Math.min(duration,start.t+4.2);
    const points=[{...start}];
    for(const {x,y,t} of observed){
      if(t>points.at(-1).t&&t<finish)points.push({x,y,t});
    }
    const measured=points.length-1,last=points.at(-1);
    let peak=points.reduce((a,b)=>a.y<b.y?a:b);
    let drift=clamp(slope*.23,-.095,.095);
    if(peak===last||peak===points[0]){
      const t=last.t+Math.min((finish-last.t)*.52,Math.max(.15,start.t+1.48-last.t));
      let x=start.x+slope*height,y=start.y-height;
      if(measured>=3&&last.t-start.t>.25){
        // Continue the recent heading, allowing for perspective and the
        // diminishing vertical velocity as the ball approaches the apex.
        const prev=points[Math.max(1,measured-3)];
        const scale=(t-last.t)/(last.t-prev.t)*(prev.t-start.t+k)/(t-start.t+k);
        x=last.x+(last.x-prev.x)*scale;
        y=last.y+(last.y-prev.y)*scale*.6;
      }
      peak={x:clamp(x,.005,.995),y:clamp(y,.001,Math.max(.001,last.y-.001)),t};
      points.push(peak);
    }else{
      // When descent is visible its direction is better evidence than launch.
      drift=clamp((last.x-peak.x)*(finish-last.t)/(last.t-peak.t)*.5,-.095,.095);
    }
    const tail=points.at(-1);
    points.push({x:clamp(tail.x+drift,.005,.995),
      y:clamp(Math.max(tail.y+.025,peak.y+.07,start.y*.625),.005,.995),t:finish});
    return {...defaults,points,peak:points.indexOf(peak),measured,landed:false,k,manual:false};
  }

  function create(start, duration, observed = [], landed = false, flight = null) {
    if(flight)return trackedFlight(start,duration,observed,flight);
    let points = [start, ...observed].map(p => ({x:p.x,y:p.y,t:p.t}));
    const last = points.at(-1);
    let top = points.reduce((a,b) => a.y < b.y ? a : b);
    const pastTop = last.y - top.y > .012 && top !== start && top !== last;
    const dx = last.x-start.x, dy = Math.max(.02,start.y-last.y);
    const direction = observed.length ? clamp(dx/dy, -1.2, 1.2) : start.x > .63 ? -.31 : .31;
    const xEnd = clamp(last.x + direction * (pastTop ? .04 : .13) + (observed.length ? 0 : direction*.30), .02, .98);
    const endTime = Math.min(duration, Math.max(start.t+4.2,last.t+(pastTop ? .72 : 1.65)));
    if (!landed || !pastTop) {
      // The unobserved section is a visual suggestion, not a distance measurement.
      if (endTime - last.t < .04) {
        points = points.filter(p => p === start || p.t < duration-.05);
        top = points.reduce((a,b) => a.y < b.y ? a : b);
      }
      const tail = points.at(-1);
      if (!pastTop || top === tail || top === start) {
        const y = Math.max(.02, Math.min(start.y*.33, tail.y - .04));
        top = {x:clamp(tail.x + (xEnd-tail.x)*.83,.01,.99),y,t:tail.t+(endTime-tail.t)*.53};
        points.push(top);
      }
      points.push({x:xEnd, y:clamp(Math.max(top.y+.09, pastTop ? last.y+.06 : start.y*.63), .05, .97), t:endTime});
    }
    return {...defaults, points, peak:points.indexOf(top), measured:observed.length, landed:landed && pastTop,manual:!observed.length};
  }

  function anchors(model) {
    const p=model.points;
    return [p[0],p[model.peak],p.at(-1)];
  }

  // Work in stabilised image coordinates. At launch the strong perspective
  // compression makes a parabola in raw screen coordinates a poor test.
  // Compare consecutive velocities in perspective time, allowing smooth
  // acceleration and a few pixels of measurement noise. A bad observation
  // ends the track permanently, even if a later point looks plausible.
  function validPrefix(points,k,aspect=1){
    const start=points[0],sx=Math.min(aspect,1),sy=Math.min(1/aspect,1);
    let top=start.y,descending=false,low=start.y;
    let extreme=start.x,direction=0,turns=0;
    for(let i=1;i<points.length;i++){
      const p=points[i],b=points[i-1],dt=p.t-b.t;
      if(!(dt>0&&Number.isFinite(p.t+p.x+p.y)))return i;
      top=Math.min(top,p.y);
      if((p.y-top)*sy>.009)descending=true;
      if(descending){
        if((low-p.y)*sy>.007)return i;
        low=Math.max(low,p.y);
      }else low=p.y;
      // Allow a draw or fade. Two substantial changes of horizontal
      // direction, even spread over several seconds, indicate drift.
      if(direction*(p.x-extreme)>0)extreme=p.x;
      else if(Math.abs(p.x-extreme)*sx>.014){
        if(direction&&++turns>1)return i;
        direction=Math.sign(p.x-extreme);extreme=p.x;
      }
      if(i===1)continue;
      // A projected arc is above the chord between any two observations.
      // Check progressively longer spans to catch a slow false dip.
      for(let span=1;2*span<=i;span*=2){
        const left=points[i-2*span],mid=points[i-span];
        const chord=left.y+(p.y-left.y)*(mid.t-left.t)/(p.t-left.t);
        if((mid.y-chord)*sy>.012)return i;
      }
      const a=points[i-2],span=b.t-a.t;
      const f=dt/span*(k?(a.t-start.t+k)/(p.t-start.t+k):1);
      const dx=(p.x-b.x)*sx,dy=(p.y-b.y)*sy;
      const ex=dx-f*(b.x-a.x)*sx,ey=dy-f*(b.y-a.y)*sy;
      const step=Math.hypot(dx,dy);
      // For a quadratic the difference of these displacements is
      // proportional to dt*(dt+span). Large lateral jumps are less likely.
      const noise=.0035*(1+Math.min(f,2))+.28*dt*(dt+span);
      if(Math.abs(ex)>noise+.06*step||Math.abs(ey)>noise+.20*step)return i;
      // Repeated smaller left-right reversals can evade a single-step test.
      let travel=0,min=p.x,max=p.x;
      for(let j=i-1;j>=0&&j>=i-6&&p.t-points[j].t<.45;j--){
        const x=points[j].x;
        travel+=Math.abs(x-points[j+1].x);
        min=Math.min(min,x);max=Math.max(max,x);
      }
      if((travel-(max-min))*sx>.011)return i;
    }
    return points.length;
  }

  // Check the proposed continuation as well as the observations. Sample
  // it at regular intervals so a sharp bend cannot hide in a long gap.
  function plausibleTail(model,aspect){
    const {points,measured,k}=model;
    const last=points[measured],end=points.at(-1);
    if(!last||last===end||end.t-last.t<.35||end.y>points[0].y+.04)return false;
    const path=points.slice(0,measured+1);
    const steps=Math.ceil((end.t-last.t)/.08);
    for(let i=1;i<=steps;i++){
      const p=position(model,last.t+(end.t-last.t)*i/steps);
      const prev=path.at(-1);
      if(p.y-prev.y>.05||Math.abs(p.x-prev.x)>.04)return false;
      path.push(p);
    }
    return validPrefix(path,k,aspect)===path.length;
  }

  function checked(start,duration,observed,landed,flight,aspect=1,truncated=false){
    const path=[start,...observed],count=validPrefix(path,flight?.k,aspect);
    const points=path.slice(0,count);
    let peak=0;
    for(let i=1;i<points.length;i++)if(points[i].y<points[peak].y)peak=i;
    if(count<5||start.y-points[peak].y<.045||points[3].y>start.y-.012)return null;
    if(!truncated&&count===path.length){
      const model=create(start,duration,observed,landed,flight);
      if(model.landed||plausibleTail(model,aspect))return model;
    }
    // Keep an editable interior handle even when the ball disappeared
    // before its apex. Do not invent a descent or move the last timestamp.
    const rising=peak===count-1;
    return {...defaults,points,peak:rising?Math.floor(count/2):peak,rising,
      measured:count-1,landed:false,truncated:true,k:flight?.k,manual:false};
  }

  // The first manual edit discards every intermediate detection. Keeping
  // the raw trajectory here used to preserve false loops after a correction.
  function adjust(model, handle, changes) {
    const points=anchors(model).map(p=>({...p}));
    Object.assign(points[handle],changes);
    if(!(points[0].t<points[1].t&&points[1].t<points[2].t))return;
    model.points=points;model.peak=1;model.manual=true;model.landed=false;model.measured=0;
  }

  // Two quadratic arcs meet with a common horizontal tangent at the apex.
  // Speed is independent of geometry, so moving a point cannot leave kinks.
  function arc(model,t){
    const [a,b,c]=model.points;
    if(t===b.t)return b;
    const dx=b.x-a.x,dy=c.x-b.x;
    let m=Math.sign(c.x-a.x||dx||1)*Math.min(.068,Math.max(.018,Math.abs(c.x-a.x)*.34));
    if(dx*dy>0)m=Math.sign(dx)*Math.min(Math.abs(m),1.7*Math.abs(dx),1.7*Math.abs(dy));
    if(!dx&&!dy)m=0;
    if(t<b.t){
      const f=(t-a.t)/(b.t-a.t);
      let u=f;
      if(model.k){
        // Keep a fast, perspective-corrected takeoff after manual correction.
        const k=model.k/(b.t-a.t);
        u=1-(1-f)*Math.sqrt(k/(k+f));
      }
      return {x:clamp(a.x+dx*u*(2-u)-m*u*(1-u),0,1),y:b.y+(a.y-b.y)*(1-u)**2,t};
    }
    const u=(t-b.t)/(c.t-b.t);
    return {x:clamp(b.x+dy*u*u+m*u*(1-u),0,1),y:b.y+(c.y-b.y)*u*u,t};
  }

  // During takeoff the ball can cross many pixels between consecutive frames.
  // Interpolate in perspective time, switching smoothly to real time after
  // the first few tenths of a second so the descent is not compressed.
  function sampleTime(dt,k){
    if(!k)return dt;
    const split=.4;
    if(dt<=split)return dt/(dt+k);
    return split/(split+k)+(dt-split)*k/(split+k)**2;
  }

  // Monotone cubic Hermite interpolation hits every tracked position at its
  // original timestamp without overshooting horizontal or vertical extrema.
  function coordinate(p, i, u, key, time, h, k) {
    const slope=j=>(p[j+1][key]-p[j][key])/(time(j+1)-time(j));
    function tangent(j) {
      if(!j) return k?slope(0):1.28*slope(0);
      if(j===p.length-1) return key==='x' && p.length===3 ? 0 : 1.2*slope(j-1);
      const a=slope(j-1),b=slope(j);
      return a*b<=0 ? 0 : 2*a*b/(a+b);
    }
    return p[i][key]+(p[i+1][key]-p[i][key])*u*u*(3-2*u)
      +h*u*(1-u)*((1-u)*tangent(i)-u*tangent(i+1));
  }

  function position(model,t) {
    const p=model.points;
    if(t<=p[0].t) return p[0];
    if(t>=p.at(-1).t) return p.at(-1);
    if(p.length===3&&!model.rising)return arc(model,t);
    let lo=0,hi=p.length-1;
    while(hi-lo>1){ const k=(lo+hi)>>1; if(p[k].t<t) lo=k; else hi=k; }
    if(t===p[hi].t)return p[hi];
    const time=j=>sampleTime(p[j].t-p[0].t,model.k);
    const h=time(hi)-time(lo),f=(sampleTime(t-p[0].t,model.k)-time(lo))/h;
    const at=key=>coordinate(p,lo,f,key,time,h,model.k);
    return {x:at('x'),y:at('y'),t};
  }

  function opacity(m,t) {
    const [start,,end]=anchors(m);
    if(t<=start.t) return 0;
    const fade=m.fade ? clamp(1-(t-end.t-m.hold)/m.fade,0,1) : 1;
    return (m.opacity??defaults.opacity)*fade;
  }

  // Smooth in image space. A time-based average would pull the line away
  // from the fast-moving ball at launch and over-sample it near the apex.
  const paths=new WeakMap();
  function smoothPath(m,w,h){
    const cached=paths.get(m.points);
    if(cached?.w===w&&cached.h===h)return cached.line;
    const [start,peak,end]=anchors(m),total=end.t-start.t;
    const raw=[],scale=Math.max(w,h)/1280,apex=(peak.t-start.t)/total;
    const fractions=Array.from({length:321},(_,i)=>m.k?(i/320)**2:i/320);
    if(!fractions.includes(apex))fractions.splice(fractions.findIndex(f=>f>apex),0,apex);
    let length=0;
    for(const f of fractions){
      const p=f===apex?peak:position(m,start.t+total*f),x=p.x*w,y=p.y*h;
      if(raw.length)length+=Math.hypot(x-raw.at(-1).x,y-raw.at(-1).y);
      raw.push({x,y,f,s:length});
    }
    // Sample at equal distances on either side, with a small displacement
    // limit. Preserve the actual turn at the top and both endpoints.
    const tip=raw.find(p=>p.f===apex);
    function pointAt(i,d){
      const s=raw[i].s+d;
      while(i>0&&raw[i].s>s)i--;
      while(i<raw.length-2&&raw[i+1].s<s)i++;
      const a=raw[i],b=raw[i+1],u=(s-a.s)/(b.s-a.s||1);
      return {x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u};
    }
    const line=raw.map((p,i)=>{
      const radius=Math.min(24*scale,p.s,length-p.s,Math.abs(p.s-tip.s)*.75);
      if(radius<scale)return p;
      let dx=0,dy=0;
      for(let j=1;j<=4;j++){
        const l=pointAt(i,-j*radius/4),r=pointAt(i,j*radius/4);
        dx+=(5-j)*(l.x+r.x-2*p.x);
        dy+=(5-j)*(l.y+r.y-2*p.y);
      }
      const weight=Math.min(1/24,1.7*scale/(Math.hypot(dx,dy)||1));
      return {...p,rawX:p.x,rawY:p.y,x:p.x+dx*weight,y:p.y+dy*weight};
    });
    paths.set(m.points,{w,h,line});
    return line;
  }

  function centreline(m,t,w,h){
    const [start,,end]=anchors(m),total=end.t-start.t;
    const progress=clamp((t-start.t)/total,0,1),line=[];
    const tip=position(m,t),x=tip.x*w,y=tip.y*h;
    if(m.measured&&m.points.length>3){
      for(const p of smoothPath(m,w,h)){
        if(p.f>=progress)break;
        line.push(p);
      }
      // Taper the correction near the ball, avoiding a kink on the final
      // segment when successive samples are only a fraction of a pixel apart.
      if(line.length&&progress<1){
        const last=line.at(-1),radius=12*Math.max(w,h)/1280;
        const s=last.s+Math.hypot(x-(last.rawX??last.x),y-(last.rawY??last.y));
        for(let i=line.length-1;i>=0&&s-line[i].s<radius;i--){
          const p=line[i],u=(s-p.s)/radius,blend=u*u*(3-2*u);
          if(p.rawX!==undefined)line[i]={...p,x:p.rawX+(p.x-p.rawX)*blend,y:p.rawY+(p.y-p.rawY)*blend};
        }
      }
    }else{
      const n=Math.max(8,Math.ceil(Math.sqrt(progress)*210));
      for(let i=0;i<n;i++){
        const f=(m.k?(i/n)**2:i/n)*progress;
        const p=position(m,start.t+f*total);
        line.push({x:p.x*w,y:p.y*h,f});
      }
    }
    // The moving tip always ends at the original tracked coordinates.
    line.push({x,y,f:progress});
    return line;
  }

  // Reuse the same drawing code in the player and in the encoded video.
  function draw(ctx,m,t,pose) {
    if(!m) return;
    const alpha=opacity(m,t);
    if(!alpha) return;
    const {width:w,height:h}=ctx.canvas;
    const line=centreline(m,t,w,h),n=line.length-1,edges=[[],[]];
    if(n<1)return;
    for(let i=0;i<=n;i++){
      const p=line[i],a=line[Math.max(0,i-1)],b=line[Math.min(n,i+1)];
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
      const portion=m.k?p.f**.38:p.f;
      const r=Math.min(w,h)*.0076*m.width*(.27+.73*(1-portion)**1.35);
      edges[0].push([p.x-dy*r/len,p.y+dx*r/len]);
      edges[1].push([p.x+dy*r/len,p.y-dx*r/len]);
    }
    ctx.save();ctx.globalAlpha=alpha;ctx.fillStyle=m.color;
    if(pose)ctx.transform(pose.a,pose.b*h/w,pose.c*w/h,pose.d,pose.e*w,pose.f*h);
    ctx.shadowColor='rgba(20,25,18,.28)';ctx.shadowBlur=Math.min(w,h)*.003;
    ctx.beginPath();
    for(const pt of edges[0])ctx.lineTo(...pt);
    for(const pt of edges[1].reverse())ctx.lineTo(...pt);
    ctx.closePath();ctx.fill();ctx.restore();
  }
  return {create,checked,validPrefix,anchors,adjust,position,opacity,centreline,draw,clamp,defaults};
})();
if(typeof module!=='undefined') module.exports=Trace;
