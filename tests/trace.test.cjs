// node --test tests/trace.test.cjs
const test=require('node:test');
const assert=require('node:assert/strict');
const Trace=require('../js/trace.js');
const Motion=require('../js/motion.js');
const Tracking=require('../js/tracking.js');
const Impact=require('../js/impact.js');
const VideoInfo=require('../js/video-info.js');
const start={x:.25,y:.83,t:.8};
const manual=()=>Trace.create(start,7);

test('Start, top og landing har de valgte koordinater og medietider',()=>{
  const m=manual();
  for(const p of Trace.anchors(m))assert.deepEqual(Trace.position(m,p.t),p);
  assert.equal(Trace.opacity(m,.79),0);
  assert.equal(Trace.opacity(m,.9),.7);
  assert.equal(Trace.opacity(m,7),.7);
  assert.equal(m.width,1);
  assert.equal(m.color,'#ff4925');
  assert.deepEqual(Trace.position(m,7),m.points.at(-1));
});
test('Udtoningen begynder først efter den valgte ventetid',()=>{
  const m=manual();m.fade=1;m.hold=.5;
  const t=m.points.at(-1).t;
  assert.equal(Trace.opacity(m,t+.5),.7);
  assert.equal(Trace.opacity(m,t+1),.35);
  assert.equal(Trace.opacity(m,t+1.5),0);
  m.opacity=.6;
  assert.equal(Trace.opacity(m,t+1),.3);
  m.opacity=0;
  assert.equal(Trace.opacity(m,t),0);
});
test('Udglatning dæmper små udsving og bevarer spids, start, top og landing',()=>{
  const w=720,h=1280;
  const observed=Array.from({length:35},(_,i)=>({
    t:start.t+(i+1)*.025,x:start.x+(i%2?1:-1)/w,y:start.y-(i+1)*10/h
  }));
  const m=Trace.create(start,5,observed),[a,b,c]=Trace.anchors(m);
  const line=Trace.centreline(m,c.t,w,h);
  for(const anchor of [a,b,c]){
    assert.ok(line.some(p=>Math.hypot(p.x-anchor.x*w,p.y-anchor.y*h)<1e-8));
  }
  for(const p of observed){
    const tip=Trace.centreline(m,p.t,w,h).at(-1);
    assert.equal(tip.x,p.x*w);assert.equal(tip.y,p.y*h);
  }
  let raw=0,smooth=0;
  for(const p of line){
    if(p.y<start.y*h-310||p.y>start.y*h-40)continue;
    raw+=Math.abs(Trace.position(m,start.t+(c.t-start.t)*p.f).x-start.x)*w;
    smooth+=Math.abs(p.x-start.x*w);
  }
  assert.ok(raw>0&&smooth<raw*.5);
  assert.deepEqual(Trace.centreline(m,c.t,w,h),line);
});
test('Kameraet følger baggrunden trods en anden bevægelse i midten',()=>{
  const w=192,h=336,frame=new Uint8Array(w*h),moved=new Uint8Array(w*h);
  let seed=5;
  for(let i=0;i<frame.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    frame[i]=seed>>>24;
  }
  for(let y=0;y<h-4;y++)for(let x=8;x<w-8;x++){
    moved[y*w+x]=frame[(y+4)*w+x+(x>65&&x<130?8:-6)];
  }
  const register=Motion.reference(frame,w,h);
  assert.deepEqual(register(frame),Motion.identity);
  const pose=register(moved,Motion.identity);
  assert.ok(pose);
  const p=Motion.project(start,pose);
  assert.ok(Math.hypot((p.x-start.x)*w-6,(p.y-start.y)*h+4)<.2);
  assert.equal(Motion.reference(new Uint8Array(w*h),w,h)(frame),null);
});
test('Rotation, zoom og placering ved redigering bruger samme koordinater',()=>{
  const w=198,h=352,points=[];
  for(const x of [25,75,125,175])for(const y of [40,110,220,300]){
    points.push({x,y,dx:.01*x-.03*y+5,dy:.03*x+.01*y-8});
  }
  points.push({x:100,y:180,dx:20,dy:15},{x:80,y:200,dx:-13,dy:19});
  const pose=Motion.estimate(points,w,h);
  const samples=[{t:0,pose:Motion.identity},{t:2,pose}];
  assert.equal(Motion.at([],1),Motion.identity);
  assert.equal(Motion.at(samples,3),pose);
  const half=Motion.at(samples,1),p=Motion.project(start,half);
  assert.ok(Math.abs((p.x-start.x)*w-(.01*start.x*w-.03*start.y*h+5)/2)<1e-8);
  assert.ok(Math.abs((p.y-start.y)*h-(.03*start.x*w+.01*start.y*h-8)/2)<1e-8);
  const restored=Motion.restore(p,half);
  assert.ok(Math.hypot(restored.x-start.x,restored.y-start.y)<1e-12);
  assert.equal(restored.t,start.t);
});
test('Målte positioner rammes, selv ved uregelmæssig billedfrekvens',()=>{
  const points=[{t:.82,x:.27,y:.71},{t:.87,x:.31,y:.56},{t:1.04,x:.33,y:.51}];
  const m=Trace.create(start,8,points);
  for(const p of points)assert.deepEqual(Trace.position(m,p.t),p);
  Trace.adjust(m,2,{t:6,x:.67,y:.5});
  assert.equal(m.points.length,3);
  assert.equal(m.measured,0);
  assert.deepEqual(m.points.at(-1),{x:.67,y:.5,t:6});
  Trace.adjust(m,1,{x:.43,y:.12,t:2});
  assert.deepEqual(Trace.anchors(m)[1],{x:.43,y:.12,t:2});
  assert.ok(m.points.every((p,i)=>!i||p.t>m.points[i-1].t));
});
test('A manual edit discards loops and locks the path to the three handles',()=>{
  const noise=[{x:.61,y:.4,t:1.2},{x:.46,y:.37,t:1.6},{x:.58,y:.42,t:1.8},
    {x:.49,y:.31,t:2.1},{x:.58,y:.36,t:2.2},{x:.52,y:.35,t:2.6}];
  const m=Trace.create(start,8,noise);
  const handles=[{x:.63,y:.73,t:1},{x:.49,y:.21,t:3},{x:.42,y:.46,t:6}];
  handles.forEach((p,i)=>Trace.adjust(m,i,p));
  assert.deepEqual(m.points,handles);
  assert.equal(m.peak,1);
  assert.equal(m.manual,true);
  let prev=handles[0];
  for(let i=1;i<=500;i++){
    const p=Trace.position(m,1+i/100);
    assert.ok(p.x<=prev.x);
    assert.ok(p.t<=3?p.y<prev.y:p.y>prev.y);
    prev=p;
  }
});
test('Manuel rettelse erstatter et automatisk spor med tre punkter',()=>{
  const m=Trace.create({x:.6,y:.75,t:2},8,[{x:.51,y:.44,t:2.1}],false,{height:.5,slope:-.21,k:.075});
  assert.deepEqual(Trace.position(m,2.1),{x:.51,y:.44,t:2.1});
  Trace.adjust(m,0,{x:.61,y:.76});
  assert.equal(m.measured,0);
  assert.equal(m.points.length,3);
  assert.equal(Trace.position(m,m.points[1].t).y,.25);
});
test('Automatisk spor følger begge koordinater, også efter toppunktet',()=>{
  const observed=[
    {x:.26,y:.69,t:.827},{x:.31,y:.5,t:.89},{x:.34,y:.36,t:1.04},
    {x:.40,y:.26,t:1.48},{x:.42,y:.24,t:1.82},{x:.435,y:.28,t:2.3}
  ];
  const m=Trace.create(start,5,observed,false,{height:.7,slope:.23,k:.1});
  assert.equal(m.measured,observed.length);
  assert.equal(m.landed,false);
  for(const p of observed)assert.deepEqual(Trace.position(m,p.t),p);
  assert.deepEqual(Trace.anchors(m)[1],observed[4]);
  assert.equal(Trace.anchors(m)[2].t,5);
  for(let i=1;i<m.points.length;i++){
    const a=m.points[i-1],b=m.points[i];
    for(let j=1;j<10;j++){
      const p=Trace.position(m,a.t+(b.t-a.t)*j/10);
      for(const key of ['x','y']){
        assert.ok(p[key]>=Math.min(a[key],b[key])&&p[key]<=Math.max(a[key],b[key]));
      }
    }
  }
});
test('Perspektiv ved hurtig start bevares mellem uregelmæssige billedtider',()=>{
  const flight={height:.53,slope:-.24,k:.072};
  function sample(dt){
    const rise=flight.height*dt/(dt+flight.k);
    return {t:start.t+dt,x:start.x+flight.slope*rise,y:start.y-rise};
  }
  const m=Trace.create(start,7,[.008,.03,.095,.15,.23,.33].map(sample),false,flight);
  for(const dt of [.004,.018,.052,.11,.21]){
    const actual=Trace.position(m,start.t+dt),expected=sample(dt);
    assert.ok(Math.hypot((actual.x-expected.x)*720,(actual.y-expected.y)*1280)<1);
  }
});
test('Billedet på skærmen bestemmer tiden ved variabel billedhastighed',()=>{
  const times=[0,.004,.012,.016,.024,.028];
  assert.equal(VideoInfo.frameTime(times,.011),.004);
  assert.equal(VideoInfo.frameTime(times,.012),.012);
  assert.equal(VideoInfo.frameTime(times,.5),.028);
  assert.equal(VideoInfo.frameTime(undefined,.011),.011);
});
test('Et stationært punkt og tilfældige pletter må ikke aflede sporet',()=>{
  const samples=[.024,.057,.091,.125,.158,.224,.29,.357,.45,.52].map((dt,i)=>{
    const rise=.6*dt/(dt+.09);
    return {t:start.t+dt,points:[
      {x:.35,y:.46,q:195},
      {x:.18+i*.003,y:i%2?.54:.3,q:180},
      {x:start.x+.2*rise,y:start.y-rise,q:95}
    ]};
  });
  const found=Impact.fit(start,start.t,samples,true);
  assert.deepEqual(found.start,start);
  assert.ok(found.observed.length>=8);
  for(const p of found.observed){
    assert.ok(Math.abs(p.x-start.x-.2*(start.y-p.y))<1e-6);
  }
  assert.equal(Impact.fit(start,start.t,samples.map(f=>({...f,points:f.points.slice(0,2)})),false),null);
});
test('Ingen falsk bevægelse i tom video eller en stillestående hvid plet',()=>{
  const frames=Array.from({length:60},(_,i)=>({t:i/30,balls:[{x:.4,y:.75,d:8,change:0}]}));
  assert.equal(Tracking.detect(frames,null),null);
  assert.equal(Tracking.detect(frames,start),null);
});
test('Et kraftigere klik må ikke skjule et senere træf i lyden',()=>{
  const scores=Array(450).fill(.002);
  assert.deepEqual(Impact.strikeTimes(scores,4.5),[]);
  scores[70]=14;scores[71]=8;scores[80]=2;scores[253]=.8;
  assert.deepEqual(Impact.strikeTimes(scores,4.5),[.7,2.53]);
});
test('Spredte målinger på en mulig kurve er ikke nok til en start',()=>{
  const samples=Array.from({length:10},(_,i)=>({t:start.t+(i+1)*.029,y:start.y-.04*(i+1)}));
  assert.equal(Impact.continuousLaunch({start,observed:samples},samples),true);
  const sparse=[samples[0],samples[1],samples[3],samples[8]];
  assert.equal(Impact.continuousLaunch({start,observed:sparse},samples),false);
});
test('Kameraet flytter sig, men først når bolden forlader græsset er der en mulig start',()=>{
  const w=256,h=384;
  function tee(x){
    const img=new Uint8Array(w*h).fill(44);
    if(x!=null)for(let y=-4;y<=4;y++)for(let dx=-4;dx<=4;dx++){
      if(dx*dx+y*y<=16)img[(288+y)*w+x+dx]=220;
    }
    return img;
  }
  const pre={...Motion.identity,e:-10/w},post={...Motion.identity,e:12/w};
  const a=tee(118),b=tee(128),still=tee(140),empty=tee(null);
  assert.deepEqual(Impact.origins(a,b,still,w,h,pre,post),[]);
  const [ball]=Impact.origins(a,b,empty,w,h,pre,post);
  assert.ok(ball&&Math.abs(ball.x-.5)<.01);
  assert.equal(Impact.departed(ball,b,still,w,h,post),false);
  assert.equal(Impact.departed(ball,b,empty,w,h,post),true);
});
test('Lydløs sporing afviser kameraryk, øvelsessving og kortvarige pletter',()=>{
  const frames=Array.from({length:34},(_,i)=>{
    const f=Math.min(1,Math.max(0,(i-8)/8));
    const pose={...Motion.identity,e:.015*f,f:-.10*f};
    const ball=Motion.project({x:.42,y:.8,d:6,change:i>8?120:0},pose);
    return {t:i/30,pose,balls:[ball]};
  });
  assert.equal(Tracking.detect(frames,null),null);
  const practice=frames.map((frame,i)=>{
    const balls=i>=9&&i<=11?[]:frame.balls.slice();
    if(i>=9&&i<=15)balls.push(Motion.project({x:.42,y:.8-(i-8)*.04,d:6,change:110},frame.pose));
    return {...frame,balls};
  });
  assert.equal(Tracking.detect(practice,null),null);
  const real=practice.map((frame,i)=>i<21?frame:{...frame,
    balls:[Motion.project({x:.42,y:.8-(i-20)*.04,d:6,change:110},frame.pose)]});
  const tracked=Tracking.detect(real,null);
  assert.ok(tracked);
  assert.equal(tracked.start.t,20/30);
  assert.ok(Math.abs(tracked.start.y-.70)<1e-8);
  assert.equal(Tracking.detect(real.slice(19),null),null);
  const stale=real.map((f,i)=>i<22?f:{...f,balls:f.balls.map(b=>({...b,change:0}))});
  assert.equal(Tracking.detect(stale,null),null);
});
test('Korte klip holder alle tidsmarkører inden for filmen',()=>{
  const m=Trace.create(start,.99,[{t:.85,x:.26,y:.78},{t:.98,x:.28,y:.70}]);
  assert.ok(m.points.every((p,i)=>p.t<=.99&&(!i||p.t>m.points[i-1].t)));
});
