'use strict';

const drawControl=id=>document.getElementById(id);
const drawingMode=()=>drawControl('drawMode').value;
const draft=[];
const undoDrawing=[];
let routing=false;

function groundCoordinates(event){
 const rect=compositeCanvas.getBoundingClientRect();
 if(!rect.width||!rect.height)return null;
 const u=2*(event.clientX-rect.left)/rect.width-1;
 const v=1-2*(event.clientY-rect.top)/rect.height;
 const m=mvpMatrix,y=.003;
 const a=m[0]-u*m[3],b=m[8]-u*m[11];
 const c=m[1]-v*m[3],d=m[9]-v*m[11];
 const r=u*(m[7]*y+m[15])-(m[4]*y+m[12]);
 const s=v*(m[7]*y+m[15])-(m[5]*y+m[13]);
 const det=a*d-b*c;
 if(Math.abs(det)<1e-9)return null;
 const x=(r*d-b*s)/det,z=(a*s-r*c)/det;
 if(m[3]*x+m[7]*y+m[11]*z+m[15]<=0)return null;
 const [lng,lat]=tileToLngLat(x+originTile.x,z+originTile.y,REF_ZOOM);
 return Number.isFinite(lng)&&Math.abs(lat)<=85?[((lng+180)%360+360)%360-180,lat]:null;
}

function drawDraft(scale){
 const positions=draft.map(([lng,lat])=>projectToCanvas(lng,lat));
 if(!positions.length)return;
 ctx.save();
 ctx.strokeStyle='#fff';ctx.lineWidth=2*scale;ctx.setLineDash([5*scale,5*scale]);
 ctx.beginPath();
 positions.forEach(({x,y},i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
 if(drawingMode()==='area'&&positions.length>=3)ctx.closePath();
 ctx.stroke();
 ctx.fillStyle='#ffba70';
 for(const {x,y} of positions){ctx.beginPath();ctx.arc(x,y,4*scale,0,Math.PI*2);ctx.fill()}
 ctx.restore();
}

function drawStatus(message){
 drawControl('drawStatus').textContent=message;
 drawControl('drawFinish').disabled=routing||draft.length<(drawingMode()==='area'?3:2);
 drawControl('drawUndo').disabled=routing||(!draft.length&&!undoDrawing.length);
}

function syncDrawings(){
 const project=editorProject;
 state.coords=project.areas[0]?.coords??[];
 state.subPolygons=project.areas.slice(1).map(area=>area.coords);
 state.neighborhoodNames=project.areas.slice(1).map(area=>area.name);
 updateNeighborhoodDataStatus();
 state.showOffices=project.markers.length>0;
 drawControl('toggleOffices').checked=state.showOffices;
 drawControl('toggleOffices').previousElementSibling.textContent='Hiện ghim và nhãn dự án';
 drawControl('subPolyToggleRow').classList.toggle('hidden',!state.subPolygons.length);
 drawControl('subPolyLabel').textContent='Hiện vùng vẽ bổ sung';
 drawControl('vertexBadge').textContent=state.coords.length+' đỉnh ranh';
 drawControl('editorTransferStatus').textContent=project.areas.length+' vùng · '+project.routes.length+' tuyến · '+project.markers.length+' ghim';
 const shape=(record,type)=>({...record,type,points:record.coords.map(([lng,lat])=>[lat,lng])});
 const items=[...project.areas.map(r=>shape(r,'area')),...project.routes.map(r=>shape(r,'line')),
  ...project.markers.map(m=>({type:'marker',points:[[m.lat,m.lng]],name:m.name,showName:!!m.name,color:m.color}))];
 try{
  sessionStorage.setItem('studio-video-project-v1',JSON.stringify({items,view:{center:[camState.center[1],camState.center[0]],zoom:camState.zoom}}));
 }catch(error){showToast('Chưa lưu được bản vẽ để mở lại.', 'error')}
}

function commitDrawing(type,coords,name){
 if(!editorProject)editorProject={areas:[],routes:[],markers:[],center:camState.center.slice(),zoom:camState.zoom};
 const collection={area:'areas',line:'routes',marker:'markers'}[type];
 const color=NEON_PRESETS[state.neonKey].hex;
 const [lng,lat]=coords[0];
 editorProject[collection].push(type==='marker'?{lng,lat,name,color}:{coords,name,color,width:3,neon:true});
 undoDrawing.push(collection);
 syncDrawings();
 draft.length=0;
 drawControl('drawMode').value='pan';
 compositeCanvas.style.cursor='';
 drawStatus('Đã thêm '+name+'.');
}

function drawingName(fallback){return drawControl('drawName').value.trim()||fallback}

drawControl('drawMode').onchange=()=>{
 draft.length=0;
 compositeCanvas.style.cursor=drawingMode()==='pan'?'':'crosshair';
 drawStatus({pan:'Kéo để di chuyển.',area:'Chọn ít nhất 3 điểm rồi bấm Hoàn tất.',marker:'Bấm vị trí muốn ghim.',line:'Chọn điểm đầu và điểm đến rồi bấm Hoàn tất.'}[drawingMode()]);
};
drawControl('drawFinish').onclick=async()=>{
 const mode=drawingMode();
 if(routing||state.isPlaying||state.isRecording)return;
 if(mode==='area'&&draft.length>=3){commitDrawing('area',draft.slice(),drawingName('Vùng dự án'));return}
 if(mode!=='line'||draft.length<2)return;
 const waypoints=draft.map(p=>p.map(n=>n.toFixed(6)).join(',')).join(';');
 const name=drawingName('Tuyến kết nối');
 routing=true;
 drawControl('drawMode').disabled=true;
 drawStatus('Đang tìm tuyến ô tô…');
 try{
  const response=await fetch('https://routing.openstreetmap.de/routed-car/route/v1/driving/'+waypoints+'?overview=full&geometries=geojson',{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error();
  const result=await response.json();
  const points=result.routes?.[0]?.geometry?.coordinates;
  if(result.code!=='Ok'||!Array.isArray(points)||points.length<2)throw new Error();
  if(state.isPlaying||state.isRecording){drawStatus('Hãy dừng video rồi thử tìm tuyến lại.');return}
  commitDrawing('line',points,name);
 }catch(error){
  drawStatus('Chưa tìm được tuyến. Hãy đặt điểm gần đường ô tô rồi thử lại.');
 }finally{
  routing=false;
  drawControl('drawMode').disabled=false;
  drawStatus(drawControl('drawStatus').textContent);
 }
};
drawControl('drawUndo').onclick=()=>{
 if(routing||state.isPlaying||state.isRecording)return;
 if(draft.length)draft.pop();
 else if(undoDrawing.length){editorProject[undoDrawing.pop()].pop();syncDrawings()}
 drawStatus('Đã hoàn tác.');
};
compositeCanvas.addEventListener('click',event=>{
 const mode=drawingMode();
 if(mode==='pan'||routing||!gl||state.isPlaying||state.isRecording||event.shiftKey)return;
 const point=groundCoordinates(event);
 if(!point){drawStatus('Hãy chọn một vị trí trên mặt bản đồ.');return}
 if(mode==='marker'){commitDrawing('marker',[point],drawingName('Địa điểm'));return}
 if(mode==='line'&&draft.length>=25){drawStatus('Tối đa 25 điểm dẫn đường.');return}
 draft.push(point);
 drawStatus(draft.length+' điểm đã chọn.');
});
