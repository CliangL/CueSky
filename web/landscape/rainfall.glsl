// An air-to-water hit is projected in CSS pixels by rainContacts.js.
// Same origin and sub-frame age for the rebound and reflected wave.
// Bucket by x. Only the current strip and its nearer neighbour can hit.
uniform float rainfall;
uniform vec4 rainPlane; // original horizon, inverse depth gain, onset, full visibility
float rainProximity(float y,float fallback){
  return rainPlane.y>0. ? clamp((y-rainPlane.x)*rainPlane.y,0.,1.) : fallback;
}
// Reject unresolved individual fronts. Keep the integrated roughness of
// smaller impacts, even at high viewpoints and under image minification.
float rainDetail(float proximity,vec2 pixel){
  float resolved=rainPlane.y>0. ? smoothstep(rainPlane.z,rainPlane.w,proximity) : 1.;
  float diameter=.04*proximity/max(.000001,pixel.y);
  return resolved*smoothstep(1.,3.,diameter);
}
uniform vec4 rainWindow; // CSS width, height, has events, wind towards viewer
uniform vec4 rainEvents[72]; // 12 strips x 6 events, xy, relative age, radius
uniform vec4 rainRows[3]; // 24 occupied rows per strip

// One local rain response for lakes and rivers. Keep the seed, grid and
// clock fixed: a change of rate must not relocate a travelling front.
float ringChance(float flux){
  return flux*(1.+.82*flux*(1.-flux));
}
// xy = radius and active fraction of a cycle. Never exceed the original
// cell or lifetime, including the upstream search for a moving river.
vec2 rainRing(float flux){
  return mix(vec2(.56,.76),vec2(1.),smoothstep(.02,.80,flux));
}
float ringContrast(float flux){
  return .94+.24*smoothstep(.10,.86,flux);
}
// Integrate unresolved impacts into the reflection normal. Drizzle
// preserves a coherent reflection even between nearby resolved rings.
float rainRoughness(float flux){
  return mix(flux,smoothstep(.06,.93,flux),.60);
}

vec4 contactWave(vec2 p, float range, vec2 chop){
  if(rainWindow.z<.5)return vec4(0.);
  vec2 pos=(p-crop.xy)/crop.zw*rainWindow.xy;
  float column=clamp(pos.x*12./rainWindow.x,0.,11.999);
  int start=int(column);
  highp int row=1<<clamp(int(pos.y*24./rainWindow.y),0,23);
  vec4 result=vec4(0.);
  for(int j=0;j<2;j++){
    int index=start+(j==0?0:(fract(column)<.5?-1:1));
    if(index<0 || index>=12)continue;
    // Upper bound on CSS radius: 1.65 scale × 1.17 × 1.13 × 19.
    if(j==1 && min(fract(column),1.-fract(column))*rainWindow.x>12.*42.)break;
    highp int rows=int(rainRows[index/4][index%4]);
    if((rows & row)==0)continue;
    for(int i=0;i<6;i++){
      vec4 hit=rainEvents[index*6+i];
      if(hit.w<=0.)break;
      vec2 delta=pos-hit.xy;
      float aspect=.105+.23*range;
      if(abs(delta.x)>hit.w || abs(delta.y)>hit.w*aspect+1.)continue;
      delta.y/=aspect;
      vec2 q=delta/hit.w;
      q+=chop*min(.75,length(q))*.78;
      float r=length(q);
      float age=hit.z;
      float front=sqrt(age);
      float width=.077+.04*age+.36/hit.w;
      float x=(r-front)/width;
      float wave=x*exp(-.5*x*x)+.52*(x+2.8)*exp(-.58*sq(x+2.8));
      float energy=smoothstep(0.,.085,age)*(1.-age)*(1.-smoothstep(.78,1.,r));
      float strength=smoothstep(2.,18.,hit.w);
      vec2 radial=q/max(.02,r);
      float impulse=exp(-19.*r*r)*(1.-smoothstep(.04,.21,age))*smoothstep(0.,.024,age);
      result.xy+=radial*wave*energy*(.42+1.36*strength);
      result.z+=strength*impulse;
      result.w+=impulse;
    }
  }
  return result;
}

// Unresolved drops contribute small travelling slopes only. No separate
// random crowns, bright beads or large circles compete with visible hits.
vec2 rainPacket(vec2 point, vec2 footprint, mat2 basis, float flux,
                float chance, float scale, vec2 chop) {
  vec2 q=basis*point;
  vec2 cell=floor(q);
  vec3 seed=textureLod(grain,(cell+.5+floor(rainPattern.w*255.))/256.,0.).gba;
  // Speed stays continuous even under a change of rainfall. A fresh event
  // gets a new position and mass; a rate change thins the stream in place.
  float clock=air.x*(.61+.77*seed.y)*scale+seed.z*27.;
  vec2 jump=vec2(37.,81.)*mod(floor(clock),256.)+floor(clock/256.)*vec2(1.,19.);
  vec3 hit=textureLod(grain,(cell+.5+jump)/256.,0.).gba;
  float enable=smoothstep(hit.z,hit.z+.075,chance);
  if(enable<=.001) return vec2(0.);
  float mass=fract(seed.x+hit.y*13.21+hit.x*3.31);
  float energy=(.58+.80*mass)*(.64+.88*flux);
  vec2 response=rainRing(flux);
  float age=fract(clock)/response.y;
  if(age>=1.)return vec2(0.);
  vec2 offset=transpose(basis)*(fract(q)-(.253+.494*hit.xy));
  float origin=length(offset);
  if(origin>.25) return vec2(0.);
  // Slight distortion by the neighbouring wind facets. A wave centre
  // stays pinned to its impact, even when the wind changes direction.
  offset+=chop*min(.14,origin)*(.72+.8*seed.x);
  offset.y+=offset.x*(seed.y-.5)*.11;
  float dist=length(offset);
  vec2 radial=offset/max(.001,dist);
  float pixel=length(footprint*radial);
  float reach=.144+.074*mass+.038*flux;
  float front=response.x*(.018+reach*age*(1.74-.74*age));
  // Convolve a pair of travelling slope lobes with the projected pixel
  // footprint. Unresolved ripples lose contrast instead of sparkling.
  float width=(.0175+.009*age+.004*mass)*sqrt(response.x);
  float spread=inversesqrt(sq(width)+sq(.38*pixel));
  float x=(dist-front)*spread;
  float spacing=3.18*width*spread;
  float trailing=x+spacing;
  float wave=x*exp(-.5*x*x)+.68*trailing*exp(-.54*trailing*trailing);
  float decay=(1.-age)*(1.27+.67*age);
  float fade=smoothstep(.0,.075,age)*(1.-smoothstep(.215,.248,dist));
  // Steep wind facets occlude sections of the advancing wave. Keep
  // the envelope in the original cell even as the crest refracts.
  float aspect=dot(radial,vec2(seed.x-.5,seed.z-.5));
  float face=sat(.67+aspect+dot(chop,radial)*4.);
  fade*=(.31+.78*face)*(1.-smoothstep(.21,.25,origin));
  vec2 slope=radial*wave*width*spread*fade*decay;
  return slope*enable*energy;
}

// Keep the rain and wind responses separate. Energy from a gust breaks
// up expanding rings and strengthens short directional slopes instead.
vec4 lakeImpacts(vec2 p,vec2 pixel,float range,float flux,vec2 chop,float wind,bool panorama){
  if(flux<=.0001)return vec4(0.);
  range=rainProximity(p.y,range);
  float detail=rainDetail(range,pixel);
  float nearWater=smoothstep(.04,.76,range);
  float breeze=smoothstep(.015,.75,wind);
  vec2 flow=vec2(air.z,rainWindow.w);
  flow*=inversesqrt(1.+dot(flow,flow));
  float d=.31+range;
  float across=23.*pow(d,-.46);
  vec2 plane=vec2((p.x-.5)*camera.x*across,35.*log(d));
  float dr=panorama?1./max(.04,1.-camera.y):.92;
  vec2 stepSize=vec2(pixel.x*camera.x*across,pixel.y*dr*35./d);
  vec2 bend=clamp(chop*(1.+1.35*breeze),vec2(-.13),vec2(.13))+.045*flow*breeze;
  vec2 fine=vec2(0.);
  // A separate, smaller scale breaks up the larger arcs near the camera.
  // Do not evaluate subpixel rings at the opposite shore.
  if(detail>.001){
    fine=rainPacket(plane,stepSize,mat2(1.),flux,1.06*ringChance(flux),1.42,bend);
    if(flux>.14 && range>.21){
      fine+=rainPacket(plane*1.86+21.1,stepSize*1.86,mat2(.8,.6,-.6,.8),
           flux,1.12*flux,2.43,bend)*smoothstep(.14,.66,flux)*smoothstep(.21,.54,range);
    }
  }
  // Integrate overlapping subpixel roughness. Advection of cloud bands
  // changes the local flux, never the centre of a wave already travelling.
  float tick=air.x*7.4+rainPattern.w*119.;
  vec2 shift=vec2(47.,101.)/256.;
  vec2 st=plane*vec2(.14,.125);
  float k=floor(tick);
  vec2 at=st+mod(k,256.)*shift+mod(floor(k/256.),256.)/256.;
  vec2 next=st+mod(k+1.,256.)*shift+mod(floor((k+1.)/256.),256.)/256.;
  vec2 a=textureLod(grain,at,0.).gb-.5;
  vec2 b=textureLod(grain,next,0.).gb-.5;
  vec2 micro=mix(a,b,smoothstep(0.,1.,fract(tick)));
  float filterGain=inversesqrt(1.+sq(2.8*stepSize.y));
  micro+=flow*dot(micro,flow)*breeze*.82;
  vec2 grit=micro*vec2(.19,.33)*rainRoughness(flux)*(.39+.63*nearWater+.42*breeze);
  vec2 arcs=fine*ringContrast(flux)*(.64+.67*nearWater)*(1.-.45*breeze)*smoothstep(.055,.23,range);
  vec4 tracked=detail>.001 ? contactWave(p,range,bend)*detail : vec4(0.);
  tracked.xy*=ringContrast(flux)*mix(.62,1.18,nearWater)*(1.-.38*breeze);
  return tracked+vec4((arcs*detail+grit*mix(.18,1.,detail))*filterGain,0.,0.);
}

// A passing trough can darken a reflection. Only facets facing a
// light source carry the directional highlight, tinted by that source.
vec3 rainGlints(vec3 colour,vec4 hit,float daylight,float moonlight,float beam,vec3 tint){
  float face=hit.y+.21*hit.x;
  float flank=abs(face)+.34*abs(hit.x);
  float skyEnergy=.065+.84*daylight+.14*moonlight;
  vec3 fill=mix(vec3(.42,.55,.67),clamp(colour*1.6,.16,.9),.35);
  vec3 diffuse=fill*skyEnergy*(.32*face+.21*flank+.52*hit.z);
  float angular=max(0.,dot(hit.xy,vec2(camera.z,.68)));
  vec3 spec=tint*beam*(.23*angular+.18*hit.z);
  return max(vec3(0.),colour*(1.-.2*min(1.,hit.w))+diffuse+spec);
}
