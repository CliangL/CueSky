// Geometry and motion are measured in source pixels. The depth proxy lives
// in affinity, separately from eye distance and separately from the current.
float riverRange(vec2 p){
  return clamp((p.y-riverSettings.z)/max(.001,1.-riverSettings.z),.05,1.);
}
#if defined(SEASON_BANK_ICE) || defined(PHOTO_REGISTERED_RIVER)
float riverProjectedWidth(float bank){
  return max(.018*riverSize.y,.22*(bank-riverSettings.z*riverSize.y));
}
#endif
#ifdef SEASON_BANK_ICE
// A foreground skyline, bridge deck or lamp post can hide water. Its
// silhouette must not become a shallow circular shelf as the river cools.
// Estimate relative depth from the water behind the first visible bank.
// Average across neighbouring columns in master pixels, ignoring holes.
float seasonChannelDepth(vec2 p,float fallback){
  vec2 at=p*riverSize;
  float sum=0.,weight=0.;
  int width=int(riverSize.x);
  for(int i=-4;i<=4;i++){
    int x=int(at.x+float(i)*riverSize.y*.0025);
    if(x<0 || x>=width)continue;
    vec2 code=floor(255.*riverCell(x,width).rg+.5);
    float top=dot(code,vec2(1.,256.));
    if(top<1. || top>at.y+12.)continue;
    float w=5.-abs(float(i));
    sum+=top*w;
    weight+=w;
  }
  if(weight<=0.)return fallback;
  float bank=sum/weight;
  return sqrt(sat((at.y-bank)/riverProjectedWidth(bank)));
}
#endif
LakeFront riverIce(vec2 p,vec4 flow,float affinity,out float channelDepth){
  channelDepth=1.;
  if(riverSettings.y<.5 || climate.w<=0. || affinity<=0.)
    return LakeFront(0.,0.,0.,0.,1.);
  float distance=riverRange(p);
  float waterSpeed=flow.b*riverSettings.x/(60.*distance);
  float shelter=textureLod(depthData,p,0.).b;
  float bed=sat((.94-affinity)/.73);
#ifdef SEASON_BANK_ICE
  bed=seasonChannelDepth(p,bed);
  channelDepth=bed;
#endif
  float joint=field(p*riverSize*vec2(.00026,.00058)+.13);
  float load=.015+.53*bed+.059*(joint-.5)-.038*shelter;
  load+=.26*min(waterSpeed,1.5)+.14*flow.a;
#ifdef SEASON_BANK_ICE
  // Stationary irregular edges in the foreshortened river plane.
  load+=.085*(field(p*riverSize*vec2(.002,.012))-.5);
  return lakeFront(load,affinity,shelter,distance,climate.w,state.z,state.y,false,.045);
#else
  return lakeFront(load,affinity,shelter,distance,climate.w,state.z,state.y,false,.016);
#endif
}
LakeFront riverIce(vec2 p,vec4 flow,float affinity){
  float unused;
  return riverIce(p,flow,affinity,unused);
}
float riverOpenAt(vec2 p){
  if(!riverWet(p*riverSize))return 0.;
  if(riverSettings.y<.5 || climate.w<=0.)return 1.;
  float affinity=texelFetch(responseData,ivec2(p*riverSize),0).b;
  return 1.-riverIce(p,textureLod(riverData,p,0.),affinity).coverage;
}
vec3 riverScene(vec2 p){
  vec3 c=textureLod(scene,p,0.).rgb;
  return c*c;
}
// A static sheet in source coordinates. Reuse the lake's stress field,
// with the short axis compressed along the line of sight. Do not advect
// cracks, trapped air or normal detail with the open-water flow.
struct RiverSheet {
  vec2 tilt;
  float scatter;
  float ridge;
  float recess;
  float clarity;
};
RiverSheet riverSheet(vec2 at,vec2 pixel,float range,float shallow){
  // Perspective compresses the far sheet. Relief is attached to the ice,
  // independent of the liquid velocity, clock and camera crop.
  float extent=riverSize.y*max(.001,1.-riverSettings.z);
  float reach=max(0.,at.y-riverSettings.z*riverSize.y);
  // Integrate the varying apparent scale from the horizon. Multiplying
  // absolute y by that scale can reverse or flatten the far-field slope.
  vec2 q=vec2(at.x*.0044,.023*extent*log(1.+1.8*reach/extent));
  q+=riverSettings.w;
  float patchy=field(q*vec2(.064,.071));
  float swell=field(q*vec2(.17,.24)+.37);
  float fissure=field(q*vec2(.43,.63)+.52);
  // Break long pressure seams at other faults. Their width follows
  // the pixel footprint, not the distance between large plates.
  vec2 grad,fineGrad;
  vec2 fault=q*vec2(1.44,1.23)+.30*vec2(patchy,swell)+.061*(fissure-.5);
  vec3 facet=strainAt(fault,grad);
  vec3 secondary=strainAt(mat2(2.61,1.47,-1.47,2.61)*fault+9.7,fineGrad);
  vec2 split=(facet.xy-vec2(.49,.57)+.021*(secondary.xy-.5))/max(grad,vec2(.14));
  float footprint=max(pixel.x*riverSize.x,pixel.y*riverSize.y);
  float aa=.009+.011*min(footprint,4.);
  float fade=(.65+.35*smoothstep(.08,.45,range))/max(1.,.63*footprint);
  float stress=fade*smoothstep(.12,.68,facet.z+.37*(swell-.5));
  float ridge=1.-smoothstep(.10*aa,aa,abs(split.x));
  float branch=abs(split.y)+max(-split.x,0.);
  ridge=max(ridge,.67*(1.-smoothstep(.0,.84*aa,branch)));
  float recess=1.-smoothstep(.23*aa,2.2*aa,abs(split.x+.016));
  float forks=abs(secondary.x-.52)/max(.16,fineGrad.x);
  float twig=(1.-smoothstep(.0,1.52*aa,forks))*(1.-smoothstep(.0,.33,abs(split.x)));
  ridge=max(ridge,.62*twig)*stress;
  recess*=stress;

  // Fine wind-scoured snow and the buried, less transparent layers
  // have different scales. Their shared axis follows the ice plane.
  vec2 grains=textureLod(grain,q*vec2(.26,.12),0.).ga;
  vec2 s=vec2(q.x,q.y+.32*swell+.074*fissure+.19*facet.y);
  float drift=field(s*vec2(.085,.34)+.14);
  float ribbon=field(s*vec2(.16,.72)+.53);
  float powder=field(s*vec2(.39,2.26)+.76);
  float broken=.55*drift+.28*ribbon+.17*powder;
  float base=.39*patchy+.29*swell+.32*facet.z;
  float drifts=broken+.31*(base-.5)+.055*(grains.x-.5);
  float dust=smoothstep(.52,.69,drifts);
  // Crazing inside a plate picks up snow along one side only.
  float lip=smoothstep(.49,.58,secondary.z+.27*(swell-.5));
  float rim=(1.-smoothstep(.012,.084,abs(split.y)))*lip;
  float compression=(1.-smoothstep(.012,.15,abs(split.x)))*stress;
  float scatter=.025+.11*broken+.105*compression+.105*shallow;
  scatter+=(.12+.29*climate.z)*(dust+.18*rim)+.073*fade*(powder-.5);
  scatter=sat(scatter)*(1.-.51*state.x);
  vec2 tilt=.063*(facet.xy-.5)+.026*(secondary.xy-.5)+.024*(grains-.5)*fade;
  tilt.y+=.054*(ribbon-.5);
  float clarity=smoothstep(.04,.84,.87-.47*base-.22*broken-.14*shallow)*(1.-.69*scatter);
  return RiverSheet(tilt,scatter,ridge,recess,clarity);
}
vec3 riverSky(vec2 p,float light){
  vec2 ray=vec2(p.x,skyHorizon()*.325);
#if defined(PHOTO_LIGHTING) && defined(SEASON_RIVER_OPTICS)
  // Integrate light from low in the visible sky as well as overhead.
  // Only optics-enabled reaches bind the canopy pivots during resolve.
  // Reject partially occluded rays instead of reflecting a dark outline.
  float arch=photoTwilight();
  if(arch>.0){
    vec2 low=vec2(p.x,.83*(duskState.z>.5?skyHorizon():openSkyLine(p.x)));
    if(photoSkyArea(low)>.999 && photoSkyArea(ray)>.999)
      return mix(riverScene(ray),riverScene(low),.84*arch);
  }
#endif
  if(features.y>.5 && textureLod(zones,ray,0.).r>.99)return riverScene(ray);
  vec3 c=mix(vec3(.003,.008,.024),vec3(.115,.305,.59),light);
  c=mix(c,vec3(.37,.436,.52)*(.04+.96*light),cover.x*.76);
  return c+vec3(.23,.062,.012)*warmth();
}
// Keep river slopes in the source plate's angular scale.
float riverDown(float y){
  return clamp(plateLens.y>0. ? (y-plateLens.x)*radians(plateLens.y)/camera.x : -skyAltitude(y),.0,1.35);
}
#ifdef RIVER_SKY_LIGHT
uniform highp sampler2D duskSkyMap;
// The lake's calibrated far-field projection (hydrology.glsl). Measured
// bank rays keep their own anchors; only the distant sky mirrors about
// the optical horizon. Use the same slope as the Fresnel calculation.
vec3 riverDomeSky(vec2 p,vec2 slope,float range){
  float horizon=skyHorizon();
  float down=riverDown(p.y);
  float angularScale=lensWarp.x>0.?1./lensWarp.y:camera.x/skyFov();
  float zoom=lensWarp.x>0.?pow(max(.03,1.-sq((p.y-horizon)/lensWarp.x)),1.5):1.;
#ifdef PHOTO_REGISTERED_RIVER
  vec2 shift=vec2(-2.*slope.x*sin(down)/skyFov(),2.*atan(slope.y)*angularScale*zoom);
#else
  float spread=mix(zoom,.64,smoothstep(.44,.91,range));
  vec2 shift=slope*vec2(-(.024+.31*sin(down))/skyFov(),2.*angularScale*spread);
  shift.y*=.46+.36*range+.13*rainfall;
  shift*=smoothstep(.0,.19,range);
#endif
  shift.x*=smoothstep(.0,.025,min(p.x,1.-p.x));
  float reflectedY=plateLens.y>0. ? horizon-down*angularScale : 2.*horizon-p.y;
  vec2 ray=vec2(p.x,reflectedY)+shift;
  // Top-down, unexposed RGBA8. Convert exactly as riverScene does.
  vec3 c=textureLod(duskSkyMap,vec2(ray.x,ray.y/horizon),0.).rgb;
  return c*c;
}
#endif
vec3 riverRay(vec2 p,vec2 shift,vec3 sky,float sheet,out float confidence,float reach){
  vec4 bank=texelFetch(riverBank,ivec2(p.x*riverSize.x,0),0);
#if defined(BOUNDED_WATER) && defined(PHOTO_REGISTERED_RIVER)
  // Some columns only contain the geometry of an overpass. Use the
  // actual wet run above it, and keep the deck between the two runs.
  if(reach>0.){
    float top=mod(reach-1.,riverSize.y);
    float above=floor((reach-1.)/riverSize.y);
    if(above>0. && bank.a>1. && abs(bank.r-top)<1.5){
      float ray=2.*max(bank.a,top)-p.y*riverSize.y;
      if(ray<above || (ray>bank.g && bank.a>top+1.5)){
        vec2 first=riverCell(int(p.x*riverSize.x),int(riverSize.x)).rg;
        top=dot(floor(first*255.+.5),vec2(1.,256.));
      }else top=max(top,bank.a);
    }
    float known=bank.b*(1.-smoothstep(2.,9.,abs(bank.r-top)));
    bank=vec4(mix(top,bank.r,known),mix(1.,bank.g,known),.92+.08*known,0.);
  }
#endif
  float dist=p.y*riverSize.y-bank.r;
  confidence=0.;
  if(dist<=0.||bank.b<=0.)return sky;
  float spread=min(1.,dist/42.);
  // At grazing angles a rough ice surface reflects a vertical fan of bank
  // heights. Favour the low bank, retaining the position of each tree.
  vec2 q=(vec2(p.x*riverSize.x,bank.r-bank.g*dist)+spread*shift)/riverSize;
  if(sheet>0.){
    // A grazing ice ray near the far bank must clear the mixed shoreline.
    float rise=.68*bank.g*dist;
    q.y+=sheet*(bank.g*dist-sqrt(rise*rise+16.))/riverSize.y;
  }
  if(any(lessThanEqual(q,vec2(0.)))||any(greaterThanEqual(q,vec2(1.)))||
     textureLod(zones,q,0.).g>=.02)return sky;
  confidence=bank.b*mix(smoothstep(0.,5.,dist),1.,sheet);
#ifdef BOUNDED_WATER
  return mix(sky,riverScene(q),confidence);
#else
  vec2 blur=vec2(0.,(1.+spread*1.85)/riverSize.y);
  if(sheet>0.)blur.y+=.073*sheet*bank.g*dist/riverSize.y;
  vec3 center=riverScene(q),land=center;
  if(textureLod(zones,q-blur,0.).g<.02)land+=.25*(riverScene(q-blur)-center);
  if(textureLod(zones,q+blur,0.).g<.02)land+=.25*(riverScene(q+blur)-center);
  return mix(sky,land,confidence);
#endif
}

// Only sample fully exposed land. The environment is premultiplied by
// land area and its empty water pixels would otherwise draw a black rim.
bool riverBankSample(vec2 q){
  return q.y>0. && q.y<1. && all(lessThan(textureLod(zones,q,0.).rg,vec2(.002)))
    && photoOutside(q,textureLod(details,q,0.).b)>.999;
}
vec3 riverContact(vec2 p,float sheet,float edge,float weight,vec3 ice,
                  inout vec3 land,inout float bankShare){
#ifdef BOUNDED_WATER
  // Do not inline a second freeze simulation for mixed pixels on FXC.
  // Shade only the wet fraction. The land component remains unmodified.
  float shade=sheet*(1.-smoothstep(.0,.105,edge))*.54;
  bankShare*=1.-shade;
  return ice*sqrt(1.-shade);
#else
  if(edge>=.105 || (sheet<=0. && weight>=.999))return ice;
  vec2 stepUV=vec2(0.,max(2./riverSize.y,.0036));
  vec2 q=p-stepUV;
  if(!riverBankSample(q)){
    q=p+stepUV;
    if(!riverBankSample(q))return ice;
  }
  // Sub-half-coverage texels have no affinity. Borrow only a contact
  // weight from the water side, never enlarge the ice or water mask.
  if(sheet<=0.){
    vec2 inside=p+.48*(p-q);
    if(!riverWet(inside*riverSize))return ice;
    sheet=1.-riverOpenAt(inside);
    if(sheet<=0.)return ice;
  }
  vec3 bank=textureLod(scene,q,0.).rgb;
  float contact=sheet*(1.-smoothstep(.0,.105,edge));
  if(weight<.999){
    // Limit green spill in the mixed land component to its existing area.
    vec3 dry=bank*(1.-weight);
    float spill=smoothstep(.016,.105,land.g-max(land.r,land.b));
    land=mix(land,dry,.68*contact*spill);
  }
  float shade=smoothstep(.0,.065,edge);
  // The dark contact replaces part of the local ice surface. Remove
  // that same fraction of the reflected ray, whose atmospheric column
  // has already been integrated. Never shade the intervening air.
  float occlusion=contact*(.73-.40*shade);
  bankShare*=1.-occlusion;
  return mix(ice,bank*(.49+.30*shade),occlusion);
#endif
}

// The plate is already lit. Absorb the longer wavelengths over the
// relative path through the water, then return a small fraction of that
// local light. Keep bank shadows and leave surface reflections untouched.
vec3 riverColumn(vec3 plate,float depth,float light){
  vec3 transmission=mix(vec3(.43,.73,.63),vec3(.062,.30,.275),depth);
  vec3 scatter=vec3(.018,.14,.124)*lum(plate);
  return mix(plate,plate*transmission+scatter,light);
}

// hydrology.glsl/openWater: same view law, cloud response and rain veil.
// The river has a neutral plate and an observed bank, not the lake optics atlas.
vec3 riverLiquid(vec2 p,vec3 bed,inout vec3 reflected,float confidence,vec2 slope,
                 float range,float affinity,float light,float moonlight,float currentSheen,
#ifdef PHOTO_REGISTERED_RIVER
                 vec4 optics,float rough,vec3 sky,float beam,
#endif
                 out float bankShare){
  // As the surface breaks up in rain, the diffuse sky contribution
  // recovers and less of the coloured water column is visible.
  float bodyLight=light*(1.-.90*smoothstep(.09,.55,rainfall));
  float down=riverDown(p.y);
  float grazing=sat(.015+sin(down)-slope.y*cos(down));
  float view=1.-grazing;
  float fresnel=.0204+.9796*view*sq(sq(view));
#ifdef PHOTO_REGISTERED_RIVER
  if(climate.w<=0.
#ifdef SEASON_BANK_ICE
     || optics.a>0.
#endif
  ){
    // Mixed edge texels have no local ray. Keep their measured component.
    bankShare=0.;
    if(optics.a<=0.)return bed;
    // Filament, "Specular occlusion", listing 38 (Lagarde). The atlas
    // supplies a *proxy* for accessibility from broad photographic shade,
    // not geometric AO. Apply it only to the indirect reflection.
    // https://google.github.io/filament/main/filament.html#specular-occlusion
    // Broad photographic value includes albedo as well as occlusion.
    // Resolve it towards accessibility in open, well-supported water;
    // keep the dark pier feet and bank contact at their original depth.
    float top=mod(optics.a-1.,riverSize.y);
    float clear=smoothstep(.22,.72,optics.b)*(1.-confidence);
    float ao=mix(optics.b,sqrt(optics.b),clear);
    float specularAO=sat(pow(grazing+ao,exp2(-16.*rough-1.))-1.+ao);
    // The hit is already premultiplied by confidence in reachRay.
    // Apply Filament's specular occlusion to the indirect (sky) part
    // only, before resolving the two sources. Applying AO to Fresnel
    // first leaks full sky radiance into a partially blocked reflection.
    // Keep the normalized incident colour for fog and camera transport.
    float occluded=(1.-confidence)*(1.-specularAO);
    float visible=1.-occluded;
    reflected=max(vec3(0.),reflected-sky*occluded)/max(visible,1.e-6);
    bankShare=visible*fresnel;
    // Fade to the registered contact shadow, not an unoccluded sky ray.
    float contact=smoothstep(0.,5.,p.y*riverSize.y-top);
    bankShare*=contact;
    // Estimate the path from the recorded bank rather than the edge
    // of a foreground roof or pier. Wavelets modulate only local light.
    float depth=smoothstep(0.,riverProjectedWidth(top),p.y*riverSize.y-top);
    vec3 body=riverColumn(bed,depth,bodyLight);
    // Return short wavelengths from sunlit water. A deeper open column
    // has more room for scatter. Keep the measured contact shadow and
    // let diffuse skies, dusk and rainfall retain their own colour.
    float solar=beam*smoothstep(3.,22.,sun.z)*(1.-cover.x)*bodyLight;
    float path=contact*mix(.32,1.,depth)*smoothstep(.12,.68,optics.b);
    float scatter=min(.34,lum(bed))*path*solar;
    body+=max(vec3(0.),vec3(.36,.96,1.91)-body)*scatter;
    body*=1.+light*(1.-.7*rough)*clamp(2.*currentSheen+4.*slope.y,-.19,.19);
    return mix(body,reflected,bankShare);
  }
#endif
  float nearBank=1.-smoothstep(.05,.37,range);
  float reflectance=mix(.115+.755*sqrt(fresnel),.88,nearBank*.67);
  float cloudMix=smoothstep(.14,.96,cover.x);
  float storm=smoothstep(.025,1.,rainfall);
  float depth=sat((.94-affinity)/.73);
  vec3 deep=mix(vec3(.016,.108,.162),vec3(.045,.095,.128),cloudMix);
  deep*=mix(vec3(.23,.43,.61),vec3(1.),light);
  vec3 diffuse=mix(vec3(.32,.544,.733),vec3(.411,.493,.565),cloudMix);
  diffuse*=lightCurve.x*(1.-(.22+.19*cloudMix)*(1.-lightCurve.y));
  vec3 column=mix(sqrt(max(riverColumn(bed,depth,bodyLight),vec3(0.))),deep,.21+.43*depth);
  // When the shore is unknown, use only diffuse skylight and a weak sky ray.
  vec3 ray=sqrt(max(vec3(0.),reflected));
  bankShare=reflectance*mix(.32,.88,confidence);
  vec3 colour=mix(column,ray,bankShare);
  // The reflected part already contains sky and canopy light.
  colour+=diffuse*(.17+.08*range)*(1.-bodyLight*(.29+.78*bankShare))+deep*.34*moonlight;
  colour+=vec3(.024,.047,.064)*light*focus.w+night()*vec3(.006,.021,.033);
  float sheen=clamp(2.04*slope.y+.29*slope.x+currentSheen,-.19,.19);
  colour*=1.+sheen*(1.-.64*storm);
  vec3 wet=vec3(.263,.317,.359)*(.40+.60*light-.05*night())*(1.-.24*depth);
  float wash=storm*mix(.40,.13,depth);
  colour=mix(colour,wet,wash);
  bankShare*=1.-wash;
  return colour*colour;
}

#if defined(BOUNDED_WATER) && defined(PHOTO_AERIAL_SEGMENT)
// Use the incident sky already integrated for the compact water path.
vec3 waterSegment(vec2 p,vec3 color,vec3 ray,float reflected,vec3 sky){
  float z=textureLod(depthData,p,0.).r;
  return sqrt(max(vec3(0.),photoWaterFog(color*color,ray,sky,weatherT(z,airOptics),sat(reflected))));
}
#endif
vec3 riverSurface(vec2 p,vec3 src,float safe,vec2 pixel,float weight,inout vec3 land){
#ifdef BOUNDED_WATER
// The wet mask and the bank are still evaluated at the native pixel.
// Integrate a single footprint over the measured bank instead of nesting
// facade searches, current traces and rain paths in the same FXC program.
  riverSize=vec2(textureSize(zones,0));
  vec2 at=p*riverSize;
  vec4 flow=textureLod(riverData,p,0.);
  float affinity=texelFetch(responseData,ivec2(at),0).b;
  float range=riverRange(p), edge=textureLod(details,p,0.).a;
  float depth;
  LakeFront ice=riverIce(p,flow,affinity,depth);
  vec4 vis=textureLod(irradiance,p,0.);
  float cloud=textureLod(scene,p,0.).a;
  float light=day(), lunar=localMoon(cloud);
  float lit=vis.g*mix(localSun(cloud),.055*lunar,lightDir.w);
  vec3 fill=mix(vec3(.013,.025,.046),vec3(.44,.575,.72),light)*(1.-.26*cover.x);
  vec3 tint=mix(mix(vec3(1.,.93,.8),vec3(1.,.47,.17),dusk()),vec3(.51,.7,1.),lightDir.w);
#ifdef SCENE_LIGHTING
  fill=waterFill(fill,.46+.54*vis.b);
  tint=sceneBeamColour(tint);
#endif
  vec3 beam=tint*vis.r*lit;
  // Smooth handoff between two parcels on the registered flow field.
  vec2 velocity=riverVelocity(flow);
  float phase=fract(riverClock*.37);
  vec2 grid=vec2(.00037,.0017);
  vec2 a=at+velocity*((.5-phase)/.37);
  vec2 b=at+velocity*((.5-fract(phase+.5))/.37);
  vec2 slope=mix(textureLod(grain,a*grid,0.).gb,textureLod(grain,b*grid+.5,0.).gb,
                 abs(2.*phase-1.))-.5;
  float rough=sat(air.w/49.+climate.y);
  slope+=rough*(textureLod(grain,2.1*grid*at-cloudDrift.xy,0.).gb-.5);
  if(impact.z<1. && impact.w>0.)
    slope+=pulseSlope((p-impact.xy)*riverSize/vec2(24.,24.*(.16+.48*range)),impact.z)*impact.w;
  slope*=smoothstep(.0,.1,edge)*ice.openFetch*(1.-ice.coverage)*(1.-.76*safe);
  vec3 sky=riverSky(p,light);
#ifdef RIVER_SKY_LIGHT
  if(duskState.y>.5 && skyHorizon()>0.)sky=riverDomeSky(p,.008*slope,range);
#endif
  float confidence;
  vec4 optics=vec4(0.);
#ifdef PHOTO_REGISTERED_RIVER
  optics=riverProperties(ivec2(at));
#endif
  vec3 reflected=riverRay(p,slope*vec2(2.,7.),sky,ice.coverage,confidence,optics.a);
  vec3 bed=src*src*(.94*fill+.42*beam);
  float bankShare;
  vec3 water=riverLiquid(p,bed,reflected,confidence,.008*slope,range,affinity,light,lunar,.05*slope.y,
#ifdef PHOTO_REGISTERED_RIVER
    optics,rough,sky,lit,
#endif
    bankShare);
  if(ice.coverage>0.){
    RiverSheet plate=riverSheet(at,pixel,range,sat((affinity-.21)/.73));
    float frost=sat(plate.scatter+plate.ridge*.62+.44*climate.z*(1.-depth));
    vec3 ambient=fill+.26*beam+.17*sky;
    vec3 slab=mix(vec3(.15,.42,.68)*ambient,reflected,.18+.32*plate.clarity);
    slab=mix(slab,vec3(.84,.95,1.)*ambient,frost)*(1.-.16*plate.recess);
    slab+=sky*warmth()*(.58-.43*frost);
    water=mix(water,slab,ice.coverage);
    bankShare=mix(bankShare,.28*(1.-frost),ice.coverage);
  }
  float sheet=ice.coverage;
  vec3 color=sqrt(clamp(water,0.,1.));
#else
  riverSize=vec2(textureSize(zones,0));
  vec2 at=p*riverSize;
  float affinity=texelFetch(responseData,ivec2(at),0).b;
  vec4 flow=textureLod(riverData,p,0.);
  float range=riverRange(p), speed=riverSettings.x;
  float edge=textureLod(details,p,0.).a;
  float channelDepth;
  LakeFront ice=riverIce(p,flow,affinity,channelDepth);
  float sheet=ice.coverage;
  bool openOptics=climate.w<=0.;
#ifdef SEASON_BANK_ICE
  // Keep the calibrated highlights and bridge reflections on open
  // patches even when another reach has already frozen.
  openOptics=sheet<.999;
#endif
  float open=affinity>0.?1.-sheet:0.;
  vec3 n=vec3(.5);
  float currentSheen=0.;
#ifdef PHOTO_REGISTERED_RIVER
  vec4 parcels=at.xyxy;
  float packetPhase=.5;
  vec2 normalVariance=vec2(0.);
#endif
  float foam=0.;
  vec4 hits=vec4(0.);
  float cloud=textureLod(scene,p,0.).a;
  vec4 vis=textureLod(irradiance,p,0.);
  float light=day(), moonlight=localMoon(cloud);
  float lit=vis.g*mix(localSun(cloud),.055*moonlight,lightDir.w);
  vec3 tint=mix(mix(vec3(1.,.93,.8),vec3(1.,.47,.17),dusk()),vec3(.51,.7,1.),lightDir.w);
  vec3 fill=mix(vec3(.013,.025,.046),vec3(.44,.575,.72),light)*(1.-.26*cover.x);
#ifdef SCENE_LIGHTING
  fill=waterFill(fill,.46+.54*vis.b);
  tint=sceneBeamColour(tint);
#endif
  vec3 incident=fill+tint*vis.r*lit;
#ifdef SEASON_RIVER_OPTICS
  float fetch=0.;
  float shower=0.;
  if(openOptics && affinity>0.)fetch=upstreamAccess(at);
#endif
  if(open>.001){
    if(speed>0.&&flow.b>0.){
      float period=min(.3*riverSize.y,96.)/speed;
      float phase=riverClock/period+.27+.17*riverNoise2(at*.006+riverSettings.w);
#ifdef PHOTO_REGISTERED_RIVER
      packetPhase=phase;
      n=riverWaves(at,phase,period,0.,parcels.xy);
      n+=riverWaves(at,phase+.5,period,1.,parcels.zw);
#else
      n=riverWaves(at,phase,period,0.)+riverWaves(at,phase+.5,period,1.);
#endif
      foam=smoothstep(.52,.78,flow.a*(.55+.9*n.z))*smoothstep(.05,.30,flow.b)*open;
    }
    // Lift weak capillaries before bank shelter. A monotonic shoulder
    // leaves calm and the existing storm ceiling unchanged.
    float breeze=sat(air.w/49.);
    float wind=breeze*(1.+.83*sq(1.-breeze))*smoothstep(.0,.10,edge)*(1.-textureLod(depthData,p,0.).b);
#ifdef SEASON_RIVER_OPTICS
    if(openOptics)wind*=.22+.98*fetch;
#endif
    vec2 drift=vec2(air.y,-lensWarp.z);
    vec2 windUV=at*vec2(.00018,.00075)-1.75*drift;
    vec2 chop=(vec2(field(windUV),field(1.94*windUV+.2))-.5)*wind*ice.openFetch;
    float band=climate.y>.001?rainColumn(p):1.;
    float flux=sat(rainfall*(1.+(band-1.)*(1.-.52*rainfall)))*textureLod(depthData,p,0.).a;
    hits=riverImpacts(p,pixel,range,flux,chop,wind,riverVelocity(flow)*open,open);
#ifdef SEASON_RIVER_OPTICS
    shower=flux*open;
#endif
    // Currents transport small facets at the mapped speed. Only turbulent
    // reaches can swing an entire reflection. The wind wrinkles are driven
    // by integrated wind, independently of river speed and rain intensity.
    float rapids=smoothstep(.12,.7,flow.a);
    // A transported patch changes the distribution of small facets much
    // more than their mean tilt. Bound its contrast relative to local light.
    currentSheen=dot(n-.5,vec3(.15,.095,.08))*open;
    n.xy=.5+(n.xy-.5)*mix(.024,.95,rapids);
    vec2 rippleUV=at*vec2(.00019,.00215)+chop*.026;
    vec2 wrinkle=textureLod(grain,rippleUV-drift*3.,0.).gb-.5;
    wrinkle+=.52*(textureLod(grain,rippleUV*1.56+drift.yx*1.4,0.).gb-.5);
    // An intermediate wavelength survives minification of thin reaches.
    // Travel in the integrated two-axis wind, independent of river flow.
    vec2 ripples=at*vec2(.000105,.00073)-drift*1.36;
    vec2 lane=textureLod(grain,ripples+.009*chop,0.).gb-.5;
    float coarse=.58*sat(1.-breeze)*smoothstep(.01,.24,range);
    wrinkle+=coarse*lane;
    float exposure=sqrt(wind)*ice.openFetch*(1.-.76*safe);
#ifdef FIELD_WIND
    // Modulate the short-wave energy, never the velocity map or ice load.
    if(exposure>.0 && canopyWave.z>.0001){
      float pressure=fieldFront(at).x-.5;
      float surge=pressure*min(1.,1.65*canopyWave.z);
      currentSheen+=.19*surge*exposure*open;
      exposure*=1.+1.38*surge;
    }
#endif
    currentSheen+=.18*lane.y*coarse*exposure*open;
#ifdef PHOTO_REGISTERED_RIVER
    if(openOptics){
      currentSheen*=.47;
      exposure*=.58;
    }
#endif
    n.xy+=wrinkle*vec2(.23,.48)*exposure+.55*chop*(1.-.76*safe);
    n=.5+(n-.5)*open;
    n.xy+=hits.xy/(1.+.79*abs(hits.xy))*mix(.054,.109,smoothstep(.03,.56,range));
#ifdef CANOPY_MOTION
    if(impact.z<1. && impact.w>0. && open>.0){
      float age=impact.z;
      vec2 shift=riverVelocity(flow)*open*(age/1.4)/riverSize;
      vec2 radius=vec2(24.,24.*(.16+.48*range));
      vec2 d=(p-impact.xy-shift)*riverSize/radius;
      float r=length(d);
      if(r<1.25){
        float path=riverOpenAt(impact.xy)*riverRainPath(impact.xy,shift,p,riverSize);
        // As for rain, perturb the local normal rather than painting a
        // white circle. The trailing trough travels with the first wave.
        float crest=(r-age*(1.74-.74*age))/(.115+.04*age);
        float echo=crest+2.8;
        float wave=crest*exp(-.5*crest*crest)+.46*echo*exp(-.58*echo*echo);
        float energy=smoothstep(0.,.075,age)*(1.-age)*(1.-smoothstep(.86,1.25,r));
        n.xy+=d/max(.05,r)*wave*open*path*energy*.58*impact.w;
      }
    }
#endif
  }
  // Stationary facets carry the reflected shore on ice even while the
  // unfrozen fraction carries current, wind and rain.
  vec2 slope=n.xy-.5;
  RiverSheet plate=RiverSheet(vec2(0.),0.,0.,0.,0.);
  if(sheet>0.){
    plate=riverSheet(at,pixel,range,sat((affinity-.21)/.73));
    slope+=sheet*plate.tilt;
  }
  float confidence;
  vec3 reflected;
#ifdef SEASON_RIVER_OPTICS
  vec4 optics=vec4(0.);
  float rough=0.;
  vec2 tilt=vec2(0.);
  if(openOptics && affinity>0. && riverWet(at)) optics=riverProperties(ivec2(at));
  if(optics.a>0.){
#ifdef PHOTO_REGISTERED_RIVER
    vec3 waves=reachWaves(at,flow,edge,range,fetch,parcels,packetPhase,normalVariance);
#else
    vec3 waves=reachWaves(at,flow,edge,range,fetch);
#endif
    tilt=waves.xy+1.65*slope;
    rough=reachShower(at,pixel,riverVelocity(flow),shower,range,edge,hits,tilt,currentSheen);
#ifdef PHOTO_REGISTERED_RIVER
    // Keep slope variance in the same units as the resolved normals.
    // Unresolved impacts are independent of wind-driven capillaries.
    const vec2 waveGain=vec2(.11,.25);
    vec2 hitGain=vec2(.054,.109)*rough;
    normalVariance=sq(.17)*(waveGain*waveGain*normalVariance+hitGain*hitGain/12.);
    // Move the reflected band, keep the shade of piers and banks fixed.
    optics.g=riverBand(at,optics,tilt).g;
#else
    optics.rgb=riverBand(at,optics,tilt);
    currentSheen+=.11*tilt.y+.23*waves.z;
#endif
    n.xy+=waves.xy*vec2(.11,.25);
  }
#endif
  // The normal seen by the sky, dry geometry and Fresnel must agree.
  vec2 raySlope=.17*(n.xy-.5);
  vec3 sky;
#ifdef RIVER_SKY_LIGHT
  float skyWeight=duskMix();
#ifdef PHOTO_REGISTERED_RIVER
  skyWeight=1.;
#endif
  if(duskState.y>.5 && skyWeight>0. && skyHorizon()>0. && (openOptics || sheet>0.)){
    sky=riverDomeSky(p,raySlope+.34*sheet*plate.tilt,range);
    if(skyWeight<1.)sky=mix(riverSky(p,light),sky,skyWeight);
  }else
#endif
  sky=riverSky(p,light);
  vec3 bed=src*src*incident;
#ifdef PHOTO_REGISTERED_RIVER
  // Reuse the lake's photographic exposure (hydrology.glsl), at the
  // actual pixel. In particular, never displace a baked contact shadow.
  if(openOptics){
    bed=src*src*(.94*fill+.42*vis.r*lit*tint);
    // The plate includes a baked sky. Keep its measured shade, but
    // leave daylight sky colour primarily to the live reflected ray.
    float prior=sat(optics.g)*smoothstep(.003,.065,lum(sky));
    vec3 white=(sky+.012)/(lum(sky)+.012);
    bed=mix(bed,lum(bed)*white,(.76-.63*light)*prior);
  }
  if(optics.a>0.)reflected=reachRay(at,optics,raySlope,sky,normalVariance,bed,confidence);
  else
#elif defined(SEASON_RIVER_OPTICS)
  if(optics.a>0.)reflected=reachRay(at,optics,.41*tilt,sky,rough,fetch,confidence);
  else
#endif
  reflected=riverRay(p,vec2(6.2*slope.x,26.*slope.x+14.*slope.y),sky,sheet,confidence,0.);
  float bankShare;
  float rayCoverage=confidence;
#ifdef PHOTO_REGISTERED_RIVER
  vec3 water=riverLiquid(p,bed,reflected,rayCoverage,raySlope,range,affinity,light,moonlight,currentSheen,
                         optics,rough,sky,lit,bankShare);
#else
  vec3 water=riverLiquid(p,bed,reflected,rayCoverage,raySlope,range,affinity,light,moonlight,currentSheen,bankShare);
#endif
  // For a single registered photograph the bed already contains the measured
  // colour. Preserve riverLiquid instead of applying a seasonal tint again.
#if defined(SEASON_RIVER_OPTICS) && !defined(PHOTO_REGISTERED_RIVER)
  if(optics.a>0.)water=riverScatter(optics,water,incident,sky,light,currentSheen,rough,bankShare);
#endif
  float glint=smoothstep(.63,.85,n.x*.75+n.y*.25);
  vec2 lightPoint=mix(sun.xy,moon.xy,lightDir.w);
  float dy=plateLens.y>0. ? lightPoint.y-(skyHorizon()-riverDown(p.y)*camera.x/skyFov())
                         : p.y+lightPoint.y-2.*riverSettings.z;
  vec2 ray=vec2((p.x-lightPoint.x)*camera.x,dy);
  float path=exp(-38.*ray.x*ray.x-3.*ray.y*ray.y);
  // The outer fringe has no simulated water or ice. During freezing it
  // supplies the original stationary undercoat to riverContact below.
  if(affinity<=0. && climate.w>0.){
    vec3 fringe=mix(bed,reflected*mix(.76,.55,confidence),.09+.27*confidence);
    water=mix(water,fringe,smoothstep(.0,.07,climate.w));
  }
  // The registered dome contains the visible solar and lunar disks.
  // A screen-space lobe here would glow even behind a bridge or bank.
#ifndef PHOTO_REGISTERED_RIVER
  water+=tint*lit*path*(.012+.22*glint);
#else
  if(!openOptics)water+=tint*lit*path*(.012+.22*glint);
#endif
  water=mix(water,vec3(.80,.84,.88)*incident,foam);
  bankShare*=1.-foam;
  if(sheet>0.){
    float thick=smoothstep(.0,.82,ice.thickness);
    float facing=sat(.5-8.*dot(plate.tilt,lightDir.xy));
    float clarity=plate.clarity;
    float milky=plate.scatter;
#ifdef SEASON_BANK_ICE
    // Reserve wind-packed snow for the surveyed shore, never for a
    // bridge span or a foreground object cutting into the water.
    float shelf=1.-smoothstep(.06,.64,channelDepth+plate.tilt.x*2.);
    milky+=.61*(1.-milky)*shelf*climate.z*(1.-state.x);
#endif
    // The reflected sky opens up at shallow viewing angles. The
    // photographic bed retains support shadows, not the summer tint.
    float horizon=1.-smoothstep(.085,.40,range);
    float openSky=sat(1.-max(cover.y,max(climate.x,climate.y)));
    float glow=warmth()*openSky;
    vec3 under=mix(bed,vec3(lum(bed)),.24*milky);
    under=riverColumn(under,clarity,light*(1.-milky));
    vec3 cold=mix(vec3(.14,.35,.49),vec3(.037,.147,.245),clarity);
    float ambientLight=lum(fill);
    vec3 body=cold*(ambientLight+.23*vis.r*lit);
    vec3 slab=mix(body,under,mix(.58,.12,thick)*(.60+.72*clarity));
    float occlusion=mix(.53,1.,smoothstep(.025,.24,lum(src*src)));
    float iceShare=(.13+.24*clarity+.13*glow)*(.35+.65*confidence);
    slab=mix(slab,reflected,iceShare);

    // A rough sheet integrates a broad strip of sky above the
    // reflecting direction. Keep a cool grazing lobe outside the
    // sun's path and a warm return within it, even below the horizon.
    float visibility=.42+.58*vis.b;
    float lowSun=exp(-4.8*ray.x*ray.x);
    float sunReturn=glow*sat(.04+.81*horizon+.34*lowSun);
    float facets=clamp(.75+.41*clarity+2.2*plate.tilt.y,.57,1.19);
    float sheen=(.046+.36*horizon+.13*glow*lowSun)*visibility*facets;
    vec3 tintSky=mix(sky*vec3(.77,1.,.94),sky*vec3(1.16,.63,.57),sunReturn);
    slab=mix(slab,tintSky,sheen);
    // Closer, newly frozen ice shows more of the deep column.
    // On the far reach more of the pale sky is scattered back.
    float winterSky=smoothstep(2.,18.,sun.z)*openSky;
    slab+=winterSky*(.008+.337*sq(horizon))*vec3(.83,.97,.90)*visibility;
    slab*=1.+.31*(facets-.87);
    iceShare*=1.-sheen;
    float twilight=lightCurve.y*sq(1.-light)*smoothstep(-9.,-4.,sun.z);
    vec3 ambient=fill+.24*vis.r*lit*tint+visibility*twilight*(.21*sky+vec3(.095,.121,.186));
    vec3 frost=vec3(.78,.92,1.)*(ambient+.19*sky+.23*winterSky)*(.68+.30*thick);
    // Snow reflects the open hemisphere, broken plates expose the
    // deeper, blue-selective core. Retain chroma at grazing angles.
    float exposure=clamp(.87+6.4*plate.tilt.y+.39*(.5-clarity),.52,1.23);
    slab*=mix(vec3(1.),vec3(.61,.99,1.27)*exposure,winterSky*(1.-horizon));
    frost=mix(frost,vec3(.70,.84,1.)*(.80+.20*visibility),.61*winterSky);
    slab=mix(slab,frost,milky*(1.-.43*glow));
    bankShare=mix(bankShare,iceShare*(1.-milky)*occlusion,sheet);
    slab*=1.-.16*plate.recess;
    slab+=ambient*(.073*ice.crystal*(.22+milky)+.019*ice.lip);
    slab+=vec3(.84,.93,1.)*(.32+.66*thick)*plate.ridge*(.52+facing)*(1.-.68*milky)*ambient;
    // Specular streaks stay fixed to the sheet and follow the sun.
    float track=exp(-74.*sq(ray.x+plate.tilt.x)-3.*ray.y*ray.y);
    slab+=vec3(1.,.27,.12)*sunReturn*(.011+.62*horizon*horizon+.55*track)*visibility*(1.-milky);
    slab+=tint*lit*path*(.044+.29*pow(facing,5.))*(1.-.84*milky);
    // Reflected shore light spreads along the viewing direction on
    // polished plates. Allow its colour through without liquid motion.
    float varnish=glow*confidence*(.20+.80*clarity)*(1.-milky);
    slab+=varnish*max(vec3(0.),reflected-.12)*vec3(1.85,1.03,.63);
    slab=mix(slab,slab*vec3(.56,.59,.78),glow*(1.-horizon));
    slab*=occlusion;
    water=mix(water,slab,sheet);
  }
  vec3 color=rainGlints(sqrt(clamp(water,0.,1.)),hits,light*(1.-.35*cloud),moonlight,lit,tint);
#endif
  if(riverSettings.y>.5 && climate.w>0.)
    color=riverContact(p,sheet,edge,weight,color,land,bankShare);
#ifdef PHOTO_AERIAL_SEGMENT
  color=waterSegment(p,color,reflected,bankShare
#ifdef BOUNDED_WATER
    ,sky
#endif
  );
#endif
  if(climate.x>.001){
    float roll;
    float vapor=photoVapor(p,roll);
    float z=textureLod(depthData,p,0.).r;
    float transmission=fogTransmission(z,p,airOptics.y);
    vec3 veil=mistLight(p,vapor);
    color=sqrt(max(vec3(0.),photoWaterFog(color*color,reflected,veil*veil,transmission,bankShare)));
  }
  return color;
}
