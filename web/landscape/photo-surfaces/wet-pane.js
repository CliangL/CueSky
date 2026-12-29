// Sparse screen-space capillary surface. One instanced draw for pinned
// beads, impact splash, flowing fronts and their connected wakes. No
// capture of the scene: the display shader bends this frame's light.
import * as T from "three";

const vertex = `
attribute vec4 segment, shape;
uniform vec2 viewSize;
varying vec2 point, axis;
varying vec4 attributes;
varying float bias;
void main(){
  vec2 ray=segment.zw-segment.xy;
  float span=length(ray);
  bias=shape.w;
  axis=span>.001 ? ray/span : vec2(0.,1.);
  point=vec2(position.x,-position.y)*vec2(2.5*shape.x,span+2.5*shape.y);
  vec2 local=point.x*vec2(axis.y,-axis.x)+point.y*axis;
  vec2 xy=(.5*(segment.zw+segment.xy)+local)/viewSize;
  gl_Position=vec4(2.*xy.x-1.,1.-2.*xy.y,0.,1.);
  attributes=vec4(shape.x,shape.y,span*.5,shape.z);
}`;
const fragment = `
uniform vec2 viewSize;
varying vec2 point,axis;
varying vec4 attributes;
varying float bias;
void main(){
  float halfLength=attributes.z;
  vec2 p=vec2(point.x,point.y-clamp(point.y,-halfLength,halfLength))/attributes.xy;
  float drop=1.-step(.001,halfLength);
  // A suspended drop is fuller at the bottom. A flowing strip has a
  // cylindrical cross section with a continuous rounded meniscus.
  // A small persistent left/right difference in the contact angle
  // breaks the symmetry of beads without making them swim in place.
  p.x+=drop*bias*(.13*p.y+.08*p.y*p.y);
  p.x*=1.-drop*(.14+.13*bias)*p.y;
  p.y+=drop*.09*bias*(p.x*p.x-.5);
  float d=dot(p,p);
  float aa=clamp(fwidth(d)*.63,.055,.72);
  float a=attributes.w*(1.-smoothstep(1.-aa,1.+aa,d));
  if(a<.005)discard;
  // B=0 reserves a swept path in the fine droplet layer. The actual
  // stream is drawn on top of this temporary clear patch.
  if(bias < -1.){gl_FragColor=vec4(.5*a,.5*a,0.,a);return;}
  vec2 n=p*(.65+.30*d);
  vec2 slope=n.x*vec2(axis.y,-axis.x)+n.y*axis;
  // Encode apparent radius in fractions of the viewport. A stream has
  // a cylindrical cross section and a bead uses the equal-area radius.
  float radius=mix(attributes.x,sqrt(attributes.x*attributes.y),drop);
  float code=sqrt(min(1.,8.*radius/viewSize.y));
  gl_FragColor=vec4((.5+.5*clamp(slope,-1.,1.))*a,code*a,a);
}`;

// 7900 pins + 256 splashes + 80 * (47 liquid + 24 swept segments)
// + 56 heads. Leave headroom for the final clipped section.
const limit=14000;
export function rainSurface() {
  const target=new T.WebGLRenderTarget(1,1,{depthBuffer:false,stencilBuffer:false});
  const geometry=new T.InstancedBufferGeometry();
  const plane=new T.PlaneGeometry(1,1);
  geometry.setIndex(plane.index);
  geometry.setAttribute("position",plane.attributes.position);
  const data=new T.InstancedInterleavedBuffer(new Float32Array(limit*8),8);
  data.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("segment",new T.InterleavedBufferAttribute(data,4,0));
  geometry.setAttribute("shape",new T.InterleavedBufferAttribute(data,4,4));
  const size=new T.Vector2(), saved=new T.Color();
  const mat=new T.ShaderMaterial({
    uniforms:{viewSize:{value:size}},vertexShader:vertex,fragmentShader:fragment,
    transparent:true,premultipliedAlpha:true,depthTest:false,depthWrite:false,
    side:T.FrontSide,toneMapped:false,
  });
  const scene=new T.Scene(),camera=new T.Camera();
  const mesh=new T.Mesh(geometry,mat);
  mesh.frustumCulled=false;
  scene.add(mesh);
  let cursor,water=0,previous=0;
  const sat=n=>Math.max(0,Math.min(1,n));
  function add(x,y,ex,ey,rx,ry,alpha,bias=0) {
    if(alpha<.01 || rx<.23 || ry<.23 || cursor>=limit*8)return;
    const b=data.array;
    b[cursor++]=x;b[cursor++]=y;b[cursor++]=ex;b[cursor++]=ey;
    b[cursor++]=rx;b[cursor++]=ry;b[cursor++]=alpha;b[cursor++]=bias;
  }
  // Independent deposition/evaporation clocks for small, pinned droplets.
  // Their positions remain fixed through gusts and renderer downshifts.
  const pins=new Float32Array(7900*5);
  for(let j=0;j<pins.length;j++)pins[j]=Math.random();
  function populate({w,h,s,time,state,quality,impact,raining}) {
    cursor=0;
    const dt=previous ? Math.max(0,Math.min(.24,time-previous)) : .04;
    previous=time;
    const strength=raining ? impact.load : 0;
    water+=(strength-water)*(1-Math.exp(-dt/(strength>water?1.34:3.4)));
    const count=Math.min(pins.length/5,Math.round(7700*w*h/(s*s*1474560)*quality));
    for(let i=0;i<count*5;i+=5){
      const a=pins[i],b=pins[i+1],seed=pins[i+2];
      const phase=time/(6.8+seed*11)+pins[i+3];
      const age=phase-Math.floor(phase);
      const wet=sat((water-pins[i+4])/.13);
      if(!wet)continue;
      const x=w*a,y=h*b;
      const r=s*(.85+3.43*seed**3.25)*(.82+.18*wet);
      const skew=pins[i+3]*2-1;
      add(x,y,x,y,r,r*(.94+.16*seed+.22*skew),wet*sat(age*48)*sat((1-age)*7),skew);
    }
    const fine=cursor/8;
    // A running bead collects the finer drops underneath. Lay down its
    // full footprint first, then the thin wet core and detached beads.
    for(const trail of state.trails){
      const points=trail.points;
      for(let i=0;i<points.length-1;i+=2){
        const a=points[i],b=points[Math.min(i+2,points.length-1)];
        const r=b.r*1.14;
        add(a.x,a.y,b.x,b.y,r,r,sat(1-(trail.age-b.age)/2.7),-2);
      }
    }
    for(const bead of state.specks){
      const r=bead.r*sat((bead.life-bead.age)*.7);
      add(bead.x,bead.y,bead.x,bead.y,r,r,1);
    }
    // Older sections break up and thin in place, never sink with the head.
    const start=cursor/8;
    for(const trail of state.trails){
      const points=trail.points;
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],age=trail.age-b.age;
        const width=.5+.5*Math.sin(17*trail.seed+.064*b.y/s);
        const fade=sat(1-age/(1.9+1.55*width));
        const r=b.r*(.29+.16*width)*(.46+.54*fade);
        add(a.x,a.y,b.x,b.y,r,r,fade*.94);
      }
    }
    const strips=cursor/8-start;
    for(const d of state.drops){
      if(d.ice)continue;
      const strike=Math.exp(-d.age*10);
      const squash=strike*Math.cos(43*d.age)+d.pulse*.28;
      const pull=sat(d.stretch/1.6);
      const life=sat((d.life-d.age)*.46);
      const r=d.r*(.5+.5*life)*(1-.59*Math.exp(-d.age*80));
      const sag=.09*Math.sin(d.seed*17)-.06*sat(d.age/Math.max(.1,d.hold));
      const y=d.y+r*.1;
      add(d.x,y,d.x,y,r*(.95+sag-.14*pull-.23*squash),
          r*(1.07-sag+.35*pull+.23*squash),life,d.seed*2-1);
    }
    return {fine,strips};
  }
  return {
    texture:target.texture,
    update(renderer,input) {
      const {w,h,impact,state,quality}=input;
      size.set(w,h);
      // Bound the normal buffer independently of the 4K colour target.
      const k=Math.min(1.12,Math.sqrt(2304000/(w*h)))*quality;
      target.setSize(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));
      const {fine,strips}=populate(input);
      geometry.instanceCount=cursor/8;
      data.clearUpdateRanges();
      if(cursor){data.addUpdateRange(0,cursor);data.needsUpdate=true;}
      const alpha=renderer.getClearAlpha(),before=renderer.getRenderTarget();
      renderer.getClearColor(saved);
      try{
        renderer.setRenderTarget(target);
        renderer.setClearColor(0,0);
        if(!renderer.autoClear)renderer.clear(true,false,false);
        renderer.render(scene,camera);
      }finally{
        renderer.setRenderTarget(before);
        renderer.setClearColor(saved,alpha);
      }
      return {heightM:impact.heightM,normal:impact.normal,cross:impact.cross,load:impact.load,
        water,fine,strips,beads:state.drops.length,instances:cursor/8,
        width:target.width,height:target.height};
    },
    dispose(){geometry.dispose();plane.dispose();mat.dispose();target.dispose();},
  };
}

export const wetPars=`
uniform sampler2D tDrops,tExterior;
uniform vec2 uWet;
uniform vec4 uOpticalLens;
uniform vec3 uPane;
uniform vec2 uDielectric;
uniform mat3 uWetGeometry;
float wetSupport(vec2 st,vec2 photo){
  if(any(lessThan(st,vec2(0.))) || any(greaterThan(st,vec2(1.))))return 0.;
  return textureLod(uPlane,receiverUV(photo),0.).a;
}
vec3 wetPane(vec3 c,vec2 uv,vec2 st){
  float aperture=textureLod(uPlane,receiverUV(uv),0.).a;
  if(aperture<.02)return c;
  vec3 pane=normalize(uPane);
  vec3 lens=uWetGeometry[0];
  float focus=lens.x, thickness=lens.y, ior=lens.z;
  vec2 wall=2.*focus*tan(.5*uOpticalLens.x)*vec2(1.,1./uOpticalLens.y);
  vec3 eye=normalize(vec3((uv-.5)*wall,-focus));
  float cosine=max(.001,-dot(eye,pane));
  float pixels=float(textureSize(tLight,0).y);
  float focal=pixels*focus/(wall.y*uCrop.w);
  // The unresolved wet fraction broadens the substrate's lobe along
  // longer, oblique paths. Both daylight and darkness use this operator.
  float wet=clamp(uWet.y,0.,1.);
  float rough=uDielectric.y*uDielectric.y;
  float cone=focal*rough*wet/cosine;
  float lod=log2(max(1.,cone));
  vec3 broad=textureLod(tExterior,st,lod).rgb;
  float veil=1.-exp(-wet*wet/cosine);
  vec3 through=mix(c,broad,aperture*veil);
  vec4 bead=textureLod(tDrops,st,0.);
  if(bead.a<.012)return through;
  vec3 surface=bead.rgb/bead.a;
  float coverage=bead.a*aperture;
  if(surface.b<.005)return mix(through,c,coverage);
  float radius=surface.b*surface.b/8.;
  float rPx=max(.5,radius*pixels);
  vec2 slope=surface.xy*2.-1.;
  float cap=sqrt(max(.0001,1.-dot(slope,slope)));
  vec3 tangent=normalize(cross(vec3(0.,1.,0.),pane));
  vec3 bitangent=cross(pane,tangent);
  vec3 normal=normalize(cap*pane-slope.x*tangent+slope.y*bitangent);
  // Trace from the room through glass and water. The last interface
  // faces INTO the exterior bead and can totally internally reflect.
  const float waterIOR=1.333;
  vec3 inGlass=refract(eye,pane,1./ior);
  vec3 inWater=refract(inGlass,pane,ior/waterIOR);
  vec3 outside=refract(inWater,normal,waterIOR);
  float depth=radius*wall.y*uCrop.w*cap;
  vec3 path=thickness*inGlass/max(.001,-dot(inGlass,pane))
           +depth*inWater/max(.001,-dot(inWater,pane));
  vec2 parallax=(path-eye*((thickness+depth)/cosine)).xy/wall;
  vec2 nearAt=st+parallax/uCrop.zw;
  float support=wetSupport(nearAt,uv+parallax);
  vec3 nearLight=mix(c,textureLod(tLight,nearAt,0.).rgb,support);
  // Camera-space image of the angular environment. Resolve the cone of
  // one screen pixel on the curved surface with the live radiance mips.
  float ci=clamp(-dot(inWater,normal),0.,1.);
  float ct=max(0.,-dot(outside,normal));
  float transmit=0.;
  vec3 image=nearLight;
  if(ci>0. && ct>0.){
    vec2 pair=vec2(waterIOR*ci,waterIOR*ct);
    vec2 fresnel=(pair-vec2(ct,ci))/(pair+vec2(ct,ci));
    transmit=1.-.5*dot(fresnel,fresnel);
    vec2 shift=(outside.xy/max(.001,-outside.z)-eye.xy/(-eye.z))*focus/wall+parallax;
    vec2 sampleAt=st+shift/uCrop.zw;
    float gate=wetSupport(sampleAt,uv+shift)*step(.0,-outside.z);
    float footprint=focal*(waterIOR-1.)/(rPx*max(.01,ct));
    float mip=log2(max(1.,footprint));
    vec3 sky=mix(uWetGeometry[1],uWetGeometry[2],clamp(uv.x+shift.x,0.,1.));
    vec3 fallback=mix(broad,sky,smoothstep(-rough,rough+.001,outside.y));
    vec3 farLight=mix(fallback,textureLod(tExterior,sampleAt,mip).rgb,gate);
    image=mix(nearLight,farLight,rPx/(1.+rPx));
  }
  // Preserve measured room return at the glass. Reflect to the actual
  // visible room surface when the ray intersects one in the photograph.
  vec3 back=reflect(inWater,normal);
  float R=uDielectric.x+(1.-uDielectric.x)*pow(1.-min(1.,cosine),5.);
  vec3 dry=textureLod(tExterior,st,0.).rgb;
  vec3 reflected=max(vec3(0.),c-dry*(1.-R)/(1.+R));
  if(back.z>.0){
    vec2 delta=focus*(back.xy/back.z-eye.xy/eye.z)/wall;
    vec2 hit=st+delta/uCrop.zw;
    if(all(greaterThan(hit,vec2(.0))) && all(lessThan(hit,vec2(1.)))){
      float room=1.-textureLod(uPlane,receiverUV(uv+delta),0.).a;
      reflected=mix(reflected,textureLod(tLight,hit,0.).rgb,room);
    }
  }
  return mix(through,mix(reflected,image,transmit),coverage);
}
`;
