'use strict';

async function exportMapVideo({map, views, items, base, ratio, seconds, overview=false, signal, onProgress}) {
 const canvas=document.createElement('canvas');
 [canvas.width,canvas.height]={wide:[1280,720],tall:[720,1280],square:[720,720]}[ratio];
 if(!canvas.captureStream||!window.MediaRecorder)throw new Error('Trình duyệt chưa hỗ trợ xuất video. Hãy mở bằng Chrome hoặc Edge.');
 const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm']
  .find(type=>MediaRecorder.isTypeSupported(type));
 if(!mime)throw new Error('Trình duyệt chưa hỗ trợ định dạng video. Hãy mở bằng Chrome hoặc Edge.');
 const {width,height}=canvas;
 const output=canvas.getContext('2d',{alpha:false});
 const scene=document.createElement('canvas');
 scene.width=Math.ceil(width*1.55);
 scene.height=height;
 const ctx=scene.getContext('2d',{alpha:false});
 const project=point=>map.project(point,0);
 const features=items.map(item=>({...item,coordinates:item.points.map(project)}));
 const start={point:project(map.getCenter()),zoom:map.getZoom()};
 const stops=views.length>=2?views.map(view=>({point:project(view.center),zoom:view.zoom})):[];
 if(!stops.length){
  const bounds=L.bounds(features.flatMap(feature=>feature.coordinates));
  const point=bounds.isValid()?bounds.getCenter():start.point;
  const extent=bounds.isValid()?bounds.getSize():L.point(0,0);
  const fitting=Math.min(Math.log2(width*.68/extent.x),Math.log2(height*.68/extent.y));
  const zoom=Math.max(0,Math.min(19,start.zoom+1.5,fitting));
  stops.push({point,zoom:Math.max(0,zoom-1.3)},{point,zoom});
 }
 const cache=new Map();
 const abort=()=>signal.throwIfAborted();
 const overviewPart=overview?Math.min(2.5,seconds*.22)/seconds:0;
 function framing(point,zoom){
  const scale=2**zoom;
  return {point,scale,left:point.x*scale-scene.width/2,top:point.y*scale-height/2,z:Math.min(base==='satellite'?18:19,Math.floor(zoom))};
 }
 function camera(progress){
  if(progress<overviewPart){
   const zoom=Math.min(stops[0].zoom,4+progress/overviewPart*.55);
   return {...framing(stops[0].point,zoom),overview:true};
  }
  progress=(progress-overviewPart)/(1-overviewPart);
  const position=progress*(stops.length-1);
  const index=Math.min(stops.length-2,Math.floor(position));
  const mix=position-index;
  const t=mix*mix*(3-2*mix);
  const a=stops[index],b=stops[index+1];
  let dx=b.point.x-a.point.x;
  if(Math.abs(dx)>128)dx-=Math.sign(dx)*256;
  const point=L.point(a.point.x+dx*t,a.point.y+(b.point.y-a.point.y)*t);
  return framing(point,a.zoom+(b.zoom-a.zoom)*t);
 }
 function visibleTiles(frame){
  const size=256*frame.scale/2**frame.z;
  const count=2**frame.z;
  const tiles=[];
  for(let y=Math.max(0,Math.floor(frame.top/size));y<Math.min(count,Math.ceil((frame.top+height)/size));y++){
   for(let x=Math.floor(frame.left/size);x<Math.ceil((frame.left+scene.width)/size);x++){
    const wrapped=((x%count)+count)%count;
    const path=base==='satellite'
     ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/'+frame.z+'/'+y+'/'+wrapped
     : 'https://tile.openstreetmap.org/'+frame.z+'/'+wrapped+'/'+y+'.png';
    tiles.push({path,x:x*size-frame.left,y:y*size-frame.top,size});
   }
  }
  return tiles;
 }
 async function loadTile(path){
  const image=new Image();
  image.crossOrigin='anonymous';
  await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>finish(new Error('Bản đồ tải quá lâu. Hãy thử lại.')),12000);
   const cancel=()=>finish(signal.reason);
   function finish(error){
    clearTimeout(timeout);
    signal.removeEventListener('abort',cancel);
    image.onload=null;image.onerror=null;
    if(error){image.removeAttribute('src');reject(error)}else resolve();
   }
   signal.addEventListener('abort',cancel,{once:true});
   image.onload=()=>finish();
   image.onerror=()=>finish(new Error('Không tải được nền bản đồ để xuất. Hãy thử đổi nền hoặc kiểm tra kết nối.'));
   image.src=path;
  });
  cache.set(path,image);
 }
 const fps=30;
 const frames=Array.from({length:seconds*fps+1},(_,i)=>{
  const frame=camera(i/(seconds*fps));
  return {...frame,tiles:visibleTiles(frame)};
 });
 const paths=[...new Set(frames.flatMap(frame=>frame.tiles.map(tile=>tile.path)))];
 if(paths.length>240)throw new Error('Hành trình quá rộng để xuất. Hãy chọn các góc nhìn gần nhau hơn.');
 for(let i=0;i<paths.length;i+=10){
  abort();
  onProgress(i/paths.length*.25,'Đang tải nền bản đồ…');
  await Promise.all(paths.slice(i,i+10).map(loadTile));
 }
 function draw(frame){
  ctx.fillStyle='#263837';
  ctx.fillRect(0,0,scene.width,height);
  const captions=[];
  const pins=[];
  for(const tile of frame.tiles)ctx.drawImage(cache.get(tile.path),tile.x,tile.y,tile.size,tile.size);
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const item of features){
   const coordinates=item.coordinates.map(p=>{
    const dx=p.x-frame.point.x;
    const wrapped=dx-256*Math.round(dx/256);
    return [wrapped*frame.scale+scene.width/2,p.y*frame.scale-frame.top];
   });
   ctx.beginPath();
   ctx.strokeStyle=item.color;
   ctx.fillStyle=item.color;
   ctx.lineWidth=Math.max(1,item.width*(frame.overview?.6:.85));
   if(item.type==='area'||item.type==='line'){
    coordinates.forEach(([x,y],index)=>index===0?ctx.moveTo(x,y):ctx.lineTo(x,y));
    if(item.type==='area'){
     ctx.closePath();ctx.globalAlpha=.08;ctx.fill();ctx.globalAlpha=1;
    }
    if(item.neon){
     ctx.save();
     ctx.shadowColor=item.color;
     ctx.shadowBlur=(item.glow??10)*.5;
     ctx.lineWidth+=1;
     ctx.stroke();
     ctx.restore();
    }
    ctx.stroke();
   }else if(item.type==='marker'){
    pins.push({point:coordinates[0],color:item.color});
   }else{
    ctx.arc(...coordinates[0],7,0,Math.PI*2);
    ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
   }
   if(!frame.overview&&(item.showName||item.type==='label')&&item.name){
    const x=coordinates.reduce((sum,p)=>sum+p[0],0)/coordinates.length;
    const y=coordinates.reduce((sum,p)=>sum+p[1],0)/coordinates.length-15;
    captions.push({x,y:y-(item.type==='marker'?24:0),name:item.name});
   }
  }
  // A planar perspective transform compresses distant rows and widens foreground rows.
  const tilt=frame.overview?.15:.36;
  const perspective=y=>1/(1+tilt-tilt*y/height);
  function screenY(y){return height*(y/height)*perspective(y)}
  for(let y=0;y<height;y+=4){
   const next=Math.min(y+4,height);
   const scale=perspective((y+next)/2);
   const top=screenY(y),bottom=screenY(next);
   const span=scene.width*scale;
   output.drawImage(scene,0,y,scene.width,next-y,(width-span)/2,top,span,bottom-top+1);
  }
  for(const {point:[x,y],color} of pins){
   if(y<0||y>height)continue;
   const px=width/2+(x-scene.width/2)*perspective(y);
   const py=screenY(y);
   output.fillStyle=color;
   output.beginPath();
   output.moveTo(px,py);
   output.lineTo(px-8,py-12);
   output.arc(px,py-19,11,Math.PI*.77,Math.PI*2.23);
   output.closePath();
   output.fill();
   output.fillStyle='#fff';
   output.beginPath();
   output.arc(px,py-19,7.5,0,Math.PI*2);
   output.fill();
  }
  for(const {x,y,name} of captions){
   if(y<0||y>height)continue;
   const px=width/2+(x-scene.width/2)*perspective(y);
   const py=screenY(y);
   output.font='700 19px system-ui';
   output.textAlign='center';output.textBaseline='middle';
   const labelWidth=Math.min(width-20,output.measureText(name).width+32);
   const metal=output.createLinearGradient(0,py-17,0,py+17);
   metal.addColorStop(0,'#fef1ca');metal.addColorStop(.45,'#d9bd78');
   metal.addColorStop(.55,'#a17d37');metal.addColorStop(1,'#e9cd88');
   output.fillStyle='#241a11';
   output.fillRect(px-labelWidth/2-2,py-18,labelWidth+4,36);
   output.fillStyle=metal;
   output.fillRect(px-labelWidth/2,py-16,labelWidth,32);
   output.fillStyle='#251a0e';
   output.fillText(name,px,py,labelWidth-18);
  }
  const credit=base==='satellite'?'Imagery © Esri, Maxar, Earthstar Geographics and the GIS User Community':'© OpenStreetMap contributors';
  output.font='12px system-ui';output.textAlign='right';output.textBaseline='alphabetic';
  const creditWidth=output.measureText(credit).width;
  output.fillStyle='#101515db';output.fillRect(width-creditWidth-12,height-22,creditWidth+12,22);
  output.fillStyle='#fff';output.fillText(credit,width-6,height-7);
 }
 abort();
 draw(frames[0]);
 const stream=canvas.captureStream(fps);
 let recorder,frameId,cancel;
 try{
  recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:5000000});
  const chunks=[];
  const recorded=new Promise((resolve,reject)=>{
   recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
   recorder.onstop=()=>resolve(chunks);
   recorder.onerror=()=>reject(new Error('Trình duyệt gặp lỗi khi mã hóa video.'));
  });
  const animation=new Promise((resolve,reject)=>{
   cancel=()=>{cancelAnimationFrame(frameId);reject(signal.reason)};
   signal.addEventListener('abort',cancel,{once:true});
   const began=performance.now();
   function tick(now){
    const progress=Math.min(1,(now-began)/(seconds*1000));
    draw(frames[Math.floor(progress*(frames.length-1))]);
    onProgress(.25+.75*progress,'Đang tạo video… '+Math.round(progress*100)+'%');
    if(progress<1)frameId=requestAnimationFrame(tick);
    else resolve();
   }
   recorder.start();
   frameId=requestAnimationFrame(tick);
  });
  await Promise.race([animation,recorded]);
  abort();
  if(recorder.state!=='inactive')recorder.stop();
  await recorded;
  if(!chunks.length)throw new Error('Video chưa ghi được dữ liệu. Hãy giữ tab mở và thử lại.');
  const type=recorder.mimeType||mime;
  return {blob:new Blob(chunks,{type}),extension:'webm'};
 }finally{
  cancelAnimationFrame(frameId);
  if(cancel)signal.removeEventListener('abort',cancel);
  if(recorder&&recorder.state!=='inactive')recorder.stop();
  stream.getTracks().forEach(track=>track.stop());
 }
}
