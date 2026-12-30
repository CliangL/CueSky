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
#ifdef PHOTO_REGISTERED_RIVER
// Screen-space wavelengths, longer across the view than along it. Both
// scales ride the same traced water parcel. Wind has its own clock below.
vec3 currentPacket(vec2 position, float id){
  vec2 q=riverPlane(position)+vec2(53.,-37.)*(id+riverSettings.w);
  vec2 warp=textureLod(grain,q*vec2(.009,.043)/256.,0.).rg-.5;
  vec2 uv=(q+warp*vec2(13.,4.))/256.;
  vec2 longWave=textureLod(grain,uv*vec2(.028,.163),0.).rg-.5;
  vec2 capillary=textureLod(grain,uv*vec2(.071,.372),0.).ba-.5;
  return vec3(.78*longWave+.34*capillary+.18*warp,0.);
}
#endif
vec3 reachWaves(vec2 at,vec4 flow,float edge,float range,float fetch
#ifdef PHOTO_REGISTERED_RIVER
                ,vec4 parcels,float phase,out vec2 variance
#endif
){
#ifdef PHOTO_REGISTERED_RIVER
  // Reuse the Water2 half-cycle trajectories already integrated for
  // riverWaves. Equal-power blending preserves slope variance on handoff.
  float f=fract(phase);
  vec3 a=currentPacket(parcels.xy,0.);
  vec3 b=currentPacket(parcels.zw,1.);
#else
  float t=riverClock;
  float f=fract(.37*t+.19*riverNoise2(at*.012));
  vec2 travel=riverVelocity(flow)*1.24;
  vec3 a=riverPacket(riverPlane(at+(.5-f)*travel),t,0.);
  vec3 b=riverPacket(riverPlane(at+(.5-fract(f+.5))*travel),t,1.);
#endif
  float strength=(.32+.68*smoothstep(.02,.31,edge))*(.58+.42*smoothstep(.1,.5,range));
  vec2 v=riverVelocity(flow);
  vec2 upstream=riverVelocity(textureLod(riverData,(at-.58*v)/riverSize,0.));
  float shear=sat(length(v-upstream)/max(1.,riverSettings.x*.28));
  float turn=sat(abs(v.y)/max(length(v),.1));
#ifdef PHOTO_REGISTERED_RIVER
  vec2 blend=normalize(vec2(1.-abs(2.*f-1.),abs(2.*f-1.)));
  vec3 waves=a*blend.x+b*blend.y;
#else
  vec3 waves=mix(a,b,smoothstep(0.,.5,abs(f-.5)));
#endif
  float amplitude=strength*(.72+.53*flow.b+.52*shear+.22*turn);
  waves*=amplitude;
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
#ifdef PHOTO_REGISTERED_RIVER
  cap*=.46;
  // Independent capillaries and wind ripples, zero-mean grain with
  // variance 1/12. The equal-power advection blend preserves variance.
  // Carry the unresolved slope moments, not a wind-dependent pixel blur.
  variance=(vec2(sq(.34*amplitude))+sq(cap)*vec2(1.,sq(.79)+sq(.44)))/12.;
#endif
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
#ifdef PHOTO_REGISTERED_RIVER
uniform vec4 riverDepth;
// Reflect the eye in the water plane. A point directly on the bank
// mirrors around its contact. A setback facade has a higher projected
// foot; an infinitely distant ray mirrors around the horizon. Solve in
// tangent space, keeping azimuth in the registered camera projection.
float reflectedRow(float drop,float reflectedDrop,float foot,float H,float focal){
  // At the water contact the slope has no lever arm. At infinity
  // the outgoing angle changes by twice the angle of the facet.
  float ratio=tan((foot-H)/focal)/max(.0001,drop);
  return H-focal*atan(mix(reflectedDrop,-drop,ratio));
}

// The ordering depth used by haze is not a geometric distance. Never
// accept it as an intersection on a reordered column. Test the original
// planes explicitly, also where a depth discontinuity skipped a solution.
bool orderedRange(vec2 p) {
  vec4 span=texelFetch(riverBank,ivec2(int(p.x),3),0);
  return p.y>=span.y && p.y<span.z;
}
void riverFaces(vec2 at, float top, float drop, float outgoing, float offset,
                float H, float focal, inout vec2 hit, inout float coverage,
                inout float face, bool overDeck) {
  // Seed the column with the exact lateral shift for a source on the
  // horizon. Each intersection then corrects for its own finite range.
  float horizonShift=sat(outgoing/max(.0001,drop+outgoing));
  int w=int(riverSize.x);
  int x=clamp(int(at.x+offset*horizonShift),0,w-1);
  vec4 header=texelFetch(riverBank,ivec2(x,3),0);
  int count=int(header.x);
  // Suppress the obsolete range solution only on a re-fitted face.
  // A foreground tree, wall or road can still occlude the new solution.
  if(coverage*face>0.){
    int rawX=clamp(int(hit.x),0,w-1);
    vec4 raw=texelFetch(riverBank,ivec2(rawX,3),0);
    if(fract(raw.x)>0.)for(int j=0;j<int(raw.x);j++){
      int k=int(raw.w)+j;
      vec4 span=texelFetch(riverBank,ivec2(k%w,4+k/w),0);
      if(span.w<0. && hit.y>=span.x && hit.y<span.y){coverage=0.;break;}
    }
  }
  // The first valid intersection in decreasing contact order is nearest
  // the water. A closer resolved shoreline, tree or wall wins over it.
  for (int j=0;j<count;j++) {
    int cell=int(header.w)+j;
    vec4 plane=texelFetch(riverBank,ivec2(cell%w,4+cell/w),0);
    float foot=min(plane.z,top);
    float row=reflectedRow(drop,outgoing,foot,H,focal);
    if(row<plane.x || row>=plane.y || row>=top)continue;
    if(coverage*face>0. && hit.y>=row && riverBankSample(hit/riverSize))break;
    float t=sat(1.-tan((foot-H)/focal)/drop);
    vec2 source=vec2(at.x+offset*t,row);
    if(source.x<.5 || source.x>=riverSize.x-.5)continue;
    vec2 uv=source/riverSize;
    // Recheck the actual displaced tap. Never stretch a facade onto
    // an adjacent roof, water, a gap in the skyline or a foreground tree.
    float code=textureLod(depthData,uv,0.).r*255.;
    float bounds=-1.-plane.w;
    vec2 codes=plane.w<0. ? vec2(mod(bounds,256.),floor(bounds/256.)) : vec2(plane.w);
    if(code<codes.x-1. || code>codes.y+1. || !riverBankSample(uv))continue;
    if(plane.w<0. && int(source.x)!=x){
      // The displaced tap must still lie on a compatible vertical face,
      // even if its neighbour has exactly the same atmospheric code.
      vec4 other=texelFetch(riverBank,ivec2(int(source.x),3),0);
      bool match=false;
      for(int l=0;l<int(other.x);l++){
        int k=int(other.w)+l;
        vec4 adj=texelFetch(riverBank,ivec2(k%w,4+k/w),0);
        if(adj.w<0. && abs(adj.z-foot)<=2.*riverDepth.z && row>=adj.x && row<adj.y){
          match=true;break;
        }
      }
      if(!match)continue;
    }
    // Across a deck only accept a resolved upright facade. A closer
    // land intersection still blocks it. Never reuse a pier as a wall.
    if(overDeck && plane.w>=0.)break;
    hit=source;
    coverage=smoothstep(0.,1.,min(row-plane.x,plane.y-row));
    face=1.;
    break;
  }
}

// Trace from the bank towards the skyline. A disagreement in depth
// means the finite footprint hit a silhouette. Keep the nearest
// consistent evidence instead of assigning the whole tap to the sky.
vec3 reachRay(vec2 at,vec4 optics,vec2 slope,vec3 sky,vec2 variance,vec3 bed,out float confidence){
  int span=int(optics.a)-1;
  float top=float(span%int(riverSize.y));
  float limit=float(span/int(riverSize.y))+1.5;
  vec4 bank=texelFetch(riverBank,ivec2(int(at.x),0),0);
  float known=limit>1.5 ? 0. : bank.b*(1.-smoothstep(2.,9.,abs(bank.r-top)));
  top=mix(top,bank.r,known);
  bool crossing=bank.a>1. && abs(top-bank.r)<.5;
  bool underside=crossing && bank.g>1. && bank.g<=top;
  float contact=crossing ? max(bank.a,top) : top;
  float height=(at.y-top)*mix(1.,bank.g,known);
  float H=riverSettings.z*riverSize.y;
  float focal=riverSize.x/(plateLens.y>0. ? radians(plateLens.y) : skyFov());
  float angle=(top+height-H)/focal;
  float drop=tan(angle);
  bool calibrated=top>H && lensWarp.x<=0. && drop>0.;
  bool trace=calibrated && riverDepth.w>.5 && !crossing && limit<=1.5;
  // Five-point quadrature of the unresolved normal distribution.
  // The centre carries 1/3 of the mass, each axis pair carries 1/3.
  // A rotated basis gives distinct vertical offsets at grazing angles.
  vec2 sigma=sqrt(3.*variance);
  float total=0.;
  vec3 sum=vec3(0.);
  bool vehicles=textureSize(riverBank,0).y>=3;
  bool geometry=textureSize(riverBank,0).y>3;
  float edge=limit-1.5;
  bool measured=underside && edge>H && bank.g>edge;
  bool beyond=measured && geometry && calibrated && riverDepth.w>.5;
  float wander=sat(1.-tan((contact-H)/focal)/max(.0001,drop));
  // The measured deck includes a parapet, not a perfectly sharp wall.
  float radius=max(measured ? max(.5,.10*(bank.g-edge)) : .5,
                   2.*focal*wander*sqrt(variance.y));
  float deckMass=0.;
  for(int i=-2;i<=2;i++){
    float a=float(i)*.5;
    vec2 axis=vec2(abs(i)==1 ? -2.*a : .5*a,a)*inversesqrt(1.25);
    vec2 facet=slope+axis*sigma;
    float outgoing=tan(angle-2.*atan(facet.y));
    float offset=-2.*focal*facet.x*sin(angle);
    float rayX=at.x+offset*wander;
    float sampleY=calibrated ? reflectedRow(drop,outgoing,contact,H,focal) :
                              2.*contact-top-height;
    float support=1.,face=1.;
    // A ray can see the far bank ABOVE the upper silhouette, or BELOW
    // the soffit in a free span. At a support, the contact is the first
    // wet row: never trace through that pier. A dry island or an
    // unsurveyed gap cannot open either path.
    float mass=(i==0 ? 2. : 1.)/6.;
    bool over=sampleY<edge;
    bool gap=sampleY>=bank.g && top-bank.g<=1.5 && contact-top>1.5;
    bool clears=beyond && (over || gap);
    float blocked=0.;
    if(measured){
      // Integrate a finite footprint across both edges. The deck is
      // solid even though its camera-facing road is not a valid hit.
      blocked=smoothstep(edge-radius,edge+radius,sampleY)*
              (1.-smoothstep(bank.g-radius,bank.g+radius,sampleY));
      deckMass+=mass*blocked;
    }
    if(clears){
      vec2 farHit=vec2(0.);
      support=0.;
      riverFaces(at,edge,drop,outgoing,offset,H,focal,farHit,support,face,over);
      if(support<=0.)continue;
      support*=1.-blocked;
      rayX=farHit.x;
      sampleY=farHit.y;
    }
    if(trace){
      float tolerance=2.*riverDepth.z+1.;
      float bestError=1.e9;
      float front=0.;
      vec2 closest=vec2(0.);
      for(int j=0;j<5;j++){
        if(sampleY<limit || sampleY>top-1. || rayX<.5 || rayX>=riverSize.x-.5)break;
        vec2 uv=vec2(rayX,sampleY)/riverSize;
        if(geometry && orderedRange(vec2(rayX,sampleY)))break;
        float depth=textureLod(depthData,uv,0.).r;
        float projected=riverDepth.x+depth*riverDepth.y;
        float foot=clamp(projected,H,top);
        float target=reflectedRow(drop,outgoing,foot,H,focal);
        float residual=target-sampleY;
        if(abs(residual)<bestError){
          bestError=abs(residual);
          closest=vec2(rayX,sampleY);
          front=projected-top;
        }
        if(abs(residual)<=tolerance || residual>0.)break;
        rayX=at.x+offset*sat(1.-tan((foot-H)/focal)/drop);
        sampleY=target;
      }
      support=1.-smoothstep(tolerance,2.*tolerance,bestError);
      // A foreground object projecting in front of the waterline
      // is not a vertical wall rooted at the far bank. Confirm that
      // its depth remains coherent across the footprint before rejecting
      // it. Thin lamps and mixed shoreline samples have no such support.
      if(front>2.*tolerance){
        vec2 center=closest/riverSize;
        vec2 stepUV=vec2(0.,tolerance/riverSize.y);
        float up=textureLod(depthData,center-stepUV,0.).r;
        float down=textureLod(depthData,center+stepUV,0.).r;
        // At a silhouette only the inward half of the footprint has
        // depth support. Match the centre within a single R8 code.
        vec2 deviation=abs(riverDepth.x+vec2(up,down)*riverDepth.y-(front+top));
        float unit=abs(riverDepth.y)/255.;
        face=1.-smoothstep(2.*tolerance,4.*tolerance,front)*
                (1.-smoothstep(.5*unit,unit,min(deviation.x,deviation.y)));
      }
      if(geometry)
        riverFaces(at,top,drop,outgoing,offset,H,focal,closest,support,face,false);
      if(support<=0.)continue;
      rayX=closest.x;
      sampleY=closest.y;
    }
    float lower=clears ? 1.5 : limit;
    float upper=clears ? edge : top;
    if(rayX<.5 || rayX>=riverSize.x-.5 || sampleY<lower || sampleY>=upper)continue;
    // A finite footprint grazes a support continuously. Keep coverage
    // and colour separate, so thin slits never select a different solver
    // for a whole group of adjacent columns.
    support*=smoothstep(0.,1.5,min(sampleY-lower,upper-sampleY));
    vec2 uv=vec2(rayX,sampleY)/riverSize;
    if(!riverBankSample(uv))continue;
    // The camera sees the road from above; a reflected ray sees the
    // supporting faces and lower rim from below. Never mirror the whole
    // upward-facing road or the cars already composited onto it. Integrate
    // coverage across the projected footprint, with a half-pixel minimum.
    if(underside && !clears){
      face=smoothstep(bank.g-radius,bank.g+radius,sampleY);
    }
    vec3 radiance=riverScene(uv);
    radiance*=face;
    // The additional atlas rows represent the same moving emitters
    // as the visible scene. Use their aperture, visibility and power
    // only for undersampled light, without a second streak or colour gain.
    if(vehicles && !clears){
      int col=int(rayX);
      vec4 ap=texelFetch(riverBank,ivec2(col,1),0);
      if(ap.z>0. && ap.y<=top && ap.w>=limit){
        vec4 power=texelFetch(riverBank,ivec2(col,2),0);
        vec2 delta=(vec2(rayX,sampleY)-ap.xy)/ap.z;
        if(power.a<0.){
          vec3 flux=power.rgb;
#ifdef PHOTO_AERIAL_SEGMENT
          // This subpixel aperture may be brighter than the filtered road.
          // Give it the same camera column as its direct headlight.
          flux*=sourceT(textureLod(depthData,ap.xy/riverSize,0.).r,airOptics,ap.xy/riverSize);
#endif
          float aperture=exp(-.5*dot(delta,delta));
          radiance=max(radiance,flux*aperture);
          face=max(face,aperture);
        }
      }
    }
    float weight=support*mass;
    sum+=weight*radiance;
    total+=weight*face;
  }
  if(deckMass>0.){
    // One diffuse underside estimate for the entire bundle. Use the
    // lower rim for material colour, capped by local bounced light so
    // neither a white road stripe nor a lamp becomes a second emitter.
    // Reserve the sky fallback for genuinely open solid angle.
    float thickness=bank.g-edge;
    vec2 rim=vec2(at.x,bank.g-clamp(.18*thickness,.5,2.))/riverSize;
    vec3 bounce=.44*bed;
    if(riverBankSample(rim)){
      vec3 rimLight=riverScene(rim);
      bounce+=.36*min(rimLight,bed);
#ifdef PHOTO_AERIAL_SEGMENT
      // The rim already contains the camera column. Only its estimated
      // underside contrast must disappear with the visible deck in fog.
      if(airOptics.z>1.5){
        float z=textureLod(depthData,rim,0.).r;
        bounce=mix(rimLight,bounce,surfaceT(z,airOptics,rim));
      }
#endif
    }
    float shade=min(1.-sat(total),deckMass);
    sum+=shade*bounce;
    total+=shade;
  }
  confidence=sat(total);
  return sum+(1.-confidence)*sky;
}
#else
// Seasonal atlases retain their original bank-only projection.
vec3 reachRay(vec2 at,vec4 optics,vec2 slope,vec3 sky,float rough,float fetch,out float confidence){
  int span=int(optics.a)-1;
  float top=float(span%int(riverSize.y));
  float limit=float(span/int(riverSize.y))+1.5;
  vec4 bank=texelFetch(riverBank,ivec2(int(at.x),0),0);
  float known=bank.b*(1.-smoothstep(2.,9.,abs(bank.r-top)));
  float distanceToBank=at.y-top;
  float height=distanceToBank*mix(1.08,bank.g,known);
  float wander=smoothstep(0.,26.,distanceToBank);
  float y=top-height+wander*dot(slope,vec2(17.,22.));
  float radius=1.+min((.47+.34*rough)*height,37.+18.*rough);
  vec3 sum=vec3(0.);
  float total=0.;
  for(int i=-2;i<=2;i++){
    float a=float(i)*.5;
    float weight=1.-.44*abs(a);
    float sampleY=y+radius*a;
    if(sampleY<limit||sampleY>top-1.5)continue;
    vec2 uv=vec2(at.x,sampleY)/riverSize;
    if(!riverBankSample(uv))continue;
    sum+=weight*riverScene(uv);
    total+=weight;
  }
  confidence=smoothstep(.0,2.1,total)*(.72+.28*known);
  confidence*=1.-.92*max(optics.g,0.);
  confidence*=1.-.48*rough*wander;
  return mix(sky,sum/max(.001,total),confidence);
}
#endif

// Rain breaks the coherent image of the bank even where no single drop
// can be resolved. Keep its footprint in the same local rain column as
// the tracked rings. The two short wave bands travel with the flow.
float reachShower(vec2 at,vec2 pixel,vec2 velocity,float flux,float range,float edge,
                  inout vec4 hits,inout vec2 tilt,inout float sheen){
  if(flux<=.0001)return 0.;
  range=rainProximity(at.y/riverSize.y,range);
  float detail=rainDetail(range,pixel);
  float nearView=smoothstep(.04,.55,range);
  float energy=rainRoughness(flux)*smoothstep(.0,.11,edge)*mix(.47,1.,detail);
  vec2 drift=vec2(air.y,-lensWarp.z);
  vec2 track=at-vec2(10300.,2500.)*drift;
  float patchiness=field(track*vec2(.000035,.00014)+rainPattern.w);
  float rough=sat(energy*(.75+.52*patchiness));
  // Fine secondary drops on the near reaches. They obey the same wet
  // path test as the larger rings and disappear below a pixel offshore.
  float fineRain=smoothstep(.19,.74,rough)*nearView*detail;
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
  vec2 fine=(sqrt(1.-fade)*a+sqrt(fade)*b)*rough*(.12+1.07*nearView);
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
