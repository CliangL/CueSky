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
LakeFront riverIce(vec2 p,vec4 flow,float affinity){
  if(riverSettings.y<.5 || climate.w<=0. || affinity<=0.)
    return LakeFront(0.,0.,0.,0.,1.);
  float distance=riverRange(p);
  float waterSpeed=flow.b*riverSettings.x/(60.*distance);
  float shelter=textureLod(depthData,p,0.).b;
  float bed=sat((.94-affinity)/.73);
#ifdef SEASON_BANK_ICE
  bed=seasonChannelDepth(p,bed);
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
  vec2 q=at*vec2(.0042,.026)+riverSettings.w;
  float band=field(q*vec2(.054,.071));
  float grainy=field(q*vec2(.27,.53)+.37);
  float streak=field(q*vec2(.88,1.30)+.52);
  vec2 grad;
  vec3 facet=strainAt(q+.37*vec2(band,grainy),grad);
  vec2 split=(facet.xy-vec2(.48,.57)+.031*(streak-.5))/max(grad,vec2(.18));
  // Suppress subpixel branching at a distance instead of outlining cells.
  float footprint=max(pixel.x*riverSize.x,pixel.y*riverSize.y);
  float aa=.009+.011*min(footprint,4.);
  float fade=(.58+.42*smoothstep(.06,.44,range))/max(1.,.61*footprint);
  // A long stress line and finer offshoots. Branches end at the primary
  // line. Offset the dark subsurface lip from the glint on its top edge.
  float stress=smoothstep(.27,.76,facet.z+.25*(grainy-.5))*fade;
  float branch=abs(split.y)+max(-split.x,0.);
  float ridge=1.-smoothstep(.06*aa,aa,abs(split.x));
  ridge=max(ridge,.64*(1.-smoothstep(.0,.83*aa,branch)));
  float recess=1.-smoothstep(.18*aa,2.6*aa,abs(split.x+.022));
  float hair=abs(split.y+.39*split.x+.018*(streak-.5));
  float twig=(1.-smoothstep(.0,.81*aa,hair))*(1.-smoothstep(.0,.19,abs(split.x)));
  ridge=max(ridge,.55*twig)*stress;
  recess*=stress;
  vec2 grains=textureLod(grain,q*vec2(.28,.14),0.).ga;
  float speck=fade*(smoothstep(.69,.98,grains.x)+.32*(grains.y-.5));
  // Frost is discontinuous even along the bank. Leave large clear areas
  // between streaks of trapped air and a few fine lines of strain.
  float frost=.83*band+.55*grainy+.33*streak+.14*shallow;
  float scatter=smoothstep(.82,1.38,frost)*(.71+.48*speck);
  scatter*=1.-.38*state.x;
  vec2 tilt=.09*(facet.xy-.5)+.09*(grains-.5)*fade+.14*(streak-.5);
  // A second, displaced stratum below the polished surface. This is
  // trapped air, not a second copy of the moving water texture.
  float veil=field(q*vec2(.13,.19)+vec2(.41,.15)+tilt*.008);
  float clarity=smoothstep(.14,.81,veil+.24*(band-grainy))*(1.-sat(scatter));
  return RiverSheet(tilt,scatter,ridge,recess,clarity);
}
vec3 riverSky(vec2 p,float light){
  vec2 ray=vec2(p.x,skyHorizon()*.325);
#if defined(PHOTO_LIGHTING) && defined(SEASON_RIVER_OPTICS)
  // Integrate light from low in the visible sky as well as overhead.
  // Only optics-enabled reaches bind the canopy pivots during resolve.
  // Reject partially occluded rays instead of reflecting a dark outline.
  float arch=photoTwilight();
  if(arch>.0 && climate.w<=0.){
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
vec3 riverRay(vec2 p,vec2 shift,vec3 sky,float sheet,out float confidence){
  vec4 bank=texelFetch(riverBank,ivec2(p.x*riverSize.x,0),0);
  float dist=p.y*riverSize.y-bank.r;
  confidence=0.;
  if(dist<=0.||bank.b<=0.)return sky;
  float spread=min(1.,dist/42.);
  // At grazing angles a rough ice surface reflects a vertical fan of bank
  // heights. Favour the low bank, retaining the position of each tree.
  vec2 q=(vec2(p.x*riverSize.x,bank.r-bank.g*dist)+spread*shift)/riverSize;
  if(sheet>0.){
    // A grazing ice ray near the far bank must clear the mixed shoreline.
    float rise=.24*bank.g*dist;
    q.y+=sheet*(bank.g*dist-sqrt(rise*rise+16.))/riverSize.y;
  }
  if(any(lessThanEqual(q,vec2(0.)))||any(greaterThanEqual(q,vec2(1.)))||
     textureLod(zones,q,0.).g>=.02)return sky;
  confidence=bank.b*mix(smoothstep(0.,5.,dist),1.,sheet);
  vec2 blur=vec2(0.,(1.+spread*1.85)/riverSize.y);
  if(sheet>0.)blur.y+=.13*sheet*bank.g*dist/riverSize.y;
  vec3 center=riverScene(q),land=center;
  if(textureLod(zones,q-blur,0.).g<.02)land+=.25*(riverScene(q-blur)-center);
  if(textureLod(zones,q+blur,0.).g<.02)land+=.25*(riverScene(q+blur)-center);
  return mix(sky,land,confidence);
}

// Only sample fully exposed land. The environment is premultiplied by
// land area and its empty water pixels would otherwise draw a black rim.
bool riverBankSample(vec2 q){
  return q.y>0. && q.y<1. && all(lessThan(textureLod(zones,q,0.).rg,vec2(.002)))
    && photoOutside(q,textureLod(details,q,0.).b)>.999;
}
vec3 riverContact(vec2 p,float sheet,float edge,float weight,vec3 ice,inout vec3 land){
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
  return mix(ice,bank*(.49+.30*shade),contact*(.73-.40*shade));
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
                 vec4 optics,float rough,vec3 sky,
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

vec3 riverSurface(vec2 p,vec3 src,float safe,vec2 pixel,float weight,inout vec3 land){
  riverSize=vec2(textureSize(zones,0));
  vec2 at=p*riverSize;
  float affinity=texelFetch(responseData,ivec2(at),0).b;
  vec4 flow=textureLod(riverData,p,0.);
  float range=riverRange(p), speed=riverSettings.x;
  float edge=textureLod(details,p,0.).a;
  LakeFront ice=riverIce(p,flow,affinity);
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
  RiverSheet plate;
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
  if(duskState.y>.5 && skyWeight>0. && skyHorizon()>0. && openOptics){
    sky=riverDomeSky(p,raySlope,range);
    if(skyWeight<1.)sky=mix(riverSky(p,light),sky,skyWeight);
  }else
#endif
  sky=riverSky(p,light);
#ifdef PHOTO_REGISTERED_RIVER
  if(optics.a>0.)reflected=reachRay(at,optics,raySlope,sky,normalVariance,confidence);
  else
#elif defined(SEASON_RIVER_OPTICS)
  if(optics.a>0.)reflected=reachRay(at,optics,.41*tilt,sky,rough,fetch,confidence);
  else
#endif
  reflected=riverRay(p,vec2(6.2*slope.x,26.*slope.x+14.*slope.y),sky,sheet,confidence);
  vec3 bed=src*src*incident;
  float bankShare;
  float rayCoverage=confidence;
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
  vec3 water=riverLiquid(p,bed,reflected,rayCoverage,raySlope,range,affinity,light,moonlight,currentSheen,
                         optics,rough,sky,bankShare);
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
    // Dark clear ice transmits some bed colour. Scattering lightens
    // isolated patches and breaks up, but does not erase, the reflection.
    float thick=smoothstep(.0,.82,ice.thickness);
    float milky=plate.scatter;
    float facing=sat(.5-6.*dot(plate.tilt,lightDir.xy));
    // The neutral plate may only carry water colour, not a bed survey.
    // Vary optical transmission without bringing back a solid teal cast.
    float clarity=plate.clarity;
    vec3 body=mix(vec3(.089,.104,.123),vec3(.045,.096,.13),light*clarity)*incident;
    // Only clear ice transmits the colour below. Frost and ridges
    // continue to scatter the local incident light.
    vec3 under=mix(bed,vec3(lum(bed)),.62);
    under=riverColumn(under,clarity,light*(1.-sat(milky)));
    float transmission=mix(.62,.11,thick)*(.55+.95*clarity);
    vec3 slab=mix(body,under,transmission);
    slab*=1.-.39*clarity;
    vec3 sheen=mix(reflected,vec3(lum(reflected)),.21);
    float iceShare=(.52-.32*milky+.06*clarity)*(.53+.47*confidence);
    slab=mix(slab,.56*sheen,iceShare);
    bankShare=mix(bankShare,.56*iceShare,sheet);
    slab*=1.-.24*plate.recess;
    slab+=incident*(milky*(.11+.25*thick)+.12*ice.crystal*(.3+milky)+.02*ice.lip);
    slab+=(.13+.21*thick)*plate.ridge*(.48+facing)*incident;
    slab+=tint*lit*path*(.025+.47*pow(facing,5.))*(1.-.78*milky);
    water=mix(water,slab,sheet);
  }
  vec3 color=rainGlints(sqrt(clamp(water,0.,1.)),hits,light*(1.-.35*cloud),moonlight,lit,tint);
#ifdef PHOTO_AERIAL_SEGMENT
  color=waterSegment(p,color,reflected,bankShare);
#endif
  if(climate.x>.001){
    float roll;
    float vapor=photoVapor(p,roll);
    float z=textureLod(depthData,p,0.).r;
    float transmission=photoFog(z,0.,climate.x,vapor);
    color=photoWaterFog(color,sqrt(max(reflected,vec3(0.))),mistLight(p,vapor),transmission,bankShare);
  }
  if(riverSettings.y>.5 && climate.w>0.)
    color=riverContact(p,sheet,edge,weight,color,land);
  return color;
}
