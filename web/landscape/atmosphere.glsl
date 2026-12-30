// V2. The authored lens uses degrees of horizontal field of view. Both
// view and light rays cross the same three wind-advected cloud decks.
// World axes are camera-right, towards the camera and up, respectively.
uniform vec4 airOptics;
float skyHorizon(){return skyLens.y>0.?skyLens.x:camera.y;}
float skyFov(){return radians(skyLens.y>0.?skyLens.y:mix(132.,154.,features.x));}
// Legacy surface coordinates for the registered water reflection.
float skyAltitude(float y) {
  float z=skyHorizon()-y;
  if(lensWarp.x<=0.)return z*skyFov()/camera.x;
  float angle=z*lensWarp.y*inversesqrt(max(1e-8,1.-sq(z/lensWarp.x)));
  return clamp(angle,-PI*.5,PI*.5);
}
// Lift only visible wisps in sparse skies. Keep clear gaps, opaque cores
// and the optical depths used by lighting and shadows unchanged.
float visibleCloud(float opacity){
  float lift=.8*smoothstep(0.,.02,cover.x)*(1.-smoothstep(.08,.24,cover.x));
  return opacity+lift*opacity*(1.-opacity);
}
// Integrate the viewing ray once, back to front. The sky contains only
// high and middle clouds. Low cloud is a nearer volume, with one common
// base over both the sky and the terrain. This avoids doubled blue seams.
float baseCoverage(float distance0,float altitude,vec4 deck){
  float opacity=deck.y;
  float reach=smoothstep(.51,.81,distance0);
  if(reach*opacity<=.0001)return 0.;
  // Only far terrain can enter the cloud base. A lower ceiling at high
  // humidity and in precipitation progressively erases the distant ridge.
  float drops=climate.y+.35*focus.w;
#ifdef PORTABLE_CLOUDS
  // Dry air below a broken deck clears successive ridges without
  // clipping the skyline. Fog, precipitation and low ceilings restore
  // the longer sightline through the clouds. Valley mist is independent.
  float humid=max(max(climate.x,sat(drops)),max(lowerAir.z,smoothstep(.64,.91,cover.y)));
  reach*=mix(smoothstep(.89,1.,distance0),1.,humid);
#endif
  float front=smoothstep(.09,.91,cover.y+.11*drops);
  float bottom=mix(.39,.148,front)-.045*skyLens.w-.021*drops;
#ifdef VOLUME_CLOUDS
  {
    if(cloudLayout.z<.5){
      if(distance0>.999)return opacity;
      if(windowCloud.x<=0.)return 0.;
      // Only a sufficiently long, elevated ray reaches the descending
      // bank. Keep the nearer facade, bridge and river below its base.
      // This is the same moving parcel as the sky, not a second fog pass.
      float rim=windowCloud.z;
      float ceiling=atan(windowCloud.w/max(.51,distance0));
      ceiling+=.16*deck.w+.052*deck.z-.32*lowerAir.x;
      float scud=smoothstep(ceiling-rim,ceiling+rim,altitude);
      return .66*windowCloud.x*opacity*reach*scud;
    }
    bottom=atan(cloudLayout.y/max(.55,distance0))-.026*drops;
  }
#endif
  // Larger rolls droop unevenly. At grazing incidence a short walk
  // along the ray can move a treetop out of the cloud altogether.
  bottom+=.144*deck.w-.54*lowerAir.x+.072*deck.z;
  // An unbroken dry deck may hide the peak without touching the lake.
  // Shorter sightlines retain some dark timber below a rainy ceiling.
  bottom+=.043*front*(1.-sat(drops+.67*climate.x));
  bottom+=.085*(1.-smoothstep(.66,.87,distance0));
  float detached=0.;
#ifdef VOLUME_CLOUDS
  detached=cloudSky.w;
#endif
  // Dry sub-cloud air evaporates thin fragments below the main base.
  float bank=smoothstep(bottom-.16+.055*detached,bottom+.127+.035*detached,altitude);
  // Broken clouds are never replicated over a second bank. Optical
  // depth increases on the longer path near the horizon.
  float thick=1.-smoothstep(.12,.70,altitude);
  float alpha=opacity+(1.-opacity)*thick*(.06+.38*front)*smoothstep(.0,.18,opacity);
  return reach*bank*mix(alpha,opacity,detached);
}
float photoVapor(vec2 p,out float roll){
  vec2 v=weatherUV(p)-vec2(air.y,lensWarp.z)*.80;
  roll=field(v*vec2(1.37,3.2)+vec2(.0,air.x*.00084));
  return .63*roll+.37*field(v*vec2(2.85,9.1)+roll*.16);
}
#ifdef CALIBRATED_DOME
vec3 cityRadiance(vec2 p);
#endif
vec3 mistLight(vec2 p,float vapor){
  vec3 light=scatterLight(p,vec3(.672,.737,.79),deckDay.w,deckWarm.w,deckMoon.w,.37);
  // Scattering varies with incident light; extinction never uses solar time.
  // Let broad drifting banks catch light even when the horizon is opaque.
  float elevation=uFogFrame.z-p.y;
  float low=1.-smoothstep(-.08,.32,elevation+.10*(vapor-.5));
  float band=exp(-abs(elevation+.045+.09*(vapor-.5))*6.);
  light*=.90+.17*vapor+.08*band-.09*low*night();
  light+=vec3(.030,.020,.008)*band*day();
#ifdef CALIBRATED_DOME
  // The coarse angular light meter can illuminate droplets, without
  // bringing distant windows or individual roads back into focus.
  if(night()>0.){
    vec3 city=cityRadiance(p);
    vec3 spill=city/(.0025+lum(city));
    light+=night()*band*spill*vec3(.125,.109,.095);
  }
#endif
  return light;
}
#ifdef PHOTO_LIGHTING
// Mean rain curtain, sampled by both calibrated and depth-only plates.
// Use the same low-deck meter as the advected shafts below.
vec3 rainLightLinear(vec2 p){
  float y=.67-.12*climate.y-.08*cover.y;
  vec3 rain=scatterLight(p,vec3(y)+vec3(-.062,0.,.055),
                          deckDay.w,deckWarm.w,deckMoon.w,.5);
  return pow(max(vec3(0.),rain),vec3(2.2));
}
// xy = front and rear paths, z = exposed fraction, w = reserved.
vec3 photoAir(vec3 rgb,vec2 p,float distance0,float valleyDepth0,float shadow,vec4 layers,bool finiteReceiver,vec3 receiverRain){
#else
vec3 alpineAir(vec3 rgb,vec2 p,float distance0,float valleyDepth0,float shadow){
#endif
  float fog=climate.x;
  float drops=climate.y+.35*focus.w;
  float low=cover.y;
  float damp=max(max(fog,skyLens.w),max(drops,max(valleyDepth0,low)));
  if(damp<.001)return rgb;
  float altitude=rayElevation(p);
  float horizon=1.-smoothstep(.03,.55,altitude);
  float obscure=0.,rainSource=.5;
  if(low>.001 && distance0>.51 && altitude>-.1){
    float edgeLight;
    vec4 deck=lowCloud(p,edgeLight);
    obscure=baseCoverage(distance0,altitude,deck);
    vec3 overcast=lowRadiance(deck,p,horizon,edgeLight);
    // Terrain is already aerially attenuated in the plate. Only the
    // full-sky ray traverses the entire column to a distant cloud base.
    float aerial=distance0>=1.?viewContrast(0,altitude,1.):1.;
#ifdef PHOTO_AERIAL_SEGMENT
    // A cloud touching the ridge lies behind the same foreground rain.
    // Do not stamp an unattenuated deck onto an already integrated ray.
    if(finiteReceiver && airOptics.z>1.5 && airOptics.w>0.)
      overcast=mix(pow(receiverRain,vec3(1./2.2)),overcast,weatherT(distance0,airOptics));
#endif
    rgb=mix(rgb,overcast,visibleCloud(obscure)*aerial);
    rainSource=mix(.5,sat(1.26-deck.x+.54*deck.w),deck.y);
  }
#ifdef PHOTO_AERIAL_SEGMENT
  // At the skyline a ray grazing the ridge and one missing it traverse
  // the same rain. Blend the sky towards that shared scattered radiance
  // in linear light. Steeper rays exit the curtain earlier. The finite
  // receiver was already integrated in the material shader.
  if(!finiteReceiver && distance0>=1. && airOptics.z>1.5 && airOptics.w>0.){
    float rain=1.-sq(1.-climate.y);
    float lengthFraction=horizon;
#ifdef VOLUME_CLOUDS
    // Intersect the rising sky ray with the estimated cloud base. Its
    // height and the observing window use the same length convention.
    // Smoothly limit the grazing ray to the range of the registered view.
    if(windowCloud.w>0.){
      float rise=sin(max(altitude,0.));
      float below=windowCloud.w/length(vec2(windowCloud.w,rise));
      lengthFraction=mix(horizon,below,windowCloud.x);
    }
#endif
    float T=weatherT(lengthFraction,airOptics);
    vec3 sky=pow(max(rgb,vec3(0.)),vec3(2.2));
    rgb=pow(mix(sky,rainLightLinear(p),rain*(1.-T)),vec3(1./2.2));
  }
#endif
  float depth=smoothstep(.43,1.,distance0);
  float roll;
  float vapor=photoVapor(p,roll);
#ifdef VOLUME_CLOUDS
  if(fog>.001)vapor=mix(vapor,suspended(p,distance0),.53*depth);
#endif
  // Mist has its own optical path below. Leave valley and rain terms here.
  float path=max(skyLens.w*(.16+.46*drops),.16*climate.y+.12*focus.w);
#ifdef PHOTO_AERIAL_SEGMENT
  // The finite receiver already integrated visibility in linear light.
  // Preserve shafts, actual low deck intersections, mist and valley pools.
  // The infinite sky and water column still own their original weather.
  if(finiteReceiver)path=.16*climate.y+.12*focus.w;
#endif
  float attenuation=path*distance0*distance0*(.71+vapor)*(.21+.79*depth);
  // Keep distant rain shafts below their source. The cloud itself is
  // visible through less air than the terrain which it has hidden.
  attenuation*=mix(.29,1.,horizon)*(1.-.68*obscure);
  if(drops>.001){
    float axis=climate.y>.001?rainOrigin(p)*5.7:p.x*5.7-air.y*6.2+.05*clamp(air.z,-12.,12.)*p.y;
    float curtain=field(vec2(axis,p.y*.83)+.12*roll);
    float shaft=curtain+.20*(vapor-.5)+.51*(rainSource-.5);
    attenuation*=mix(.56,1.41,smoothstep(.34,.68,shaft));
    if(climate.y>.001){
      // Fine drops merge into a shaft on the long path to the mountain.
      float source=sat(.52+.85*(rainSource-.5)+.74*(rainColumn(p)-1.)+.30*(rainPattern.x-1.));
      // Unresolved drops form a veil well in front of the distant ridge.
      // Suppress the veil over the upper sky and behind the low ceiling.
      float veil=field(vec2(rainOrigin(p)*1.83,p.y*.21-air.x*.003)+.027*roll);
      float strands=field(vec2(rainOrigin(p)*8.3,p.y*.39-air.x*.011)+.02*veil);
      float plumeDepth=smoothstep(.18,.92,distance0)*horizon*(1.-.75*obscure);
      float mass=smoothstep(.24,.78,.56*source+.3*veil+.14*strands);
      attenuation*=mix(1.,.72+.88*source,climate.y*depth);
      attenuation+=plumeDepth*sq(climate.y)*(.035+.24*mass);
    }
  }
  // Mist pools in sheltered hollows. Do not reveal the ridge by printing
  // a second fog silhouette onto the optically opaque cloud in front.
  valleyDepth0*=1.-smoothstep(.48,.96,obscure);
  float extinction=attenuation+valleyDepth0;
  if(extinction<.0001 && fog<.001)return rgb;
  float height=smoothstep(.034,.146,camera.y-p.y+.013*(vapor-.5));
  float grain=.5+.38*(vapor-.5)+.11*height;
  float y=.67+.16*(vapor-.5)-.12*climate.y-.08*low;
  // Upper wisps are backlit above a cool forest floor. Shadow the
  // suspended droplets as well as their receiving slope. Keep opaque
  // sky and ground rays identical as the summit disappears.
  float pool=sat(valleyDepth0)*(.62+.38*lowerAir.z);
  float shaft=pool*(1.-shadow)*(.22+.78*height);
  float lit=deckWarm.w*(.40+.60*height)*(1.-.64*shadow*pool+.32*shaft);
  y+=pool*(.057*height-.049*shadow)+.057*direct()*shaft;
  vec3 tint=mix(vec3(-.062,.0,.055),vec3(-.033,.0,.042),pool);
  vec3 veil=scatterLight(p,vec3(y)+tint,
      deckDay.w,lit,deckMoon.w*(1.-.70*shadow*pool),grain);
  float alpha=1.-exp(-extinction);
  if(fog>.001){
#ifdef PHOTO_LIGHTING
    float transmission=fogTransmission(layers.x,p,airOptics.y);
    if(layers.z>0.){
      float rear=fogTransmission(layers.y,p,airOptics.y);
      transmission=mix(transmission,rear,layers.z);
    }
#else
    float transmission=fogTransmission(distance0,p,airOptics.y);
#endif
    // Use the environment buffer's square transfer, as for emitted flux.
    vec3 scattered=mistLight(p,vapor),surface=mix(rgb,veil,alpha);
    return sqrt(mix(scattered*scattered,surface*surface,transmission));
  }
  return mix(rgb,veil,alpha);
}
#ifdef PHOTO_LIGHTING
vec3 alpineAir(vec3 rgb,vec2 p,float distance0,float valleyDepth0,float shadow){
  return photoAir(rgb,p,distance0,valleyDepth0,shadow,vec4(distance0,0.,0.,0.),false,vec3(0.));
}
#endif
vec3 alpineAir(vec3 rgb,vec2 p,float distance0){
  return alpineAir(rgb,p,distance0,0.,0.);
}
vec3 lakeAir(vec3 exposed,vec2 p,float range){
  float path=(.105+.56*(1.-abs(2.*p.x-1.)))*(1.-smoothstep(.0,.7,range));
  return alpineAir(exposed,vec2(p.x,camera.y-range*.032),path);
}
vec3 cloudAt(vec2 p){
  float low=baseCoverage(1.,rayElevation(p),lowCloud(p));
  return vec3(low,middleCloud(p).y,iceCloud(p));
}
float depthCloud(vec3 c){
  return 1.-(1.-c.x)*(1.-c.y)*(1.-c.z);
}
// Broken daylight only. Leave closed skies, moonlight, rain and snow
// on the calibrated path, including scenes without a mountain profile.
float brokenLight(){
#ifdef VOLUME_CLOUDS
  float sunward=features.y*cloudLayout.z*smoothstep(4.,18.,sun.z)*smoothstep(.04,.48,direct());
  float gaps=smoothstep(.035,.24,cover.y)*(1.-smoothstep(.63,.91,cover.x));
  return sunward*gaps*(1.-smoothstep(0.,.10,climate.y+focus.w+climate.z));
#else
  return 0.;
#endif
}
#ifdef VOLUME_CLOUDS
// A light above/outside the camera can clamp the original shadow ray to
// a single atlas edge. Project a finite footprint onto the same evolving
// decks, filtering only opacity. Keep each kernel inside its own strip.
vec2 softFootprint(vec2 p,vec3 direction,float path){
  vec2 origin=vec2(.5,.42)+vec2(.14*direction.x,-.16*direction.y);
  float scale=clamp(.31/max(.08,cloudLayout.y),.65,1.18);
  // Looking farther along the ground goes up the picture, but down
  // towards the horizon in the cloud atlas. Preserve the wind sign.
  vec2 offset=vec2((p.x-.5)*.54,(skyHorizon()-p.y)*.63+.24*(path-.54));
  vec2 q=clamp(origin+scale*offset,vec2(.022,.055),vec2(.978,.945));
  q.y/=3.;
  const vec2 d=vec2(.010,.009);
  float body=textureLod(volumeAtlas,q,0.).y;
  float edge=textureLod(volumeAtlas,q+d,0.).y+textureLod(volumeAtlas,q-d,0.).y
           +textureLod(volumeAtlas,q+vec2(d.x,-d.y),0.).y
           +textureLod(volumeAtlas,q+vec2(-d.x,d.y),0.).y;
  float low=smoothstep(.02,.66,.36*body+.16*edge);
  // A higher layer spans more ground. Keep its own drift and attenuation
  // even where the sun is outside the photographed field of view.
  float mid=0.;
  if(cover.z>.001){
    vec2 m=clamp(origin+.44*offset,vec2(.04,.08),vec2(.96,.92));
    m.y=(1.+m.y)/3.;
    mid=.5*textureLod(volumeAtlas,m,0.).y
       +.25*(textureLod(volumeAtlas,m+d,0.).y+textureLod(volumeAtlas,m-d,0.).y);
  }
  return vec2(low,mid);
}
#endif
float cloudShadow(vec2 p,vec3 direction,sampler2D ranges){
  if(cover.x<=.002 || direction.z<=0.)return 0.;
#if defined(BOUNDED_LIGHT) && defined(VOLUME_CLOUDS)
  // Integrate the broad footprint directly from the current volume.
  // Avoid rebuilding the full visible cloud detail in every ground ray.
  float path=textureLod(ranges,p,3.).r;
  vec2 deck=softFootprint(p,direction,path);
  vec2 at=clamp(vec2(.5,.5)+.23*(p-.5)+.12*direction.xy,vec2(.04),vec2(.96));
  float ice=textureLod(volumeAtlas,vec2(at.x,(2.+.5*at.y)/3.),0.).y;
  return depthCloud(vec3(deck,ice*.58))*smoothstep(0.,.047,direction.z);
#else
  // A shadow follows the illuminated point across the ground, while the
  // elevation of the light ray is independent of the receiving pixel.
  vec2 ground=weatherUV(p-vec2(.5,skyHorizon()));
  vec2 lens=mix(sun.xy,moon.xy,step(sun.z,-1.));
  // Project the same three fields at increasing distances from the ground.
  float elevation=max(.0,radians(sun.z< -1. ? moon.z : sun.z));
  // The projected footprint contracts in grazing light. Keep the
  // variable ceiling and slant extinction from the camera-ray model.
  ground*=.52+.48*smoothstep(.01,.68,direction.z);
  vec2 lowFootprint=ground*vec2(.46,.52);
#ifdef VOLUME_CLOUDS
  // A low ceiling magnifies the separation of nearby ground receivers.
  lowFootprint*=clamp(.29/max(.08,cloudLayout.y),.63,1.47);
#endif
  vec4 lower=lowCloud(lens+lowFootprint);
  float footprint=baseCoverage(1.,elevation,lower);
  vec2 middle=middleCloud(lens+ground*vec2(.29,.38));
#ifdef VOLUME_CLOUDS
  float light=brokenLight();
  if(light>.001){
    float path=textureLod(ranges,p,3.).r;
    float slope=smoothstep(.16,.45,path);
    // Blend before combining layer extinction. The reflection and full-size land pass share this alpha.
    vec2 deck=softFootprint(p,direction,path);
    footprint=mix(footprint,deck.x,.86*light*slope);
    middle.y=mix(middle.y,deck.y,.58*light*slope);
  }
#endif
  float high=iceCloud(lens+ground*vec2(.16,.20));
  float eclipse=depthCloud(vec3(footprint*(.99-.12*lower.x),
        middle.y*(.98-.24*middle.x),high*.58));
  return eclipse*smoothstep(0.,.047,direction.z);
#endif
}

// Regional transmission is averaged over clear and shaded ground.
// Recover part of the direct beam inside actual gaps. Both banks and
// the lake use the same local visibility, including after moonrise.
float localSun(float cloud){
  float broken=4.*cover.y*(1.-cover.y);
  float gap=broken*(1.-cloud)*(1.-.8*climate.y)*(1.-.7*focus.w);
  float beam=min(1.,direct()*(1.+.51*gap))*(1.-cloud);
#ifdef SCENE_LIGHTING
  // Local contrast around the regional measurement. Bound sun breaks
  // under an almost closed deck. Diffuse skylight bypasses this path.
  float visibility=min(2.,sat(1.-cloud)/max(.33,1.-skyBounce.w));
  beam=mix(beam,min(1.15,sceneLight.y*visibility),sceneLight.x);
#endif
  return beam;
}
float localMoon(float cloud){
  // Direct rays require a visible source. Keep the photographic sky's
  // diffuse twilight independent of the terrain and water beam.
#ifdef SCENE_LIGHTING
  float elevation=sunTint.w;
#elif defined(PHOTO_LIGHTING)
  float elevation=smoothstep(0.,15.,moon.z);
#else
  float elevation=smoothstep(-4.,15.,moon.z);
#endif
  return night()*focus.y*elevation
     *(1.-.63*cover.x)*(1.-.96*cloud)*(1.-climate.x);
}

uniform vec4 meteor;   // head position, current trail vector in aspect-corrected UV
vec3 afterglow(vec2 p,float altitude,float moonRadius,float solarDelta){
  float h=max(0.,skyHorizon()-p.y);
  float airpath=exp(-4.2*h-.60*sin(min(altitude,PI*.5)));
  float scatter=exp(-sq((h-.138)/.113));
  float facing=.5+.5*cos(solarDelta);
  float twilight=smoothstep(-15.,.8,sun.z);
  float glow=twilight*twilight*(.20+.80*sq(facing));
  vec3 sky=vec3(.008,.025,.066)+vec3(.193,.280,.376)*airpath;
  // A broad airglow layer, not a saturated strip at a fixed elevation.
  sky+=vec3(.024,.011,.017)*scatter*(.64+.36*season.w);
  // Calibrate transparent air separately from the broad atmospheric fill.
  // Keep lunar scattering local instead of lifting the entire upper sky.
  vec3 clear=vec3(.001,.016,.046)+vec3(.113,.188,.280)*airpath;
  clear+=vec3(.012,.012,.022)*scatter*(.64+.36*season.w);
  float starlit=smoothstep(.0,.90,nocturne.x)*(1.-.07*nocturne.y);
  // Shorter columns at the zenith scatter less skylight. Continue the
  // falloff in the camera beyond the altitude clamp, avoiding a second
  // bright rim at the very top of an uncropped portrait view.
  clear*=1.-.25*smoothstep(.30,.555,h);
  sky=mix(sky,clear,starlit);
#ifdef DIRECTIONAL_DUSK
  // Separate the dark-sky pedestal from lunar scattering. Do this in
  // the source field, before exposure, cloud lighting and water sampling.
  float deep=(1.-smoothstep(-10.,-4.,sun.z))*(1.-smoothstep(.22,.94,cover.x));
  deep*=1.-smoothstep(.12,.85,max(climate.x,climate.y));
  // Retain the existing long-path horizon glow behind silhouettes. Only
  // short, higher rays reach the dark zenith. This also applies in water.
  deep*=smoothstep(.18,.60,altitude);
  sky*=mix(vec3(1.),vec3(.18,.247,.58),deep);
#endif
  sky+=vec3(.012,.041,.104)*twilight;
  sky+=vec3(.39,.123,.049)*glow*(.35*scatter+2.28*airpath);
  sky+=vec3(.021,.041,.065)*nocturne.y*(.055+exp(-moonRadius*3.8));
  float wisps=field(weatherUV(p)*vec2(.63,1.94)-air.y*.19)-.5;
  sky+=vec3(.009,.012,.018)*wisps*(.48+airpath);
  return sky;
}
// Diffuse starlight in equatorial coordinates. Invert star-vertex.glsl
// on every sky ray so dust lanes and the star catalogue rotate together.
uniform vec4 clocks;
uniform highp sampler2D galaxyData;
// Thin cirrus transmits starlight. Give its denser fibres the same
// additional extinction for the catalogue and the diffuse background.
float cirrusTransmission(float opacity){
  return 1.-.86*smoothstep(.10,.70,opacity)*smoothstep(.25,.74,skyCamera.x);
}
vec3 milkyWay(vec3 ray,float mr) {
  float visible=nocturne.x*(1.-smoothstep(-16.,-7.,sun.z));
  if(visible<=.0001 || ray.z<=0.)return vec3(0.);
  // Rigid inverse of the catalogue rotation. No fit-to-screen term.
  vec2 axis=vec2(sin(clocks.w),cos(clocks.w));
  float east=dot(ray.xy,axis.yx),north=dot(ray.xy,vec2(-axis.x,axis.y)),up=ray.z;
  float meridian=clocks.y*up-clocks.x*north;
  float dec=asin(clamp(clocks.x*up+clocks.y*north,-1.,1.));
  float ra=clocks.z+atan(east,meridian);
  // SVS 4851, zero hours at centre, RA increasing to the left, north up.
  vec2 at=vec2(.5-ra/(2.*PI),.5-dec/PI);
  // Filter the pole only on the panoramic projection.
  float cap=skyCamera.x>0. ? 0. : smoothstep(.66,.955,up);
  vec3 fine=textureLod(galaxyData,at,0.).rgb;
  vec3 diffuse=textureLod(galaxyData,at,2.5+1.95*cap).rgb;
  vec3 map=mix(fine,diffuse,cap);
  // Retain the core's contrast and reject the atlas background overhead.
  float black=.045+.042*smoothstep(.52,.90,up);
  vec3 radiance=max(vec3(0.),map*.94+diffuse*.21-black);
  // A long lens loses the dark surroundings of the band. Separate
  // dust lanes from the broad sky floor in angular space, never in UVs
  // of the screen. Keep the panoramic response and the ray unchanged.
  if(skyCamera.x>0.){
    float zoom=smoothstep(.25,.74,skyCamera.x);
    vec3 broad=textureLod(galaxyData,at,5.).rgb;
    vec3 dust=.48*(fine-diffuse)+1.12*(diffuse-broad);
    float band=smoothstep(.065,.26,lum(diffuse));
    vec3 contrast=max(vec3(0.),1.31*radiance+dust-.038);
    radiance=mix(radiance,mix(.36*radiance,contrast,band),zoom);
  }
  radiance=mix(radiance,vec3(lum(radiance)),.54);
  // Filter the texture near the pole, but taper its energy only outside
  // the visible field to avoid a dark bar in the diffuse Milky Way.
  float pole=smoothstep(.985,1.,up);
  float path=smoothstep(.025,.38,up)*sq(1.-pole);
  float wash=1.-nocturne.y*(.83+.17*exp(-mr*6.));
  float lunarMask=mix(1.,smoothstep(.009,.021,mr),smoothstep(-1.,1.,moon.z));
  return radiance*vec3(.103,.118,.142)*visible*path*wash*wash*lunarMask;
}
float streakAt(vec2 p){
  vec2 ray=meteor.zw;
  vec2 d=weatherUV(meteor.xy-p);
  float u=clamp(dot(d,ray)/max(1e-10,dot(ray,ray)),0.,1.);
  vec2 delta=(d-u*ray)*2402.;
  float r2=dot(delta,delta);
  float taper=sq(1.-u);
  float train=taper*(.31*exp(-1.2*r2)+.043*exp(-.135*r2));
  float head=dot(d,d)*2402.*2402.;
  return nocturne.w*(train+.31*exp(-head*.32)+.060*exp(-head*.046));
}
#ifdef PHOTO_LIGHTING
// Compatibility only. The old look estimated a local horizon from
// coverage. In directional mode an aperture can hide a ray, never bend it.
float openSkyLine(float x){
  float horizon=clamp(skyHorizon(),.0,1.);
  float stepY=horizon*.25;
  float lod=log2(max(1.,stepY*float(textureSize(zones,0).y)));
  float area=0.;
  for(int i=0;i<4;++i)
    area+=textureLod(zones,vec2(x,(float(i)+.5)*stepY),lod).r;
  return clamp(area*stepY,.26*horizon,horizon);
}
#endif
// View-dependent colour of the twilight arch. At a low solar elevation
// the brightest forward scattering is near its azimuth. The antisolar
// side stays cooler. Blend in angular space, with no fixed horizon stripe.
vec3 twilight(vec2 p,float altitude,float variance,float solarDelta){
  float towards=cos(solarDelta)*cos(altitude)*cos(radians(sun.z))
               +sin(altitude)*camera.w;
  float along=sat(.5+.5*towards);
  float height=mix(1.80*(skyHorizon()-p.y),altitude,.66);
#ifdef PHOTO_LIGHTING
  if(duskState.z<.5 && skyLens.z<.5){
    float ridge=openSkyLine(p.x);
    float lift=smoothstep(.035,.30,skyHorizon()-ridge);
    height=mix(height,.125+1.94*max(0.,ridge-p.y),.91*lift);
  }
#endif
  float path=max(.0,height-.072-.066*(along-.5)-.092*variance);
  float amber=exp(-2.68*path);
  vec3 blue=mix(vec3(.222,.335,.565),vec3(.339,.452,.647),along);
  vec3 glow=mix(vec3(.903,.589,.716),vec3(1.058,.679,.347),along);
  vec3 tint=mix(blue,glow,amber);
  float arch=exp(-sq((path-.162)/.279));
  tint+=vec3(.194,.047,.069)*arch;
  tint+=vec3(.16,.04,.007)*sq(along)*exp(-3.66*path);
  return tint;
}
// The air in a distant line of sight shares the sky gradient, but not
// stars, discs, or individual clouds. Evaluate those only on sky rays.
vec3 skyGradientAt(vec2 p,float altitude,float sr,float mr,float solarDelta,float duskVisibility){
  float high=1.-exp(-2.38*altitude);
  float light=day(),dark=night(),warm=warmth();
  float evening=exp(-sr*3.);
  vec3 zenith=mix(vec3(.013,.032,.082),vec3(.145,.385,.708),light);
  vec3 horizon=mix(vec3(.101,.165,.243),vec3(.80,.886,.952),light);
  horizon=mix(horizon,vec3(1.,.49,.219),warm*(.6+.4*evening));
  zenith=mix(zenith,vec3(.263,.289,.497),warm);
  vec3 sky=mix(horizon,zenith,pow(high,.77));
  sky+=vec3(.32,.124,.039)*warm*evening;
  float grey=cover.x;
#ifdef VOLUME_CLOUDS
  grey*=1.-.88*cloudForm.w;
#endif
  sky=mix(sky,vec3(.46,.56,.69)*(.14+.86*light),.33*grey);
  if(skyLens.z>.5){
    float a=smoothstep(.07,.57,altitude);
    vec3 blue=mix(vec3(.78,.87,.95),vec3(.35,.58,.82),a);
    blue+=vec3(.075,.055,.025)*evening;
    vec3 clear=mix(vec3(.028,.087,.173)+vec3(.12,.18,.25)*(1.-a),blue,light);
    clear+=vec3(.013,.011,.026)*dark*(.5+.5*a);
    vec3 sunset=mix(vec3(1.,.566,.38),vec3(.872,.581,.61),smoothstep(.10,.31,altitude));
    sunset=mix(sunset,vec3(.326,.466,.695),smoothstep(.28,.51,altitude));
    sunset+=vec3(.12,.042,.003)*evening;
    float variance=field(weatherUV(p)*vec2(.68,1.38)+air.y*.15)-.5;
    clear+=variance*vec3(.021,.023,.034)*light;
    // High cloud is composited separately. Do not print the original
    // daylight onto the sky in addition to the weather-driven layers.
    clear+=vec3(.071,.048,.021)*light*exp(-p.x*5.4);
    if(hasSkyAtlas() && warm>.0) sunset=twilight(p,altitude,variance,solarDelta);
    sunset+=variance*vec3(.096,.064,.04);
    sky=mix(clear,sunset,warm);
    sky=mix(sky,vec3(.46,.56,.69)*(.14+.86*light),.24*grey);
  }
#ifdef PHOTO_LIGHTING
  float arch=photoTwilight();
#ifdef CALIBRATED_DOME
  arch*=1.-duskMix();
#endif
  if(arch>.0){
    float variance=field(weatherUV(p)*vec2(.68,1.38)+air.y*.15)-.5;
    vec3 colour=twilight(p,altitude,variance,solarDelta);
    // Compress the bright forward lobe before exposure. Keep its hue
    // and internal gradients even when the visible ridge hides the sun.
    float peak=max(colour.r,max(colour.g,colour.b));
    float excess=max(0.,peak-.88);
    colour*=1.-excess*excess/(max(.88,peak)*(.15+excess));
    sky=mix(sky,colour,min(1.,1.18*arch));
  }
#endif
#ifdef DIRECTIONAL_DUSK
  if(duskMix()>0.){
    vec3 physical=scatteredDusk(clamp(altitude,0.,.5*PI),solarDelta);
    // Cloud extinction is handled by the volume pass. Preserve existing
    // visibility at high optical depth without painting the clouds twice.
    float loss=max(climate.x,max(climate.y,focus.w));
    physical=mix(physical,vec3(.46,.56,.69)*(.14+.86*light),
                 max(.24*grey*mix(1.,smoothstep(.65,1.,cover.x),duskState.w),.86*smoothstep(.1,.98,loss)));
#ifdef CALIBRATED_DOME
    sky=mix(sky,physical,duskMix()*duskVisibility);
#else
    // Keep the pre-existing twilight arch on the antisolar side. Fade it
    // with angular height and the measured warm interval; an overcast
    // sky, the forward scattering lobe and night have no retained arch.
    float back=.5-.5*cos(solarDelta);
    float arc=warm*back*(1.-smoothstep(.10,.51,altitude))*(1.-loss);
    sky=mix(sky,physical,duskMix()*duskVisibility*(1.-.5*arc));
#endif
  }
#endif
#ifdef PHOTO_LIGHTING
  // Daylight shoulder in angular space. The same colour field feeds the
  // dome, reflected sky, hemispherical probes and the horizon airlight.
  // Keep the twilight tables, cloud extinction and the solar disc separate.
  float clearDay=smoothstep(5.,22.,sun.z)*sun.w*(1.-skyLens.w);
  float upper=smoothstep(.0,.418,altitude);
  float sideLight=smoothstep(-.98,-.18,cos(solarDelta));
  float aureole=(1.-smoothstep(0.,.18,altitude))*sideLight;
  vec3 clearDome=mix(vec3(.753,.875,1.),vec3(.0,.45,.887),upper);
  clearDome+=sideLight*upper*vec3(.12,.073,.036);
  clearDome+=aureole*vec3(.35,.115,-.135);
  sky=mix(sky,clearDome,.947*clearDay);
  // A short horizontal sightline can be turbid even with zero cloud.
  // Only scatter the unobstructed sky here, leaving terrain to its segment.
  float aerosol=light*skyLens.w*(1.-max(cover.x,max(climate.x,climate.y)));
  sky=mix(sky,vec3(.685,.745,.809),aerosol*(.88-.36*upper));
#endif
  float blueHour=(1.-smoothstep(-6.5,2.5,sun.z))*(1.-.85*duskState.w);
  if(blueHour>.0){
    vec3 clearNight=afterglow(p,altitude,mr,solarDelta);
    sky=mix(sky,clearNight,blueHour*(1.-smoothstep(.39,.95,cover.x)));
  }
#ifdef SCENE_LIGHTING
  sky*=1.+sceneLight.x*(.105*sqrt(skyFill.w)-.08);
#endif
  return sky;
}
// Sky and hemispherical probes receive cloud extinction in their own pass.
// A finite terrain ray instead needs the below-cloud illumination here.
vec3 skyGradientAt(vec2 p,float altitude,float sr,float mr,float solarDelta){
  return skyGradientAt(p,altitude,sr,mr,solarDelta,1.);
}
vec3 skyGradient(vec2 p,float altitude,float sr,float mr){
  return skyGradientAt(p,altitude,sr,mr,skyYaw(p.x)-skyCamera.y);
}
vec3 skydome(vec2 p){
  vec2 solar=weatherUV(p-sun.xy),lunar=weatherUV(p-moon.xy);
  float sr=length(solar),mr=length(lunar);
  vec3 ray=skyRay(p);
  float altitude=max(0.,asin(clamp(ray.z,-1.,1.)));
  float safetyMask=1.-.82*shadeUI(p);
  vec3 sky=skyGradient(p,altitude,sr,mr);
  vec3 haze=sky;
  vec3 structure=vec3(0.);
  float opacity=0.;
  if(cover.w>.001)opacity=iceCloud(p,structure);
  sky+=milkyWay(ray,mr)*safetyMask*cirrusTransmission(opacity);
  if(nocturne.w>.0)
    sky+=vec3(.86,.936,1.)*safetyMask*streakAt(p)*(1.-.71*nocturne.y*exp(-mr*8.));
  // Broad aureoles stay soft. Discs and stars sit behind all three layers,
  // so the water highlight sees the same eclipsing cloud as the view ray.
  vec3 sunTint=mix(vec3(1.,.577,.242),vec3(1.,.965,.866),smoothstep(0.,23.,sun.z));
  float flare=smoothstep(-1.6,.4,sun.z)*sun.w*(1.-climate.x);
  // The forward Mie lobe is present in the new sky. Keep the lens halo
  // and solar disk without duplicating the old broad atmospheric glow.
  float aureole=flare*(.43+.57*safetyMask)*(1.-.86*duskMix());
  sky=mix(sky,sunTint,aureole*(.23*exp(-sr*6.)+.39*exp(-sr*29.)+.36*exp(-sr*143.)));
  sky+=sunTint*aureole*(.084*exp(-sr*6.)+.19*exp(-sr*95.));
  // Chord distance remains stable at the solar limb. Both daylight
  // and dusk see the same angular disc, even near a frame boundary.
  float angle=length(ray-skyDirection(skyCamera.y,radians(sun.z)));
  float radius=.004675, pixel=clamp(.5*fwidth(angle),.00005,.5*radius);
  float disk=(1.-smoothstep(radius-pixel,radius+pixel,angle))*flare;
#ifdef DIRECTIONAL_DUSK
  if(duskState.w>0.){
    // Bruneton RayIntersectsGround. The local horizontal passes above
    // the Earth's limb for an elevated observer. Leave any closer ridge
    // or building to the registered foreground mask during compositing.
    float heightRatio=max(0.,(duskProjection.x-6360.)/6360.);
    float limb=-sqrt(heightRatio*(2.+heightRatio))/(1.+heightRatio);
    float visible=(1.-smoothstep(radius-pixel,radius+pixel,angle))*
                  smoothstep(limb-pixel,limb+pixel,ray.z);
    disk=mix(disk,visible*sun.w*(1.-climate.x),duskState.w);
  }
#endif
  vec3 core=mix(vec3(1.,.994,.94),sunTint,duskState.w*.28);
#ifdef PHOTO_LIGHTING
  // Windowed exposures meter for the sky. A solar photosphere cannot
  // subtract light from an already bright circumsolar band. Roll the
  // disc towards the display white point before cloud and pane losses.
  if(habitat.z>.5){
    vec3 white=mix(vec3(1.,.94,.73),vec3(1.,1.,.985),smoothstep(.0,5.,sun.z));
    core=max(sky,white);
  }
#endif
  sky=mix(sky,core,safetyMask*disk);
  float moonVis=lunarContrast(sky)*safetyMask;
  // Resolve the phase on the local east/down tangent plane of the Moon.
  // Convert angular separation to the phase shader’s unit disc.
  vec3 lunarAxis=skyDirection(skyCamera.z,radians(moon.z));
  float separation=length(ray-lunarAxis);
  if(separation<.012){
    vec3 right=vec3(cos(skyCamera.z),-sin(skyCamera.z),0.);
    vec2 tangent=vec2(dot(ray,right),dot(ray,cross(lunarAxis,right)));
    lunar=tangent*(.009/skyCamera.w);
  }else lunar=vec2(separation*(.009/skyCamera.w),0.);
  sky=moonLight(sky,lunar,moonVis);
  if(cover.w>.001){
    // Broad folds block more light than the bright, wind-combed fibres.
    // Keep the colour response tied to the high deck at dawn and sunset.
    float bank=smoothstep(0.,1.2,veilDepth);
    vec3 body=vec3(.84,.871,.91)+.18*structure.y-.16*min(2.15,structure.x);
    vec3 albedo=mix(vec3(.88,.926,.986),body,bank);
    // Scattered fill cools the dense underside. Preserve light through
    // thin strands and let grazing ice catch dawn before the ground.
    float face=structure.z-.53;
    float thin=sat(.83+.37*face-.43*bank-.20*opacity);
    albedo+=vec3(.51,.46,.36)*face-.058*opacity;
    vec3 ice=deckScatter(2,p,albedo,deckDay.z,deckWarm.z,deckMoon.z,thin);
    float contrast=viewContrast(2,altitude,1.-.33*(1.-smoothstep(.015,.29,altitude)));
    // Thin, illuminated crystals below the volume resolution. Resolve
    // scattering over the remaining transmittance only. Zero high cover,
    // sealed layers and Earth shadow supply no additional direct light.
#ifdef DIRECTIONAL_DUSK
    if(duskState.w>0.){
      float fringe=iceFilaments(p)*duskState.w*(1.-smoothstep(.42,.9,cover.w));
      vec3 beam=cloudBeam[5].rgb;
      vec3 transmission=beam/max(.0001,max(beam.r,max(beam.g,beam.b)));
      vec3 strand=ice*mix(vec3(1.),transmission,sat(lum(beam)*cloudBeam[5].w));
      sky=mix(sky,strand,fringe*contrast);
    }
#endif
    ice=mix(haze,ice,contrast);
    float strands=visibleCloud(opacity);
    float sunward=sun.w*smoothstep(5.,22.,sun.z)*(1.-smoothstep(.23,.6,cover.x));
    strands+=sunward*strands*(1.-strands);
    sky=mix(sky,ice,strands);
  }
  // Behind the lower rolls, a dense column passes diffuse light from
  // above, never a clear view of the disc or stars. Put the diffuse
  // background *behind* the independently moving middle cloud.
  float canopy=lowCanopy();
  if(canopy>0.){
    vec3 fill=mix(vec3(.056,.093,.151),vec3(.782,.806,.837),deckDay.y);
    fill*=1.-.13*climate.y;
    sky=mix(sky,fill,canopy);
    haze=mix(haze,fill,canopy);
  }
  if(cover.z>.001){
    vec2 mid=middleCloud(p);
    float thin=smoothstep(.36,.93,mid.x);
    float value=.69+(mid.x-.60)*.87;
    float under=.13*cover.y;
#ifdef VOLUME_CLOUDS
    under*=1.-.9*cloudForm.w;
    value+=cloudForm.w*.48*max(0.,.77-value);
    thin=mix(thin,max(.6,thin),cloudForm.w);
#endif
    // Opposite sides of the low ceiling see different irradiance.
    // Retain the middle cloud's own volume and surface contrast.
    under*=1.-canopy;
    value+=canopy*(.092+.24*(mid.x-.60));
    vec3 cumulus=cloudWhite(value,thin);
    cumulus*=1.-.17*climate.y-under;
    vec3 cloud=deckScatter(1,p,cumulus,deckDay.y,deckWarm.y,deckMoon.y,thin);
#ifdef PORTABLE_CLOUDS
    cloud=nightDeck(p,cloud,mid.x,deckMoon.y,mid.y);
#endif
    cloud=mix(haze,cloud,viewContrast(1,altitude,1.-(1.-smoothstep(.02,.43,altitude))*.32));
    sky=mix(sky,cloud,visibleCloud(mid.y));
  }
  sky=alpineAir(sky,p,1.);
  return skyDither(sky,p);
}
