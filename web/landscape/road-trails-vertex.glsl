#version 300 es
precision highp float;
layout(location=0) in vec4 pose;
layout(location=1) in vec4 beam;
layout(location=2) in vec4 tint;
uniform vec4 size;
flat out vec4 color;
flat out vec2 shape;
out vec2 delta;
void main(){
  int i=gl_VertexID;
  vec2 corner=vec2(i==1||i==4||i==5,i==2||i==3||i==5);
  delta=mix(vec2(-beam.x-4.,-5.),vec2(5.),corner);
  vec2 at=pose.xy+delta.x*pose.zw+delta.y*vec2(-pose.w,pose.z);
  gl_Position=vec4(at*2./size.xy-1.,0.,1.);
  color=vec4(tint.rgb,beam.z);
  shape=beam.xy;
}
