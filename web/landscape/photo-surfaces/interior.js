// Off-camera luminaires for a surveyed room. Neither a visible fixture nor a
// source in the outdoor catalogue. The time is the target city's civil time.
import { smooth } from "../climate.js";
import { twilightLight } from "../twilight.js";
import { Color, ShaderChunk } from "three";
import { ltc } from "./portal.js";

const clamp = (x) => Math.max(0, Math.min(x, 1));
const lerp = (a, b, t) => a + (b - a) * t;
const Y = (c) => 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z;
const slot = (value) => ({ value });
export function roomProgram(
  hour,
  altitude,
  left,
  right,
  cover,
  mist,
  rain,
  beam,
) {
  // Meter the transmitted sky before adding any room, street or lens light.
  // No stateful exposure feedback: seeking directly to a time is repeatable.
  const sky = 0.5 * (left + right);
  const night = 1 - smooth(-12, 4, altitude);
  // Target the same neutral reference as the photograph. Exterior
  // cover is already in the measured aperture, so never add a second
  // weather-dependent gain to the electric source. Wet coverage reduces
  // the useful directional component through the same film as wetPane.
  const wet = clamp(rain ?? 0);
  const through = Math.exp(-wet * wet);
  const direct = Math.max(0, beam ?? 0) * Math.max(0, Math.sin(altitude * Math.PI / 180));
  const target = 0.18 * Math.PI;
  const dark = clamp(1 - (sky + direct) * through / target);
  // Smooth ramps across midnight. Missing civil time keeps a metered lamp
  // without inferring the occupant's routine from the machine's timezone.
  const known = Number.isFinite(hour) && hour >= 0 && hour < 24;
  const evening = known
    ? smooth(15, 19, hour) * (1 - smooth(22, 24.75, hour))
    : 1;
  const early = known
    ? smooth(4.3, 6.4, hour) * (1 - smooth(7.2, 10, hour))
    : 0;
  const awake = known
    ? Math.max(evening, early * 0.72, 1 - smooth(22, 24.75, hour + 24))
    : 1;
  const occupied = lerp(0.13, 1, awake);
  // The two dimmer circuits share the same meter. Occupancy is a
  // schedule input, independent of weather and of the shader exposure.
  // Keep the daytime fill low. Warmth can rise in a downpour without
  // driving the room back to full daylight. Keep the civil night schedule.
  const dimmer = lerp(1 - 0.73 * smooth(4, 16, altitude), occupied, night);
  const level = dark * dimmer;
  const task = level;
  const indirect = dark * Math.sqrt(dimmer);
  const balance = clamp((right - left) / (target + left + right) + 0.5) - 0.5;
  const accent = 1 - clamp(sky / target);
  return {
    sky,
    night,
    // Lambertian exit radiance of a unit reflector (irradiance / pi).
    // Only replace the fraction missing from the plate's daylight veil.
    // This is source radiance, never a weather-dependent reflectivity.
    glass: indirect * accent / Math.PI,
    level,
    task,
    indirect,
    balance,
    accent,
    awake,
    warmth: lerp(0.18, 1, smooth(0.08, 0.82, dark)) * (1 - early * 0.5),
  };
}

// Estimate the photographed diffuse chromaticity under a neutral grey
// calibration patch. Match photoAmbient and exposure once per view. The
// measured guide, not an amplified dark texel, supplies the original detail.
export function patchWhite(climate, light, curve = twilightLight(climate)) {
  const [scale, opening, adapt, gain] = curve;
  const gray = 0.4;
  return [0.265, 0.53, 1.18].map((v, i) => {
    const ratio =
      lerp(v, [0.54, 0.65, 0.78][i], opening) *
      (1 - 0.25 * (climate.cover ?? 0));
    const x = gray * scale * ratio ** (1 / 2.2);
    const y = light.sceneLight[0] > 0 ? light.sceneLight[3] : gain + 1;
    return (
      lerp(
        x,
        (x * y) / (1 + (y - 1) * x),
        light.sceneLight[0] > 0 ? 1 : adapt,
      ) / gray
    );
  });
}

// Estimate the mean room reflectance once from the registered linear
// guide. Exclude the opening and unknown cells, including antialiased edges.
export function roomReflectance(guide, aperture) {
  if (!guide || !aperture || guide.data.length !== aperture.data.length) return 0.18;
  let energy = 0, count = 0;
  const step = Math.max(1, Math.ceil(Math.max(guide.width, guide.height) / 128));
  for (let y = 0; y < guide.height; y += step) {
    for (let x = 0; x < guide.width; x += step) {
      const i = 4 * (y * guide.width + x) + 3;
      if (aperture.data[i] || !guide.data[i]) continue;
      energy += ((guide.data[i] - 1) / 254) ** 2;
      count++;
    }
  }
  return count ? energy / count : 0.18;
}

export function roomLight(u, field, g, guide) {
  if (
    !guide ||
    !field ||
    !u.uRoomSize ||
    !u.uNear ||
    !g.ceiling ||
    !g.roomFloor
  )
    return;
  const floor = u.uKind.value.image;
  const height = Math.max(
    0,
    Math.min(floor.height - 1, Math.round(g.floor.line * floor.height)),
  );
  // Use the widest contiguous patch of bare floor just inside the sill.
  // Table legs and upholstered silhouettes occlude the near-wall bounce.
  let gap = [0, 0],
    start = 0;
  for (let x = 0; x <= floor.width; x++) {
    let support = 0;
    const last = Math.min(
      floor.height,
      height + Math.max(2, Math.ceil((floor.height - height) * 0.24)),
    );
    for (let y = height; y < last && x < floor.width; y++)
      support += floor.data[4 * (y * floor.width + x) + 2] > 127 ? 1 : 0;
    if (x === floor.width || support < 0.55 * (last - height)) {
      if (x - start > gap[1] - gap[0]) gap = [start, x];
      start = x + 1;
    }
  }
  const cloth = new Color(g.weave.textileColor ?? 0xffcaa1);
  const lamps = {
    uSeatCloth: slot([...cloth.toArray(), seatRoughness]),
    uLampGlass: slot(0),
    uClearSpan: slot(gap.map((x) => x / floor.width)),
    uBasePhoto: u.uScene,
    uLampSize: u.uRoomSize,
    uLampOpening: u.uOpening,
    uLampFloor: u.uRoomFloor,
    uLampSeat: u.uNear,
    uLampPlane: u.uFloor,
    uLampOutput: slot([0, 0, 0, 0]),
    uLampSchedule: slot([0, 0, 0, 0]),
    uLampWhite: slot([1, 1, 1]),
    uReturnAlbedo: slot(roomReflectance(u.uGain?.value.image, u.uAxis?.value.image)),
    uRoomMeter: slot([0, 0, 0]),
    uLampFinish: slot([g.floor.coat, g.floor.roughness, g.weave.sheen]),
  };
  let reading;
  return {
    lamps,
    update(state, white) {
      const { climate: c, light, cityTime } = state;
      const sky = field.meter();
      if (
        !sky ||
        !Number.isFinite(c?.sun?.alt) ||
        !Number.isFinite(light?.sceneLight?.[3]) ||
        light.localEmitter?.[3] > 0
      ) {
        lamps.uLampOutput.value = [0, 0, 0, 0];
        lamps.uLampGlass.value = 0;
        reading = null;
        return;
      }
      const h = cityTime?.slice(11).split(":").map(Number);
      const hour = h?.length === 3 ? h[0] + h[1] / 60 + h[2] / 3600 : null;
      const out = roomProgram(
        hour,
        c.sun.alt,
        Y(sky[0]),
        Y(sky[1]),
        c.cover,
        c.mist,
        c.rain,
        light.sceneLight[1],
      );
      const { night, level, task, indirect, accent, warmth, balance, awake } =
        out;
      lamps.uLampGlass.value = out.glass;
      lamps.uLampOutput.value = [night, level, task, indirect];
      lamps.uLampSchedule.value = [accent, warmth, balance, awake];
      lamps.uLampWhite.value = white ?? patchWhite(c, light);
      const meter = lamps.uRoomMeter.value;
      for (let i = 0; i < 3; i++) {
        const flux = state.cityField?.flux;
        meter[i] = (sky[0].getComponent(i) + sky[1].getComponent(i)) / 2 +
          (flux ? (flux[0][i] + flux[1][i]) / (2 * Math.PI) : 0);
      }
      reading = { hour, ...out };
    },
    stats: () => reading,
  };
}

// Project two off-frame, extended side lights in the surveyed room, using
// the same Three.js LTC polygon integral as daylight through the window.
// All distances scale with the measured aperture, never the screen crop.
// Use the same Three.js integrated Charlie lobe as the photographed
// upholstery. Evaluate it in the direction of the pane, not the eye.
export const seatRoughness = 0.7;
const sheen = ShaderChunk.lights_physical_pars_fragment.match(
  /float IBLSheenBRDF\([^}]+}/,
)?.[0];
if (!sheen) throw Error("Unsupported Three.js sheen implementation");

// The captured room contains daylight. Limit only the substrate to the
// measured aperture return, before the floor's live specular pass.
const passiveRoom = `
uniform vec3 uRoomMeter,uLampWhite;
uniform vec4 uLampOutput;
uniform float uReturnAlbedo;
float cavityReturn(float escape){
  float recycle=uReturnAlbedo*(1.-escape);
  return recycle/max(.001,1.-recycle);
}
vec3 roomPigment(vec3 scene){
  vec3 rgb=sRGBTransferOETF(vec4(scene,1.)).rgb/max(vec3(.05),uLampWhite);
  return sRGBTransferEOTF(vec4(clamp(rgb,0.,1.),1.)).rgb;
}
`;
export const floorExposure = passiveRoom + `
vec3 floorBase(vec3 lit,vec3 scene,vec2 photo,vec4 kind){
  float weight=uLampOutput.x*kind.b*(1.-kind.a);
  if(weight<=0.)return lit;
  float depth=clamp((uRoomFloor-.5)/max(.001,.5-photo.y),.15,1.);
  float span=(uOpening.z-uOpening.x)*uRoomSize.x;
  float height=(uRoomFloor-uOpening.y)*uRoomSize.y;
  float opening=span*height;
  float escape=opening/(2.*(opening+uRoomSize.z*(span+height)));
  vec3 passive=roomPigment(scene)*uRoomMeter*(depth+escape*cavityReturn(escape));
  return mix(lit,min(lit,passive),weight);
}
`;
export const roomShader = passiveRoom + `
uniform sampler2D uBasePhoto;
uniform vec2 uClearSpan;
uniform vec3 uLampSize,uLampPlane,uLampFinish;
uniform vec4 uLampOpening,uLampSchedule;
uniform float uLampFloor,uLampSeat;
uniform float uLampGlass;
uniform vec4 uSeatCloth;
${sheen}
vec3 roomLighting(vec3 current,vec2 uv,vec2 frame,vec3 towardPane);
${ltc}
float panel(vec3 p,vec3 n,vec3 center,vec3 s,vec3 t){
  vec3 v=center-p;
  vec3 a=normalize(v-s-t),b=normalize(v+s-t),c=normalize(v+s+t),d=normalize(v-s+t);
  vec3 f=LTC_EdgeVectorFormFactor(a,b)+LTC_EdgeVectorFormFactor(b,c)
        +LTC_EdgeVectorFormFactor(c,d)+LTC_EdgeVectorFormFactor(d,a);
  float z=dot(f,n)*sign(dot(f,v));
  return LTC_ClippedSphereFormFactor(vec3(sqrt(max(0.,dot(f,f)-z*z)),0.,z));
}
// Warm light is added in linear space, with one white point for the
// fixture, reflected image and soft indirect return from the ceiling.
vec3 roomWhite(float tint){
  return mix(vec3(1.,.88,.71),vec3(1.23,.76,.40),tint);
}
// Electric light is added after the daylight probe. Trace the corresponding
// inner-interface return here, outside the wet exterior film. Coordinates
// are in the registered plate, independent of viewport crop and DPR.
vec3 lampSample(vec2 uv, float lod, out float support){
  vec2 st=(uv-vec2(uCrop.x,1.-uCrop.y-uCrop.w))/uCrop.zw;
  vec2 border=min(st,1.-st);
  support=smoothstep(0.,.01,min(border.x,border.y))*
          (1.-textureLod(uPlane,receiverUV(uv),0.).a);
  if(support<=0.)return vec3(0.);
  vec3 scene=textureLod(uBasePhoto,st,lod).rgb;
  vec3 pigment=sRGBTransferOETF(vec4(scene,1.)).rgb/max(vec3(.05),uLampWhite);
  vec3 material=sRGBTransferEOTF(vec4(clamp(pigment,0.,1.),1.)).rgb;
  float guide=textureLod(uGuide,uv,0.).a;
  if(guide>0.)material*=clamp(referenceY(guide)/max(.0005,Y(material)),.23,3.);
  return material;
}
vec3 glassLamp(vec3 current, vec2 uv){
  // The global sky veil belongs to the wall proxy. In rain the local
  // source may still dim continuously through the old cutoff.
  if(uLampGlass<=0. && uLampOutput.w<=0.)return current;
  float aperture=textureLod(uPlane,receiverUV(uv),0.).a;
  if(aperture<=.001)return current;
  vec3 size=uLampSize;
  vec3 eye=normalize(vec3((uv-.5)*size.xy,-size.z));
  vec3 normal=normalize(uPane);
  float cosine=-dot(eye,normal);
  vec3 ray=reflect(eye,normal);
  if(cosine<.01 || ray.z<.01)return current;
  vec3 pane=eye*(size.z*normal.z/cosine);
  vec2 lo=(vec2(uLampOpening.x,1.-uLampFloor)-.5)*size.xy;
  vec2 hi=(vec2(uLampOpening.z,1.-uLampOpening.y)-.5)*size.xy;
  vec2 wall=mix(lo,hi,greaterThan(ray.xy,vec2(0.)));
  vec2 reach=abs(wall-pane.xy)/max(abs(ray.xy),vec2(.0001));
  float travel=min(reach.x,reach.y);
  float rough=uDielectric.y*uDielectric.y;
  float lod=log2(max(1.,float(textureSize(uBasePhoto,0).y)*rough*.42));
  // The unseen back of the room has no photographed detail. Only use
  // observations on the same side of the aperture as the traced hit.
  vec3 incident=vec3(0.);
  vec3 hit=pane+travel*ray;
  vec3 returned=vec3(0.);
  float soft=0.;
  if(hit.z<-.4*size.z){
    vec2 at=.5+hit.xy*size.z/(-hit.z*size.xy);
    float support;
    vec3 sampleLight=lampSample(at,lod,support);
    // Fade where the photographed surface runs out. A seat against the
    // floor isn't a second floor reflection at another apparent depth.
    if(support>0.){
      vec4 kind=textureLod(uFabric,at,0.);
      vec2 border=min(at,1.-at);
      float fade=reach.x<reach.y?smoothstep(0.,.024,border.x):
                                  smoothstep(0.,.105,border.y);
      float wallMask=reach.y<reach.x && ray.y<0. ? kind.b : 1.-kind.a;
      incident=sampleLight*support*fade*wallMask;
    }
  }
  // Seat depth comes from floor contact. Reject the outdoor background
  // and floor to avoid duplicating city lights and floor highlights.
  float t=(-uLampSeat-pane.z)/ray.z;
  if(uLampSeat>0. && t>0. && t<travel){
    vec2 at=.5+(pane+t*ray).xy*size.z/(uLampSeat*size.xy);
    if(all(greaterThan(at,vec2(0.))) && all(lessThan(at,vec2(1.)))){
      vec4 kind=textureLod(uFabric,at,0.);
      vec2 detail=min(at-vec2(uLampOpening.x,1.-uLampFloor),
                      vec2(uLampOpening.z,1.-uLampOpening.y)-at);
      float object=max(kind.a,(1.-kind.b)*smoothstep(0.,.012,min(detail.x,detail.y)));
      if(object>0.){
        float support;
        vec3 material=lampSample(at,lod,support);
        // Clipped silhouettes have no known continuation beyond the shot.
        vec2 border=min(at,1.-at);
        float fade=smoothstep(0.,.056,border.x)*smoothstep(0.,.065,border.y);
        if(kind.a>0. && support>0.){
          // Project the GGX median slope through the mirror path. Losing
          // support at a photo edge depends on the footprint, not a fixed
          // percentage of the viewport. The GGX radial CDF is d²/(d²+a²).
          vec2 radius=2.*rough*t*size.z/(ray.z*uLampSeat*size.xy);
          vec2 d2=border*border;
          vec2 known=d2/max(vec2(1.e-10),d2+radius*radius);
          soft=kind.a*support*known.x*known.y;
          vec2 st=(at-vec2(uCrop.x,1.-uCrop.y-uCrop.w))/uCrop.zw;
          returned=roomLighting(vec3(0.),at,st,-ray);
        }else{
          incident=mix(incident,material,object*support*fade);
        }
      }
    }
  }
  // Air to a smooth dielectric: Snell's law and the unpolarised Fresnel
  // average. Sum repeated internal bounces for the parallel pane (PBRT
  // 4e sections 9.3 and 9.5.1). The exterior was already transmitted in
  // the glazing pass. Add just the missing reflected electric radiance.
  float eta=uWetGeometry[0].z;
  if(eta<=1.)return current;
  float ci=min(cosine,1.);
  float ct=sqrt(max(0.,1.-(1.-ci*ci)/(eta*eta)));
  vec2 r=vec2(ci-eta*ct,eta*ci-ct)/vec2(ci+eta*ct,eta*ci+ct);
  float f=.5*dot(r,r);
  float fresnel=2.*f/(1.+f);
  vec3 background=current+aperture*fresnel*uLampGlass*roomWhite(uLampSchedule.y)*incident;
  return mix(background,current+aperture*fresnel*returned,soft);
}
vec3 insideLight(vec3 current,vec2 uv,vec2 frame){
  return roomLighting(current,uv,frame,vec3(0.));
}
vec3 roomLighting(vec3 current,vec2 uv,vec2 frame,vec3 towardPane){
  if(uLampOutput.x+uLampOutput.y<=0.)return current;
  vec4 shape=textureLod(uPlane,receiverUV(uv),0.);
  if(shape.a>=1.)return current;
  vec4 kind=textureLod(uFabric,uv,0.);
  float guide=textureLod(uGuide,uv,0.).a;
  float seat=kind.a;
  float floorMask=kind.b*(1.-seat);
  float textile=smoothstep(0.,.045,kind.g)*max(0.,1.-seat-floorMask);
  float top=smoothstep(1.-uLampOpening.y-.003,1.-uLampOpening.y+.003,uv.y);
  float wood=top*(1.-seat-floorMask-textile);
  vec3 size=uLampSize;
  vec2 q=uv-.5;
  float ground=(.5-uLampFloor)*size.y;
  float ceilY=(.5-uLampOpening.y)*size.y;
  float depth=mix(.94,clamp(-ground/max(.001,-q.y*size.y),.15,1.),floorMask);
  depth=mix(depth,clamp(ceilY/max(.001,q.y*size.y),.15,1.),wood);
  if(uLampSeat>0.)depth=mix(depth,uLampSeat/size.z,seat);
  vec3 p=vec3(q*size.xy,-size.z)*depth;
  vec2 bounds=(uLampOpening.xz-.5)*size.x;
  float span=bounds.y-bounds.x;
  float side=sign(.5*(bounds.x+bounds.y)-p.x);
  vec3 normal=mix(vec3(side*.6,0.,.8),uLampPlane,floorMask);
  normal=mix(normal,-uLampPlane,wood);
  normal=mix(normal,vec3(side*.53,.55,.63),seat);
  normal=normalize(normal+vec3(0.,0.,.0001));
  vec3 s=vec3(.093*span,0.,0.),t=vec3(0.,0.,.15*size.z);
  // Ceiling washes are outside the upper camera frustum on either side.
  float z=-.80*size.z;
  vec3 left=vec3(bounds.x+.075*span,ceilY,z);
  vec3 right=vec3(bounds.y-.075*span,ceilY,z);
  float l=panel(p,normal,left,s,t),r=panel(p,normal,right,s,t);
  float energy=l*(1.+uLampSchedule.z)+r*(1.-uLampSchedule.z);
  float spanY=ceilY-ground;
  // A diffuse cavity re-emits a fraction of the panel flux. Account
  // for escape through the actual opening on each successive bounce.
  float opening=span*spanY;
  float area=2.*(opening+size.z*(span+spanY));
  float escape=opening/area;
  float returnFactor=cavityReturn(escape);
  float meanView=8.*length(s)*length(t)/area;
  float wash=energy/max(.001,meanView);
  float tint=uLampSchedule.y;
  // Two white points of the virtual fixture, shared by every material.
  vec3 warm=roomWhite(tint);
  float night=uLampOutput.x,direct=uLampOutput.z,indirect=uLampOutput.w;
  float key=.18*wash/(1.+.18*wash);
  float ambient=.18*returnFactor;
  float yarn=1.-textile*kind.g;
  vec3 scene=textureLod(uBasePhoto,frame,0.).rgb;
  vec3 material=roomPigment(scene);
  float original=Y(material);
  if(guide>0.)material*=clamp(referenceY(guide)/max(.0005,original),.23,3.);
  // Floor daylight was metered before reflection. Applying the same
  // ceiling to the composite here would clip the live return.
  vec3 passive=material*uRoomMeter*(depth+escape*returnFactor);
  vec3 base=mix(current,min(current,passive),night*(1.-floorMask));
  // Most of the warm return is confined to the two window jambs.
  float edges=1.-smoothstep(.0,.33,min(abs(q.x*size.x-bounds.x),
                                      abs(q.x*size.x-bounds.y))/span);
  float fill=mix(.053,.012,night)*(.5+edges);
  fill+=edges*(.13*wood+.025*floorMask);
  vec3 emission=warm*yarn*((ambient+fill)*indirect+key*direct);
  if(towardPane.z<0.){
    // Symmetric cloth proxy. Only the electric part is new; the daylight
    // return already enters through the passive probe. Conserve energy by
    // replacing the corresponding diffuse share with the weave's sheen.
    vec3 facing=vec3(normal.xy,-normal.z);
    float sheen=uLampFinish.z*IBLSheenBRDF(facing,towardPane,uSeatCloth.w);
    return mix(material,uSeatCloth.rgb,sheen)*emission;
  }
  vec3 diffuse=material*warm*yarn*((ambient+fill)*indirect+key*direct);
  // Warm concealed light bounces off the two returns of the recess.
  // Measure the unobstructed floor span first. A blocked recess does not
  // generate a highlight through a chair or across a table foot.
  if(floorMask>0. && uClearSpan.y-uClearSpan.x>.25){
    float coat=uLampFinish.x;
    float rough=clamp(uLampFinish.y,.08,1.);
    vec2 jamb=(uClearSpan-.5)*size.x;
    float range=spanY*.158;
    vec3 dx=vec3(.28*range,0.,0.),dz=vec3(0.,0.,range*.45);
    vec3 wall=vec3(0.,ground+range,-.90*size.z);
    vec2 clearance=exp(-abs(bounds-jamb)/(.18*span));
    // Project the illuminated returns and attenuate blocked ends.
    float inset=length(dx);
    float k=panel(p,uLampPlane,wall+vec3(jamb.x+inset,0.,0.),dx,dz);
    float j=panel(p,uLampPlane,wall+vec3(jamb.y-inset,0.,0.),dx,dz);
    float spill=dot(vec2(k,j),clearance)*returnFactor;
    diffuse+=floorMask*material*direct*warm*spill*uLampSchedule.x;
    if(uEmit>0. && coat>0.){
      // The broad off-specular lobe of a coated floor. Reflect the view
      // through the same plane as floorFinish. Integrate only the active
      // sparse light field, rejecting the smooth term in the planar image.
      vec3 ray=reflect(normalize(p),uLampPlane);
      float travel=max(0.,size.z+p.z)/max(.001,-ray.z);
      vec2 hit=.5+(p+ray*travel).xy/size.xy;
      float a=rough*rough, grazing=abs(dot(uLampPlane,ray));
      float radius=a*size.z/max(.001,size.y);
      float footprint=max(1.,radius*float(textureSize(uLightField,0).y)*grazing*.41);
      float lod=log2(footprint);
      vec3 windowLights=vec3(0.);
      for(int i=-4;i<=4;i++){
        float h=float(i)/4.;
        vec2 tap=vec2(hit.x,1.-hit.y+radius*h);
        windowLights+=textureLod(uLightField,tap,lod).rgb*(5.-abs(float(i)))/25.;
      }
      vec3 average=textureLod(uLightField,vec2(hit.x,1.-hit.y),lod+2.5).rgb;
      vec3 highlights=max(vec3(0.),windowLights-average);
      if(uAir.y>0.){
        vec2 at=receiverUV(hit);
        highlights*=fogTransmission(textureLod(uZone,at,0.).b,fogUV(hit),uAir.y);
      }
      vec2 footprintUV=vec2(radius*size.y/size.x,radius);
      vec2 limit=min(hit-vec2(uLampOpening.x,1.-uLampOpening.w),
                     vec2(uLampOpening.z,1.-uLampOpening.y)-hit);
      vec2 visible=smoothstep(-footprintUV,footprintUV,limit);
      float fresnel=.04+.96*pow(1.-clamp(grazing,0.,1.),5.);
      float open=textureLod(uPlane,receiverUV(hit),0.).a*visible.x*visible.y;
      diffuse+=floorMask*open*coat*fresnel*highlights;
    }
  }
  float grazing=1.-clamp(dot(-normalize(p),normal),0.,1.);
  diffuse*=1.+seat*uLampFinish.z*pow(grazing,5.)*direct;
  return mix(current,base+diffuse,1.-shape.a);
}
`;
