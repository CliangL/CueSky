#ifdef CANOPY_MOTION
uniform highp sampler2D seasonPivots;
uniform vec4 seasonRect;
uniform vec4 canopyBend,canopyWave;
uniform vec4 canopyGust[32];

// Sample the shared PSRD velocity field in master pixels. No new texture.
vec2 crownVelocity(ivec2 i){
  vec4 pair=canopyGust[(i.y&3)*8+((i.x&15)>>1)];
  return (i.x&1)==0?pair.xy:pair.zw;
}
vec2 crownGustAt(vec2 p){
  vec2 q=vec2(p.x/96.+p.y/480.,p.y/112.-p.x/1072.);
  ivec2 i=ivec2(floor(q));
  vec2 f=fract(q);
  return mix(mix(crownVelocity(i),crownVelocity(i+ivec2(1,0)),f.x),
             mix(crownVelocity(i+ivec2(0,1)),crownVelocity(i+ivec2(1)),f.x),f.y);
}

#ifdef FIELD_WIND
uniform vec4 fieldRect,fieldStage; // master pixel bounds; bend, flutter

// A pressure patch crosses both banks and the crop in master coordinates.
// Follow the integrated crown travel, including gusts and wind reversals.
// The far axis is foreshortened. Neither river flow nor rainfall drives it.
vec2 fieldFront(vec2 at){
  vec2 track=at-vec2(146.,-69.)*canopyWave.xy;
  vec2 eddy=crownGustAt(at);
  // Broad, irregular fronts bend groups together. Never advect the
  // fine grain of the noise texture as a blade displacement.
  vec2 phase=track*vec2(.012,.027);
  vec2 bow=sin(phase.yx*vec2(.42,.34)+.31*phase+eddy);
  vec2 crest=sin(phase+1.28*bow+.65*eddy.yx);
  vec2 axis=abs(canopyBend.xy);
  float wave=mix(crest.x,crest.y,axis.y/max(.001,axis.x+axis.y));
  float load=smoothstep(.08,.94,.47+.24*wave+.34*eddy.x+.11*bow.y);
  return vec2(load,eddy.y);
}
#endif

vec4 crownData(ivec2 i,int band){
  return texelFetch(seasonPivots,i+ivec2(0,int(seasonRect.w)*band),0);
}

// Inverse sampling. A positive projected crosswind moves a twig right.
// Match crown-wind.js at leaf emission sites.
vec2 canopyOffset(vec2 at,vec2 pivot,vec2 limit,float flex,float shelter,out float roll){
  float reach=smoothstep(0.,76.,length(at-pivot));
  float phase=.012*pivot.x+.021*pivot.y-canopyWave.x+.46*canopyWave.y;
  vec2 gust=crownGustAt(at);
  float twig=sin(.081*at.x+.047*at.y+phase*1.8+1.4*gust.y-air.x*4.7);
  float force=reach*flex*(1.-.76*shelter);
  vec2 lean=mix(canopyBend.xy,canopyBend.zw,reach);
  roll=force*canopyWave.z*(.032*twig+.025*gust.y);
  vec2 bow=vec2(lean.x*(.83+.78*gust.x)+lean.y*.38*gust.y+canopyWave.z*.13*twig,
                -lean.y*(.8+.46*gust.x)+canopyWave.z*(.29*twig+.83*gust.y));
  return limit*clamp(force*bow,-1.,1.);
}

// The middle band is a full-resolution authorization mask. No implicit
// sky: an unsupported contour stays put. Sample a rear slope only when
// its tagged depth is strictly beyond the departing foreground.
vec2 crownSource(vec2 p,vec2 size,vec4 space,out vec4 rear,out float reveal,out float roll){
  rear=vec4(0.);reveal=0.;roll=0.;
  vec2 local=p*size-seasonRect.xy;
  if(canopyWave.z<=.0001 || any(lessThan(local,vec2(0.))) || any(greaterThanEqual(local,seasonRect.zw)))return p;
  ivec2 i=ivec2(local);
  vec4 gate=crownData(i,1);
  if(gate.r<.5)return p;
  ivec4 code=ivec4(crownData(i,0)*255.+.5);
  if(code.w==0)return p;
  vec2 pivot=seasonRect.xy+vec2(code.xy+256*ivec2(code.z>>4,code.z&15));
  vec2 limit=vec2(code.w>>4,code.w&15);
  vec4 behind=crownData(i,2);
  bool known=behind.w>space.r+.004;
  float flex=gate.a;
  if(flex<=0.)return p;
  float twist;
  vec2 offset=canopyOffset(vec2(i)+seasonRect.xy,pivot,limit,flex,space.b,twist);
  vec2 origin=local-offset;
  if(any(lessThan(origin,vec2(.5))) || any(greaterThan(origin,seasonRect.zw-.5)))return p;
  ivec2 j=ivec2(origin);
  if(any(notEqual(crownData(i,0),crownData(j,0))))return p;
  vec4 source=crownData(j,1);
  if(source.r<.5 || source.b!=gate.b)return p;
  if(gate.b<.5 && !known && min(gate.g,source.g)<.99)return p;
  roll=twist;
  rear=behind;
  reveal=known?max(0.,gate.g-source.g)*min(1.,length(offset)):0.;
  // A registered moving footprint is guarded during baking. At a
  // disocclusion use the assigned rear material instead of a stray colour.
  return p-offset/size;
}

// Resolve the four opacity taps at an already projected branch.
float crownOpeningAt(vec2 p,vec2 size,vec4 gate,vec2 q){
  if(all(equal(p,q)))return 1.-gate.g;
  vec2 grid=q*size-seasonRect.xy-.5;
  ivec2 a=ivec2(floor(grid));
  vec2 f=fract(grid);
  float cover=0.;
  for(int k=0;k<4;k++){
    ivec2 d=ivec2(k&1,k>>1);
    ivec2 j=clamp(a+d,ivec2(0),ivec2(seasonRect.zw)-1);
    vec4 tap=crownData(j,1);
    vec2 w=mix(1.-f,f,vec2(d));
    // Unknown taps at the edge do not invent empty sky.
    cover+=w.x*w.y*(tap.b>.5?tap.g:gate.g);
  }
  return 1.-cover;
}

// Stars, diffuse sky and land evaluate one aperture at the original
// projected pixel. Only the canopy moves, never the sky coordinate.
float crownOpening(vec2 p,vec2 size,sampler2D depthMap,float original){
  vec2 at=p*size-seasonRect.xy;
  if(any(lessThan(at,vec2(0.))) || any(greaterThanEqual(at,seasonRect.zw)))return original;
  ivec2 i=ivec2(at);
  vec4 gate=crownData(i,1);
  if(gate.b<.5)return original;
  vec4 rear;
  float reveal,roll;
  vec2 q=crownSource(p,size,textureLod(depthMap,p,0.),rear,reveal,roll);
  return crownOpeningAt(p,size,gate,q);
}
#endif
