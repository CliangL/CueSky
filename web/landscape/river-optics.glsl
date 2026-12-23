// Optional season data is appended to the existing pivot texture.
// Slot 15 and the signed bank projection stay exactly as before.
vec3 riverScene(vec2 p);
bool riverBankSample(vec2 q);
vec4 riverCell(int index,int width){
  ivec2 p=ivec2(index%width,RIVER_OFFSET+index/width);
  if(index<0 || p.y>=textureSize(seasonPivots,0).y)return vec4(0.);
  return texelFetch(seasonPivots,p,0);
}
vec4 riverProperties(ivec2 p){
  int w=int(riverSize.x), cols=(w+7)/8;
  int row=(p.y-RIVER_Y)/8;
  if(p.y<RIVER_Y||row>=RIVER_ROWS)return vec4(0.);
  int header=w*RIVER_SPANS;
  int page=header+row*cols+p.x/8;
  ivec2 pointer=ivec2(riverCell(page,w).rg*255.+.5);
  int tile=pointer.x+256*pointer.y-1;
  if(tile<0)return vec4(0.);
  int offset=header+3*cols*RIVER_ROWS+tile*64;
  vec4 value=riverCell(offset+8*(p.y%8)+p.x%8,w);
  int reach=int(value.a*255.+.5)-1;
  if(reach<0||reach>=RIVER_SPANS)return vec4(0.);
  ivec4 pair=ivec4(riverCell(reach*w+p.x,w)*255.+.5);
  int top=pair.r+256*pair.g, above=pair.b+256*pair.a;
  if(top>p.y||above>top)return vec4(0.);
  float tint=value.g*255.-96.;
  value.g=tint/(tint<0.?96.:159.);
  value.a=float(1+top+above*int(riverSize.y));
  return value;
}
float upstreamTile(ivec2 p,vec2 direction){
  int width=int(riverSize.x), cols=(width+7)/8;
  p=clamp(p-ivec2(0,RIVER_Y/8),ivec2(0),ivec2(cols,RIVER_ROWS)-1);
  vec4 distances=riverCell(width*RIVER_SPANS+(RIVER_ROWS+p.y)*cols+p.x,width);
  return dot(mix(distances.ga,distances.rb,step(vec2(0.),direction)),direction*direction);
}
float upstreamAccess(vec2 at){
  vec2 dir=vec2(air.z,rainWindow.w);
  dir/=max(.05,length(dir));
  vec2 cell=(at-4.5)/8.;
  ivec2 lower=ivec2(floor(cell));
  vec2 f=smoothstep(vec2(0.),vec2(1.),fract(cell));
  return mix(mix(upstreamTile(lower,dir),upstreamTile(lower+ivec2(1,0),dir),f.x),
             mix(upstreamTile(lower+ivec2(0,1),dir),upstreamTile(lower+ivec2(1,1),dir),f.x),f.y);
}

// Directional capillary waves. Combine normals at several scales as in
// three.js Water; crossfade half-cycle flow offsets as in Water2. Use the
// player's own seeded grain, flow and perspective, no external normal maps.
vec3 riverPacket(vec2 q,float t,float id) {
  vec2 uv=(q+id*vec2(53.,-37.))/256.;
  vec2 warp=textureLod(grain,uv*vec2(.017,.088),0.).rg-.5;
  vec2 a=textureLod(grain,uv*vec2(.026,.29)+vec2(-.007,-.0028)*t,0.).rg-.5;
  vec2 b=textureLod(grain,uv*vec2(.061,.56)+vec2(-.003,.0045)*t,0.).ba-.5;
  float phase=dot(q,vec2(.016,1.04))-2.45*t+3.8*warp.y;
  float packet=smoothstep(-.1,.43,warp.x);
  float crest=sin(phase)*packet;
  return vec3(.64*a.x+.29*b.x+.15*warp.y, .26*crest+.62*a.y+.37*b.y, max(.0,crest-.48)*1.9);
}
vec3 reachWaves(vec2 at,vec4 flow,float edge,float range,float fetch){
  float t=riverClock;
  float f=fract(.37*t+.19*riverNoise2(at*.012));
  vec2 travel=riverVelocity(flow)*1.24;
  vec3 a=riverPacket(riverPlane(at+(.5-f)*travel),t,0.);
  vec3 b=riverPacket(riverPlane(at+(.5-fract(f+.5))*travel),t,1.);
  float strength=(.32+.68*smoothstep(.02,.31,edge))*(.58+.42*smoothstep(.1,.5,range));
  vec2 v=riverVelocity(flow);
  vec2 upstream=riverVelocity(textureLod(riverData,(at-.58*v)/riverSize,0.));
  float shear=sat(length(v-upstream)/max(1.,riverSettings.x*.28));
  float turn=sat(abs(v.y)/max(length(v),.1));
  vec3 waves=mix(a,b,smoothstep(0.,.5,abs(f-.5)));
  waves*=strength*(.72+.53*flow.b+.52*shear+.22*turn);
  // Ripples respond to integrated wind, not rain rate. The pressure pulse
  // is the same as the one crossing the trees and crops on both banks.
  vec2 drift=vec2(air.y,-lensWarp.z);
  float pressure=.55;
#ifdef FIELD_WIND
  pressure=fieldFront(at).x;
#endif
  float breeze=sat(air.w/32.);
  float force=sqrt(breeze*(1.+.68*sq(1.-breeze)))*(.32+.98*fetch)*(.67+.79*pressure);
  vec2 track=at-vec2(10300.,2500.)*drift;
  vec2 lane=textureLod(grain,track*vec2(.000046,.000295),0.).rb;
  vec2 wr=textureLod(grain,track*vec2(.000122,.00266)+.003*lane,0.).gb-.5;
  vec2 seedUV=vec2(track.x*.000085,track.y*.00305)+vec2(.07,.0041*lane.r);
  float line=textureLod(grain,seedUV,0.).a;
  float peak=smoothstep(.65,.924,line)*smoothstep(.27,.69,lane.g+.28*wr.y);
  float cap=force*strength;
  waves.xy+=cap*vec2(wr.x,.79*wr.y+.44*(line-.5));
  waves.z+=cap*peak*2.05;
  return waves;
}
// Move only the apparent reflected bands. A subpixel shift blends
// continuously into the original sample and must stay on the same reach.
vec3 riverBand(vec2 at,vec4 here,vec2 tilt){
  ivec2 p=ivec2(at);
  float move=clamp(tilt.y*1.85+tilt.x*1.12,-1.,1.);
  ivec2 q=p+ivec2(move<0.?-2:2,0);
  ivec2 m=(q+p)/2;
  if(q.x<0||q.x>=int(riverSize.x)||!riverWet(vec2(m)))return here.rgb;
  vec4 neighbor=riverProperties(q);
  if(neighbor.w<1.||abs(mod(neighbor.w-1.,riverSize.y)-mod(here.w-1.,riverSize.y))>6.)return here.rgb;
  return mix(here.rgb,neighbor.rgb,abs(move));
}

// Use the measured scale only on its own bank. A curved channel may put
// multiple water strips behind each other, separated by a thin dry levee.
vec3 reachRay(vec2 at,vec4 optics,vec2 slope,vec3 sky,float rough,out float confidence){
  int span=int(optics.a)-1;
  float top=float(span%int(riverSize.y));
  float limit=float(span/int(riverSize.y))+1.5;
  vec4 bank=texelFetch(riverBank,ivec2(int(at.x),0),0);
  float known=bank.b*(1.-smoothstep(2.,9.,abs(bank.r-top)));
  float distanceToBank=at.y-top;
  float height=distanceToBank*mix(1.08,bank.g,known);
  float wander=smoothstep(0.,26.,distanceToBank);
  float y=top-height+wander*dot(slope,vec2(17.,22.));
  // Average a vertical fan in linear light to preserve tall bands while
  // breaking the mirrored horizontal lines of field edges and masonry.
  float radius=1.+min((.47+.34*rough)*height,37.+18.*rough);
  vec3 sum=vec3(0.);
  float total=0.;
  for(int i=-2;i<=2;i++){
    float a=float(i)*.5;
    float sampleY=y+radius*a;
    if(sampleY<limit||sampleY>top-1.5)continue;
    vec2 uv=vec2(at.x,sampleY)/riverSize;
    if(!riverBankSample(uv))continue;
    float weight=1.-.44*abs(a);
    sum+=weight*riverScene(uv);
    total+=weight;
  }
  confidence=smoothstep(.0,2.1,total)*(.72+.28*known)*(1.-.92*max(optics.g,0.));
  confidence*=1.-.48*rough*wander;
  return mix(sky,sum/max(.001,total),confidence);
}

// Rain breaks the coherent image of the bank even where no single drop
// can be resolved. Keep its footprint in the same local rain column as
// the tracked rings. The two short wave bands travel with the flow.
float reachShower(vec2 at,vec2 pixel,vec2 velocity,float flux,float range,float edge,
                  inout vec4 hits,inout vec2 tilt,inout float sheen){
  if(flux<=.0001)return 0.;
  float nearView=smoothstep(.04,.55,range);
  float energy=flux*smoothstep(.0,.11,edge);
  vec2 drift=vec2(air.y,-lensWarp.z);
  vec2 track=at-vec2(10300.,2500.)*drift;
  float patchiness=field(track*vec2(.000035,.00014)+rainPattern.w);
  float rough=sat(energy*(.75+.52*patchiness));
  // Fine secondary drops on the near reaches. They obey the same wet
  // path test as the larger rings and disappear below a pixel offshore.
  float fineRain=smoothstep(.19,.74,rough)*nearView;
  if(fineRain>.001){
    vec2 bend=.035*clamp(vec2(air.z,rainWindow.w),vec2(-1.),vec2(1.));
    hits.xy+=.88*fineRain*riverRainBand(at/riverSize,riverSize,pixel,velocity/riverSize,
                                       bend,range,rough,34.,.28);
  }
  // Offset short lived crests without increasing the channel velocity.
  vec2 q=at*vec2(.00054,.0026);
  vec2 travel=velocity*vec2(.00054,.0026)*.57;
  float phase=fract(riverClock/.57+.39*patchiness);
  vec2 a=textureLod(grain,q+(.5-phase)*travel-vec2(.011,.023)*riverClock,0.).gb-.5;
  vec2 b=textureLod(grain,(q+(.5-fract(phase+.5))*travel)*vec2(1.9,1.44)
                    +vec2(.015,.031)*riverClock,0.).ra-.5;
  float fade=smoothstep(.0,.5,abs(phase-.5));
  vec2 fine=(sqrt(1.-fade)*a+sqrt(fade)*b)*rough*(.34+.85*nearView);
  // A signed crest and trough interrupt both the geometric reflection
  // and the calibrated bands. Limit isolated bright contacts at glancing angles.
  vec2 hit=hits.xy/(1.+abs(hits.xy));
  vec2 normal=fine+hit*(.31+.83*nearView);
  tilt+=normal*vec2(.97,1.53);
  sheen+=clamp(.32*normal.y+.11*normal.x,-.24,.24);
  hits.xy+=hit*(.34+1.19*nearView);
  return rough;
}

// Evaluate optical weights under the current light. No static view or time of day.
vec3 riverScatter(vec4 coeff,vec3 legacy,vec3 incident,vec3 sky,float light,
                  float sheen,float rough,inout float bankShare){
  float vegetation=coeff.r;
  float opening=max(0.,coeff.g), gold=max(0.,-coeff.g);
  float visibility=coeff.b;
  float cloud=smoothstep(.1,.98,cover.x);
  vec3 spectrum=mix(vec3(.99,1.,.85),vec3(.39+.45*visibility,1.,.21),vegetation);
  spectrum=mix(spectrum,vec3(.79,1.,1.10),opening);
  spectrum=mix(spectrum,vec3(1.47,.93,.45),gold);
  vec3 irradiance=sqrt(max(vec3(0.),incident));
  vec3 body=spectrum*(.058+.885*visibility)*(.95-.10*vegetation);
  body*=mix(vec3(light),irradiance,.67);
  vec3 skyLight=sqrt(max(sky,vec3(0.)));
  // A warm, sun-facing wall and a cool shaded one should not share a
  // white band at twilight. Use the chromaticity of the current reflected
  // light, not its baked brightness. Dark ripples retain diffuse skylight.
  float duskWeight=dusk()*(1.-.7*cloud);
  float wet=smoothstep(0.,.75,rainfall);
  float indirect=max(cloud,night());
  vec3 incoming=sqrt(max(legacy,vec3(0.)));
  vec3 hue=clamp(incoming/max(.04,lum(incoming)),vec3(.61),vec3(1.42));
  float pale=smoothstep(.44,.96,visibility)*(1.-vegetation);
  body*=mix(vec3(1.),hue,duskWeight*(.22+.51*pale));
  body=mix(body,vec3(lum(body))*(.71+.48*skyLight),(.24+.14*wet)*indirect);
  body=mix(body,skyLight,opening*.29+.13*duskWeight*opening);
  // At high impact density the unresolved footprint reflects diffuse
  // skylight. Retain the local vegetation and bed rather than a flat tint.
  body=mix(body,.49*skyLight+.10*body,.77*rough*rough);
  body*=1.+sheen;
  float retain=.15+.16*cloud+.13*rainfall+.15*night()+.14*duskWeight;
  bankShare*=retain;
  vec3 liquid=mix(body,incoming,retain);
  return liquid*liquid;
}
