// The fragment itself is gated by open. Also reject births on dry ground,
// and stop a travelling front at a rock or the local ice edge. Only test
// candidate crests, never the whole river for each hit.
float riverPassage(vec2 a,vec2 b,vec2 size){
  // A single-pixel island or frozen strip may lie between clear endpoints.
  // Never undersample a long, out-of-budget ripple on a zoomed-out canvas.
  vec2 span=abs((b-a)*size);
  float count=ceil(max(span.x,span.y));
  if(count>128.)return 0.;
  float wet=1.;
  for(int i=0;i<128;i++){
    if(float(i)>=count)break;
    wet=min(wet,riverOpenAt(mix(a,b,float(i)/count)));
    if(wet<=.001)break;
  }
  return wet;
}
float riverRainPath(vec2 birth,vec2 drift,vec2 p,vec2 size){
  vec2 centre=birth+drift;
  float wet=riverPassage(birth,centre,size);
  if(wet<=.001)return 0.;
  return min(wet,riverPassage(centre,p,size));
}

// As in contactWave, search the original CSS buckets. The searched strip
// spans all possible upstream origins during the longest CPU hit (.61 s).
// The 24-bit row masks already include the projected vertical radius.
vec4 riverContacts(vec2 p,vec2 size,float range,vec2 bend,vec2 speed){
  if(rainWindow.z<.5)return vec4(0.);
  vec2 css=rainWindow.xy/crop.zw;
  vec2 pos=(p-crop.xy)*css;
  vec2 upstream=pos-.61*speed*css;
  vec2 grid=vec2(12.,24.)/rainWindow.xy;
  ivec2 lo=ivec2(clamp((min(pos,upstream)-vec2(42.,0.))*grid,vec2(0.),vec2(11.,23.)));
  ivec2 hi=ivec2(clamp((max(pos,upstream)+vec2(42.,0.))*grid,vec2(0.),vec2(11.,23.)));
  highp int rows=(2<<hi.y)-(1<<lo.y);
  vec4 result=vec4(0.);
  for(int col=lo.x;col<=hi.x;col++){
    highp int occupied=int(rainRows[col/4][col%4]);
    if((occupied & rows)==0)continue;
    for(int i=0;i<6;i++){
      vec4 hit=rainEvents[6*col+i];
      if(hit.w<=0.)break;
      // rainContacts.js packs -(lifetimeMs + relativeAge). Retain support
      // for standalone probes which only supply the old relative age.
      float age=hit.z<0.?fract(-hit.z):hit.z;
      float seconds=age*(hit.z<0.?floor(-hit.z)*.001:.45);
      vec2 drift=speed*seconds;
      vec2 q=(pos-hit.xy-drift*css)/(hit.w*vec2(1.,.105+.23*range));
      if(dot(q,q)>1.)continue;
      float wet=riverRainPath(crop.xy+hit.xy/css,drift,p,size);
      if(wet<=.001)continue;
      q+=bend*min(.75,length(q))*.78;
      float r=length(q);
      float x=(r-sqrt(age))/(.077+.04*age+.36/hit.w);
      float wave=x*exp(-.5*x*x)+.52*(x+2.8)*exp(-.58*sq(x+2.8));
      float energy=smoothstep(0.,.085,age)*(1.-age)*(1.-smoothstep(.78,1.,r));
      float strength=smoothstep(2.,18.,hit.w);
      float impulse=exp(-19.*r*r)*(1.-smoothstep(.04,.21,age))*smoothstep(0.,.024,age);
      result+=wet*vec4(q/max(.02,r)*wave*energy*(.42+1.36*strength),strength*impulse,impulse);
    }
  }
  return result;
}

// Smaller untracked impacts are seeded in the master, independent of the
// crop, weather clock and wind. Locate the cell around mid-life, then
// backtrace by the actual elapsed seconds. Fade at the cell edge if an
// unusually fast rapid carries a crest outside its support.
vec2 riverRainBand(vec2 p,vec2 size,vec2 pixel,vec2 speed,vec2 bend,
                   float range,float flux,float span,float life){
  vec2 cellSize=span*vec2(1.,.62)/size;
  vec2 grid=(p-.5*life*speed)/cellSize;
  vec2 cell=floor(grid);
  vec2 key=cell+.5+floor(rainPattern.w*255.);
  vec3 seed=textureLod(grain,key/256.,0.).gba;
  float clock=riverClock/life+seed.x*17.;
  vec2 jump=vec2(37.,81.)*mod(floor(clock),256.)+vec2(1.,19.)*floor(clock/256.);
  vec3 event=textureLod(grain,(key+jump)/256.,0.).gba;
  float enable=smoothstep(event.z,event.z+.075,1.08*ringChance(flux));
  if(enable<=.001)return vec2(0.);
  vec2 response=rainRing(flux);
  float elapsed=fract(clock);
  float age=elapsed/response.y;
  if(age>=1.)return vec2(0.);
  vec2 birth=(cell+.5+(event.xy-.5)*vec2(.24,.31))*cellSize;
  // Travel with the current in real seconds, never in scaled ring age.
  vec2 drift=speed*(elapsed*life);
  float radius=span*(.17+.06*seed.y)*(range*(1.5-.5*range))*response.x;
  vec2 radii=radius*vec2(1.,.105+.23*range)/size;
  vec2 q=(p-birth-drift)/radii;
  if(dot(q,q)>1.)return vec2(0.);
  float wet=riverRainPath(birth,drift,p,size);
  if(wet<=.001)return vec2(0.);
  q+=bend*min(.75,length(q))*(.72+.8*seed.z);
  float r=length(q);
  vec2 radial=q/max(.02,r);
  // One side of the footprint can be much smaller than a display
  // pixel on the winding channel. Widen the lobe, keeping its energy
  // bounded by the pixel convolution below.
  float width=.088+.045*age;
  float spread=inversesqrt(sq(width)+sq(.38*length(pixel*radial/radii)));
  float x=(r-age*(1.74-.74*age))*spread;
  float trailing=x+3.18*width*spread;
  float wave=x*exp(-.5*x*x)+.68*trailing*exp(-.54*trailing*trailing);
  vec2 edge=abs(fract(grid)-.5);
  float fade=(1.-smoothstep(.42,.5,max(edge.x,edge.y)))*(1.-smoothstep(.81,1.,r));
  float energy=smoothstep(0.,.075,age)*(1.-age)*(.6+.86*flux);
  return radial*(wave*width*spread*enable*energy*fade*wet);
}

vec4 riverImpacts(vec2 p,vec2 pixel,float range,float flux,vec2 chop,
                   float wind,vec2 velocity,float open){
  if(open<=.001 || flux<=.0001)return vec4(0.);
  vec2 size=vec2(textureSize(zones,0));
  vec2 speed=velocity/size; // already slowed by ice, UV per animation second
  range=rainProximity(p.y,range);
  float detail=rainDetail(range,pixel);
  float nearWater=smoothstep(.04,.76,range);
  float breeze=smoothstep(.015,.75,wind);
  vec2 gust=vec2(air.z,rainWindow.w);
  gust*=inversesqrt(1.+dot(gust,gust));
  vec2 bend=clamp(chop*(1.+1.35*breeze),vec2(-.13),vec2(.13))+.045*gust*breeze;
  vec4 hit=detail>.001 ? riverContacts(p,size,range,bend,speed)*detail : vec4(0.);
  hit.xy*=ringContrast(flux)*mix(.62,1.18,nearWater)*(1.-.38*breeze);
  vec2 rings=vec2(0.);
  if(detail>.001){
    rings=riverRainBand(p,size,pixel,speed,bend,range,flux,96.,.52);
    if(flux>.14 && range>.21)
      rings+=riverRainBand(p,size,pixel,speed,bend,range,flux,47.,.21)
             *smoothstep(.14,.66,flux)*smoothstep(.21,.54,range);
  }
  // Integrate much smaller drops as fluctuating roughness. Strong gusts
  // break up the visible arcs and reinforce the short directional slopes.
  float tick=riverClock*7.4+rainPattern.w*119.;
  vec2 st=p*size*vec2(.002,.003);
  vec2 stepUV=vec2(47.,101.)/256.;
  vec2 at=st+mod(floor(tick),256.)*stepUV;
  vec2 a=textureLod(grain,at,0.).gb-.5;
  vec2 b=textureLod(grain,at+stepUV,0.).gb-.5;
  vec2 grit=mix(a,b,smoothstep(0.,1.,fract(tick)));
  grit+=gust*dot(grit,gust)*breeze*.82;
  hit.xy+=grit*vec2(.19,.33)*rainRoughness(flux)*mix(.18,1.,detail)*(.39+.63*nearWater+.42*breeze)
         +rings*detail*ringContrast(flux)*(.80+.77*nearWater)*(1.-.45*breeze)*smoothstep(.055,.23,range);
  return hit*open;
}
