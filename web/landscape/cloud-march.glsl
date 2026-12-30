// Takram media: camera-local lower layers, east/north ice parcels.
// x points right, y along the lens axis, z up. Each deck has its own
// integrated wind and independent mass, thermal and erosion phases.
float optical(vec3 p,float h,vec4 coverage,vec2 weatherUv){
  if(h<=0. || h>=1.)return 0.;
  WeatherSample w=sampleWeather(weatherUv,h,1.5,coverage);
  if(dot(w.density,vec4(1.))<.001)return 0.;
  return sampleMedia(w,p,weatherUv,0.,.5).extinction;
}
vec4 traceDeck(vec2 p,int layer){
  bool mid=layer==1, ice=layer==2;
  float amount=ice?cover.w:(mid?cover.z:cover.y);
  if(amount<=.001)return vec4(0.);
  float sheet=layer==0?rainSheet():0.;
  vec2 drift=mid?cloudDrift.zw:cloudDrift.xy;
  float t=air.x*cloudForm.y*(ice?.00084:(mid?.0021:.0031));
  vec2 slope=columnSlope(p,!ice);
  vec2 center=deckPosition(slope,float(layer))-deckTravel(drift);
  if(ice)center=iceParcel(slope);
  float depth=ice?.078:(mid?.31:cloudForm.x);
  vec2 scale=ice?vec2(.30,1.221):vec2(mid?.31:.26);
  // Per-layer changes to fibre scale, weather field and the section
  // through the 3D texture. Independent of wind speed and accumulated time.
  vec2 seed=ice?shapeSeed.zx:mid?shapeSeed.yw:shapeSeed.xz;
  scale*=1.+vec2(.22,.15)*seed;
  vec2 weatherScale=ice?vec2(.086,.154):vec2(.061,.052);
  vec2 uv0=center*weatherScale+.29*seed+
      (mid?vec2(.51,.31):ice?vec2(.69,.2):vec2(.17,.57));
  // The same slow supply that shapes the optical banks feeds their volume.
  if(ice)uv0+=.052*iceCycle.xy;
  float lift=field(uv0*3.7+vec2(.23*t,-.68*t))-.5;
  float eddy=field(uv0*5.9+vec2(-.72*t,.37*t))-.5;
  vec3 start=vec3(center*scale+vec2(.062*eddy,.038*lift),.4*float(layer)-t+.41*seed.y);
  vec3 stepV=vec3(slope*scale*depth,depth*.57);
  stepV.xy+=vec2(.032*lift,.022*eddy);
  // Re-form within the moving parcel. Do not scale old travel by wind
  // or height: that would stretch a long-lived cloud indefinitely.
  shapeDetailOffset=vec3(.3*t,-.63*t,-2.41*t);
  vec2 weatherUv=uv0+vec2(.021*lift,.015*eddy)+vec2(.085*t,-.08*t);
  float feed=amount+.026+.075*lift;
  // Broken lower decks need more than one column of the weather map.
  // Sample continuous 3D lobes in the same parcel as Takram's media.
  vec2 traverse=vec2(0.);
  if(ice){
    // A broader ice supply keeps the six thin samples useful even at
    // partial coverage. Final opacity still fades to zero with the report.
    // The upper current curls the lower fibres. Apply a bounded shear
    // about mid-height, so a long session cannot stretch the ice column.
    vec3 cap=vec3(center*vec2(.48,.88),start.z+4.5*t);
    float fold=textureLod(shapeTexture,cap,0.).r-.8;
    float erosion=textureLod(shapeDetailTexture,cap.yzx*2.1-2.4*t,0.).r-.71;
    vec2 shear=vec2(.18*erosion,.29*fold)+.036*vec2(eddy,lift);
    feed=.36+.88*feed+.74*fold-.26*erosion;
    stepV.xy=vec2(.033,.052)+shear;
    start.xy-=.5*shear;
    traverse=.016*vec2(lift,eddy)+weatherScale*shear/scale;
  }
#ifdef PORTABLE_CLOUDS
  if(!ice){
    float broken=(1.-smoothstep(.61,.94,amount))*(1.-sheet);
    vec3 hull=start*vec3(2.3,2.15,1.)+vec3(.13,.31,.17);
    float billow=textureLod(shapeTexture,hull,0.).r-.80;
    float curl=textureLod(shapeTexture,hull.yzx*2.43+.27*billow,0.).r-.80;
    // A bounded vertical shear inside each moving parcel. Keep the
    // optical centre with its wind layer, while the top and base deform
    // in opposite directions. Never multiply elapsed time by live wind.
    vec2 shear=vec2(eddy,-lift)*.071+vec2(curl,-billow)*.052;
    stepV.xy+=shear;
    start.xy-=.5*shear;
    vec3 fringe=3.7*hull+.15*curl+vec3(.8*t,-.45*t,1.61*t);
    float fray=textureLod(shapeDetailTexture,fringe,0.).r-.71;
    float fold=billow+.44*curl+.14*fray;
    weatherUv+=broken*vec2(.036*fold,.021*(curl-billow));
    // Reported cover is an area fraction. At low fractions the weather
    // threshold followed by 3D erosion can erase every parcel. Compensate
    // before erosion, less for the already biased middle channel. Keep
    // the clear-sky fade and dense ceilings tied to the original report.
    feed+=(mid?.17:.24)*(1.-smoothstep(.0,.56,amount));
    feed+=broken*(.35*fold-.018);
    traverse=weatherScale*(slope*depth*(.20+.23*broken)+shear/scale);
    start.xy+=vec2(.062*curl,.075*billow);
  }
#endif
  // Moist updrafts roll through the low deck even in still air. Sample
  // in the drifting parcel, not screen space. The sheared column keeps
  // its centroid so a wind change doesn't displace the cloud base.
  float erosion0=0.;
  if(layer==0){
    float wet=smoothstep(.38,.91,amount)*lowerAir.z;
    vec3 parcel0=vec3(center*vec2(.41,.57)+seed,.19+1.75*t);
    float lift0=textureLod(shapeTexture,parcel0,0.).r-.8;
    float curl0=textureLod(shapeDetailTexture,parcel0.yzx*1.72+vec3(.0,-t,t),0.).r-.71;
    // Dry eddies entrain air along the shoulders of a saturated deck.
    // These four evolving samples are already in its advected frame.
    erosion0=.68*eddy-.76*lift-.85*lift0+.41*curl0;
    vec2 shear0=wet*vec2(.13*curl0-.06*lift0,.14*lift0+.04*curl0);
    start.xy-=.5*shear0;
    stepV.xy+=shear0;
    start.z+=wet*(.14*lift0+.055*curl0);
    feed+=wet*(.21*lift0-.12*curl0);
    shapeDetailOffset.z-=wet*(.21*curl0+.22*lift0);
  }
  vec4 coverage=ice?vec4(0,0,.60*feed,0):mid?vec4(0,feed+.09,0,0):vec4(feed,0,0,0);
  vec3 L=normalize(cloudLight.xyz);
  vec3 lightStep=L*vec3(scale,.57)*.081;
  float dz=L.z*.081/depth;
  vec2 weatherStep=weatherScale*L.xy*.081;
  float alignment=clamp(dot(normalize(vec3(slope,1.)),L),-.98,.96);
  float trans=1.,energy=0.,sunlit=0.,massHeight=0.;
  int count=ice?6:16;
  float path=(ice?4.:10.)*min(1.56,length(vec3(slope,1.)))/float(count);
  vec2 rayOrigin=weatherUv;
  // Shorter probes through the thin ice sheet. Rotate the light ray
  // into the same parcel axes as the density and weather samples.
  if(ice){
    vec2 offset=iceAxes(iceWorld(L.xy))*.046;
    dz=L.z*.046/depth;
    lightStep=vec3(offset*scale,.57*L.z*.046);
    weatherStep=weatherScale*offset;
  }
#ifdef PORTABLE_CLOUDS
  if(!ice)path*=mix(.68,1.,smoothstep(.61,.94,amount));
#endif
  // @takram/three-clouds 0.7.6, clouds.frag (MIT, takram/LICENSE):
  // marchOpticalDepth, approximateMultipleScattering and the analytical
  // segment integral. The foreshortened slope used for advection is NOT
  // the incident angle. Use the calibrated ray against the actual sun.
  float solar=duskMix();
  float mu=0.,totalSolar=0.,probeStep=0.;
  if(solar>0.){
    float v=rayElevation(p), s=radians(sun.z);
    mu=clamp(sin(v)*sin(s)+cos(v)*cos(s)*cos((skyYaw(p.x)-skyCamera.y)),-1.,1.);
    // Same optical metres as the primary ray. Convert the existing
    // nonuniform shadow probes from parcel distances to segment lengths.
    float vertical=path*float(count)/min(1.56,length(vec3(slope,1.)));
    probeStep=vertical*(ice?.046:.081)/depth;
  }
  for(int i=0;i<16;i++){
    if(i>=count)break;
    float h=(float(i)+.5)/float(count);
    vec3 pos=start+stepV*h;
    // View and shadow probes must enter the same volume. Centre on the
    // former footprint to preserve wind tracking and the camera anchors.
    weatherUv=rayOrigin+traverse*(h-.37);
    float d=optical(pos,h,coverage,weatherUv);
    if(d<.001)continue;
    float shade=0.,tau=0.;
    float first=optical(pos+lightStep,h+dz,coverage,weatherUv+weatherStep);
    if(ice){
      float second=optical(pos+2.3*lightStep,h+2.3*dz,coverage,weatherUv+2.3*weatherStep);
      shade=first+.64*second;
      tau=.5*probeStep*((d+first)+1.3*(first+second));
    }
    if(!ice){
      float second=optical(pos+lightStep*2.7,h+dz*2.7,coverage,weatherUv+2.7*weatherStep);
      float third=optical(pos+lightStep*5.2,h+dz*5.2,coverage,weatherUv+5.2*weatherStep);
      shade=first+.7*second+.45*third;
      tau=.5*probeStep*((d+first)+1.7*(first+second)+2.5*(second+third));
    }
    float beam=exp(-2.5*shade);
    float absorb=1.-exp(-path*d);
    float w=trans*absorb;
    if(solar<1.){
      float multi=approximateMultipleScattering(shade*3.4,alignment);
      float scatter=.32+.28*h+.075*(1.-d)+.22*beam+.29*(1.-exp(-multi*10.));
      energy+=scatter*w;
    }
    // w integrates T_view * (1-exp(-sigma_t*ds)); sigma_s/sigma_t
    // is constant in this medium. Keep direct and diffuse light separate.
    if(solar>0.)totalSolar+=w*approximateMultipleScattering(tau,mu);
    sunlit+=w*beam;
    massHeight+=w*h;
    trans*=1.-absorb;
    if(trans<.006)break;
  }
  float alpha=1.-trans;
  float seal=max(sheet,smoothstep(.64,.94,amount));
  float gap=layer==0?lowDiffuseGap(erosion0,trans,sheet):0.;
  float opacity=mix(alpha,1.-gap,seal)*smoothstep(.0,.15,amount);
  vec3 moment=(vec3(energy,sunlit,massHeight)+vec3(.64,.5,.4)*.012)/(alpha+.012);
  float diffuse=.58+.44*lift+.19*eddy;
  float light=mix(moment.x,diffuse,seal*(.36+.64*trans));
  if(ice){
    // The red channel carries illumination only. Moon phase gates
    // directional light at night without changing the star transmission.
    float glow=.36*(moment.y-.5)+.79*(moment.x-.67);
    light=sat(.42+.20*moment.z+glow*mix(1.,deckMoon.z,night()));
  }
#ifdef PORTABLE_CLOUDS
  if(!ice){
    // Keep energy in the atlas range. Exposed droplets scatter the beam,
    // while the far side of dense lobes receives indirect skylight.
    float lunar=mid?deckMoon.y:deckMoon.x;
    float powder=1.-.42*exp(-3.*alpha);
    float ambient=.225+.35*moment.z+.15*(diffuse-.58);
    float directLight=.62*moment.y+.75*(light-.66);
    light=mix(light,ambient+lunar*powder*directLight,night());
  }
#endif
  // Coverage seals at 94%. Use the third channel for folds in the ice.
  // Sample the same wind and evolution as the fibres, independently of light.
  if(ice && veilDepth>0.){
    vec3 parcel0=vec3(center*vec2(.115,.21),start.z)+vec3(.09*eddy,.05*lift,.0);
    float body=textureLod(shapeTexture,parcel0,0.).r;
    float edge=textureLod(shapeTexture,start+.55*stepV,0.).r;
    moment.y=sat(.46+2.85*(mix(body,edge,.35)-.80)+.23*alpha);
  }
  if(solar>0.){
    // Resolve opacity only once in the sky pass. Match the atmospheric
    // LUT's isotropic white reference: three orders sum to 1+.5+.25.
    // Empty volume cells carrying only procedural ice see an open ray.
    float phase=alpha>0.?totalSolar/alpha:approximateMultipleScattering(0.,mu);
    float gain=(1.-seal*trans)*phase/(1.75*RECIPROCAL_PI4);
    light=mix(light,sqrt(gain/cloudPhaseRange),solar);
  }
  return vec4(light,opacity,moment.yz);
}
// Four cumulative segments, to stop at the depth of the photographed
// receiver. The valley model controls where water can condense.
vec4 fogColumn(vec2 p){
  vec3 ray=vec3(valleyRay(p.x),valleyHorizon()-p.y);
  // Keep the world coordinates of a parcel independent of viewing range.
  // Ground and low air are separately integrated. Do not multiply wind
  // travel by the view distance, which would stretch fog as time passes.
  vec2 ground=vec2(air.y,lensWarp.z);
  vec2 drift=mix(ground,cloudDrift.xy,.38);
  float time=air.x*.001;
  float sum=0.;
  vec4 depths;
  // Integrate four intervals up to the land depth, with four samples
  // per interval. A closer bank terminates the ray before the rear veil.
  for(int i=0;i<16;i++){
    float dist=.40+(float(i)+.5)*.0375;
    vec3 q=ray*dist;
    q.xy-=drift;
    float bubble=field(q.xy*vec2(2.35,3.1)+vec2(-3.,4.)*time)-.5;
    // Lift is local to the passing billow. The centre of the bank stays
    // at its calibrated altitude, including a long run of calm weather.
    q.z+=.038*bubble;
    q.x+=.026*bubble;
    vec3 cell=q*vec3(1.24,1.42,6.8);
    float f=textureLod(shapeTexture,cell+vec3(.0,.0,-1.6*time),0.).r;
    float billow=textureLod(shapeTexture,cell*.51+vec3(.51,.17,1.2*time),0.).r;
    float mass=smoothstep(.64,.94,.67*f+.33*billow);
    sum+=mass;
    if(i%4==3)depths[i/4]=sum/16.;
  }
  return depths;
}
void main(){
  float row=uv.y*3.;
  if(row<2.5){
    int layer=int(row);
    float v=fract(row)*(layer==2?2.:1.);
    frag=traceDeck(vec2(uv.x,v*max(.15,skyHorizon()+.067)-.036),layer);
  }else frag=fogColumn(vec2(uv.x,valleyHorizon()-.23+(row-2.5)*.46));
}
