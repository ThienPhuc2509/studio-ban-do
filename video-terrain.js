'use strict';

async function exportTerrainVideo({map,views,items,ratio,seconds,overview,signal,onProgress}){
 if(!window.maplibregl||!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream){
  throw new Error('Cần trình duyệt hỗ trợ WebGL và ghi WebM. Bạn có thể chọn chế độ Phối cảnh.');
 }
 const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));
 if(!mime)throw new Error('Trình duyệt chưa hỗ trợ ghi WebM.');
 const [width,height]={wide:[1280,720],tall:[720,1280],square:[720,720]}[ratio];
 const output=document.createElement('canvas');
 output.width=width;output.height=height;
 const ctx=output.getContext('2d',{alpha:false});
 const host=document.createElement('div');
 Object.assign(host.style,{position:'fixed',left:'-2000px',top:'0',width:width+'px',height:height+'px',pointerEvents:'none'});
 document.body.append(host);
 let scene,stream,recorder,frameId,cancelAnimation;
 const style=terrainStyle();
 const features=items.map(item=>{
  const coords=item.points.map(([lat,lng])=>[lng,lat]);
  const geometry=item.type==='area'?{type:'Polygon',coordinates:[[...coords,coords[0]]]}:
   item.type==='line'?{type:'LineString',coordinates:coords}:{type:'Point',coordinates:coords[0]};
  return {type:'Feature',geometry,properties:{color:item.color,width:item.width,kind:item.type,neon:!!item.neon}};
 });
 style.sources.drawing.data={type:'FeatureCollection',features};
 const bounds=new maplibregl.LngLatBounds();
 for(const item of items)for(const [lat,lng] of item.points)bounds.extend([lng,lat]);
 const labels=items.filter(item=>item.type==='marker'||(item.name&&(item.showName||item.type==='label'))).map(item=>{
  const extent=new maplibregl.LngLatBounds();
  for(const [lat,lng] of item.points)extent.extend([lng,lat]);
  return {...item,anchor:extent.getCenter()};
 });
 const clamp=t=>Math.max(0,Math.min(1,t));
 function overlay(progress){
  ctx.drawImage(scene.getCanvas(),0,0,width,height);
  for(const item of labels){
   const {x,y}=scene.project(item.anchor);
   if(x<0||x>width||y<25||y>height)continue;
   const opacity=clamp((progress-.25)*5);
   ctx.globalAlpha=opacity;
   if(item.type==='marker'){
    ctx.fillStyle=item.color;ctx.beginPath();ctx.moveTo(x,y);
    ctx.lineTo(x-8,y-12);ctx.arc(x,y-19,11,Math.PI*.77,Math.PI*2.23);
    ctx.closePath();ctx.fill();
    ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x,y-19,7.5,0,Math.PI*2);ctx.fill();
   }
   if(item.name&&(item.showName||item.type==='label')){
    const top=y-(item.type==='marker'?62:40);
    ctx.font='700 18px system-ui';
    const labelWidth=Math.min(width-20,ctx.measureText(item.name).width+22);
    const left=Math.max(10,Math.min(width-labelWidth-10,x-labelWidth/2));
    const metal=ctx.createLinearGradient(0,top,0,top+28);
    metal.addColorStop(0,'#f0dba8');metal.addColorStop(1,'#b59150');
    ctx.fillStyle=metal;ctx.fillRect(left,top,labelWidth,28);
    ctx.fillStyle='#2a2117';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(item.name,left+labelWidth/2,top+14,labelWidth-12);
   }
  }
  ctx.globalAlpha=1;
  ctx.font='12px system-ui';ctx.textAlign='right';ctx.textBaseline='alphabetic';
  const credit='Imagery © Esri, Maxar, Earthstar Geographics and the GIS User Community · Elevation © Mapzen / AWS';
  const size=Math.min(width-12,ctx.measureText(credit).width);
  ctx.fillStyle='#111a';ctx.fillRect(width-size-12,height-21,size+12,21);
  ctx.fillStyle='#fff';ctx.fillText(credit,width-6,height-6,size);
 }
 function waitIdle(){
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>finish(new Error('Ảnh vệ tinh hoặc địa hình tải quá lâu. Hãy thử lại.')),20000);
   const cancel=()=>finish(signal.reason);
   const idle=()=>finish();
   function finish(error){
    clearTimeout(timer);scene.off('idle',idle);signal.removeEventListener('abort',cancel);
    if(error)reject(error);else resolve();
   }
   scene.on('idle',idle);
   signal.addEventListener('abort',cancel,{once:true});
   if(signal.aborted)cancel();
   else scene.triggerRepaint();
  });
 }
 try{
  signal.throwIfAborted();
  onProgress(0,'Đang chuẩn bị bản đồ 3D…');
  const current=map.getCenter();
  try{
   scene=new maplibregl.Map({container:host,style,center:[current.lng,current.lat],
    zoom:Math.max(0,map.getZoom()-1),pitch:35,interactive:false,attributionControl:false,
    maxPitch:75,pixelRatio:1,fadeDuration:0,canvasContextAttributes:{preserveDrawingBuffer:true,antialias:true}});
  }catch(error){throw new Error('Không khởi tạo được WebGL. Hãy thử Chrome hoặc Edge với tăng tốc đồ họa, hoặc chọn Phối cảnh.')}
  let sourceError=false;
  scene.on('error',event=>{
   if(['satellite','elevation'].includes(event.sourceId)||/tile|failed to fetch/i.test(event.error?.message||''))sourceError=true;
  });
  const fitted=bounds.isEmpty()?null:scene.cameraForBounds(bounds,{padding:Math.round(Math.min(width,height)*.18),maxZoom:17});
  const center=fitted?.center??scene.getCenter();
  const zoom=fitted?.zoom??scene.getZoom();
  const stops=views.length>=2?views.map(view=>({
   center:[view.center[1],view.center[0]],zoom:Math.max(0,view.zoom-1),pitch:Number.isFinite(view.pitch)?Math.max(0,Math.min(75,view.pitch)):44,bearing:Number.isFinite(view.bearing)?view.bearing:-12
  })):[
   {center,zoom:Math.max(0,zoom-.8),pitch:24,bearing:-22},
   {center,zoom,pitch:47,bearing:-8},
   {center,zoom:Math.max(0,zoom-.15),pitch:50,bearing:15}
  ];
  if(overview)stops.unshift({...stops[0],zoom:Math.min(4,stops[0].zoom),pitch:14,bearing:0});
  scene.jumpTo(stops[0]);
  await waitIdle();
  if(sourceError)throw new Error('Không tải đủ ảnh vệ tinh hoặc địa hình 3D để ghi video.');
  for(const [layer,property] of [['outlines','line-opacity'],['glow','line-opacity'],['areas','fill-opacity']])scene.setPaintProperty(layer,property,0);
  await waitIdle();
  stream=output.captureStream(30);
  recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:5000000});
  const chunks=[];
  const recorded=new Promise((resolve,reject)=>{
   recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
   recorder.onstop=()=>resolve();
   recorder.onerror=()=>reject(new Error('Trình duyệt gặp lỗi khi ghi WebM.'));
  });
  let progress=0;
  scene.on('render',()=>overlay(progress));
  overlay(0);
  recorder.start();
  const animate=new Promise((resolve,reject)=>{
   cancelAnimation=()=>reject(signal.reason);
   signal.addEventListener('abort',cancelAnimation,{once:true});
   const started=performance.now();
   function tick(now){
    try{
     signal.throwIfAborted();
     progress=clamp((now-started)/(seconds*1000));
     const index=Math.min(stops.length-2,Math.floor(progress*(stops.length-1)));
     const position=progress*(stops.length-1)-index;
     const t=position*position*(3-2*position);
     const a=stops[index],b=stops[index+1];
     const mix=(x,y)=>x+(y-x)*t;
     const angle=(x,y)=>x+((((y-x+180)%360)+360)%360-180)*t;
     const left=maplibregl.LngLat.convert(a.center),right=maplibregl.LngLat.convert(b.center);
     scene.jumpTo({center:[angle(left.lng,right.lng),mix(left.lat,right.lat)],zoom:mix(a.zoom,b.zoom),pitch:mix(a.pitch,b.pitch),bearing:angle(a.bearing,b.bearing)});
     const reveal=clamp((progress-.16)*4);
     scene.setPaintProperty('outlines','line-opacity',.94*reveal);
     scene.setPaintProperty('glow','line-opacity',.19*reveal);
     scene.setPaintProperty('areas','fill-opacity',.06*reveal);
     onProgress(progress,'Đang ghi video 3D… '+Math.round(progress*100)+'%');
     if(progress<1)frameId=requestAnimationFrame(tick);
     else scene.once('render',()=>resolve());
    }catch(error){reject(error)}
   }
   frameId=requestAnimationFrame(tick);
  });
  await Promise.race([animate,recorded]);
  signal.throwIfAborted();
  if(recorder.state!=='inactive')recorder.stop();
  await recorded;
  if(sourceError)throw new Error('Một số ô ảnh 3D tải lỗi trong lúc ghi. Hãy thử lại.');
  if(!chunks.length)throw new Error('Trình duyệt chưa ghi được khung hình nào.');
  return {blob:new Blob(chunks,{type:recorder.mimeType||mime}),extension:'webm'};
 }finally{
  cancelAnimationFrame(frameId);
  if(cancelAnimation)signal.removeEventListener('abort',cancelAnimation);
  if(recorder&&recorder.state!=='inactive')recorder.stop();
  stream?.getTracks().forEach(track=>track.stop());
  scene?.remove();
  host.remove();
 }
}
