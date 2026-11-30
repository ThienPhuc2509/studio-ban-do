'use strict';

let terrainMap;
let terrainMarkers=[];
let terrainItems=[];
let terrainStart;

function terrainStyle(){
 return {
  version:8,
  sources:{
   satellite:{
    type:'raster',tileSize:256,maxzoom:18,
    tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution:'Imagery © Esri, Maxar, Earthstar Geographics and the GIS User Community'
   },
   elevation:{
    type:'raster-dem',tileSize:256,maxzoom:15,encoding:'terrarium',
    tiles:['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    attribution:'Elevation © Mapzen / AWS Open Data'
   },
   drawing:{type:'geojson',data:{type:'FeatureCollection',features:[]}}
  },
  terrain:{source:'elevation',exaggeration:1.12},
  layers:[
   {id:'satellite',source:'satellite',type:'raster',paint:{'raster-saturation':-.06,'raster-contrast':.12,'raster-brightness-max':.96}},
   {id:'areas',source:'drawing',type:'fill',filter:['==',['geometry-type'],'Polygon'],paint:{'fill-color':['get','color'],'fill-opacity':.06}},
   {id:'glow',source:'drawing',type:'line',filter:['==',['get','neon'],true],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':['get','color'],'line-width':['+',['get','width'],3],'line-blur':2,'line-opacity':.19}},
   {id:'outlines',source:'drawing',type:'line',layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':['get','color'],'line-width':['get','width'],'line-opacity':.94}},
   {id:'points',source:'drawing',type:'circle',filter:['all',['==',['geometry-type'],'Point'],['!=',['get','kind'],'marker']],paint:{'circle-color':['get','color'],'circle-radius':4}}
  ]
 };
}

function refreshTerrain(items){
 if(Array.isArray(items))terrainItems=items;
 if(!terrainMap?.getSource('drawing'))return;
 const coordinates=item=>item.points.map(([lat,lng])=>[lng,lat]);
 const features=terrainItems.map(item=>{
  const positions=coordinates(item);
  let geometry={type:'Point',coordinates:positions[0]};
  if(item.type==='line')geometry={type:'LineString',coordinates:positions};
  if(item.type==='area')geometry={type:'Polygon',coordinates:[[...positions,positions[0]]]};
  return {type:'Feature',geometry,properties:{color:item.color,width:item.width,neon:!!item.neon,kind:item.type}};
 });
 terrainMap.getSource('drawing').setData({type:'FeatureCollection',features});
 terrainMarkers.forEach(marker=>marker.remove());
 terrainMarkers=terrainItems.flatMap(item=>{
  const positions=coordinates(item);
  const center=new maplibregl.LngLatBounds(positions[0],positions[0]);
  positions.forEach(position=>center.extend(position));
  const location=center.getCenter();
  const markers=[];
  if(item.type==='marker'){
   const pin=document.createElement('span');
   pin.className='terrain-pin';
   pin.style.setProperty('--pin-color',item.color);
   pin.setAttribute('aria-label',item.name||'Ghim địa điểm');
   markers.push(new maplibregl.Marker({element:pin,anchor:'bottom'}).setLngLat(location).addTo(terrainMap));
  }
  if(item.name&&(item.showName||item.type==='label')){
   const label=document.createElement('span');
   label.className='terrain-label';
   label.textContent=item.name;
   markers.push(new maplibregl.Marker({element:label,anchor:'bottom',offset:[0,item.type==='marker'?-34:-8]})
    .setLngLat(location).addTo(terrainMap));
  }
  return markers;
 });
}

function openTerrain(view,items){
 if(!window.maplibregl)throw new Error('Chưa tải được bộ bản đồ 3D. Hãy tải lại trang.');
 const host=document.getElementById('terrainMap');
 const [lat,lng]=view.center;
 terrainStart={center:[lng,lat],zoom:Math.max(0,view.zoom-1),pitch:46,bearing:-12};
 terrainItems=items;
 host.hidden=false;
 document.getElementById('terrainControls').hidden=false;
 try{
  terrainMap=new maplibregl.Map({
   container:host,style:terrainStyle(),...terrainStart,maxPitch:75,maxZoom:20,
   canvasContextAttributes:{antialias:true}
  });
  terrainMap.addControl(new maplibregl.NavigationControl({visualizePitch:true}),'bottom-right');
  terrainMap.on('load',refreshTerrain);
  let reported=false;
  terrainMap.on('error',()=>{
   if(reported)return;
   reported=true;
   document.getElementById('status').textContent='Một số ô ảnh hoặc địa hình 3D chưa tải được.';
  });
 }catch(error){
  closeTerrain();
  throw new Error('Trình duyệt chưa khởi tạo được bản đồ 3D. Kiểm tra WebGL và tăng tốc đồ họa.');
 }
}

function closeTerrain(){
 const view=terrainMap?{center:terrainMap.getCenter(),zoom:Math.min(19,terrainMap.getZoom()+1)}:null;
 terrainMarkers.forEach(marker=>marker.remove());
 terrainMarkers=[];
 terrainMap?.remove();
 terrainMap=null;
 document.getElementById('terrainMap').hidden=true;
 document.getElementById('terrainControls').hidden=true;
 return view;
}

function resetTerrain(){
 terrainMap?.easeTo({...terrainStart,duration:750});
}

function terrainView(){
 if(!terrainMap)return null;
 const center=terrainMap.getCenter();
 return {center:[center.lat,center.lng],zoom:Math.min(19,terrainMap.getZoom()+1),pitch:terrainMap.getPitch(),bearing:terrainMap.getBearing()};
}

function overviewTerrain(){
 if(!terrainMap)return;
 terrainMap.easeTo({center:terrainStart.center,zoom:Math.min(4,terrainStart.zoom),pitch:22,bearing:0,duration:1300});
}
