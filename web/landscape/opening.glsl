// Authoritative grid is in upright master pixels. No bilinear shoreline,
// displacement of the plate or motion in a mixed or unregistered cell.
uniform highp usampler2D cells;
uniform sampler2D plate,grain;
uniform vec4 crop, view, air, shade;
bool interior(vec2 p){return texelFetch(cells,ivec2(p)/4,0).r==2u;}
#ifdef OPENING_CELLS
// RIVER_LIBRARY
float reflection(vec2 at,vec2 p){
  riverSize=view.xy;
  if(riverSettings.x<=0. || textureLod(riverData,p,0.).b<=0.)return 0.;
  float period=min(.3*riverSize.y,96.)/riverSettings.x;
  float phase=riverClock/period+.27+.17*riverNoise2(at*.006+riverSettings.w);
  vec3 facets=riverWaves(at,phase,period,0.)+riverWaves(at,phase+.5,period,1.);
  return dot(facets-.5,vec3(.15,.095,.08));
}
#else
uniform highp sampler2D waveSlopes;
uniform vec4 waveBand;
float field(vec2 p){return textureLod(grain,p,0.).r;}
float reflection(vec2 at,vec2 p){
  // Match the registered basin projection, deterministic bands, shoal
  // offset and phase in hydrology.glsl. Only the lighting is provisional.
  float range=clamp((p.y-view.z)/max(.04,1.-view.z),0.,1.);
  float d=range+.33;
  float across=14.2*view.x/view.y*pow(d,-.46);
  vec2 point=vec2((p.x-.5)*across,61.*log(d));
  point+=vec2(.79,.53)*vec2(field(point*.0031),field(point*.0024+.61));
  vec2 swell=(textureLod(waveSlopes,point*waveBand.x*.73,0.).rg-waveBand.w)*waveBand.z;
  vec2 fine=(textureLod(waveSlopes,(point-.043*swell)*waveBand.y*.92,0.).ba-waveBand.w)*waveBand.z;
  return (.026*swell.y+.018*fine.y+.008*fine.x)*smoothstep(.0,15.,air.w)*smoothstep(.01,view.w,range);
}
#endif
void main(){
  vec2 p=crop.xy+vec2(uv.x,1.-uv.y)*crop.zw;
  vec2 at=p*view.xy;
  vec3 colour=texture(plate,p).rgb*shade.rgb;
  if(interior(at))colour+=reflection(at,p)*(.28+colour)*shade.w;
  frag=vec4(colour,1.);
}
