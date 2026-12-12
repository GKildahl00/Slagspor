// Read the video track's timing table. Screen refresh and export frame rates
// say nothing about the original recording. Skip the media payload entirely.
const VideoInfo=(()=>{
  function tag(view,at){
    return String.fromCharCode(...new Uint8Array(view.buffer,view.byteOffset+at,4));
  }
  function header(v,at,end){
    if(at+8>end)return null;
    let size=v.getUint32(at),offset=8;
    if(size===1){
      if(at+16>end)return null;
      size=v.getUint32(at+8)*4294967296+v.getUint32(at+12);offset=16;
    }
    if(!size)size=end-at;
    if(size<offset||at+size>end)return null;
    return {type:tag(v,at+4),start:at+offset,end:at+size};
  }
  function children(v,box,type){
    const list=[];
    for(let i=box.start;i<box.end;){
      const b=header(v,i,box.end);if(!b)break;
      if(b.type===type)list.push(b);
      i=b.end;
    }
    return list;
  }
  function movie(buffer){
    const v=new DataView(buffer);
    const child=(p,type)=>children(v,p,type)[0];
    const root={start:0,end:v.byteLength},mvhd=child(root,'mvhd');
    for(const track of children(v,root,'trak')){
      const media=child(track,'mdia');if(!media)continue;
      const handler=child(media,'hdlr');
      if(!handler||tag(v,handler.start+8)!=='vide')continue;
      const head=child(media,'mdhd'),info=child(media,'minf');
      if(!head||!info)continue;
      const scale=v.getUint32(head.start+(v.getUint8(head.start)===1?20:12));
      const samples=child(info,'stbl');if(!samples)continue;
      const timing=child(samples,'stts'),desc=child(samples,'stsd');
      const id=desc&&desc.end>=desc.start+16?tag(v,desc.start+12):'';
      const codec=({avc1:'H.264',avc3:'H.264',hvc1:'HEVC',hev1:'HEVC',av01:'AV1',vp09:'VP9'})[id]||id;
      if(!timing||!scale)return {codec};
      let count=0,ticks=0;
      const n=v.getUint32(timing.start+4);
      if(timing.start+8+n*8>timing.end)return {codec};
      for(let j=0;j<n;j++){
        const index=timing.start+8+j*8,frames=v.getUint32(index);
        count+=frames;ticks+=frames*v.getUint32(index+4);
      }
      const fps=count*scale/ticks;
      if(!(fps>=1&&fps<=1000))return {codec};
      if(count>300000)return {codec,fps,count};
      // Respect trimmed footage and composition offsets (reordered frames).
      const edts=child(track,'edts'),edit=edts&&child(edts,'elst');
      let start=0,end=ticks;
      if(edit&&mvhd){
        if(v.getUint32(edit.start+4)!==1||v.getUint8(edit.start)!==0)return {codec,fps,count};
        const movieScale=v.getUint32(mvhd.start+(v.getUint8(mvhd.start)===1?20:12));
        start=v.getInt32(edit.start+12);
        if(start<0||!movieScale||v.getUint32(edit.start+16)!==65536)return {codec,fps,count};
        end=start+v.getUint32(edit.start+8)*scale/movieScale;
      }
      const times=[];
      let tick=0;
      for(let j=0;j<n;j++){
        const i=timing.start+8+j*8,delta=v.getUint32(i+4);
        for(let k=0;k<v.getUint32(i);k++){times.push(tick);tick+=delta}
      }
      const offsets=child(samples,'ctts');
      if(offsets){
        let frame=0;
        // Some cameras store negative offsets even in a version-zero table.
        for(let i=offsets.start+8;i+8<=offsets.end&&frame<count;i+=8){
          const delta=v.getInt32(i+4);
          for(let k=0;k<v.getUint32(i)&&frame<count;k++)times[frame++]+=delta;
        }
        times.sort((a,b)=>a-b);
      }
      const displayed=times.filter(t=>t>=start&&t<end).map(t=>(t-start)/scale);
      if(!displayed.length)return {codec,fps,count};
      return {codec,fps:displayed.length*scale/(end-start),count:displayed.length,times:displayed};
    }
    return {};
  }
  async function read(file){
    try{
      let at=0;
      for(let i=0;i<256&&at+8<=file.size;i++){
        const v=new DataView(await file.slice(at,at+16).arrayBuffer());
        const b=header(v,0,file.size-at);
        if(!b)break;
        if(b.type==='moov'){
          if(b.end-b.start>16*1024*1024)break;
          return movie(await file.slice(at+b.start,at+b.end).arrayBuffer());
        }
        at+=b.end;
      }
    }catch{ /* Playback still works for formats with no readable timing table. */ }
    return {};
  }
  // A seek between two presentation timestamps still shows the earlier frame.
  function frameIndex(times,t){
    let low=0,high=times.length;
    while(low<high){
      const i=(low+high)>>1;
      if(times[i]<=t+.00005)low=i+1;else high=i;
    }
    return Math.max(0,low-1);
  }
  function frameTime(times,t){
    return times?.length ? times[frameIndex(times,t)] : t;
  }
  function rows(file,video,details){
    const w=video.videoWidth,h=video.videoHeight,rate=details.fps;
    const side=Math.min(w,h),long=Math.max(w,h);
    const quality=side>=2160&&long>=3840?'4K UHD':side>=1080&&long>=1920?'Full HD':side>=720&&long>=1280?'HD':side<720?'SD':'';
    const format=file.name.includes('.')?file.name.split('.').pop().toUpperCase():file.type;
    return [
      ['File',file.name],['Resolution',w+' × '+h+' px'+(quality?' · '+quality:'')],
      ['Frame rate',rate?Number(rate.toFixed(2))+' fps (average)':'Unavailable'],
      ['Duration',video.duration.toFixed(2)+' s'],
      ['Frames',details.count?.toLocaleString('en-GB')],
      ['Format',[format,details.codec].filter(Boolean).join(' · ')],
      ['File size',(file.size/1e6).toFixed(2)+' MB'],
      ['Overall bit rate',(8*file.size/video.duration/1e6).toFixed(1)+' Mb/s']
    ].filter(r=>!!r[1]);
  }
  return {read,rows,frameIndex,frameTime};
})();
if(typeof module!=='undefined')module.exports=VideoInfo;
