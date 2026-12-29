precision highp float;
precision highp int;
precision highp sampler2D;

uniform vec4 blendState; // progress, has patch A, has patch B, unused
uniform vec4 rect; // in full-resolution top-left pixels
layout(location=0) out vec4 result;

// The same smooth spatial phase controls both colour and visible geometry.
// Endpoints never sample an intermediate result, even after a reversal.
float weight(vec2 p){
  float u=blendState.x;
  vec2 cell=p/vec2(127.,85.);
  float phase=.5+.25*sin(cell.x+.8*sin(cell.y))+.25*sin(cell.y-.5*cos(cell.x));
  // A large offset becomes a moving blotch on open fields. Keep the
  // phase spread below one tenth of the transition, even across crops.
  return smoothstep(.08*phase,.08*phase+.92,u);
}
#ifdef RIVER_PLATE
uniform sampler2D riverA,riverB;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy)-ivec2(0,int(blendState.w));
  int width=textureSize(riverA,0).x;
  int start=int(rect.z+2.*rect.w);
  int k=p.y*width+p.x-start-int(rect.w);
  vec4 a=texelFetch(riverA,p,0);
  result=a;
  // The index, fetch and reach number are categorical. Blend only RGB,
  // at the same source pixel and phase as the corresponding 4K plate.
  if(k<0||a.a==0.||blendState.x<=0.)return;
  vec4 b=texelFetch(riverB,p,0);
  if(blendState.x>=1.){result=b;return;}
  int index=start+k/64;
  ivec3 addr=ivec3(texelFetch(riverA,ivec2(index%width,index/width),0).rgb*255.+.5);
  int tile=addr.r+256*addr.g+65536*addr.b;
  int cols=int(rect.x);
  vec2 point=vec2((tile%cols)*8+k%8,(tile/cols)*8+(k%64)/8)+vec2(.5,rect.y+.5);
  result.rgb=mix(a.rgb,b.rgb,weight(point));
}
#elif defined(PLATE)
uniform sampler2D photoA, photoB;
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy);
  float w=weight(gl_FragCoord.xy);
  vec4 a=texelFetch(photoA,i,0),b=texelFetch(photoB,i,0);
  if(w<=0.)result=a;
  else if(w>=1.)result=b;
  else result=vec4(sqrt(mix(a.rgb*a.rgb,b.rgb*b.rgb,w)),mix(a.a,b.a,w));
}
#elif defined(PIVOT)
uniform sampler2D pivotA,pivotB;
#ifdef CANOPY_MOTION
uniform sampler2D covA,covB,rearA,rearB,kindA,kindB;
#endif
void main(){
  vec2 p=gl_FragCoord.xy;
#ifdef CANOPY_MOTION
  int band=int(p.y/rect.w);
  p.y-=rect.w*float(band);
#endif
  ivec2 i=ivec2(p)/4;
  bool right=weight(p+rect.xy)>=.5;
#ifdef CANOPY_MOTION
  // Three co-registered bands in slot 14. The older plate can only
  // contribute where its matching geometry was selected.
  if(band>0){
    result=vec4(0.);
    if((right?blendState.z:blendState.y)<.5)return;
    vec4 gate=right?texelFetch(covB,ivec2(p),0):texelFetch(covA,ivec2(p),0);
    if(gate.r<.5 || gate.b>0.)return;
    vec4 kind=right?texelFetch(kindB,i,0):texelFetch(kindA,i,0);
    int label=int(kind.r*255.+.5);
    if(band==1){
      // Protected inputs returned above. Only the explicit observed-sky
      // code AND a full-distance pixel can authorize a moving sky gap.
      if(all(equal(ivec4(kind*255.+.5),ivec4(1,255,254,255)))){
        float z=right?texelFetch(rearB,ivec2(p),0).a:texelFetch(rearA,ivec2(p),0).a;
        if(z>.999)gate.b=1.;
      }
      result=gate;
      return;
    }
    if(kind.a>.99 && label>=2 && label<=4)
      result=right?texelFetch(rearB,ivec2(p),0):texelFetch(rearA,ivec2(p),0);
    return;
  }
#endif
  // Fixed geometry uses the original scene's motion field. An encoded
  // moving pivot always has positive X and Y bounds, never zero.
  result=vec4(1.,1.,1.,0.);
  if(right && blendState.z>.5) result=texelFetch(pivotB,i,0);
  if(!right && blendState.y>.5) result=texelFetch(pivotA,i,0);
}
#else
uniform sampler2D masterZ,masterS,masterR,masterD;
uniform sampler2D covA,covB,zoneA,zoneB,surfA,surfB,depthA,depthB;
layout(location=1) out vec4 surface;
layout(location=2) out vec4 response;
layout(location=3) out vec4 distanceMap;
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy-rect.xy);
  result=texelFetch(masterZ,i,0);
  surface=texelFetch(masterS,i,0);
  response=texelFetch(masterR,i,0);
  distanceMap=texelFetch(masterD,i,0);
  bool right=weight(gl_FragCoord.xy)>=.5;
  if((right?blendState.z:blendState.y)<.5)return;
  vec4 gate=right?texelFetch(covB,i,0):texelFetch(covA,i,0);
  response.a=0.;
  if(gate.r<.5 || gate.b>.0)return;
  // Geometry is categorical. Never blend a trunk into a water/sky sample.
  response.a=gate.a;
#ifdef REGISTERED_RELIEF
  // Co-registered interior motion changes only mobility, never the 4K
  // normal, depth, relief, or the measured edge of a facade.
  return;
#endif
  result.b=right?texelFetch(zoneB,i/4,0).b:texelFetch(zoneA,i/4,0).b;
  vec4 change=right?texelFetch(surfB,i/2,0):texelFetch(surfA,i/2,0);
  vec4 visible=right?texelFetch(depthB,i,0):texelFetch(depthA,i,0);
#ifdef CANOPY_MOTION
  // A distant hillside can be higher than the tree it appears behind.
  // Its height is not a new near-field caster. Preserve the full-resolution
  // relief and allow at most one R8 step of thinning at confirmed gaps.
  float exposed=(1.-smoothstep(.0,.5,gate.g)) *
                smoothstep(12.5/255.,24./255.,visible.r-distanceMap.r);
  change.b=surface.b-exposed*clamp(surface.b-change.b,0.,1./255.);
#endif
  surface=change;
  distanceMap=visible;
}
#endif
