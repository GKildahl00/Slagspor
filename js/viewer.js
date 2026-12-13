// The viewport is independent of the trace, the media clock and the encoder.
// Store the centre in video coordinates so resizing never loses the chosen area.
const Viewer=(()=>{
  const {clamp}=Trace;
  const point=e=>({x:e.clientX,y:e.clientY});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const middle=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  const relative=(p,r)=>({x:(p.x-r.left)/r.width,y:(p.y-r.top)/r.height});

  function create({viewer,stage,button,enabled,play,hitTest,beginDrag,moveDrag,endDrag}){
    const pointers=new Map();
    let scale=1,applied=1,cx=.5,cy=.5;
    let single=null,pinch=null,hold=null;

    function render(){
      const zoom=enabled()?scale:1;
      const box=viewer.getBoundingClientRect(),r=stage.getBoundingClientRect();
      if(!r.width||!r.height)return;
      // Centre a letterboxed axis. Otherwise stop at the edge of the video.
      const limitX=Math.max(0,(zoom-box.width*applied/r.width)/2);
      const limitY=Math.max(0,(zoom-box.height*applied/r.height)/2);
      const x=clamp((.5-cx)*zoom,-limitX,limitX);
      const y=clamp((.5-cy)*zoom,-limitY,limitY);
      stage.style.transform=zoom>1?`translate(${x*100}%,${y*100}%) scale(${zoom})`:'';
      stage.style.setProperty('--marker-scale',1/zoom);
      applied=zoom;
      viewer.classList.toggle('zoomed',zoom>1);
      button.title=zoom>1?'Reset zoom to 1×':'Zoom in';
      button.setAttribute('aria-label',button.title);
    }

    // Keep the video point under the fingers as their distance and midpoint
    // change. Use the actual transformed rectangle for every new gesture.
    function focus(anchor,p,next){
      const box=viewer.getBoundingClientRect(),r=stage.getBoundingClientRect();
      scale=clamp(next,1,6);
      cx=scale===1 ? .5 : anchor.x-(p.x-box.left-box.width/2)*applied/(r.width*scale);
      cy=scale===1 ? .5 : anchor.y-(p.y-box.top-box.height/2)*applied/(r.height*scale);
      render();
    }

    function stop(undo=false){
      clearTimeout(hold);
      if(single?.editing)endDrag(undo);
      single=pinch=null;
      for(const id of pointers.keys()){
        if(viewer.hasPointerCapture(id))viewer.releasePointerCapture(id);
      }
      pointers.clear();
    }
    function reset(){
      stop();
      scale=1;cx=cy=.5;
      render();
    }
    button.onclick=()=>{
      if(!enabled())return;
      if(scale>1){reset();return}
      scale=2;render();
    };
    // Keep Safari's native page gesture outside the video viewport.
    viewer.addEventListener('gesturestart',e=>{if(enabled())e.preventDefault()},{passive:false});
    viewer.addEventListener('wheel',e=>{
      if(!enabled()||pointers.size||!e.deltaY)return;
      e.preventDefault();
      const p=point(e),dy=e.deltaY*(e.deltaMode===0?1:16);
      focus(relative(p,stage.getBoundingClientRect()),p,scale*Math.exp(-dy*.003));
    },{passive:false});

    function startEdit(){
      clearTimeout(hold);
      single.editing=true;
      beginDrag(single.start,single.hit);
    }
    viewer.addEventListener('pointerdown',e=>{
      if(!enabled()||e.button!==0||pointers.size>=2)return;
      e.preventDefault();
      const p=point(e),r=stage.getBoundingClientRect();
      viewer.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,p);
      if(pointers.size===2){
        clearTimeout(hold);
        // A second finger can land just after a marker starts moving.
        // Roll back that edit, including the original measured path.
        if(single?.editing)endDrag(true);
        single=null;
        const [a,b]=pointers.values();
        pinch={scale,span:Math.max(1,distance(a,b)),anchor:relative(middle(a,b),r)};
        return;
      }
      const anchor=relative(p,r);
      const inside=anchor.x>=0&&anchor.x<=1&&anchor.y>=0&&anchor.y<=1;
      const editable=inside&&stage.classList.contains('interactive');
      const hit=editable?hitTest(p,r):null;
      single={start:p,anchor,inside,editable,hit,moved:false,editing:false};
      if(!editable)return;
      // When zoomed, only a marker starts an immediate edit. A tap can
      // still place a point, but even a slow drag on empty space pans.
      if(hit||scale===1&&e.pointerType!=='touch')startEdit();
      else if(scale===1)hold=setTimeout(startEdit,220);
    });
    viewer.addEventListener('pointermove',e=>{
      if(!pointers.has(e.pointerId))return;
      const p=point(e);
      pointers.set(e.pointerId,p);
      if(pinch){
        const [a,b]=pointers.values();
        focus(pinch.anchor,middle(a,b),pinch.scale*distance(a,b)/pinch.span);
        return;
      }
      if(!single)return;
      if(!single.moved&&distance(single.start,p)<(single.editing?2:5))return;
      single.moved=true;
      clearTimeout(hold);
      if(single.editable&&!single.editing&&scale===1)startEdit();
      if(single.editing)moveDrag(p);
      else if(scale>1)focus(single.anchor,p,scale);
    });
    viewer.addEventListener('pointerup',e=>{
      if(!pointers.delete(e.pointerId))return;
      clearTimeout(hold);
      // Once a pinch ends, ignore the remaining finger until it lifts.
      pinch=null;
      if(!single)return;
      if(!single.editing&&!single.moved&&single.editable)startEdit();
      if(single.editing)endDrag();
      else if(!single.moved&&single.inside)play();
      single=null;
    });
    for(const name of ['pointercancel','lostpointercapture']){
      viewer.addEventListener(name,e=>{if(pointers.has(e.pointerId))stop(true)});
    }
    window.addEventListener('blur',()=>stop(true));
    document.addEventListener('visibilitychange',()=>stop(true));
    return {render,reset,stop};
  }
  return {create};
})();
