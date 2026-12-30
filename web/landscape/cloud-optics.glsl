// Optical data can be camera-aligned in the scene atlas. The portable deck
// has its own full-height texture. Never read the terrain below either one.
uniform sampler2D opticsData;
uniform vec4 plateLens; // unmodified source horizon and horizontal field for foreground geometry
uniform vec4 skyLens; // horizon, horizontal FOV, optics present, visibility loss
uniform vec4 opticalAtlas; // cirrus and deck extents in normalised texture rows
uniform vec4 lensWarp; // vertical limit, radians per unit, forward surface drift, surface gust
uniform vec4 lowerAir; // ceiling descent, scud, moisture, mixing
uniform vec4 deckDay, deckWarm, deckMoon; // low, middle, high, ground fog
// Humid rain with a broad low deck blocks the direct beam. A local
// shower in sparse cloud or a missing low deck cannot seal the sky.
float humidSheet(){
  float wet=smoothstep(.0,.14,climate.y)*smoothstep(.40,.92,lowerAir.z);
  return wet*smoothstep(.40,.67,cover.y)*smoothstep(.50,.82,cover.x);
}
float rainSheet(){
#ifdef VOLUME_CLOUDS
  return humidSheet();
#else
  return 0.;
#endif
}
// Scattered light can reach the eye through thinner portions of a low
// deck even when the full column blocks the sun. Keep both the regular
// and reduced-detail paths bounded by the same humid optical floor.
float lowCanopy(){
  return smoothstep(.32,.94,max(humidSheet(),smoothstep(.64,.94,cover.y)));
}
float lowDiffuseGap(float erosion,float transmission,float rain){
  float dry=smoothstep(-.18,.29,erosion);
  // Concentrate the opening at the driest edge of a moving roll.
  // Rain still leaves a denser veil between us and the middle layer.
  return mix(.72,.52,rain)*dry*dry*(.48+.52*transmission);
}
// Two polar endpoints per deck (bottom, top). The alpha lanes hold
// weather transmission and the reference overhead illuminance.
#ifdef DIRECTIONAL_DUSK
uniform vec4 cloudBeam[6], cloudFill[6], cloudSight[17];
float viewContrast(int layer,float elevation,float original){
  if(duskMix()<=0.)return original;
  float v=16.*sqrt(sin(clamp(elevation,0.,PI*.5)));
  int i=min(int(v),15);
  float t=mix(cloudSight[i][layer],cloudSight[i+1][layer],v-float(i));
  return mix(original,t,duskMix());
}
#else
float viewContrast(int layer,float elevation,float original){return original;}
#endif

// Compile only the selected volume path. Keeping both atlas decoders
// in every sky, shadow and reflection lookup can exhaust the Metal compiler.
#ifdef PORTABLE_CLOUDS
bool hasSkyAtlas(){return false;}
#else
bool hasSkyAtlas(){return skyLens.z>.5 && opticalAtlas.y>0.;}
#endif
vec4 skyStrip(vec2 q,float lod) {
  q.x=mod(q.x,.928);
  vec4 a=textureLod(opticsData,q,lod);
  if(q.x<.072){
    vec4 b=textureLod(opticsData,q+vec2(.928,0.),lod);
    a=mix(b,a,smoothstep(.0,.072,q.x));
  }
  return a;
}

#ifdef VOLUME_CLOUDS
// All rays (including reflection and shadow lookups) share this projection.
// Soften the pole on panoramic photographs. Keep the calibrated elevation
// near the ridge and the exact bearing across the horizontal field.
uniform highp sampler2D volumeAtlas;
uniform vec4 cloudLayout, cloudForm; // form: thickness, evolution, bank, clear daylight
uniform float middleLift; // weather only, independent of the illuminating body
uniform vec4 cloudSky; // lift, fair, upper cloud presence, detached low cloud
uniform vec4 cloudLight;
uniform vec4 windowCloud; // wet overlap, fractional eye rise, fringe, base/range
// Project *rays*, not integrated travel. A closer intersection covers a
// wider angle. Matching march and relief coordinates keeps advected wisps
// attached during wind changes and when switching between cameras.
vec2 deckPosition(vec2 slope,float layer){
  return layer==0. ? slope*(1.-windowCloud.y) : slope;
}
#endif
uniform vec4 shapeSeed;
uniform vec4 iceFrame; // cos/sin of bearing, integrated east/north displacement
uniform vec4 iceCycle; // three slowly changing weather coordinates, vertical shear
// Convert a camera vector to east/north before intersecting the ice field.
vec2 iceWorld(vec2 v){
  return vec2(dot(v,iceFrame.xy),dot(v,vec2(-iceFrame.y,iceFrame.x)));
}
float skyHorizon();
float skyFov();
float skyAltitude(float y);
uniform vec4 nocturne; // sky transmission, moonlight, active seconds, meteor light
uniform vec4 skyCamera; // focal width (0 for panorama), solar and lunar yaw, lunar angular radius
// Uncropped image -> unit direction (camera right, forward, up).
vec3 skyDirection(float yaw,float altitude){
  return vec3(sin(yaw)*cos(altitude),cos(yaw)*cos(altitude),sin(altitude));
}
vec3 skyRay(vec2 p){
  vec2 plane=vec2(p.x-.5,(skyHorizon()-p.y)/camera.x);
  if(skyCamera.x>0.)return normalize(vec3(plane.x,skyCamera.x,plane.y));
  return skyDirection(plane.x*skyFov(),clamp(plane.y*skyFov(),-.5*PI,.5*PI));
}
float skyYaw(float x){
  return skyCamera.x>0. ? atan(x-.5,skyCamera.x) : (x-.5)*skyFov();
}
float rayElevation(vec2 p){return asin(clamp(skyRay(p).z,-1.,1.));}
vec2 columnSlope(vec2 p,bool lowerDeck){
  vec3 ray=skyRay(p);
  float s=max(-.08,ray.z),up=max(0.,s);
  float spread=up*up;
#ifdef PHOTO_AERIAL_SEGMENT
  // The symmetric cap has zero slope on the horizon. Consecutive rows
  // then see the same parcel, stretching fibres down to the ridge. Give
  // the tangent a signed slope through zero, matching both value and
  // derivative of the original projection above the grazing interval.
  // At the minimum elevation (-.08) the denominator remains above .033.
  const float grazing=.15;
  float tail=max(0.,1.-up/grazing);
  spread+=grazing*s*tail*tail;
#endif
  vec2 slope=ray.xy*inversesqrt(.045+spread);
#ifdef PORTABLE_CLOUDS
  // The bounded ray flattens near the horizon. Restore a finite radial
  // gradient for liquid droplets so distant banks foreshorten instead
  // of stretching vertically. Fade to the original slope with zero
  // derivative. Never scale wind travel or reproject the ice layer.
  if(lowerDeck){
    float grazingTail=max(0.,1.-s/.37);
    slope*=1.+1.08*grazingTail*grazingTail;
  }
#endif
  return slope;
}
// Follow the same horizontal distance through a cloud in either wind
// direction. The angular displacement is set by the ray/height ratio.
vec2 deckTravel(vec2 drift){return 3.25*drift;}

// Optical detail is authored in camera coordinates. Trace a ray backwards
// through the moving deck, in the original lens, before sampling the strip.
// The near limit keeps the turnover above the camera outside the kernel.
vec3 parcelLens(vec2 p,float span){
#ifdef VOLUME_CLOUDS
  vec2 ray=columnSlope(p,true);
  float inverseRange=inversesqrt(.87+dot(ray,ray));
  vec2 axis=ray*inversesqrt(.002+dot(ray,ray));
  return vec3(1.25*inverseRange*axis,span/skyFov());
#else
  return vec3(0.,0.,0.);
#endif
}
vec2 traceParcel(vec2 q,vec3 lens,float phase,float extent){
#ifndef VOLUME_CLOUDS
  return vec2(q.x,(q.y-.93*phase*q.y*(1.-q.y))*extent);
#else
  vec2 past=lens.xy*phase;
  // atan resolves apparent expansion to either side of the camera.
  // Integrate elevation between the fixed zenith and horizon instead of
  // translating every pixel down by a constant amount.
  q.x+=lens.z*atan(past.x,1.-past.y);
  q.y*=(1.-past.y)/(1.-past.y*q.y);
  return vec2(q.x,q.y*extent);
#endif
}
// Two overlapping parcels enter from overhead. Fade the outgoing one
// before wrapping, including when the integrated wind reverses.
vec4 parcel(vec2 q,vec2 wind,vec3 lens,float extent,float lod){
  float s=fract(.5+wind.y*2.6)-.5;
  q.x-=wind.x;
  vec4 primary=skyStrip(traceParcel(q,lens,s,extent),lod);
  float blend=smoothstep(.055,.445,abs(s));
  if(blend<=.0)return primary;
  vec2 other=traceParcel(q+vec2(.413,0.),lens,s-.5*sign(s),extent);
  return mix(primary,skyStrip(other,lod),blend);
}

#ifdef VOLUME_CLOUDS
// The three normalized HG orders in takram/media.glsl peak at 5.835
// times the isotropic value. Square-root pack that range in the existing
// red radiance channel, leaving coverage, ice folds and height intact.
const float cloudPhaseRange=6.;
vec4 volumeAt(vec2 p,float layer,out float sunlight){
  vec2 q=vec2(p.x,(p.y+.036)/max(.15,skyHorizon()+.067));
  vec2 slope=columnSlope(p,layer<1.5);
  vec2 v=layer==2.?iceWorld(slope)-deckTravel(iceFrame.zw):
      deckPosition(slope,layer)-deckTravel(mix(cloudDrift.xy,cloudDrift.zw,layer));
  vec2 flow=vec2(.0041,-.0031)*air.x*cloudForm.y;
  float roll=field(v*vec2(1.46,1.36)+flow*.43)-.5;
  float grain0=field(v*vec2(4.4,4.8)+flow+.24*roll)-.5;
  float edge=field(v*vec2(11.,10.)-flow+.31*grain0)-.5;
  float detail=.53*roll+.33*grain0+.14*edge;
  q+=vec2(.011*detail,.013*roll+.004*edge);
  q.y=clamp(q.y,.002,.998);
  q.y=(layer+q.y*(layer==2.?.5:1.))/3.;
  vec4 a=textureLod(volumeAtlas,q,0.);
  sunlight=cloudPhaseRange*sq(a.x);
  // Feed a neutral droplet response into the plate relief, never the
  // direct ray again. Only deckScatter converts it to colour.
  float body=layer==2.?.42+.20*a.w:.5+.28*a.w;
  a.x=mix(a.x,body,duskMix());
  float softness=4.*a.y*(1.-a.y);
  a.x+=detail*(.082+.10*softness);
  // Preserve thin banks without letting the high-frequency detail
  // punch clear holes in a continuous rain cloud.
  float strength=layer==0.?1.-.74*lowCanopy():1.;
  a.y=sat(a.y+softness*detail*.55*strength);
  return a;
}
vec4 volumeAt(vec2 p,float layer){
  float unused;
  return volumeAt(p,layer,unused);
}
// Evaluate the sunward face relative to the current, moving volume.
// A thin, exposed edge brightens while an adjacent bank casts shade.
// This is a radiance term only; light never displaces the density field.
float cloudFace(vec2 p, float layer, vec4 medium){
#ifdef PORTABLE_CLOUDS
  vec2 toSun=weatherUV(mix(sun.xy,moon.xy,night())-p);
#else
  vec2 toSun=weatherUV(sun.xy-p);
#endif
  vec2 side=toSun*inversesqrt(.00015+dot(toSun,toSun));
  vec2 delta=side*vec2(.014/camera.x,.014);
  vec2 q=vec2(p.x,(p.y+.036)/max(.15,skyHorizon()+.067));
  vec2 stepQ=delta*vec2(1.,1./max(.15,skyHorizon()+.067));
  vec2 a=q+stepQ, b=q-stepQ;
  float lit=textureLod(volumeAtlas,vec2(a.x,(layer+clamp(a.y,.002,.998))/3.),0.).y;
  float shade=textureLod(volumeAtlas,vec2(b.x,(layer+clamp(b.y,.002,.998))/3.),0.).y;
  float toward=exp(-3.6*length(toSun));
  float rim=(1.-medium.y)*(.24+.76*toward);
  float visible=medium.y*(medium.z-.42);
  return (.62*(shade-lit)+.46*visible+.52*rim+.40*toward-.12)*(.5+.5*direct());
}
// The riverbank can be well below the valley. Project and read the
// fog strip from exactly the same origin as the receiving slope.
float valleyHorizon(){
#ifdef PHOTO_LIGHTING
  return skyHorizon();
#else
  return camera.y;
#endif
}
vec2 valleyRay(float x){
  float az=skyYaw(x);
  return vec2(sin(az),cos(az));
}
float suspended(vec2 p,float path){
  float v=clamp((p.y-valleyHorizon()+.23)/.23,.003,.997);
  vec4 d=textureLod(volumeAtlas,vec2(p.x,(2.5+.5*v)/3.),0.);
  float s=clamp((path-.40)/.15,0.,4.);
  float a=mix(mix(.0,d.x,sat(s)),d.y,sat(s-1.));
  return mix(mix(a,d.z,sat(s-2.)),d.w,sat(s-3.))/max(.07,.25*s);
}

#endif
// The ice volume and its native-resolution detail share one parcel frame.
vec2 iceAxes(vec2 q){
  float angle=.28+.33*shapeSeed.x;
  vec2 axis=vec2(cos(angle),sin(angle));
  return .56*vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x)));
}
vec2 iceTravel(){
  return iceAxes(deckTravel(iceFrame.zw));
}
vec2 iceParcel(vec2 slope){
  // Shape, weather and light share this plane, even for opposite cameras.
  // A fixed path in the sky spans fewer pixels near the horizon.
  return iceAxes(iceWorld(slope))-iceTravel()+shapeSeed.zw;
}

// Sub-grid cirrus. Use the same high ice field and the spherical
// shell intersection from Bruneton (DistanceToTopAtmosphere) in units
// of layer height. The low deck's bounded tangent projection piles
// fibres up at the horizon instead of foreshortening them.
float iceFilaments(vec2 p){
  float elevation=max(0.,rayElevation(p));
  float az=skyYaw(p.x);
  float mu=sin(elevation);
  const float ratio=9600./6360120.;
  float path=(2.+ratio)/(sqrt(mu*mu+ratio*(2.+ratio))+mu);
  vec2 q=iceParcel(vec2(sin(az),cos(az))*cos(elevation)*path);
  float lift=field(.213*mat2(.8,.6,-.6,.8)*q+vec2(.22,.323)+.32*iceCycle.xy)-.5;
  float fold=field(.39*q+vec2(.46,.63)+.28*iceCycle.yz)-.5;
  vec2 stream=q+.148*vec2(lift,fold);
  vec2 shape=stream*vec2(.30,1.221);
  float body=field(shape+.47);
  float fibre=field(2.3*shape+.17*body+.61);
  float mask=smoothstep(.56,.79,.68*body+.32*fibre+.42*lift+.21*fold);
  return 1.-exp(-cover.w*path*.38*mask);
}

// The high deck has one transmission for the sky, reflected rays, stars
// and terrain shadows. Only the final radiance depends on the light.
float iceCloud(vec2 p,out vec3 structure){
  structure=vec3(0.);
  float amount=cover.w;
  if(amount<=.0)return 0.;
  // Advection moves the entire parcel. Local evolution never rescales travel.
  vec2 parcel=iceParcel(columnSlope(p,false));
#ifdef VOLUME_CLOUDS
  float t=air.x*cloudForm.y;
  vec4 veil=volumeAt(p,2.);
  vec2 ray=iceAxes(iceWorld(cloudLight.xy));
#else
  // Losing the volume removes its lighting detail, not the cloud field.
  float t=air.x*.78;
  vec4 veil=vec4(.53,.5,.5,0.);
  float az=mix(skyCamera.y,skyCamera.z,night());
  vec2 ray=iceAxes(iceWorld(vec2(sin(az),cos(az))));
#endif
  // Broad, differently oriented patches set the clearings. Warp both axes
  // in the parcel, not along a fixed brush direction in the photograph.
  mat2 turn=mat2(.8,.6,-.6,.8);
  // Change the supply of ice without shifting the entire deck in calm air.
  // The two envelopes evolve independently; fine structure rides the wind.
  float lift=field(.213*turn*parcel+vec2(.22,.323)+.32*iceCycle.xy)-.5;
  float fold=field(.39*parcel+vec2(.46,.63)+.28*iceCycle.yz)-.5;
  vec2 flow=vec2(lift,fold);
  vec2 q=parcel+.148*flow;
  vec2 swell=vec2(field(.52*q+.18),field(.67*turn*q+.41))-.5;
  vec2 bend=vec2(swell.y,-swell.x);
  q+=.042*bend+.022*flow*sin(.035*t+9.*swell.x);
  vec2 plume=.66*turn*q+vec2(.58,.36);
  float clump=field(plume)-.5;
  // Erode on a less distorted grid so the whole edge cannot curl as a
  // single ribbon. Weather controls both the gaps and the optical depth.
  vec2 fine=parcel+.066*flow+.032*bend;
  float edge=field(1.51*fine+vec2(.4,.85))-.5;
  float rim=field(3.64*turn*fine+.021*edge+.36)-.5;
  float ice=field(9.14*fine+.031*rim+.61)-.5;
  // Thin plumes, broken cells and a deep sheet are continuous regimes,
  // not randomly swapped images. Shear frays edges, never speeds up wind.
  float sheet=smoothstep(.58,.95,amount);
  float broken=smoothstep(.12,.42,amount)*(1.-sheet);
  float bank=.81*lift+.38*fold+(.32+.11*broken)*clump+.072*(veil.y-.5);
  float erosion=(.17+.065*broken)*edge+.127*rim+.081*ice;
  float density=bank+(1.-.25*sheet)*erosion+.41*(amount-.46);
  float vapor=smoothstep(-.082,.134,density);
  float core=smoothstep(.022,.274,density);
  // Only the transition between blue sky and the core can fray.
  float vane=field((q+.051*bend)*vec2(2.3,5.7)+.035*edge+.47);
  float fray=smoothstep(.40,.76,vane+.29*rim)*vapor*(1.-core);
  fray*=clamp(1.05+.28*iceCycle.w-.19*broken-.48*sheet,.5,1.25);
  // At low optical depth the long fibres survive after the broad
  // sheet thins. Reuse the same advected samples and optical budget.
  float wisps=(1.-smoothstep(.18,.42,amount))*smoothstep(.12,.65,vapor);
  float textureWeight=mix(.33,.12,wisps);
  float patches=smoothstep(.0,.22,amount)*(.54+.40*amount)*
      (textureWeight*vapor+.67*core+(.40+.82*wisps)*fray);
  patches=min(1.,patches);
  float depth=veilDepth*clamp(1.+.95*bank+.35*edge+.53*(veil.z-.5),.48,1.6);
  // Compare with the neighbouring sunward (or moonward) column. This
  // changes shading only, even when the light crosses the horizon.
  float relief=clump+.5-field(plume+.042*turn*ray);
  float light=.62+.25*(veil.x-.53)-.10*core+1.09*relief+.43*edge+.21*rim+.19*fray;
  structure=vec3(depth,patches,sat(light));
  return 1.-(1.-patches)*exp(-depth);
}
float iceCloud(vec2 p){
  vec3 unused;
  return iceCloud(p,unused);
}

#ifdef PORTABLE_CLOUDS
bool hasCloudPlate(){
  return textureSize(opticsData,0).x>1;
}
// The portable plate is monochrome. It carries relief, not a chroma key.
// Keep empty rays and sealed decks exact. Only erode the translucent rim,
// with the same samples in the sky, water reflections and ground shadows.
vec2 cloudRelief(vec4 volume,float fine,float body){
  float relief=fine-body;
  float edge=clamp(2.4*relief+.85*(.63-body),-.86,.86);
  float opacity=volume.y+volume.y*(1.-volume.y)*edge;
  float light=.54*(body-.63)+1.15*relief;
  return vec2(volume.x+light,opacity);
}
#endif

// The cumulus study carries its own illumination and blue-minus-red
// separation. Preserve shaded cloud interiors when the sun is behind them.
vec2 middleCloud(vec2 p){
  if(cover.z<=.0)return vec2(0.);
#ifdef VOLUME_CLOUDS
  vec4 medium=volumeAt(p,1.);
#ifdef PORTABLE_CLOUDS
  if(hasCloudPlate()){
    if(medium.y<=0.)return vec2(0.);
    // A higher, separately advected crop. Retain the volume's sunward
    // face, so the plate cannot bake a second sun into the middle deck.
    float h=sat(abs(p.y)/max(.18,skyLens.x));
    vec2 q=vec2(.37+1.15*p.x,.09+.82*h)+.026*(medium.w-.35);
    vec2 wind=cloudDrift.zw;
    vec3 lens=parcelLens(p,1.15);
    float fine=parcel(q,wind,lens,1.,0.).r;
    float body=parcel(q,wind,lens,1.,4.).r;
    vec2 mid=cloudRelief(medium,fine,body);
    float face=cloudFace(p,1.,medium);
    mid.x+=cloudForm.w*(.035+.32*face-.085*medium.y)+.58*deckMoon.y*face;
    return mid;
  }
#endif
  if(!hasSkyAtlas())return vec2(medium.x+cloudForm.w*(.07+.23*cloudFace(p,1.,medium)),medium.y);
#endif
  vec2 drift=cloudDrift.zw;
  vec2 v=weatherUV(p)-drift;
  float roll=field(v*1.43+vec2(0.,air.x*.00083))-.5;
  float eddy=field(v*vec2(2.13,3.31)+.19*roll)-.5;
  float mass,brightness;
  if(hasSkyAtlas()){
    float extent=opticalAtlas.y;
    float h=abs(p.y);
#ifdef VOLUME_CLOUDS
    // Raise the deck mainly by translation. Compressing the full
    // texture with altitude would flatten the billows into streaks.
    h+=middleLift*(.014+.032*h+cloudSky.y*(.009+.07*h));
#endif
    float t=.023+.94*min(h,.30)+.112*(1.-exp(-8.39*max(.0,h-.30)));
    vec2 q=vec2(.044+p.x*.909+.005*roll,t+.007*eddy+.005*roll);
#ifdef VOLUME_CLOUDS
    q+=vec2(.009*(medium.w-.3),.012*(medium.w-.35))+.004*(medium.y-.5);
    q+=vec2(.012,.009)*shapeSeed.yw*(roll+eddy);
#endif
    q.y=clamp(q.y,.006,extent-.007);
    vec3 lens=parcelLens(p,.909);
    vec2 c=parcel(vec2(q.x,q.y/extent),drift,lens,extent,0.).rg;
#ifdef VOLUME_CLOUDS
    vec2 center=vec2(q.x,clamp(q.y/extent,.06,.94));
    vec2 face=parcel(center,drift,lens,extent,4.5).rg;
    vec2 lightRay=weatherUV(sun.xy-p);
    vec2 towardSun=lightRay*inversesqrt(.0001+dot(lightRay,lightRay));
    vec2 shoulder=parcel(center+towardSun*vec2(.012,.042),drift,lens,extent,4.5).rg;
    float exposure=clamp((shoulder.g-face.g)*1.8+(shoulder.r-face.r),-.65,.65);
    // Preserve the original fine fibres, replace part of the baked light.
    c.r+=cloudForm.w*(.62*(.70-face.r)+.26*cloudFace(p,1.,medium)+.18*exposure);
#endif
    // Blue airlight fades towards the horizon of the study. Remove it
    // before blending with another sky, especially below a broken deck.
    float airBlue=1.-.30*smoothstep(.60,1.,q.y/extent);
    float tint=sat(c.g/airBlue);
    mass=1.-tint;
    brightness=mix(c.r,max(.645,c.r),smoothstep(.31,.84,tint));
  }else{
    mass=.51+roll+.61*eddy+.16*(field(v*6.9+.32*eddy)-.5);
    brightness=.68+.53*eddy-.36*roll;
  }
  // Soft chroma key: allow sub-pixel ragged edges, but never interpret
  // the dark blue gaps of the cumulus study as opaque grey cloud.
  float at=.825-.766*cover.z;
#ifdef VOLUME_CLOUDS
  mass+=.37*(medium.y-cover.z);
  mass+=middleLift*(.05*cloudSky.y-.075*cloudSky.z*cover.y);
  brightness+=.38*(medium.x-.64)*medium.y;
#endif
  float coverage=smoothstep(at-.28,at+.28,mass);
  float opacity=mix(coverage,1.,smoothstep(.71,.99,cover.z));
#ifdef VOLUME_CLOUDS
  float altitude=(skyHorizon()-p.y)/max(.12,skyHorizon());
  opacity*=mix(1.,smoothstep(.17,.63,altitude),middleLift*(1.-smoothstep(.62,.95,cover.z)));
#endif
  return vec2(brightness,opacity*smoothstep(.0,.15,cover.z));
}

// One advected volume. x stores fine radiance, y extinction, z relief
// relative to the bulk of this same billow and w the lifted cloud base.
// The plate has perspective baked in. Use its coordinates for advection
// so the sections that wrap a summit stay attached to their parent cloud.
vec4 lowCloud(vec2 p,out float aspectLight){
  aspectLight=0.;
  if(cover.y<=.0)return vec4(0.);
#ifdef VOLUME_CLOUDS
  vec4 m=volumeAt(p,0.);
#ifdef PORTABLE_CLOUDS
  if(!hasCloudPlate()){
#else
  if(!hasSkyAtlas()){
#endif
    aspectLight=m.z-.37+cloudForm.w*cloudFace(p,0.,m);
    float roll=field(weatherUV(p)*vec2(1.3,2.2)-cloudDrift.xy+air.x*.0008)-.5;
#ifdef PORTABLE_CLOUDS
    return vec4(m.xy,0.,.65*roll+.72*(m.w-.33));
#else
    return vec4(m.xy,.08*(m.z-.35),.65*roll+.72*(m.w-.33));
#endif
  }
#endif
  vec2 drift=cloudDrift.xy;
  float h=sat(abs(p.y)/max(.18,skyLens.x));
  vec2 q=vec2(.044+.909*p.x,.022+.954*h*(1.+.30*(1.-h)));
#ifdef VOLUME_CLOUDS
  // The optical plate has its own perspective. Keep the distant horizon
  // fixed, increasing the apparent width and travel of near overhead rolls.
  q.x+=(.5-q.x)*windowCloud.y*(1.-h*h);
#endif
  // Do not multiply accumulated travel by y: that stretches old clouds
  // indefinitely. Let parcel() do the bounded optical foreshortening.
  vec2 v=q-drift*vec2(1.,.445);
  float roll=field(v*vec2(1.34,.92)+vec2(.0,air.x*.00054))-.5;
  float scud=field(v*vec2(3.63,2.41)+.13*roll-vec2(air.x*.00063,0.))-.5;
  q+=vec2(.003*roll+.001*scud,h*(1.-h)*(.018*roll+.009*scud));
#ifdef VOLUME_CLOUDS
  // The calibrated atlas supplies optical detail on each moving face.
  // Shear, condensation and changing optical path reshape that detail.
  float layerT=air.x*cloudForm.y*.0017;
  vec2 shear=vec2(field(v*1.49+vec2(layerT,-layerT)),field(v*1.63+vec2(-layerT,.31*layerT)))-.5;
  q+=vec2(.009,.018)*shear+vec2(.007*(m.w-.33),.007*(m.w-.39))+.003*(m.y-.5);
  q+=vec2(.012,.017)*shapeSeed.xz*shear;
  // Drive cloud detail with the evolving optical column. Keep the plate
  // sharp and its top and bottom registered through a full wrap.
  float boil=lowerAir.z*smoothstep(.38,.91,cover.y);
  float vapor=field(v*vec2(2.6,1.7)+vec2(-2.4,3.1)*layerT+.17*shear)-.5;
  float fold=field(v*vec2(4.8,3.1)+vec2(4.,-2.8)*layerT+.18*vapor)-.5;
  q+=boil*vec2(.012*fold-.008*vapor,h*(1.-h)*(.108*vapor+.061*fold));
  q.y=clamp(q.y,.005,.994);
#endif
  float fine,body,puff=0.,fibres=0.;
#ifdef VOLUME_CLOUDS
  fibres=cloudSky.w*(.43+.23*smoothstep(.17,.49,q.y));
#endif
  if(hasSkyAtlas() || (skyLens.z<.5 && textureSize(opticsData,0).x>1)){
    float extent=hasSkyAtlas()?opticalAtlas.y:1.;
    vec3 lens=parcelLens(p,.909);
    vec3 detail=parcel(q,drift,lens,extent,0.).rgb;
    fine=mix(detail.b,detail.r,fibres);
    // Mips never bleed across the horizon into the forest or lake.
    vec2 coarse=vec2(q.x,clamp(q.y,.041,.955));
    float lod=hasSkyAtlas()?4.7:4.;
    vec3 bulk=parcel(coarse,drift,lens,extent,lod).rgb;
    body=mix(bulk.b,bulk.r,fibres);
    // A detached fair-weather cloud carries cumulus fibres in the same
    // parcel as the low deck. Keep just one opacity and one wind vector.
#ifndef PORTABLE_CLOUDS
    puff=1.-mix(detail.g,bulk.g,.26);
#endif
    // Compare the roll with its light-facing shoulder at the same wind
    // phase. This term is used for lighting only, never for extinction.
    // Fade between emitters while both diffuse sources illuminate the sky.
    float lunar=smoothstep(.0,.09,deckMoon.x)*(1.-smoothstep(-7.,-.5,sun.z));
    vec2 source=mix(sun.xy,moon.xy,lunar);
    vec2 offset=weatherUV(source-p);
    vec2 side=offset*inversesqrt(.002+dot(offset,offset));
    vec2 lit=coarse+vec2(.0065,.020)*side;
    lit.y=clamp(lit.y,.041,.955);
    vec3 sideFace=parcel(lit,drift,lens,extent,lod).rgb;
    float shoulder=mix(sideFace.b,sideFace.r,fibres);
    aspectLight=clamp(4.1*(shoulder-body),-1.,1.);
    // Ragged fragments below the main ceiling. A separate footprint and
    // integrated shear reshape the storm even on a completely grey day.
    // The sample position is weather-independent, so a shower can build
    // or die away without dragging the entire cloud image sideways.
    if(lowerAir.y>.001){
      vec2 uv0=vec2(.31+.69*q.x,.14+.81*q.y);
      uv0+=vec2(.011*scud,.042*roll);
      vec2 flow=.57*drift+.18*vec2(air.y,lensWarp.z);
      uv0.y=clamp(uv0.y,.035,.96);
      float rags=parcel(uv0,flow,parcelLens(p,.627),extent,1.65).b;
      float bank=smoothstep(.07,.78,.46+.82*scud+.45*roll+.84*(.61-rags));
      float opacity=lowerAir.y*(.32+.91*bank);
      fine=mix(fine,rags-.063*bank,opacity);
      body=mix(body,rags,opacity*.72);
      roll+=.39*(bank-.5)*lowerAir.y;
    }
  }else{
    body=.60-.47*roll;
    fine=body-.32*scud;
  }
  // Broken stratus is cut by the large-scale humidity field. A sunlit
  // wisp on a dark roll must remain visible even when its luminance rises.
#ifdef VOLUME_CLOUDS
  float billow=boil*(.084*vapor+.044*fold+.06*(m.w-.35));
  fine+=billow;
  body+=.74*billow;
#endif
  float relief=fine-body;
#ifdef PORTABLE_CLOUDS
  vec2 deck=cloudRelief(m,fine,body);
  deck.y=mix(deck.y,m.y,.66*lowCanopy());
  float face=(cloudForm.w+3.*deckMoon.x)*cloudFace(p,0.,m);
  aspectLight=.78*aspectLight+.42*(m.z-.46)*m.y+.41*face;
  // Keep the old base height: changing light must not uncover terrain.
  float lift=field(weatherUV(p)*vec2(1.3,2.2)-drift+air.x*.0008)-.5;
  deck.x+=.205*face-.08*cloudSky.w*m.y-.046*focus.w;
  // The cloud base also reads z. A changing emitter must not move it.
  deck.x+=.026*(m.z-.35)*max(day(),deckMoon.x);
  return vec4(deck,relief,.65*lift+.72*(m.w-.33));
#else
  float mass=.50+(.62-body)*.97+.70*roll+.33*scud+.23*abs(relief);
#ifdef VOLUME_CLOUDS
  float optical=m.y-cover.y;
  mass+=.37*optical+.019-.06*cloudSky.x;
  // Sparse low cloud needs separate small puffs instead of one band.
  mass+=.124*cloudSky.x*cloudSky.y*(1.-smoothstep(.32,.56,cover.y));
  // Dry air first opens the translucent gaps. Let the actual moving
  // density break up the lower rim along with the centre of each puff.
  float parcelMass=.22*optical+.29*roll+.16*scud+.25*relief;
  mass=mix(mass,.08+.80*puff+parcelMass,.64*cloudSky.w);
  float litFace=clamp(m.x-.72,-.28,.17);
  fine+=.52*litFace*m.y-.062*optical+.16*relief+.036*cloudForm.z;
  aspectLight=.78*aspectLight+.42*(m.z-.46)*m.y;
  float face=cloudFace(p,0.,m);
  fine+=cloudForm.w*(.43*(.66-body)+.205*face);
  aspectLight+=.41*cloudForm.w*face;
  roll+=.47*(m.w-.35)*m.y;
  roll-=cloudSky.w*clamp(1.05*parcelMass+.55*(puff-.5),-.72,.46);
#endif
  float threshold=.968-.927*cover.y;
  float opacity=smoothstep(threshold-.185,threshold+.185,mass);
#ifdef VOLUME_CLOUDS
  // Thin vapour still scatters in the gaps between denser rolls.
  opacity=mix(opacity,m.y,.14-.11*cloudSky.w);
#endif
  // Hand off to the moving volume instead of sealing its thin patches
  // again. With no 3D textures use the moving roll and scud already here.
  float ceiling=smoothstep(.57,.93,cover.y);
#ifdef VOLUME_CLOUDS
  opacity=mix(opacity,1.,ceiling);
  opacity=mix(opacity,m.y,lowCanopy());
#else
  float gap=lowDiffuseGap(-roll-.54*scud+.35*relief,1.-opacity,humidSheet());
  opacity=mix(opacity,1.-gap,max(ceiling,humidSheet()));
#endif
  return vec4(fine,opacity*smoothstep(.0,.14,cover.y),relief,roll+.48*scud);
#endif
}

vec4 lowCloud(vec2 p){
  float unused;
  vec4 deck=lowCloud(p,unused);
  // Only the two-argument overload sees diffuse transmission. Shadows,
  // water glints and star visibility traverse the complete column.
  deck.y=mix(deck.y,1.,lowCanopy());
  return deck;
}

// Single light response for all atmospheric media. Each receives a
// different length of daylight, an Earth-shadow transition and a portion
// of the direct beam from the same solar and lunar direction.
#ifdef PHOTO_LIGHTING
// Only warm the indirect light under a visible, open sky. Direct sunlight
// keeps its own geometric visibility and cloud shadow, even off camera.
float photoOpenSky(){
  float blanket=max(cover.y,max(.76*cover.z,max(.85*climate.y,focus.w)));
  return 1.-smoothstep(.21,.97,blanket);
}
float photoTwilight(){
  if(skyLens.z>.5 || features.y<.5)return 0.;
  return warmth()*photoOpenSky();
}
#endif
vec3 scatterLight(vec2 p,vec3 albedo,float day0,float warm,float silver,float thin){
  float sd=length(weatherUV(p-sun.xy));
  float md=length(weatherUV(p-moon.xy));
  float facing=.5+.5*cos(skyYaw(p.x)-skyCamera.y);
  float forward=.25+.55*sq(facing)+.20*exp(-sd*3.);
  vec3 night=vec3(.013,.028,.055)+vec3(.092,.158,.248)*albedo;
  night+=silver*(.021+(.12+.28*thin)*exp(-md*6.))*vec3(.54,.71,.94);
  vec3 colour=mix(night,albedo,day0);
  // Sunward silver linings in daylight yield to peach at grazing angles.
  float halo=thin*exp(-sd*4.8)*direct();
  colour+=vec3(.17,.145,.108)*halo;
  vec3 blush=vec3(1.,.55,.31)*(.48+.43*lum(albedo))+
             vec3(.034,.024,.11)*(1.-thin);
  // At twilight the translucent edges still catch direct sunlight
  // while the optically thick underside receives blue skylight.
  float glow=warm*forward*(.60+.58*thin);
  colour=mix(colour,blush,.47*glow);
  colour+=vec3(.144,.056,.028)*glow*thin;
#ifdef PHOTO_LIGHTING
  float grazing=photoTwilight()*warm*(.35+.65*thin);
  vec3 rim=mix(vec3(.96,.55,.63),vec3(1.,.66,.38),facing);
  colour=mix(colour,rim*(.32+.82*lum(albedo)),.67*grazing);
#endif
#ifdef VOLUME_CLOUDS
  // Compress just the sunlit shoulder, after the forward scatter lobe.
  // The solar disc itself stays sharp in gaps between clouds.
  vec3 top=max(vec3(0.),colour-.875);
  colour-=cloudForm.w*(top-top/(1.+7.8*top));
#endif
  return colour;
}
// Scalar irradiance, sampled at each layer's base and top. The volume
// stores the extinction-weighted mean h, so a linear endpoint mix at h
// integrates exactly the same gradient as mixing at every density sample.
// Keep sky and sun separate: no surface cosine or second exposure here.
vec3 deckScatter(int layer,vec2 p,vec3 albedo,float day0,float warm,float silver,float thin){
#ifndef DIRECTIONAL_DUSK
  return scatterLight(p,albedo,day0,warm,silver,thin);
#else
  float blend=duskMix();
  if(blend<=0. || cloudFill[0].w<=0.)
    return scatterLight(p,albedo,day0,warm,silver,thin);
  float h=.5, shaft=thin;
#ifdef VOLUME_CLOUDS
  vec4 column=volumeAt(p,float(layer),shaft);
  h=column.w;
#endif
  int k=2*layer;
  vec4 ray=mix(cloudBeam[k],cloudBeam[k+1],h);
  vec4 fill=mix(cloudFill[k],cloudFill[k+1],h);
  // Takram clouds.frag: hemispherical fill changes with droplet height.
  // The solar term already contains phase and in-cloud attenuation.
  // No screen-space halo or minimum direct light in the dark core.
  float gradient=.5+.5*h;
  vec3 incident=fill.rgb*gradient+ray.rgb*(ray.w*shaft);
  vec3 lighting=sqrt(max(vec3(0.),incident*(1./1.05)/fill.w));
  vec3 colour=albedo*lighting;
  // Carry over the night floor and lunar highlights only. No second
  // sunset tint, solar halo, tone map or atmospheric attenuation pass.
  vec3 lunar=vec3(.013,.028,.055)+vec3(.092,.158,.248)*albedo;
  lunar+=silver*(.021+(.12+.28*thin)*exp(-6.*length(weatherUV(p-moon.xy))))*vec3(.54,.71,.94);
  colour+=lunar*(1.-sat(lum(lighting)));
  // Re-use the smooth shoulder from scatterLight, preserving RGB ratios.
  float peak=max(colour.r,max(colour.g,colour.b));
  float excess=max(0.,peak-.875);
  colour*=1.-(excess-excess/(1.+7.8*excess))/max(.875,peak);
  if(blend>=1.)return colour;
  return mix(scatterLight(p,albedo,day0,warm,silver,thin),colour,blend);
#endif
}
// Common neutral highlights and cool diffuse undersides. Only the
// optical thickness, not the layer index, controls the colour of shade.
vec3 cloudWhite(float value,float lit){
  vec3 c=vec3(value)+vec3(-.072,.0,.083)*(1.-.94*lit);
  vec3 bright=max(c-.92,vec3(0.));
  return c-bright+bright/(1.+bright*8.);
}
#ifdef PORTABLE_CLOUDS
// Independent cool sky fill and neutral reflected moonlight. Exposure
// follows the irradiance reaching this layer, including decks above it.
vec3 nightDeck(vec2 p,vec3 colour,float energy,float moonlight,float opacity){
  float light=sat(energy);
  vec3 fill=vec3(.024,.049,.093)+vec3(.067,.105,.16)*light;
#ifdef DIRECTIONAL_DUSK
  float dark=(1.-smoothstep(-10.,-4.,sun.z))*(1.-smoothstep(.22,.94,cover.x));
  dark*=1.-smoothstep(.12,.85,max(climate.x,climate.y));
  fill*=mix(vec3(1.),vec3(.37,.39,.59),dark);
  moonlight*=mix(1.,.58,dark);
#endif
  float glint=light*light*(1.15-.20*opacity);
  float halo=exp(-6.*length(weatherUV(p-moon.xy)))*(.06+.23*(1.-opacity));
  vec3 silver=vec3(.444,.471,.508)*moonlight*(glint+halo);
  return mix(colour,fill+silver,night());
}
#endif
vec3 lowRadiance(vec4 deck,vec2 p,float horizon,float aspectLight){
  float wet=climate.y;
  float depth=sat(.54*cover.y+.36*cover.z+.10*cover.w);
  float sealed=max(rainSheet(),smoothstep(.54,.98,cover.y+.09*cover.z));
  float daylight=sat(1.-.62*cover.z-.27*cover.w-.83*wet-.47*focus.w);
  float open=(1.-sealed)*daylight;
  float thin=smoothstep(.40,.86,deck.x+.22*deck.z);
  float rim=4.*deck.y*(1.-deck.y);
  float diffuse=.628+.13*(1.-depth)-.219*wet+.071*focus.w;
  float contrast=(.84+.19*depth-.26*wet-.20*focus.w)*(1.-.31*horizon);
  float y=diffuse+(deck.x-.61)*contrast+horizon*(.041+.045*wet);
  y+=(.32-.13*sealed)*deck.z+open*(.095+.063*rim+.048*thin);
#ifdef VOLUME_CLOUDS
  y-=open*(.015+.021*rim+.032*smoothstep(.6,.95,deck.x));
  y+=cloudForm.w*(.42*max(0.,.77-y)+.018*(1.-thin));
  // The broken underside is lit by the open sky below the deck.
  y+=cloudSky.w*.33*max(0.,.82-y);
  thin=mix(thin,max(.46,thin),cloudForm.w*.8);
#endif
  float beam=open*aspectLight;
  float lit=sat(.79*thin+.17*open+.20*open*rim+.34*beam);
  y+=beam*(.105*direct()+.053*deckWarm.x)*(1.-duskMix());
  float edge=sat(.64*lit+.26*rim+.34*max(.0,aspectLight));
  float warm=deckWarm.x*(.59+.72*edge);
  float silver=deckMoon.x*(.63+.67*edge);
#ifdef PORTABLE_CLOUDS
  vec3 colour=deckScatter(0,p,cloudWhite(y,lit),deckDay.x,warm,silver,lit);
  // The longer path towards the horizon reduces local contrast.
  float energy=deck.x+.15*deck.z+.18*deckMoon.x*aspectLight;
  energy=mix(energy,.48,.38*horizon*horizon);
  return nightDeck(p,colour,energy,deckMoon.x,deck.y);
#else
  return deckScatter(0,p,cloudWhite(y,lit),deckDay.x,warm,silver,lit);
#endif
}
