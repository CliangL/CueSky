#version 300 es
precision highp float;
layout(location=0) in vec4 rect;
layout(location=1) in vec4 tile;
layout(location=2) in vec4 identity;
uniform vec4 view,dutyA,dutyB,fluxA,fluxB,visibility;
out vec2 texel;
flat out vec2 emission;
flat out vec4 tileBounds;
flat out vec2 beacon;
void main(){
  int k=int(tile.z)-1;
  float rank=tile.w;
  float duty=k<4?dutyA[k]:dutyB[k-4];
  float flux=k<4?fluxA[k]:fluxB[k-4];
  float on=rank<duty ? flux : 0.;
  if(identity.z>0.) on*=visibility.y;
  if(identity.y==view.z||on<=0.){ gl_Position=vec4(0.,0.,2.,1.);return; }
  int id=gl_VertexID;
  vec2 corner=vec2(id==1||id==4||id==5,id==2||id==3||id==5);
  // Scatter only around the observed core. No extra draw or emitters.
  bool scatter=identity.z>0. && visibility.z>0.;
  float margin=scatter?7.:0.;
  vec2 offset=corner*(rect.zw+2.*margin)-margin;
  tileBounds=vec4(tile.xy,tile.xy+rect.zw);
  beacon=scatter?tile.xy+identity.zw:vec2(-1.);
  texel=tile.xy+offset;
  emission=vec2(on*(1.-.53*visibility.x),tile.z);
  gl_Position=vec4(2.*(rect.xy+offset)/view.xy-1.,0.,1.);
}
