import { excludeTraffic, roadFlow, trafficVolume, prepareRoads, measureRoads } from "./road-trails.js";
import { focalWidth } from "../skyProjection.js";
import { bindLights } from "../../sky/light-catalog.js";
import vertex from "./road-trails-vertex.glsl?raw";
import fragment from "./road-trails.glsl?raw";
import daylight from "./road-day.glsl?raw";
import opticalPath from "./photo-segment.glsl?raw";

const noColumn=[0,0,0,0];

export function prepareTrails(plan,data,values,pixels){
  return {...prepareRoads(plan,data,values,pixels),create:roadPass};
}

function instances(gl,own,points){
  const vao=own("VertexArray"),buf=own("Buffer");
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  gl.bufferData(gl.ARRAY_BUFFER,points.byteLength,gl.DYNAMIC_DRAW);
  for(let n=0;n<3;n++){
    gl.enableVertexAttribArray(n);
    gl.vertexAttribPointer(n,4,gl.FLOAT,false,48,n*16);
    gl.vertexAttribDivisor(n,1);
  }
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER,null);
  return count=>{
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,points,0,count*12);
    gl.bindBuffer(gl.ARRAY_BUFFER,null);
  };
}

// Only an explicitly surveyed, unobstructed deck can show daytime silhouettes.
// Share positions across sunrise/sunset, even if the light atlas is evicted.
export function prepareDayTraffic({trails,descriptor,map}){
  const data=bindLights(descriptor,map,map.seasonId??null);
  const survey=measureRoads(trails,data);
  const {horizon,fov}=map.resources.camera;
  const flow=roadFlow(survey,undefined,{
    horizon:horizon*data.height,
    focal:data.width*(focalWidth(fov)||1/Math.PI),
  });
  const create=(gl,own,program)=>{
    const upload=instances(gl,own,flow.buffer);
    // Borrow the depth unit used by the night atlas even at noon,
    // when the atlas itself is not resident.
    const inputs=Array(11).fill("unused");
    inputs[10]="depthData";
    const draw=program("precision highp float;\n"+opticalPath+daylight,vertex,inputs);
    const uniforms={size:[data.width,data.height,0,0]};
    return {flow,bounds:survey.bounds,render(budget,status,airOptics,uFogFrame){
      const c=budget.climate;
      const f=Math.min(1,Math.max(0,(c.sun.alt+3.5)/5));
      if(!f||budget.reduced||!Number.isFinite(budget.motion?.time))return;
      uniforms.airOptics=airOptics??noColumn;
      uniforms.uFogFrame=uFogFrame??noColumn;
      const haze=uniforms.airOptics[2]>0 ? 0 : Math.min(1,Math.max(c.mist||0,c.obscurity||0));
      const exposure=f*f*(3-2*f)*(1-.88*haze);
      const count=flow.sample(budget.motion.time,trafficVolume(budget.cityTime),exposure,true);
      status.dayVehicles=count;
      if(!count)return;
      upload(count);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE);
      try{draw(uniforms,0,false,count);}
      finally{gl.disable(gl.BLEND);gl.bindVertexArray(null);}
    }};
  };
  create.excludeStatic=(bytes,w,h)=>{
    if(w===data.width && h===data.height)excludeTraffic(bytes,w,h,survey);
  };
  return create;
}

function roadPass(gl,own,lightProgram,survey,data){
  const flow=survey.flow??roadFlow(survey),points=flow.buffer;
  const upload=instances(gl,own,points),mask=own("Texture");
  const {bounds}=survey,tx=gl.TEXTURE_2D;
  const controls={bounds,size:[data.width,data.height,0,0]};
  gl.activeTexture(gl.TEXTURE0+15);
  const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
  const alignment=gl.getParameter(gl.UNPACK_ALIGNMENT);
  gl.bindTexture(tx,mask);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  gl.texImage2D(tx,0,gl.R8,bounds[2],bounds[3],0,gl.RED,gl.UNSIGNED_BYTE,survey.mask);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,alignment);
  gl.texParameteri(tx,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  gl.texParameteri(tx,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.bindTexture(tx,previous);
  const draw=lightProgram(fragment,vertex,"pavement");
  const stride=4*data.width, offsets=new Float32Array(stride*2);
  let clock,volume;
  return function render(budget,status,energy,brightness,haze,airOptics,uFogFrame){
    if(clock!==budget.cityTime || volume===undefined){
      clock=budget.cityTime;
      volume=trafficVolume(clock);
    }
    const light=Math.sqrt(Math.max(0,brightness)*(1-.76*haze));
    const count=flow.sample(budget.motion.time,volume,light);
    status.roadLights=light>0?count:0;
    status.deckLights=light>0?flow.dayCount:0;
    status.roadReflections=0;
    if(light>0 && count){
      upload(count);
      gl.bindTexture(tx,mask);
      gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_COLOR,gl.ZERO,gl.ONE);
      controls.airOptics=airOptics;
      controls.uFogFrame=uFogFrame;
      draw(controls,0,false,count);
    }
    if(!energy.bank)return;
    // Two reserved rows, one compact light per source column. Use the same
    // motion sample as the visible lights. The existing river pass decides
    // whether the source is visible in the current water span.
    offsets.fill(0);
    for(let i=2;i<stride;i+=4)offsets[i]=-1;
    for(let i=0;i<count*12;i+=12){
      const strength=.63*points[i+7]*points[i+6]**2;
      if(strength<.001)continue;
      const x=points[i],y=points[i+1],extent=Math.max(.88,points[i+5]*1.4);
      if(!survey.mask[(Math.floor(y)-bounds[1])*bounds[2]+Math.floor(x)-bounds[0]])continue;
      status.roadReflections++;
      for(let u=Math.max(0,Math.floor(x-4*extent));u<Math.min(data.width,x+4*extent);u++){
        const p=4*u,q=p+stride;
        if(offsets[p+2]>0 && Math.abs(u+.5-offsets[p])<Math.abs(u+.5-x))continue;
        offsets[p]=x;offsets[p+1]=y;offsets[p+2]=extent;offsets[p+3]=y+1;
        offsets[q+3]=-1; // mobile, low-mounted source
        for(let k=0;k<3;k++)offsets[q+k]=strength*points[i+8+k]**2;
      }
    }
    energy.roadRows=offsets;
  };
}
