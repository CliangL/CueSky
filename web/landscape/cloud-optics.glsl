// Optical data can be camera-aligned in the scene atlas. The portable deck
// has its own full-height texture. Never read the terrain below either one.
uniform sampler2D opticsData;
uniform vec4 skyLens; // horizon, horizontal FOV, optics present, visibility loss
uniform vec4 opticalAtlas; // cirrus and deck extents in normalised texture rows
uniform vec4 lensWarp; // vertical limit, radians per unit, forward surface drift, surface gust
uniform vec4 lowerAir; // ceiling descent, scud, moisture, mixing
uniform vec4 deckDay, deckWarm, deckMoon; // low, middle, high, ground fog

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
uniform vec4 cloudSky, shapeSeed; // sky: lift, fair, upper cloud presence, detached low cloud
float skyHorizon();
float skyFov();
float skyAltitude(float y);
vec2 columnSlope(vec2 p){
  float az=(p.x-.5)*skyFov();
  float linear=(skyHorizon()-p.y)*skyFov()/camera.x;
  float elev=clamp(mix(skyAltitude(p.y),linear,smoothstep(.13,.5,linear)),-.08,1.39);
  float up=max(0.,sin(elev));
  return vec2(sin(az),cos(az))*cos(elev)*inversesqrt(.045+up*up);
}
// Follow the same horizontal distance through a cloud in either wind
// direction. The angular displacement is set by the ray/height ratio.
vec2 deckTravel(vec2 drift){return 3.25*drift;}
#endif

// Optical detail is authored in camera coordinates. Trace a ray backwards
// through the moving deck, in the original lens, before sampling the strip.
// The near limit keeps the turnover above the camera outside the kernel.
vec3 parcelLens(vec2 p,float span){
#ifdef VOLUME_CLOUDS
  vec2 ray=columnSlope(p);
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
vec4 volumeAt(vec2 p,float layer){
  vec2 q=vec2(p.x,(p.y+.036)/max(.15,skyHorizon()+.067));
  vec2 drift=layer==2.?cirrusDrift.xy:mix(cloudDrift.xy,cloudDrift.zw,layer);
  vec2 v=columnSlope(p)-deckTravel(drift);
  vec2 flow=vec2(.0041,-.0031)*air.x*cloudForm.y;
  float roll=field(v*vec2(1.46,1.36)+flow*.43)-.5;
  float grain0=field(v*vec2(4.4,4.8)+flow+.24*roll)-.5;
  float edge=field(v*vec2(11.,10.)-flow+.31*grain0)-.5;
  float detail=.53*roll+.33*grain0+.14*edge;
  q+=vec2(.011*detail,.013*roll+.004*edge);
  q.y=clamp(q.y,.002,.998);
  q.y=(layer+q.y*(layer==2.?.5:1.))/3.;
  vec4 a=textureLod(volumeAtlas,q,0.);
  float softness=4.*a.y*(1.-a.y);
  a.x+=detail*(.082+.10*softness);
  a.y=sat(a.y+softness*detail*.55);
  return a;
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
  float az=(x-.5)*skyFov();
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
#if defined(PORTABLE_CLOUDS) || defined(ALPINE_CIRRUS_R9)
// The ice volume and its native-resolution detail share one parcel frame.
vec2 iceAxes(vec2 q){
  float angle=.28+.33*shapeSeed.x;
  vec2 axis=vec2(cos(angle),sin(angle));
  return .56*vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x)));
}
vec2 iceTravel(){
  return iceAxes(deckTravel(cirrusDrift.xy));
}
vec2 iceParcel(vec2 slope,vec2 travel){
  // Transport the intersection with the ice deck, in lens space.
  // A fixed path in the sky spans fewer pixels near the horizon.
  return iceAxes(slope)-travel+shapeSeed.zw;
}

// The high deck has one transmission for the sky, reflected rays, stars
// and terrain shadows. Only the final radiance depends on the light.
float iceCloud(vec2 p,out vec3 structure){
  structure=vec3(0.);
  float amount=cover.w;
  if(amount<=.0)return 0.;
  // Advection moves the entire parcel. Local evolution never rescales travel.
  vec2 travel=iceTravel();
  vec2 parcel=iceParcel(columnSlope(p),travel);
  float t=air.x*cloudForm.y;
#ifdef PORTABLE_CLOUDS
  // Broad, differently oriented patches set the clearings. Warp both axes
  // in the parcel, not along a fixed brush direction in the photograph.
  vec4 veil=volumeAt(p,2.);
  mat2 turn=mat2(.8,.6,-.6,.8);
  float lift=field(.213*turn*parcel+vec2(.22,.323))-.5;
  float fold=field(.39*parcel+vec2(.46,.63))-.5;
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
  float bank=.81*lift+.38*fold+.42*clump+.072*(veil.y-.5);
  float density=bank+.225*edge+.127*rim+.081*ice+.41*(amount-.46);
  float vapor=smoothstep(-.082,.134,density);
  float core=smoothstep(.022,.274,density);
  // Only the transition between blue sky and the core can fray.
  float vane=field((q+.051*bend)*vec2(2.3,5.7)+.035*edge+.47);
  float fray=smoothstep(.40,.76,vane+.29*rim)*vapor*(1.-core);
  float patches=smoothstep(.0,.22,amount)*(.54+.40*amount)*
      (.33*vapor+.67*core+.40*fray);
  float depth=veilDepth*clamp(1.+.95*bank+.35*edge+.53*(veil.z-.5),.48,1.6);
  // Compare with the neighbouring sunward (or moonward) column. This
  // changes shading only, even when the light crosses the horizon.
  float az=(mix(sun.x,moon.x,night())-.5)*skyFov();
  vec2 ray=iceAxes(vec2(sin(az),cos(az)));
  float relief=clump+.5-field(plume+.042*turn*ray);
  float light=.62+.25*(veil.x-.53)-.10*core+1.09*relief+.43*edge+.21*rim+.19*fray;
  structure=vec3(depth,patches,sat(light));
  return 1.-(1.-patches)*exp(-depth);
#else
  // Retain the native structure of the panoramic ice atlas.
  vec2 q=parcel;
  float bend=field((q+.31*travel)*vec2(.42,.56))-.5;
  float roll=field((q-.16*travel)*vec2(.74,1.26)+.17*bend)-.5;
  // Animate local width instead of adding a constant motion in calm air.
  float spread=.018*sin(.057*t+13.*bend+4.*roll);
  q.y+=.085*bend+.022*roll;
  // Keep the finer tail attached while a faster current combs it out.
  vec2 tail=q-.36*travel;
  float tuft=field(q*vec2(1.25,3.15)+(.065+spread)*roll);
  float silk=field(tail*vec2(2.31,12.6)+.052*tuft+vec2(.0,spread));
  vec4 veil=volumeAt(p,2.);
  float grain=.51*tuft+.49*silk;
  float lace=smoothstep(.31,.79,grain+.29*roll);
  float cluster=smoothstep(.23,.84,.27+1.27*bend+.65*roll+.48*veil.y);
  // A panorama has two lateral vanishing points. Pull the filaments
  // through a pair of overlapping camera-space slices. Project wind along
  // the lens axis into both axes, fading out the slice before it resets.
  vec2 high=cirrusDrift.xy;
  float az=(p.x-.5)*skyFov();
  float v=.017+1.83*min(.52,abs(p.y));
  float edge=4.*v*(1.-v);
  float scale=.71+.57*v;
  vec2 plate=vec2(.5+.909*scale*(p.x-.5)-high.x,v);
  vec2 shift=vec2(-.79*sin(az)*(1.-.68*v),.81*cos(az)*edge);
  plate+=vec2(.008*roll,.013*bend+.003*(silk-.5))*edge;
  float slice=fract(.5+4.*high.y)-.5;
  vec2 at=plate-.25*slice*shift;
  float iceA=skyStrip(at*vec2(1.,opticalAtlas.x),0.).a;
  float fade=smoothstep(.055,.445,abs(slice));
  if(fade>0.){
    vec2 other=at+vec2(.413,0.)+sign(slice)*.125*shift;
    iceA=mix(iceA,skyStrip(other*vec2(1.,opticalAtlas.x),0.).a,fade);
  }
  float crystal=sqrt(iceA)*(.67+.56*cluster+.32*veil.y);
  float holes=smoothstep(.035,.29,iceA);
  lace=.76*crystal+(.08+.23*holes)*lace;
  cluster=sat(.10*cluster+.93*crystal+.25*holes);
  float thickness=cluster*(.12+1.09*lace)+veil.y*(.08+.33*lace);
  float sheet=1.-exp(-1.42*thickness);
  float fibres=smoothstep(.0,.28,amount)*(.35+.62*amount)*sheet;
  float mass=1.+.62*roll+.72*(veil.z-.5)+.58*(lace-.5);
  float depth=veilDepth*clamp(mass,.48,1.6);
  structure=vec3(depth,fibres,sat(veil.x+.16*(lace-.5)));
  return 1.-(1.-fibres)*exp(-depth);
#endif
}
#else
// Retain the photographed filaments above a broader moving ice sheet.
// Return the same transmission for view, reflections, stars and shadows.
float iceCloud(vec2 p,out vec2 structure){
  structure=vec2(0.);
  if(cover.w<=.0)return 0.;
  vec2 drift=cirrusDrift.xy;
  vec2 v=weatherUV(p)-drift;
  float eddy=field(v*vec2(.83,2.7)+air.x*.00038)-.5;
  float sheet;
  if(hasSkyAtlas()){
    vec2 q=vec2(.044+.909*p.x,.017+1.83*min(.52,abs(p.y)));
    q.y+=.008*eddy;
    sheet=parcel(q,drift,parcelLens(p,.909),opticalAtlas.x,0.).a;
  }else{
    float stripe=field(v*vec2(.65,6.5)+vec2(.15*eddy,.07*eddy));
    sheet=sat(1.46*(stripe+.64*eddy-.36));
  }
#ifdef VOLUME_CLOUDS
  vec4 veil=volumeAt(p,2.);
  sheet=sat(sheet*(.68+.65*veil.y));
  // Sparse cirrus forms separate streamers on a blue day.
  float iceGap=field(v*vec2(.94,3.2)+shapeSeed.zw+air.x*.00054);
  sheet*=mix(1.,smoothstep(.21,.6,iceGap+.14*veil.y),cloudForm.w*(1.-cover.w));
#endif
  float amount=smoothstep(.0,.32,cover.w);
  float trail=smoothstep(.0,.83,sheet);
  float haze=smoothstep(.45,1.,cover.w);
  float opacity=(.24+.48*cover.w)*sqrt(sheet)+.17*trail+.14*haze;
  float fibres=sat(amount*opacity)*(.82+.18*smoothstep(.0,.15,cover.w));
  if(veilDepth<=0.)return fibres;
  float roll=field(v*vec2(.36,1.26)+.17*eddy+vec2(.0,air.x*.00029))-.5;
  float mass=1.+1.05*roll+.62*eddy;
#ifdef VOLUME_CLOUDS
  mass+=1.45*(veil.z-.50);
#endif
  float depth=veilDepth*clamp(mass,.42,1.68);
  structure=vec2(depth,fibres);
  return 1.-(1.-fibres)*exp(-depth);
}
#endif
float iceCloud(vec2 p){
#if defined(PORTABLE_CLOUDS) || defined(ALPINE_CIRRUS_R9)
  vec3 unused;
#else
  vec2 unused;
#endif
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
    h+=cloudForm.w*(.014+.032*h+cloudSky.y*(.009+.07*h));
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
  mass+=cloudForm.w*(.05*cloudSky.y-.075*cloudSky.z*cover.y);
  brightness+=.38*(medium.x-.64)*medium.y;
#endif
  float coverage=smoothstep(at-.28,at+.28,mass);
  float opacity=mix(coverage,1.,smoothstep(.71,.99,cover.z));
#ifdef VOLUME_CLOUDS
  float altitude=(skyHorizon()-p.y)/max(.12,skyHorizon());
  opacity*=mix(1.,smoothstep(.17,.63,altitude),cloudForm.w*(1.-smoothstep(.62,.95,cover.z)));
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
  opacity=mix(opacity,1.,smoothstep(.57,.93,cover.y));
  return vec4(fine,opacity*smoothstep(.0,.14,cover.y),relief,roll+.48*scud);
#endif
}

vec4 lowCloud(vec2 p){
  float unused;
  return lowCloud(p,unused);
}

// Single light response for all atmospheric media. Each receives a
// different length of daylight, an Earth-shadow transition and a portion
// of the direct beam from the same solar and lunar direction.
#ifdef PHOTO_LIGHTING
// Only warm the indirect light under a visible, open sky. Direct sunlight
// keeps its own geometric visibility and cloud shadow, even off camera.
float photoTwilight(){
  if(skyLens.z>.5 || features.y<.5)return 0.;
  float blanket=max(cover.y,max(.76*cover.z,max(.85*climate.y,focus.w)));
  return warmth()*(1.-smoothstep(.21,.97,blanket));
}
#endif
vec3 scatterLight(vec2 p,vec3 albedo,float day0,float warm,float silver,float thin){
  float sd=length(weatherUV(p-sun.xy));
  float md=length(weatherUV(p-moon.xy));
  float facing=.5+.5*cos((p.x-sun.x)*radians(skyLens.y));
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
  float glint=light*light*(1.15-.20*opacity);
  float halo=exp(-6.*length(weatherUV(p-moon.xy)))*(.06+.23*(1.-opacity));
  vec3 silver=vec3(.444,.471,.508)*moonlight*(glint+halo);
  return mix(colour,fill+silver,night());
}
#endif
vec3 lowRadiance(vec4 deck,vec2 p,float horizon,float aspectLight){
  float wet=climate.y;
  float depth=sat(.54*cover.y+.36*cover.z+.10*cover.w);
  float sealed=smoothstep(.54,.98,cover.y+.09*cover.z);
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
  y+=beam*(.105*direct()+.053*deckWarm.x);
  float edge=sat(.64*lit+.26*rim+.34*max(.0,aspectLight));
  float warm=deckWarm.x*(.59+.72*edge);
  float silver=deckMoon.x*(.63+.67*edge);
#ifdef PORTABLE_CLOUDS
  vec3 colour=scatterLight(p,cloudWhite(y,lit),deckDay.x,warm,silver,lit);
  // The longer path towards the horizon reduces local contrast.
  float energy=deck.x+.15*deck.z+.18*deckMoon.x*aspectLight;
  energy=mix(energy,.48,.38*horizon*horizon);
  return nightDeck(p,colour,energy,deckMoon.x,deck.y);
#else
  return scatterLight(p,cloudWhite(y,lit),deckDay.x,warm,silver,lit);
#endif
}
