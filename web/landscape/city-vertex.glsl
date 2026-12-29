#version 300 es
precision highp float;
layout(location=0) in vec4 bounds;
layout(location=1) in vec4 source;
layout(location=2) in vec4 schedule;
uniform vec4 lampState,sourceSize,displayCrop;
flat out vec4 footprint;
flat out vec4 lightEnergy;
flat out vec2 pixelCenter;
void main(){
  bool windowLight=source.x<1.5;
  bool lens=displayCrop.z>0.;
  float on=windowLight ? lampState.y*(1.-smoothstep(lampState.z-.035,lampState.z+.035,schedule.x)) :
      smoothstep(.01+.12*source.y,.85+.15*source.y,lampState.x);
  float flux=on*source.w*(1.-.43*lampState.w);
  if(flux<.002 || (lens && windowLight)){gl_Position=vec4(0.,0.,2.,1.);gl_PointSize=1.;return;}
  vec2 scale=sourceSize.zw/sourceSize.xy;
  vec2 at=bounds.xy;
  if(lens){
    scale/=displayCrop.zw;
    at=(at-displayCrop.xy)/displayCrop.zw;
    at.y=1.-at.y;
  }
  vec2 footprintPx=bounds.zw*scale;
  pixelCenter=at*sourceSize.zw;
  float size=max(footprintPx.x,footprintPx.y);
  float halo=windowLight ? .58*size+.6 : 1.32*size+1.5;
  if(lens)halo=(1.9*size+3.*scale.y);
  halo*=1.+.62*lampState.w;
  gl_PointSize=ceil(clamp(halo*6.+1.,3.,64.));
  gl_Position=vec4(at*2.-1.,0.,1.);
  footprint=vec4(footprintPx*.5,schedule.y,halo);
  vec3 tint=mix(vec3(1.,.43,.105),vec3(1.,.83,.50),smoothstep(.0,.72,source.z));
  tint=mix(tint,vec3(.72,.85,1.),smoothstep(.68,1.,source.z));
  lightEnergy=vec4(tint*flux,windowLight ? 1. : (lens ? -1. : 0.));
}
