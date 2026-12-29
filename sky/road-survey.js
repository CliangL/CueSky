// A survey contains source-pixel paths only. Distance along a path is measured
// in travel seconds, accounting for the change in projected speed with depth.
const clamp = x => Math.max(0, Math.min(1,x));
const within = (v,a,b) => Number.isFinite(v) && v>=a && v<=b;
const valid = x => { if (!x) throw Error("Road survey does not match light plates"); };
// Geometry is also useful in daylight, without loading the night atlas.
export function measureRoads(plan,data) {
  valid(plan?.version===1 && data.version===2 &&
    ["source","revision","raw","atlasRaw","width","height"].every(k=>plan[k]===data[k]));
  valid(Array.isArray(plan.roads) && within(plan.roads.length,1,16));
  const fields=(obj,names)=>obj && Object.getPrototypeOf(obj)===Object.prototype &&
    Object.keys(obj).every(name=>names.includes(name));
  valid(fields(plan,["version","source","revision","width","height","raw","atlasRaw","roads"]));
  const points=path=>Array.isArray(path)&&within(path.length,2,128)&&
    path.every(p=>Array.isArray(p)&&p.length===4&&p.every(Number.isFinite));
  for(const r of plan.roads){
    valid(fields(r,["path","platePath","tiles","speed","gap","gain","reflection","toward",
      "direction","beam","daylight","lanes","slowAt","congestion"])&&points(r.path)&&
      (r.platePath===undefined||points(r.platePath)));
  }
  valid(JSON.stringify(plan).length<=65536);
  let left=data.width,top=data.height,right=0,bottom=0,work=0;
  const roads=plan.roads.map(({path,tiles,speed,gap,gain,reflection,toward,direction=0,beam=1,daylight=0,
    lanes=1,slowAt=.5,congestion=0})=>{
    valid(Array.isArray(path) && within(path.length,2,128) &&
      Array.isArray(tiles) && within(tiles.length,1,32) && new Set(tiles).size===tiles.length &&
      tiles.every(id=>Number.isInteger(id)&&id>0&&id<=data.count) &&
      Number.isInteger(lanes)&&within(lanes,1,3) && within(slowAt,.15,.85) && within(congestion,0,1) &&
      within(beam,.75,1.5) && within(daylight,0,1) &&
      within(speed,5,90) && within(gap,1,30) && within(gain,.1,1.5) &&
      within(reflection,0,1) && [0,-1,1].includes(direction) && Math.abs(toward)===1 && typeof toward==="number");
    const spans=[];
    let prev,duration=0;
    for(const [x,y,r,s] of path){
      valid(within(x,0,data.width-1)&&within(y,0,data.height-1)&&within(r,1,20)&&within(s,.2,3));
      left=Math.min(left,x-r-2); right=Math.max(right,x+r+2);
      top=Math.min(top,y-r-2); bottom=Math.max(bottom,y+r+2);
      if(prev){
        const dx=x-prev.x,dy=y-prev.y,len=Math.hypot(dx,dy);
        valid(len>=1);
        const dt=len/(speed*(s+prev.s)*.5),margin=Math.ceil(Math.max(r,prev.r)+1);
        work+=(Math.abs(dx)+2*margin+2)*(Math.abs(dy)+2*margin+2);
        spans.push({...prev,dx,dy,dr:r-prev.r,ds:s-prev.s,len,at:duration,dt,margin});
        duration+=dt;
      }
      prev={x,y,r,s};
    }
    valid(within(duration,1,240));
    // Average the tangents through tight bends to avoid sudden lateral jumps.
    for(const [i,span] of spans.entries()){
      const prev=spans[i-1]??span,next=spans[i+1]??span;
      span.enter=[span.dx/span.len+prev.dx/prev.len,span.dy/span.len+prev.dy/prev.len];
      span.exit=[span.dx/span.len+next.dx/next.len,span.dy/span.len+next.dy/next.len];
    }
    return {direction,tiles:new Set(tiles),spans,duration,gap,gain,reflection,toward,beam,daylight,
      lanes,slowAt,congestion,speed};
  });
  left=Math.max(0,Math.floor(left)); top=Math.max(0,Math.floor(top));
  const w=Math.min(data.width,Math.ceil(right))-left,h=Math.min(data.height,Math.ceil(bottom))-top;
  valid(w*h<=3000000 && work<8000000);
  return {roads,bounds:[left,top,w,h]};
}

export function prepareRoads(plan,data,values,pixels) {
  const traffic=measureRoads(plan,data);
  // A tight bend may need a narrower driving path inside an existing
  // light plate. Keep the original footprint for the registered trails.
  const plate=plan.roads.some(r=>r.platePath!==undefined)
    ? measureRoads({...plan,roads:plan.roads.map(r=>r.platePath===undefined?r:{...r,path:r.platePath})},data)
    : traffic;
  const {roads,bounds:[left,top,w,h]}=plate;
  // Rasterize the narrow footprint once. The intersection with selected
  // measured apertures removes trails without deleting any mixed tile.
  const mask=new Uint8Array(w*h),coverage=new Uint8Array(w*h);
  const adjusted=new Uint8Array(pixels);
  for(const road of roads){
    coverage.fill(0);
    for(const {x,y,dx,dy,r,dr,len,margin} of road.spans){
      const x1=Math.min(left+w,Math.ceil(x+Math.max(dx,0)+margin));
      const y1=Math.min(top+h,Math.ceil(y+Math.max(dy,0)+margin));
      for(let b=Math.max(top,Math.floor(y+Math.min(dy,0)-margin));b<y1;b++){
        for(let a=Math.max(left,Math.floor(x+Math.min(dx,0)-margin));a<x1;a++){
          const u=a+.5-x,v=b+.5-y,t=clamp((u*dx+v*dy)/(len*len));
          const edge=r+dr*t-Math.hypot(u-t*dx,v-t*dy);
          const i=(b-top)*w+a-left;
          coverage[i]=Math.max(coverage[i],Math.round(255*clamp((edge+.7)/1.4)));
        }
      }
    }
    for (const id of road.tiles){
      valid([6,7,8].includes(values[12*(id-1)+6]));
      let matched=0;
      const j=(id-1)*12, x=values[j],y=values[j+1];
      for(let b=Math.max(y,top);b<Math.min(y+values[j+3],top+h);b++){
        for(let a=Math.max(x,left);a<Math.min(x+values[j+2],left+w);a++){
          const i=(b-top)*w+a-left;
          const p=4*((b-y+values[j+5])*data.atlas.width+a-x+values[j+4]);
          if(!coverage[i]||!pixels[p+3])continue;
          const gain=1-.54*coverage[i]/255;
          for(let c=0;c<3;c++)adjusted[p+c]=Math.min(adjusted[p+c],Math.round(pixels[p+c]*gain));
          if(pixels[p+3]===255)matched++;
        }
      }
      valid(matched>0);
    }
    for(let i=0;i<mask.length;i++)mask[i]=Math.max(coverage[i],mask[i]);
  }
  const selected=new Set(roads.flatMap(road=>[...road.tiles]));
  // Cut holes at all independently registered lamp cores, even where a
  // bridge light or a roadside window shares the road's bounding box.
  for(let id=1;id<=data.count;id++){
    if(selected.has(id))continue;
    const j=(id-1)*12,x=values[j],y=values[j+1];
    if(x>=left+w||y>=top+h||x+values[j+2]<=left||y+values[j+3]<=top)continue;
    for(let b=Math.max(y,top);b<Math.min(y+values[j+3],top+h);b++)
      for(let a=Math.max(x,left);a<Math.min(x+values[j+2],left+w);a++){
        const p=4*((b-y+values[j+5])*data.atlas.width+a-x+values[j+4]);
        if(pixels[p+3]===255)mask[(b-top)*w+a-left]=0;
      }
  }
  return {roads:traffic.roads,mask,bounds:[left,top,w,h],adjusted};
}


// Check the exact aperture types and coverage before a package can be installed.
// The bytes have already passed checkLightAtlas, including dimension checks.
export function validateTraffic(plan,lights,table,atlas) {
  const view=new DataView(table.buffer,table.byteOffset,table.byteLength);
  const values=new Float32Array(lights.count*12);
  for(let i=0;i<lights.count;i++){
    for(let k=0;k<6;k++)values[12*i+k]=view.getUint16(i*16+k*2,true);
    values[12*i+6]=table[i*16+14];
  }
  prepareRoads(plan,lights,values,atlas);
  return plan;
}
