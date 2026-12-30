// Water and ice share a surface, an illumination field and a reflection ray.
// Coordinates are in the uncropped source. No screen-space seeds or frame
// borders participate in freezing, fractures or snow transport.
vec2 pulseSlope(vec2 r,float age){
  float distanceToCenter=length(r);
  float phase=distanceToCenter-.36*age;
  float profile=sq(max(0.,1.-abs(phase)*7.8));
  float height=profile*smoothstep(.0,.09,age)*sq(1.-age);
  return r/max(.015,distanceToCenter)*sin(phase*76.)*height;
}

// Use a finite footprint over the illuminated environment. Never mirror
// protected pixels, the lake itself, or streaks clamped to the texture edge.
vec3 shoreRay(vec2 q,vec3 fallback){
  float border=min(q.x,1.-q.x);
  float valid=smoothstep(-.014,.0,border)*smoothstep(.0,.014,q.y);
#ifdef OPEN_RAIN_LAKE
  valid*=1.-textureLod(zones,q,0.).g;
#else
  valid*=(1.-textureLod(zones,q,0.).g)*(1.-textureLod(details,q,0.).b);
#endif
  vec3 c=textureLod(scene,q,0.).rgb;
  return mix(fallback,c*c,valid);
}

// In the foreshortened view a crest is many pixels wide but can be a
// single pixel tall. Using the long axis for an isotropic mip lookup loses
// most of the short band. Integrate across the row with two narrower taps.
uniform highp sampler2D waveSlopes;
uniform highp sampler2D gustMap;
uniform vec4 gustBounds; // origin and extent in metres
uniform vec4 waveBand; // inverse patch lengths, slope scale, storage bias
vec2 capillaries(vec2 pos,vec2 dx,vec2 dy) {
  vec2 offset=.24*dy;
  vec2 a=textureGrad(waveSlopes,pos-offset,dx,.47*dy).ba;
  vec2 b=textureGrad(waveSlopes,pos+offset,dx,.47*dy).ba;
  return (.5*(a+b)-waveBand.w)*waveBand.z;
}
vec2 lakeSlope(vec2 p,vec2 pixel,float range,float shelter,float rain,float fetchIce,float lead,out float wind,out float crest) {
  float d=range+.33;
  float across=14.2*camera.x*pow(d,-.46);
  float x=(p.x-.5)*across;
  float z=61.*log(d);
  vec2 point=vec2(x,z);
  // Fast capillaries and lingering swell share the exact same fetch as
  // the reflection. Decode the square-root speeds after interpolation.
  vec2 speed=textureLod(gustMap,(point-gustBounds.xy)/gustBounds.zw,0.).rg;
  speed*=vec2(.12+.88*fetchIce,.30+.70*sqrt(fetchIce));
  vec2 energy=speed*speed*shelter;
  wind=mix(energy.y,energy.x,.62);
  float dr=pixel.y/max(.04,1.-camera.y);
  vec2 dx=vec2(pixel.x*across,0.);
  vec2 dy=vec2(-.46*x,61.)*(dr/d);
  // Shoals refract individual wave fronts. Keep the offset registered to
  // the lake so it cannot drag the reflected skyline from side to side.
  point+=vec2(.79,.53)*vec2(field(point*.0031),field(point*.0024+.61));
  float k=waveBand.x*.73;
  vec2 swell=(textureGrad(waveSlopes,point*k,dx*k,dy*k).rg-waveBand.w)*waveBand.z;
  mat2 turn=mat2(.6,.8,-.8,.6);
  k*=2.95;
  vec2 crossing=transpose(turn)*(textureGrad(waveSlopes,turn*point*k+.37,turn*dx*k,turn*dy*k).rg-waveBand.w)*waveBand.z;
  // Wind ripples travel over the long waves. Let the long slope steepen
  // only their leading face, keeping the capillary band in motion.
  mat2 slant=mat2(.96,-.28,.28,.96);
  float fine=waveBand.y*.92;
  vec2 ripple=capillaries((point-.043*swell)*fine,dx*fine,dy*fine);
  fine=waveBand.y*.284;
  vec2 chop=transpose(slant)*capillaries(slant*(point-.024*crossing)*fine+.11,slant*dx*fine,slant*dy*fine);
  // Shorter streaks travel over the broad gusts. The panorama's
  // forward axis is opposite to the lake's toward-camera coordinate.
  float patchWind=field((point-vec2(air.y,-lensWarp.z)*295.)*vec2(.018,.012));
  float fetch=smoothstep(.0,.18,range);
  vec2 breeze=speed*sqrt(shelter)*(.49+.51*smoothstep(.0,.21,energy));
  // Snowfall in light winds and raindrop impacts damp short wind waves.
  breeze*=(1.-.48*focus.w*(1.-smoothstep(.13,.58,wind)))*(1.-.29*rain);
  // Fresh patches carry closely spaced ripples. Older wakes favour
  // longer, sparse crests. Interpolate power across independent scales
  // rather than stretching the FFT coordinates as a gust passes.
  // Keep a neutral mix when both 8-bit channels decay to zero, so rain
  // on still water cannot flicker as the last wind samples quantise.
  float fresh=(speed.x+.012)/(speed.x+speed.y+.024);
  float dense=smoothstep(.322,.571,fresh+.43*(patchWind-.5));
  vec2 low=sqrt(mix(vec2(.70,.012),vec2(.13,.67),dense));
  vec2 high=sqrt(mix(vec2(.021,.79),vec2(1.36,.075),dense));
  vec2 longWave=low.x*swell+low.y*crossing;
  vec2 shortWave=high.x*ripple+high.y*chop;
  // Short crossing waves show through the long reflections in a
  // wind-exposed lead. Integrate at the projected pixel size, and let the
  // same local gust energy drive them to zero against solid ice.
  if(lead>.0){
    mat2 crossflow=mat2(.8,-.6,.6,.8);
    float kFine=waveBand.y*1.89;
    vec2 micro=transpose(crossflow)*capillaries(crossflow*(point-.07*longWave)*kFine+.23,
                                      crossflow*dx*kFine,crossflow*dy*kFine);
    shortWave+=.42*lead*micro*smoothstep(.18,.73,range);
  }
  vec2 fineWave=shortWave*(.79+.62*breeze.x+.31*rain)*clamp(1.+.31*longWave.y,.64,1.5);
  // Raise only short-wave contrast on exposed open water. Keep the
  // advected spectrum, shore protection, long swell and ice intact.
  vec2 amplitude=.083*breeze;
  amplitude.x*=1.+.46*sq(1.-sat(energy.x))*fetch*sqrt(shelter);
  // A local gust raises the short crests first. The two spatial gust
  // maps still drive shelter, propagation, and decay of the longer swell.
  amplitude.x*=1.+.28*lensWarp.w*fetch*patchWind;
  vec2 wave=longWave*amplitude.y+fineWave*amplitude.x;
  float strength=(.29+.71*sqrt(range))*(.74+.52*patchWind);
  // Residual rolling water between fresh wind streaks has little glint.
  // A rain shower restores small-scale energy even inside these gaps.
  strength*=mix(.68,1.03,max(dense,smoothstep(.0,.37,rain)));
  // Unresolved facets on the sharpest crests catch a narrow glint.
  float flank=.56*(longWave.y+fineWave.y)+.62*shortWave.y+.26*abs(ripple.x);
  crest=smoothstep(.72,1.55,flank)*fetch*(breeze.x+.018*rain);
  return wave*strength;
}

// Use the local metering of the clear plate and its ripple contrast.
// The moving, reflected image itself always comes from the lit scene.
vec3 openWater(vec3 reflected,vec2 p,vec2 pixel,float range,float wind,float rain,
               float sunlight,float moonlight,float grazing,vec2 slope,float crest){
  float light=day(),glow=warmth();
  float cloudMix=smoothstep(.14,.96,cover.x);
  float fetch=smoothstep(.014,.27,range);
  float depth=smoothstep(.18,1.,range);
  float storm=smoothstep(.025,1.,rain);
  vec3 ray=sqrt(max(vec3(0.),reflected));
#ifdef PHOTO_BASIN
  // Slot 11 contains clouds. Only meter the current blended neutral
  // plate (9). Use the residual for ripples, never replay baked scenery.
  vec3 plate=textureGrad(neutralColor,p,vec2(pixel.x,0.),vec2(0.,pixel.y)).rgb;
  vec3 meter=textureLod(neutralColor,p,4.).rgb;
  depth=sat(lakeBasin(p.x,range));
#else
  vec3 plate=textureGrad(opticsData,p,vec2(pixel.x,0.),vec2(0.,pixel.y)).rgb;
  vec3 meter=textureLod(opticsData,p,4.).rgb;
#endif
  float daylight=light*(1.-.84*glow);
  float nearBank=1.-smoothstep(.05,.37,range);
  // A lake reflects the shore at grazing incidence. As the view steepens,
  // the water column absorbs red light and transmits a deep blue-green.
  float view=1.-grazing;
  float fresnel=.0204+.9796*view*sq(sq(view));
  float reflectance=mix(.115+.755*sqrt(fresnel),.88,nearBank*.67);
  vec3 deep=mix(vec3(.016,.108,.162),vec3(.045,.095,.128),cloudMix);
#ifdef PHOTO_BASIN
  // Let the local shallow bed show through without moving the reflected
  // bank. The inferred depth is relative to this image, not in metres.
  deep=mix(deep,clamp(meter,vec3(.02),vec3(.44)),.47*(1.-depth));
#endif
  deep*=mix(vec3(.23,.43,.61),vec3(1.),light);
  vec3 diffuse=mix(vec3(.32,.544,.733),vec3(.411,.493,.565),cloudMix);
  // A moonless sky still supplies diffuse light and a moving reflection.
  float indirect=lightCurve.x*(1.-(.22+.19*cloudMix)*(1.-lightCurve.y));
#ifdef SCENE_LIGHTING
  indirect=mix(indirect,sqrt(skyFill.g),sceneLight.x);
#endif
  diffuse*=indirect*(.47+.62*meter.r)*(.76+.24*sunlight);
  vec3 colour=mix(deep,ray,reflectance);
  colour+=diffuse*fetch*(.23+.28*range)*(1.-.56*depth);
  colour+=deep*.34*moonlight;
  // High water facets shadow the troughs. Use the small-scale exposure
  // residual only where it is supported by the slope at this instant.
  float sheen=clamp(2.04*slope.y+.29*slope.x,-.24,.24);
  float grade=clamp(plate.r-meter.r,-.28,.28);
  float rough=clamp(plate.g-meter.g,-.22,.22);
  float glint=clamp(sheen*4.5+crest*1.87,-1.,1.);
  float contrast=mix(grade,rough,.77*cloudMix);
  float ripple=contrast*(.09*smoothstep(.0,.045,wind+.1*rain)+.44*abs(glint))*(1.-.83*storm);
  colour+=(daylight*.86+.14+.30*night())*(sheen*(.34+.66*fetch)+ripple)*vec3(.75,.94,1.);
  // Silver linings follow the broken reflection of mountain snow.
  float snowLight=smoothstep(.48,.93,ray.r)*daylight*(1.-cloudMix);
  colour+=vec3(.99,.986,.95)*snowLight*(.13+.28*crest)*fetch;
  colour+=vec3(.024,.047,.064)*light*focus.w*(.39+.61*fetch);
  colour+=night()*vec3(.006,.021,.033)*fetch;
  colour+=glow*vec3(.099,.026,.004)*fetch*(1.-smoothstep(.24,.57,range));
  // Rain flattens the reflection contrast while the surface roughens.
  if(rain>.001){
    float shower=clamp(plate.b-meter.b,-.13,.23);
    vec3 wet=vec3(.263,.317,.359)*(.40+.60*light-.05*night())*(1.-.38*depth);
    // Across the lake individual impacts merge into moving, diffuse
    // patches. Nearby water keeps the signed crest/trough contrast.
    float haze=mix(.40,.13,depth);
    colour=mix(colour,wet,storm*smoothstep(.0,.065,range)*haze);
    colour+=storm*fetch*(.15+.85*light)*shower*(.025+.21*abs(glint));
  }
  colour=max(vec3(0.),colour);
  return colour*colour;
}

// The illuminated surface and the bubbles in the ice are distinct paths.
// The smooth underlayer transmits deep blue in clear ice. Light is scattered
// back by opaque pressure seams and by the air trapped just below the skin.
vec3 iceResponse(float density,float inclusions,vec3 reflected,vec3 incident,float range,
                 float thickness,float moisture,float moonlight){
  float light=day();
  float clear=smoothstep(.12,.88,range)*(1.-smoothstep(.15,.53,density));
  float cracks=smoothstep(.024,.26,inclusions);
  float airMass=sat(density+.23*inclusions+.065*cracks);
  vec3 transmittance=exp(-thickness*vec3(.93,.61,.39));
  vec3 deep=vec3(.012,.051,.078)*transmittance;
  vec3 blue=vec3(-.089,.013,.092)*smoothstep(.0,.19,density);
  vec3 frost=vec3(airMass)+blue*(1.-airMass);
  vec3 illum=mix(vec3(.048,.077,.128)*(1.+.52*moonlight),
                 vec3(.68,.805,.97)+.225*incident,light);
  vec3 volume=frost*frost*illum*(1.-.39*moisture)*(1.-.34*clear);
  volume+=clear*deep*deep*(.16+.84*light);
  float polished=.025+.185*sq(1.-range)+.14*moisture;
  polished+=warmth()*.185*(1.-smoothstep(.25,.6,range));
  polished*=1.-.7*sat(airMass+cracks*.47);
  vec3 gloss=reflected*polished*(.32+.68*transmittance)*(1.-.83*clear);
  return volume*(1.-polished*.42)+gloss;
}

// Directional glints, the reflection at the top interface and the much more
// diffuse response inside the ice have different angular distributions.
// All colour is from the current light field: the four measured channels
// describe the sheet, not the time or direction of the reference exposure.
vec3 winterIce(vec4 ice,vec3 reflected,vec3 incident,float fresnel,float grazing,
               float thickness,float range,float facing,float radiance,float moonBeam){
  // Snell refraction with n=1.31 limits the path even at the far bank.
  float path=thickness*inversesqrt(.418+.582*sq(grazing));
  float wet=sat(state.x+.47*state.z);
  float foreground=smoothstep(.27,.61,range);
  float pores=sat(ice.r+.059*state.y-.266*foreground);
  float depth=(.012+.087*pores+1.24*sq(pores))*(1.-.42*wet);
  float scatter=1.-exp(-path*depth);
  float crust=sat(.65*ice.g+.8*ice.b+.34*ice.a);
  float polish=(1.-.85*crust)*(1.-.64*pores);
  // The high-frequency reflected landscape disappears first on ground
  // ice. Rain and meltwater partly restore its specular boundary.
  float gloss=mix(.61,.96,wet)*(.042+.88*fresnel)*mix(.17,1.,polish);
  // At grazing angles the smooth, first-frozen margins pick up long
  // columns from the opposite bank. Fracture faces break that lobe.
  float margin=exp(-8.4*range);
  float bankGloss=(.29+.69*fresnel)*mix(.27,1.,polish);
  gloss=mix(gloss,max(bankGloss,gloss),margin);
  vec3 surface=gloss*reflected;
  float cold=winterLight.z*(1.-.31*cover.x);
  vec3 diffuse=incident*.78+vec3(.012,.016,.021)*cold;
  vec3 transmission=exp(-path*vec3(.93,.35,.11));
  vec3 bulk=diffuse*mix(transmission,vec3(.91,.98,1.),pores)*scatter;
  bulk+=vec3(.008,.028,.059)*diffuse*transmission*(1.-scatter);
  // Narrow pressure seams have a shadowed side and a bright rim. Small
  // air inclusions are visible through transparent ice, even in moonless
  // diffuse light, but lose contrast as the frozen layer turns opaque.
  float rim=ice.b*(.42+.58*ice.b)*(1.+radiance*facing*.54)*(1.-.52*foreground);
  float beads=ice.a*(.37+.63*ice.a)*(1.-.78*scatter);
  float inclusions=(1.10*rim+1.19*beads)*smoothstep(.02,.37,thickness);
  vec3 crystal=.94*incident+vec3(.163,.182,.209)*cold;
  crystal+=vec3(.056,.066,.078)*moonBeam*winterLight.z;
  return surface+(1.-.78*gloss)*(bulk+crystal*inclusions*(1.-.42*wet));
}

float iceGlow(vec2 q){
  vec3 flank=textureLod(scene,q,0.).rgb;
  float warm=smoothstep(.005,.32,flank.r-flank.b)*smoothstep(.31,.88,flank.r);
  float rock=smoothstep(.018,.61,textureLod(details,q,1.).r);
  return warm*(.19+.81*rock);
}

#ifdef OPEN_RAIN_LAKE
vec3 lake(vec2 p,vec3 src,float safe,vec2 pixel,float cloud){
  const bool still=true,mirror=true,calibrated=true;
#else
vec3 lake(vec2 p,vec3 src,float safe,vec2 pixel){
#ifdef BOUNDED_LAKE
  // The split pass is selected only for a panoramic lake with the
  // calibrated optical atlas. Prune the unused generic water path.
  const bool still=true,mirror=true,calibrated=true;
#else
  bool still=habitat.y>.5;
  bool mirror=still && features.x>.5 && habitat.z<.5;
#ifdef PHOTO_BASIN
  bool calibrated=mirror && calibration.z>.5;
#else
  bool calibrated=mirror && skyLens.z>.5;
#endif
#endif
#endif
#ifdef SEASON_PHOTO
  // Unit 14 belongs exclusively to canopy pivots in the season variant.
  const float study=0.;
  const bool studied=false;
#else
  float study=calibrated ? winterLight.x : 0.;
  bool studied=study>0.;
#endif
  bool surveyed=calibrated && calibration.z>.5;
  vec2 dx=vec2(pixel.x,0.),dy=vec2(0.,pixel.y);
  vec4 mat=textureGrad(responseData,p,dx,dy);
  vec4 terrain=textureGrad(surfaceData,p,dx,dy);
  vec4 vis=textureLod(irradiance,p,0.);
  vec4 volume=textureGrad(depthData,p,dx,dy);
  float shore=textureGrad(details,p,dx,dy).a;
  float range=mirror?sat((p.y-camera.y)/max(.04,1.-camera.y)):.08+.92*p.y;
  float nearView=range*(1.-.44*volume.r);
  float nearBank=smoothstep(.0,.065,shore);
  float shelter=mat.a*(1.-volume.b);
  float wind=calibrated?0.:sat(air.w/49.)*shelter;
  float band=climate.y>.001?rainColumn(p):1.;
  float rain=sat(climate.y*(.64+.36*band)*(.72+.28*rainPattern.x))*volume.a;
  float flux=sat(rainfall*(1.+(band-1.)*(1.-.52*rainfall)))*volume.a;
  float movement=(1.-safe*.76)*(.18+.82*nearBank);
  float light=day(), glow=warmth();
  float skyLight=(.32+.68*volume.g)*(.46+.54*vis.b);
#ifndef OPEN_RAIN_LAKE
  float cloud=textureLod(scene,p,0.).a;
#endif
  float moonlight=localMoon(cloud);
  float power=mix(localSun(cloud),.055*moonlight,lightDir.w);
  float lit=vis.g*power;
  // Same projected cloud and solid blockers as open water. The ice
  // study additionally meters the Moon for the albedo of powder and
  // facets. Keep ambient scatter independent of this direct beam.
  float moonBeam=winterLight.y*vis.g*(1.-.96*cloud);
  float facetBeam=mix(lit,moonBeam,lightDir.w);
  vec3 tint=mix(mix(vec3(1.,.93,.8),vec3(1.,.47,.17),dusk()),vec3(.51,.7,1.),lightDir.w);
  vec3 sky=mix(vec3(.004,.009,.024),vec3(.115,.305,.59),light);
  sky=mix(sky,vec3(.37,.436,.52)*(.04+.96*light),cover.x*.76);
  sky+=vec3(.23,.062,.012)*glow;
  vec3 fill=mix(vec3(.011,.023,.046),vec3(.44,.575,.72),light)*skyLight*(1.-.26*cover.x);
  fill+=vec3(.006,.012,.017)*night()*skyLight;
#ifdef SCENE_LIGHTING
  fill=waterFill(fill,skyLight);
  tint=sceneBeamColour(tint);
#endif
  vec3 incident=fill+tint*vis.r*lit;
  // Diffuse twilight reaches bubbles and seams before direct sunlight.
  // It replaces lost moon scatter without brightening fully dark ice.
  float twilightScatter=lightCurve.y*sq(1.-light)*(.35+1.1*smoothstep(-9.,-5.,sun.z));
  incident+=vec3(.046,.067,.094)*twilightScatter*skyLight*(1.-.25*cover.x);

  // Longitudinal foreshortening compresses far ripples without a horizon
  // singularity. The static, projected ice sheet never advects with wind.
  vec2 plane=vec2((p.x-.5)*camera.x,log(1.+4.8*range));
  float footprint=pixel.y*(mirror?1./max(.04,1.-camera.y):1.)/(1.+4.8*range);
  float sheet=0.,thick=0.,snow=0.,ridge=0.,lip=0.,brine=0.,cleft=0.,frost=0.;
  vec2 tilt=vec2(0.);
  vec4 ice=vec4(0.);
  vec2 iceSlope=vec2(0.);
  float density=0., inclusions=0., granules=0.;
  float fetchIce=1.,youngRim=0.,clearFilm=0.,splinter=0.,chipLight=0.,suture=0.;
#ifdef OPEN_RAIN_LAKE
  const float forming=0.;
#else
  float forming=surveyed?smoothstep(.08,.34,climate.w)*(1.-smoothstep(.82,.99,climate.w)):0.;
  if(still && climate.w>.001 && mat.b>.001){
    vec2 floe=plane*vec2(.61,.75);
    float drift=field(floe*vec2(.61,1.74)+.37);
    float fault=field(floe*vec2(1.67,2.56));
    float crystals=field(floe*vec2(5.5,9.2)+.81);
    vec2 warped=floe+.011*vec2(fault-.5,drift-.5)+.0016*(crystals-.5);
    vec2 gradient=vec2(1.);
    vec3 strain=vec3(fault,crystals,drift);
    // A seasonal lake borrows neither the legacy ice plate nor its
    // inclusions. Use the full procedural pressure fault field below.
    if(skyLens.z<.5 || !calibrated)strain=strainAt(warped*vec2(5.2,5.9)+vec2(17.,32.),gradient);
    // Freeze from sheltered shallows outwards. A degree-day cold front
    // first closes the surface, then conductive growth slows as sqrt(time).
    float load=.048+.73*shore+.16*(.5-mat.b)+.12*(fault-.5)
              +.105*(drift-.5)+.047*(strain.x-.5)-.034*volume.b;
    if(calibrated && skyLens.z>.5){
      density=textureGrad(opticsData,p,dx,dy).a;
      inclusions=density-textureLod(opticsData,p,3.).a;
      // Resolve small variations along the front even as it advances.
      // Avoid enabling or disabling detail at a moving threshold.
      float chips=field(plane*vec2(6.14,9.71)+vec2(.11*drift,.07*fault));
      load-=.024*inclusions+.023*(density-.21)+.018*(chips-.5)+.008*(crystals-.5);
    }
    float icePixel=0.;
    if(surveyed){
      // Keep the established full-winter scattering and fracture depth.
      // The calibrated bulk depth only contributes under solid coverage.
      float bulk=freezeBalance(load,volume.b,climate.w,state.z);
      thick=sqrt(sat(bulk*(1.17+.22*state.y)));
      load=shelteredLoad(p.x,range,plane,drift,crystals,volume.b,icePixel,splinter,chipLight,suture);
    }
    LakeFront front=lakeFront(load,mat.b,volume.b,nearView,climate.w,state.z,state.y,calibrated,icePixel);
    sheet=front.coverage;
    thick=mix(front.thickness,thick,surveyed?smoothstep(.79,.995,climate.w)*sheet:0.);
    lip=front.lip;
    youngRim=front.crystal;
    fetchIce=front.openFetch;
    if(surveyed)clearFilm=(1.-smoothstep(.008,.158,thick*thick))*(1.-smoothstep(.7,.98,climate.w));
    if(sheet>.001){
      float fade=smoothstep(.0,.17,nearView);
      if(calibrated && skyLens.z>.5){
        cleft=smoothstep(.03,.26,abs(inclusions))*thick;
        frost=density-.23;
        if(studied){
          // The other side of the bank uses these channels for trees.
          // Keep the full filtering footprint on the ice side of the seam.
          vec2 cell=max(pixel,1./vec2(textureSize(winterData,0)));
          vec2 q=vec2(p.x,max(p.y,camera.y+1.6*cell.y));
          ice=textureGrad(winterData,q,dx,dy);
          vec2 east=textureGrad(winterData,q+vec2(cell.x,0.),dx,dy).rg;
          vec2 south=textureGrad(winterData,q+vec2(0.,cell.y),dx,dy).rg;
          vec2 relief=vec2(.64,.36);
          iceSlope=vec2(dot(east-ice.rg,relief),dot(south-ice.rg,relief));
          // Solid ridges are registered in world space, not advected
          // with the wind. Retain the independent wide pressure faults.
          cleft=mix(cleft,thick*sat(.26*cleft+1.31*ice.b),study);
          frost=mix(frost,.77*(ice.r-.376)+.29*frost,study);
        }
      }else{
        float aa=min(.038,.0034+footprint*9.);
        vec2 shear=(strain.xy-vec2(.48,.57)+.008*(crystals-.5))/max(vec2(.17),gradient);
        float seam=min(abs(shear.x),abs(shear.y)+max(-shear.x,0.));
        float stress=smoothstep(.21,.69,strain.z)*fade*thick;
        // Narrow trapped-air inclusions and a shadowed fracture face. Keep
        // both tied to the ice, even while light moves across the sheet.
        vec2 fissure=plane*vec2(33.,69.)+vec2(1.12,1.53)*fault;
        vec2 veins=textureLod(grain,fissure/256.,0.).ga;
        vec3 pores=textureLod(grain,plane*vec2(.74,1.29),0.).gba;
        float sand=textureLod(grain,plane*vec2(2.69,2.36),0.).a-.5;
        float fineFade=1.-smoothstep(.63,1.8,footprint*4.8*604.);
        float grit=(pores.y-.5)*(.59+.41*fineFade)+fineFade*sand;
        ridge=(1.-smoothstep(.12*aa,aa,seam))*stress*(.64+.36*pores.x);
        cleft=(1.-smoothstep(.81*aa,3.86*aa,seam))*stress*(.46+.73*veins.y);
        float trapped=smoothstep(.69,.97,pores.x)*smoothstep(.39,.82,veins.x);
        float scale=field(plane*vec2(4.2,11.3)+.024*veins.x);
        frost=(.25*grit+.09*(veins.x-.5)+.25*(scale-.5)+.49*trapped)*fade;
        frost*=sat(1.1-state.x)*(.65+.63*crystals);
#ifdef PHOTO_BASIN
        // Bubbles and stress ridges are locked to the solid sheet.
        density=sat(.16+.18*thick+.12*(1.-nearBank)+.48*frost);
        inclusions=clamp(.52*ridge+.24*cleft+.31*grit,-.18,.51);
        ice=vec4(density,sat(.12+frost),ridge,trapped*thick);
#endif
      }
#ifndef PHOTO_LIGHTING
      // Seasonal photos supply the only snow in photo scenes. Keep the
      // older accumulation model exclusive to the original lake path.
      // Snow blows clear of polished plates, catches on crushed seams and
      // scours out on warm, exposed ice. No mass implies no white cover.
      float mass=climate.z*mat.g*volume.a*smoothstep(.018,.38,thick);
      mass*=(.97+.28*state.w+.17*volume.b)*(1.-.69*state.z-.21*state.x);
      float scour=.24+.34*(drift-.5)+.18*(fault-.5)+.064*(crystals-.5)
                 -.105*cleft+.07*(.5-mat.r)-.045*(1.-nearBank);
      if(calibrated && mass>.0){
        // Packed snow stays on rough plates and at the bank. Windswept
        // clear ice retains much less powder than the adjacent shore.
        if(study<1.){
          float shelter=.6*smoothstep(.22,.51,density)+.4*(1.-nearBank);
          mass*=mix(.42+.56*shelter,1.,study);
        }
        // Small deposits follow streaks of wind-packed grains. Resolve
        // them at the current footprint and retain the coarse ridges.
        vec2 grains=plane*vec2(4.63,2.14)+vec2(.13*drift,.04*fault);
        vec2 dust=textureLod(grain,grains,0.).rg;
        float span=256.*max(pixel.x*camera.x*4.63,footprint*4.8*2.14);
        granules=(dust.r-.5)+.42*(dust.g-.5)*(1.-smoothstep(.8,2.4,span));
        scour-=.13*frost+.085*inclusions+.087*granules;
        if(studied){
          float rim=(.135+.148*drift)*(1.-smoothstep(.0,.012+.020*crystals,shore));
          float trapped=sat(.94*ice.g+.12*cleft+rim);
          scour=mix(scour,.788-.97*trapped+.057*(drift-.5)-.08*granules-.068*frost,study);
        }
      }
      float width=mix(calibrated?.052:.082,.177,study);
      snow=smoothstep(scour-width,scour+.77*width,mass)*smoothstep(0.,.12,mass);
#endif
      brine=sat(.14+.57*drift+.44*(fault-.5)+.31*(crystals-.5)+.16*cleft+frost);
      tilt=vec2(strain.y-.5,fault-.5)*(.016+.036*cleft+.024*lip);
      if(studied){
        // More distant ice is seen nearly edge on. The apparent normal
        // variation increases toward the foreground on the same sheet.
        vec2 normalTilt=tilt*.64-iceSlope*vec2(.022,.035)*(.33+.67*fade);
        normalTilt.x*=.25+.75*smoothstep(.075,.31,range);
        brine=mix(brine,sat(.38*brine+.46*ice.r+.34*ice.b+.24*ice.g),study);
        tilt=mix(tilt,normalTilt*(1.-.72*clearFilm),study);
      }
    }
  }

#endif
  vec2 slope=vec2(0.);
  vec4 drops=vec4(0.);
  float crest=0.;
  if(sheet<.999){
    if(calibrated){
      if(waveBand.x>0.) slope=lakeSlope(p,pixel,range,shelter,rain,fetchIce,forming,wind,crest);
    }else{
      // The generic six-map lake has no measured wind spectrum or
      // lens response. Keep its original slope and angular calibration.
      vec2 wave=plane*vec2(1.06,4.1);
      float swell=field(wave-vec2(air.y*2.1,.017*air.x))-.5;
      float chop=field(wave*vec2(2.96,2.44)-vec2(air.y*5.1,-.044*air.x))-.5;
      float capillary=field(wave*vec2(8.1,5.6)-vec2(air.y*8.2,.068*air.x))-.5;
      float amplitude=(.026+.2*wind+.053*rain)*(.37+.78*sqrt(nearView));
      slope=vec2(.61*chop+.19*capillary,1.25*swell+.66*chop+.28*capillary)*amplitude;
    }
    if(flux>.0001){
      drops=lakeImpacts(p,pixel,range,flux,slope,wind,mirror);
      // Compress the steepest troughs before they clip to a dark outline.
      slope+=drops.xy/(1.+.79*abs(drops.xy))*mix(.054,.109,smoothstep(.03,.56,range));
      drops*=movement*(1.-sheet);
    }
    if(impact.z<1. && impact.w>.0)
      slope+=pulseSlope(weatherUV(p-impact.xy)*vec2(13.,28.),impact.z)*impact.w*.16;
    slope*=movement;
  }
  // The top interface changes from wind waves to a slightly tilted rigid
  // slab. Fresnel reflectance and the highlight use this same normal.
  vec2 authored=terrain.rg*2.-1.;
  float agitation=calibrated?smoothstep(.0,.05,wind+.1*rain):1.;
  slope=mix(slope,tilt,sheet)+authored*(.055+.11*sheet)*nearBank*max(agitation,sheet);
  float rough=mix(.003+.025*agitation+.17*wind+.043*rain,.012+.088*mat.r+.12*cleft,sheet);
  rough=mix(rough,.014,state.x*sheet);
  // Conversion from lens angle to the cosine of incidence on a horizontal
  // surface. Tilting a crest towards the horizon increases its reflectance.
  float down=mirror?clamp(-skyAltitude(p.y),.0,1.35):.50*nearView;
  float grazing=calibrated?sat(.015+sin(down)-slope.y*cos(down)):sat(.052+.5*nearView+1.45*slope.y);
  float f0=mix(.0204,.018,sheet);
  float fresnel=f0+(1.-f0)*sq(sq(1.-grazing))*(1.-grazing);
  // Finite-distance trees meet their reflected trunks at the bank.
  // Far peaks and the celestial discs mirror about the optical horizon.
  float horizon=calibrated?mix(camera.y,skyHorizon(),smoothstep(.03,.4,range)):camera.y;
  float angularScale=lensWarp.x>0.?1./lensWarp.y:camera.x/skyFov();
  float towardZoom=lensWarp.x>0.?pow(max(.03,1.-sq((p.y-horizon)/lensWarp.x)),1.5):1.;
  // The lens compresses the zenith, but a wave still samples an angular
  // footprint. Preserve the near-water spread so cloud edges break up.
  float spreadY=mix(towardZoom,.64,smoothstep(.44,.91,range));
  vec2 displacement=slope*vec2(-(.024+.31*sin(down))/skyFov(),2.*angularScale*spreadY);
  displacement.y*=.46+.36*range+.13*rain;
  // Resolve the same ripples sooner off the far bank of the surveyed lake.
  // Preserve the reflection at the shoreline, on solid ice and up close.
  // A registered bank is permanent geometry even in summer, when the
  // optional winter texture has not been fetched or was released.
  float bankFade=calibration.w>.5 && surveyed ? mix(.155,.19,sheet) : .19;
  displacement*=smoothstep(.0,bankFade,range);
  if(!calibrated)displacement=slope*vec2(.69/camera.x,1.3)*smoothstep(0.,.11,range);
  displacement.x*=smoothstep(.0,.025,min(p.x,1.-p.x));
  vec2 ray=vec2(p.x,2.*horizon-p.y)+displacement;
  vec3 reflected=sky;
  if(mirror){
    float margin=camera.y-1.6*max(pixel.y,1./float(textureSize(scene,0).y));
    ray.y=min(ray.y,margin);
    float angularSpread=mix(.012+.089*sq(nearView)+.061*rain,.116+.11*nearView,sheet);
    float spread=min(margin-ray.y,rough*(calibrated?angularSpread:.022+.13*nearView));
    vec2 stepRay=vec2(.16/camera.x,1.)*spread;
    // A close ray may point above the photo. Continue the very same sky
    // projection, including moving clouds, beyond the recorded field of
    // view. Blend all three footprint taps across the top edge.
    if(calibrated && ray.y<.014+spread){
      vec3 beyond;
#ifdef PHOTO_BASIN
      // V2 stores disjoint land and sky coverage. Water RGB is empty.
      // Extend the top row into the same sky gradient outside the lens.
      vec2 upper=vec2(clamp(ray.x,0.,1.),max(0.,ray.y));
      vec3 zenith=skyGradient(ray,max(0.,skyAltitude(ray.y)),
        length(weatherUV(ray-sun.xy)),length(weatherUV(ray-moon.xy)));
      beyond=mix(zenith,textureLod(scene,upper,0.).rgb,smoothstep(-.09,0.,ray.y));
#else
      // An extreme crest may look beyond the extra strip. Extend its
      // last safe sky row continuously. Falling back to row zero there
      // resamples a different cloud at the tip of each moving crest.
      float end=min(.998,1.-camera.y+.116);
      vec2 cache=vec2(clamp(ray.x,0.,1.),min(camera.y+.048-ray.y,end));
      bool inside=cache.y>camera.y+.008;
      if(inside && textureLod(zones,cache,0.).g>.999)
        beyond=textureLod(scene,cache,0.).rgb;
      else beyond=textureLod(scene,vec2(ray.x,max(0.,ray.y)),0.).rgb;
#endif
      sky=beyond*beyond;
    }
    reflected=sky;
    if(ray.y+spread>.0){
      reflected=.52*shoreRay(ray,sky)+.24*(shoreRay(ray-stepRay,sky)+shoreRay(ray+stepRay,sky));
    }
  }

  vec3 color=vec3(0.);
  if(!calibrated){
    // Deep water absorbs red first. In a calibrated panorama do not replay a
    // baked reflection underneath the new one. Else retain the photographed
    // banks and their reflection, displacing only inside the water mask.
    // Diffuse scattering is predominantly blue at depth. The normal also
    // changes the amount of transmitted skylight on the nearest ripples.
    vec3 water=vec3(.012,.066,.099)*incident;
    if(!mirror){
      vec2 q=p+displacement*.22;
      float valid=textureLod(zones,q,0.).g*(1.-textureLod(details,q,0.).b);
#ifdef PHOTO_LIGHTING
      vec3 local=mix(src,textureGrad(neutralColor,q,dx,dy).rgb,valid);
#else
      vec3 local=mix(src,photoGrad(q,dx,dy),valid);
#endif
      water=mix(water,local*local*(.94*fill+.42*lit*tint),.84);
      reflected=mix(water,sky,.19*volume.g);
    }
    vec3 base=water;
    if(sheet>.0){
      // Optical path through a dielectric slab. Refraction limits the path
      // even at grazing incidence. Bubbles and pressure fractures scatter.
      float travel=thick*inversesqrt(.418+.582*grazing*grazing);
      float scatter=(.18+.79*brine+.064*cleft)*(1.-.59*state.x);
      vec3 pass=exp(-travel*(vec3(.94,.35,.21)+scatter));
      vec3 slab=water*pass+incident*vec3(.125,.262,.363)*scatter*(1.-pass);
      slab*=1.-.41*cleft;
      slab+=incident*vec3(.115,.168,.19)*(ridge+.056*lip*brine);
      base=mix(base,slab,sheet);
    }
    base*=1.-lip*.42;
    color=mix(base,reflected,fresnel);
  }else{
    if(sheet<1.){
      color=openWater(reflected,p,pixel,range,wind,rain,lit,moonlight,grazing,slope,crest);
      // A wind-roughened lead is darker than a sheltered mirror. The
      // facets facing sky and shadow remain distinct close to the sheet.
      float lead=forming*light*(1.-.65*glow);
      float trough=smoothstep(-.018,.011,slope.y+.18*slope.x);
      vec3 steel=mix(color,vec3(lum(color)),.24);
      color=mix(color,steel*(.66+.34*(trough-.65)*agitation),lead);
    }
    if(sheet>.0){
      // Inclusions scatter the reflected horizon over a broader angle
      // than an open water facet. A frosted surface has no sharp mirror
      // boundary. Its thermal cracks stay registered to the substrate.
      vec3 frozen=vec3(0.);
      if(studied){
        // Narrow anisotropic lobe for polished blue ice, broader at
        // crushed ridges. Avoid echoing the horizon in widely spaced taps.
        vec3 diffused=reflected;
        if(ray.y>.0 && range>.01){
          float blur=sat(.48*ice.r+.54*ice.g+.72*cleft)*(1.-.72*state.x);
          float aperture=(.003+.028*blur)*smoothstep(.0,.19,range);
          // The reflected footprint always follows the actual mirror
          // ray. Limit the upper and lower lobes smoothly as the bank
          // approaches, so no far rows repeat the same strip of snow.
          float bank=1.-smoothstep(.022,.16,range);
          vec2 axis=vec2(mix(ray.x,p.x,.72*bank),ray.y);
          float arc=.038*(1.-exp(-19.*max(0.,camera.y-ray.y)));
          vec2 a=mix(aperture*vec2(.21,.58),vec2(.00032,.43*arc),bank);
          vec2 b=mix(aperture*vec2(-.11,1.),vec2(-.00058,arc),bank);
          vec3 middle=shoreRay(axis-a,sky)+shoreRay(axis+a,sky);
          vec3 outer=shoreRay(axis-b,sky)+shoreRay(axis+b,sky);
          float lobe=mix(blur,.65+.17*blur,bank);
          diffused=mix(reflected,.31*middle+.19*outer,lobe*smoothstep(.0,.034,ray.y));
        }
        frozen=winterIce(ice,diffused,incident,fresnel,grazing,thick,range,
                         clamp(-dot(iceSlope,lightDir.xy)*4.,-1.,1.),facetBeam,moonBeam);
      }
      if(study<1.){
        vec3 measured=frozen;
        float path=clamp(.16+.68*range,0.,.56);
        float scatterIce=clamp(.43+inclusions*2.1+.2*frost,.22,.83);
        vec3 diffused=reflected;
        if(ray.y>.0 && range>.04){
          float aperture=min(.063,.014+range*.125);
          vec2 shift=vec2(.003,aperture);
          diffused=mix(diffused,.5*(shoreRay(ray-shift,sky)+shoreRay(ray+shift,sky)),
                       scatterIce*smoothstep(.04,.19,range)*smoothstep(.0,.034,ray.y));
        }
        float tintWeight=glow*smoothstep(.015,.17,range)*(1.-smoothstep(.26,.51,range));
        vec3 peach=vec3(1.,.35,.135)*(.42+.58*sat(density*2.3));
        diffused=mix(diffused,peach,tintWeight*sat(.18+path+inclusions*2.));
        frozen=iceResponse(density,inclusions,diffused,incident,range,thick,state.x,moonlight);
        if(tintWeight>.001){
          // Long, grazingly incident rays sample the illuminated flanks
          // above the reflected horizon. Scatter the warm reflection along
          // trapped air bands, using only light from the current terrain.
          float bands=field(plane*vec2(2.7,14.5));
          vec2 incidence=vec2(p.x+inclusions*.031,camera.y-range*.85+inclusions*.055+.036*(bands-.5));
          // Rough, planar ice broadens a highlight more along the view
          // direction than across the mountain. Integrate that footprint.
          vec2 a=vec2(.004,.013), b=vec2(.002,-.03);
          float hot=.32*iceGlow(incidence);
          hot+=.21*(iceGlow(incidence+a)+iceGlow(incidence-a));
          hot+=.13*(iceGlow(incidence+b)+iceGlow(incidence-b));
          float response=clamp(.46+.67*bands+2.3*inclusions,.24,1.);
          frozen+=vec3(.85,.256,.081)*tintWeight*hot*response;
        }
        frozen=mix(frozen,measured,study);
      }
      // Transparent first ice carries the last still image of the water
      // underneath; trapped air scatters progressively with thickness.
      // Young transparent ice shares much of the water's sky response.
      // Let pores and blue absorption build before pressure ridges appear.
      vec3 skim=reflected*(.12+.61*fresnel)+vec3(.007,.035,.066)*fill;
      float solid=.09+.91*smoothstep(.025,.39,thick);
      if(surveyed){
        // Young ice keeps the same reflected scenery and deep-water
        // absorption as the neighbouring lake. Only the normal settles.
        // Retain a small amount of embedded frost and stress lines.
        vec3 glass=openWater(reflected,p,pixel,range,0.,0.,lit,moonlight,grazing,vec2(0.),0.);
        float wet=sat(state.x+.47*state.z);
        float fine=smoothstep(.43,.85,ice.r+.17*ice.g);
        float scatter=.18*ice.b+.78*ice.a+.018*fine+.026*ice.g;
        glass*=mix(vec3(.49,.52,.57),vec3(.79,.82,.87),wet);
        glass+=incident*(scatter*smoothstep(.0,.105,thick)+.042*splinter)*(.96-.57*wet);
        // Bubbles and inclusions inside the skin are stationary. Their
        // intensity depends on the actual beam and the underlying sites.
        float dust=field(plane*vec2(4.83,5.11)+.27);
        float glints=smoothstep(.39,.76,dust+.46*ice.a+.34*ice.b);
        glass+=glints*ice.g*(.37*facetBeam+.13)*incident;
        float edgeAge=smoothstep(.04,.18,thick);
        glass+=vec3(.057,.067,.071)*(.16+incident)*(.52+.48*dust)*edgeAge*(1.-wet)*(.6+.4*ice.r);
        glass+=vec3(.105,.128,.15)*incident*ice.g*(1.-wet);
        float frostLine=glints*smoothstep(.1,.37,thick)*(.09+.07*ice.r);
        glass+=(.26*suture+frostLine)*(.73*incident+.24*fill)*(.95-.65*wet);
        skim=mix(glass,frozen,solid*(1.-.86*clearFilm));
        color=mix(color,skim,sheet);
      }else color=mix(color,mix(skim,frozen,solid),sheet);
    }
    // A wet contact shadow just outside the ice, and a broken brighter
    // line on its rough upper side. Let clear, thawing skims stay dark.
    color*=1.-lip*(.25+.13*brine+.08*forming);
    if(youngRim>.0){
      float shards=field(plane*vec2(9.41,26.17)+.012*brine);
      float scatter=smoothstep(.29,.79,shards+.83*inclusions+.12*ice.g);
      float amount=youngRim*(.014+.144*scatter)*(.48+.52*state.y)*(1.-.72*state.z);
      if(surveyed){
        float exposed=smoothstep(.11,.91,chipLight+.28*(shards-.5));
        amount*=.63+exposed*(2.37+3.1*facetBeam);
        amount+=youngRim*exposed*(.047+.135*facetBeam);
        amount+=youngRim*(.18+.19*exposed)*night();
      }
      color+=amount*(fill+.24*tint*vis.r*lit);
    }
  }
  // Directional highlight follows the actual solar/lunar image coordinates;
  // elevation and cached shadowing reject lights below the horizon or ridge.
  vec2 center=mix(sun.xy,moon.xy,lightDir.w);
  if(mirror && lit>.0001 && abs(ray.x-center.x)<.33){
    float visible=1.;
    if(all(greaterThanEqual(center,vec2(0.))) && all(lessThanEqual(center,vec2(1.))))
    {
      // Integrate the visible disc across the skyline, not a single
      // pinhole that toggles the entire silver path behind one twig.
      float radius=mix(.0057,.009,lightDir.w);
      vec2 d=.53*radius*vec2(1./camera.x,1.);
      float lod=max(0.,log2(float(textureSize(zones,0).y)*radius*.70));
      visible=.20*(textureLod(zones,center,lod).r
        +textureLod(zones,center+vec2(d.x,0.),lod).r
        +textureLod(zones,center-vec2(d.x,0.),lod).r
        +textureLod(zones,center+vec2(0.,d.y),lod).r
        +textureLod(zones,center-vec2(0.,d.y),lod).r);
    }
    vec2 sigma=vec2(.003,.005)+rough*vec2(.096,.173)*(.41+nearView)*(1.-.39*sheet);
    vec2 delta=weatherUV(ray-center)/sigma;
    float spec=exp(-dot(delta,delta))+.069*exp(-.18*dot(delta,delta));
    // Glancing sunlight scatters over a broader, broken column of facets.
    vec2 streak=weatherUV(ray-center)/vec2(.033+.081*wind,.074+.26*wind);
    spec+=max(0.,crest)*.46*exp(-dot(streak,streak))*(1.-sheet);
    if(calibrated){
      // Many small facets reflect a silver path across the lake, centred
      // on the projected light and attenuated by cloud, fetch and shadow.
      vec2 lobe=weatherUV(ray-center)/vec2(.025+.044*wind+.024*range,.204+.34*wind+.11*lightDir.w);
      float glitter=pow(sat(crest*3.1),2.);
      spec=spec*.33+glitter*(.78+lightDir.w*9.8)*exp(-dot(lobe,lobe))*(1.-sheet);
      if(forming>.0 && lightDir.w<.5){
        // Sunlit facets in the lead and isolated glints in entrained air.
        // Keep the sun column registered through moving and frozen regions.
        vec2 trail=weatherUV(ray-center)/vec2(.016+.024*range,.335);
        float needle=exp(-dot(trail,trail));
        float flashes=smoothstep(.05,.20,crest+.48*slope.y);
        float frozenFlash=clearFilm*(1.4*ice.a+ice.b+.55*ice.g*splinter);
        spec+=forming*needle*(9.2*flashes*flashes*(1.-sheet)+5.4*frozenFlash*sheet);
        spec+=forming*(youngRim*chipLight+clearFilm*suture)*exp(-.19*dot(trail,trail))*1.19;
        tint=mix(tint,vec3(1.,.69,.42),.73*forming);
      }
      tint=mix(tint,vec3(.97,.995,1.),smoothstep(1.,17.,sun.z)*sheet);
      if(lightDir.w>.5){
        vec2 silverRay=weatherUV(ray-center)/vec2(.022+.027*wind+.023*range,.48+.32*wind);
        float ripple=smoothstep(.026,.14,crest+.23*slope.y);
        float fade=smoothstep(.015,.15,range)*(.55+.45*field(plane*vec2(8.,19.)-air.y));
        spec+=21.*ripple*ripple*exp(-dot(silverRay,silverRay))*fade*(1.-sheet);
        tint=vec3(.91,.96,1.);
      }
    }
#if defined(LAKE_SPLIT) || defined(OPEN_RAIN_LAKE)
    if(cover.x>.002 && spec>.0001)visible*=texelFetch(neutralColor,ivec2(0),0).r;
#else
    if(cover.x>.002 && spec>.0001)visible*=1.-depthCloud(cloudAt(center));
#endif
    color+=tint*spec*lit*visible*(.28+.49*nearBank)*sat(1.-sheet*(.18+.92*brine))*(1.-safe*.67);
  }
#ifndef PHOTO_LIGHTING
  if(snow>.0){
    // Wind-packed snow has shallow ridges. Keep the relief stable on
    // the ice; change only the side facing the current light. Suppress
    // subpixel grain in the distance and retain fissures in thin cover.
    vec2 driftUV=plane*vec2(1.37,2.56)+.07*brine;
    float mound=field(driftUV);
    float crest=field(driftUV*vec2(2.6,4.7)+mound*.13);
    float grainScale=smoothstep(.04,.38,nearView);
    float flakes=field(plane*vec2(14.,15.))-.5;
    vec2 normalSlope=vec2(mound-.5,crest-.5)*vec2(.14,.22);
    normalSlope+=grainScale*vec2(flakes,-flakes)*.1;
    if(studied)normalSlope-=study*iceSlope*vec2(.56,.75);
    float exposure=sat(vis.r+dot(normalSlope,lightDir.xy));
    vec3 powder=vec3(.68,.75,.85)*(fill+tint*exposure*lit);
    powder*=.67+.16*brine+.21*mound+.11*crest+.07*flakes*grainScale;
    float depthMask=sat(.59*climate.z+.38*mat.g+.08*brine+.17*mound);
    if(calibrated){
      if(studied){
        // Thin frost lets cracks show through. Fresh powder has a
        // second, diffuse path for starlight and for actual moonlight.
        vec3 overcast=vec3(.091,.103,.125)*(1.-.38*cover.x);
        vec3 basePowder=powder;
        powder+=winterLight.z*(overcast+vec3(.037,.043,.052)*moonBeam*exposure);
        // Retained powder is a translucent veneer on the lee side of
        // rough facets. Let the same fissure continue through a thin
        // drift rather than clipping a whole patch to the snow colour.
        float relief=clamp(.37+.86*ice.g+.72*ice.b+.52*frost+.36*granules,.25,1.82);
        powder=mix(basePowder,powder*relief,study);
        float veneer=sat(.11+.92*ice.g+.17*ice.b+.26*state.w);
        snow*=mix(1.,veneer,study);
      }
      powder*=clamp(.94+.29*frost+.42*inclusions+.16*granules,.67,1.34);
      depthMask*=sat(.45+.34*climate.z+.48*density);
    }
    color=mix(color,powder,snow*mix(.69,.99,depthMask));
  }
#endif
  vec3 exposed=rainGlints(sqrt(clamp(color,0.,1.)),drops,
      light*skyLight*(1.-.35*cloud),moonlight,lit,tint);
#ifdef VOLUME_CLOUDS
  if(cloudLayout.w>.001){
    float farWater=mirror?1.-range:volume.r;
#ifdef OPEN_RAIN_LAKE
    if(farWater>.53){
#endif
    float mist0=suspended(vec2(p.x,camera.y-range*.032),.5+.5*farWater);
    exposed=mix(exposed,vec3(.61,.68,.72)*(.25+.75*light),
        cloudLayout.w*smoothstep(.53,.99,farWater)*mist0*(1.-climate.w));
#ifdef OPEN_RAIN_LAKE
    }
#endif
  }
#endif
#ifdef PHOTO_BASIN
  // This path uses the current scene's depth, not another valley profile.
  if(climate.x>.001){
    float roll;
    float vapor=photoVapor(p,roll);
    float transmission=fogTransmission(volume.r,p,airOptics.y);
    vec3 veil=mistLight(p,vapor);
    exposed=sqrt(max(vec3(0.),photoWaterFog(exposed*exposed,reflected,veil*veil,transmission,fresnel*(1.-sheet))));
  }
  return exposed;
#else
  if(calibrated && climate.x>.001){
#ifdef LAKE_SPLIT
    return exposed; // Unmixed full-precision water. LAKE_MIST completes the ray.
#else
    return lakeAir(exposed,p,range);
#endif
  }
  float fog=mist(p)*(1.-.6*nearView);
  return mix(exposed,vec3(.61,.68,.72)*(.25+.75*light),fog);
#endif
}
