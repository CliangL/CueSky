// A ripple is the slope of a decaying circular wave in lake space. The same
// slope perturbs the reflection and the highlight. No painted screen circles.
vec2 ring(vec2 delta,float age) {
  float r=length(delta), phase=r-age*.39;
  float envelope=max(0.,1.-abs(phase)*7.);
  return delta/max(.02,r)*sin(phase*65.)*envelope*envelope*
         smoothstep(0.,.12,age)*sq(1.-age);
}

vec3 lake(vec2 p, vec3 src,float safe,vec2 pixel){
  // Only a calibrated lake has one horizontal far bank. Keep a continuous
  // perspective on winding rivers even above the median waterline.
  bool panorama=features.x>.5 && habitat.z<.5;
  float depth=panorama?sat((p.y-camera.y)/max(.05,1.-camera.y)):.08+.92*p.y;
  float strength=sat(air.w/54.);
  float t=air.x;
  float fog=mist(p);
  float coast=textureLod(details,p,0.).a;
  float frozen=0., crust=0.;
  if(habitat.y>.5 && climate.w>.01) {
    crust=field(vec2(p.x*1.1,p.y*4.1))*.17+field(p*6.)*.064;
    float cost=.05+.72*coast+.70*crust;
    frozen=smoothstep(cost-.04,cost+.04,climate.w);
  }
  float motion=(1.-frozen)*(1.-safe*.65)*smoothstep(0.,.045,coast);
  // Oblique view of capillary waves. Frequency increases towards the far bank.
  vec2 planar=vec2(p.x*camera.x,log(1.+depth*6.));
  vec2 swell=planar*vec2(.81,3.24);
  float wave=field(swell-vec2(air.y*1.55,.019*t));
  float riff=field(swell*vec2(2.45,2.72)+vec2(-air.y*1.91,.022*t))-.5;
  float micro=field(swell*vec2(7.,5.2)+vec2(-air.y*4.,-.042*t))-.5;
  float curl=(wave-.5)*1.32+riff*.86+micro*.32;
  vec2 slope=vec2(riff*.72+micro*.23,curl);
  float band=climate.y>.001?rainColumn(p):1.;
  float flux=sat(rainfall*(1.+(band-1.)*(1.-.52*rainfall)));
  float amplitude=(.34+1.5*strength)*(.38+.92*sqrt(depth));
  slope*=amplitude;
  vec4 drops=vec4(0.);
  if(rainfall>.0001 && motion>.01){
    drops=lakeImpacts(p,pixel,depth,flux,slope*.18,strength,panorama);
    slope+=drops.xy*mix(.42,.82,smoothstep(.04,.71,depth));
    drops*=motion;
  }
  if(impact.z<1. && impact.w>0.){
    vec2 d=weatherUV(p-impact.xy)*vec2(15.,39.);
    slope+=ring(d,impact.z)*impact.w*amplitude;
  }
  slope*=motion;
  vec2 actual=p+vec2(slope.x*.009,slope.y*.017);
  float inside=smoothstep(.58,.99,textureLod(zones,actual,0.).g);
  // Displacement can span many texels between adjacent wave crests. An
  // explicit footprint keeps the source detail steady as the waves move.
  vec2 footprint=pixel*(panorama?1.35:1.);
  vec3 local=mix(src,textureGrad(photo,actual,vec2(footprint.x,0.),vec2(0.,footprint.y)).rgb,inside);
  float light=day();
  float dayGlow=warmth();
  // Suppress a baked-in warm reflection in rain or at the opposite hour.
  // Reuse the source texture's fine contrast without retaining an orange band.
  float level=lum(local);
  float baked=smoothstep(.02,.16,local.r-local.b)*smoothstep(.055,.28,level);
  float aligned=mix(1.,smoothstep(-.10,.38,habitat.w*camera.z),abs(habitat.w));
  float neutralize=baked*(1.-dayGlow*aligned);
  local=mix(local,vec3(.76,.95,1.10)*level*.86,neutralize);
  float shadow=clamp((lum(local)-.16)*.84,-.095,.19);
  vec3 zen=mix(vec3(.036,.076,.145),vec3(.23,.43,.59),light);
  zen+=vec3(.08,.035,.022)*dayGlow;
  vec3 under=mix(vec3(.013,.046,.103),vec3(.035,.161,.243),light);
  float overcast=smoothstep(.45,1.,cover.x)*light;
  under=mix(under,vec3(.09,.17,.23),overcast);
  zen=mix(zen,vec3(.29,.37,.46),overcast);
  vec3 water;
  float reflectedY=camera.y-(p.y-camera.y)*.82;
  if(panorama) {
    // Resolve the reflected skyline across a narrow footprint of tilted
    // facets. Stretch the footprint vertically as the view gets steeper.
    vec3 reflected=zen;
    if(depth<.65 && frozen<.999){
      float reach=smoothstep(.0,.105,depth);
      vec2 q=vec2(p.x,reflectedY)+slope*vec2(.025,.067)*reach;
      float bank=camera.y-.002;
      q.y=min(q.y,bank);
      float spread=(.0026+.008*strength+.011*flux*(1.-.5*depth))*reach;
      vec2 offset=vec2(spread*.17,spread);
      vec3 ray=textureLod(scene,q,0.).rgb;
      vec3 above=textureLod(scene,q-offset,0.).rgb;
      vec3 below=textureLod(scene,vec2(q.x+offset.x,min(bank,q.y+offset.y)),0.).rgb;
      float fade=max(smoothstep(.25,.65,depth),1.-smoothstep(-.015,.07,q.y));
      reflected=mix(.46*ray+.27*(above+below),zen,fade);
      reflectedY=q.y;
    }
    // Preserve fine wavelets without duplicating the sunset or the dark
    // silhouette baked into the source photograph in the foreground.
    float broad=lum(textureGrad(photo,actual,vec2(7.*pixel.x,0.),vec2(0.,7.*pixel.y)).rgb);
    float ripples=clamp(level-broad,-.09,.09);
    float facet=clamp(curl,-.6,.6)*(.012+.009*strength)*motion;
    water=mix(under,reflected*vec3(.85,.92,1.),.69-.35*depth);
    water+=(ripples*mix(.09,.39,light)+facet*(.16+.84*light))*vec3(.74,.94,1.);
  } else {
    // No invented horizon. Preserve the actual bank, window and reflection.
    vec3 toned=local*mix(vec3(.26,.38,.58),vec3(.93,1.,1.),light);
    water=mix(toned,mix(under,zen,.35),.11+cover.x*.12);
  }
  // Never interpolate disc positions across the horizon during twilight.
  float lunar=step(.001,night());
  vec2 center=mix(sun.xy,moon.xy,lunar);
  float source=features.y*mix(direct(),night()*focus.y*.68*smoothstep(-1.,3.,moon.z),lunar);
  if(source>.001 && motion>.001 && abs(p.x-center.x)<.41 &&
      all(greaterThanEqual(center,vec2(0.))) && all(lessThanEqual(center,vec2(1.)))){
    source*=textureLod(zones,center,0.).r;
    if(cover.x>.003)source*=1.-depthCloud(cloudAt(center));
    float dx=abs(p.x-center.x+slope.x*.12);
    float vertical=panorama?smoothstep(.03,.18,depth)*(1.-smoothstep(.04,.66,abs(reflectedY-center.y))):.24;
    float glitter=exp(-dx/(.011+depth*.034))*vertical;
    float streak=smoothstep(.055,.27,abs(curl)+.04*micro)*glitter;
    vec3 tint=mix(mix(vec3(1.,.56,.24),vec3(1.,.95,.8),smoothstep(0.,22.,sun.z)),vec3(.55,.81,1.),lunar);
    water+=tint*(streak*.63+glitter*.075)*source*motion;
  }
  if(frozen>0.){
    vec2 glacial=planar*vec2(1.04,1.44);
    float roughness=field(glacial);
    float snowDrift=field(glacial*vec2(.36,1.8)+roughness*.06);
    float powder=smoothstep(.15,.89,climate.z*.68+snowDrift*.73-.17);
    // A warped field in lake coordinates retains broken, angular seams
    // without repeating across the near or far shore.
    vec2 iceUV=glacial+vec2(field(glacial*.36)*.05,roughness*.03);
    float rift=abs(field(iceUV*.43)-.48);
    float cracks=(1.-smoothstep(.0,.012,rift))*(1.-powder)*smoothstep(.34,.63,roughness);
    float scatter=.045*field(glacial*vec2(4.,5.))+.21*roughness+.29*powder+.12*shadow;
    vec3 ice=mix(vec3(.12,.27,.41),vec3(.84,.9,.98),scatter+.19+.12*depth);
    ice*=mix(.25,1.,light)*(.81+.18*crust+.14*direct());
    ice+=light*(cracks*.15+.025*field(p*24.));
    water=mix(water,ice,frozen);
  }
  water=rainGlints(water,drops,light*(1.-.35*cover.x),night()*focus.y*(1.-cover.x),
      direct(),mix(vec3(1.),vec3(1.,.65,.38),dusk()));
  return mix(water,vec3(.61,.68,.72)*(.25+.75*light),fog*(1.-.6*depth));
}
void main(){
  vec2 p=crop.xy+vec2(uv.x,1.-uv.y)*crop.zw;
  vec2 pixel=fwidth(p);
  vec3 base=texture(scene,p).rgb;
  vec4 region=texture(zones,p);
  float water=region.g*features.z;
  // Reintroduce only high-frequency luminance after the relighting pass.
  // The photograph's original colour cast must not return at night.
  if(region.a>.98 && region.b<.01){
    vec2 dx=vec2(pixel.x,0.),dy=vec2(0.,pixel.y);
    float fine=lum(textureGrad(photo,p,dx,dy).rgb)-lum(textureGrad(photo,p,3.*dx,3.*dy).rgb);
    base+=clamp(fine,-.06,.06)*(.15+.32*day())*(1.-climate.x);
  }
  vec2 controls=controlWeights(p);
  if(water>.003)base=mix(base,lake(p,base,controls.x,pixel),water);
  if(features.x>.5 && habitat.z<.5 && focus.z>.5)
    base=mix(nightExposure(base),base,textureLod(details,p,0.).b);
  base*=1.-.24*controls.y*smoothstep(.26,.78,lum(base));
  frag=vec4(base,1.);
}
