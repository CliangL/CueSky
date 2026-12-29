precision highp float;
uniform highp sampler2D pavement;
uniform vec4 bounds;
flat in vec4 color;
flat in vec2 shape;
in vec2 delta;
out vec4 frag;
void main(){
  vec2 uv=(gl_FragCoord.xy-bounds.xy)/bounds.zw;
  if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))discard;
  float road=textureLod(pavement,uv,0.).r;
  float x=delta.x, y=delta.y/clamp(.66*shape.y+.08,.64,1.36);
  // A symmetric, subpixel-filtered light remains at zero exposure length.
  // Only the part behind a moving lamp receives the extra taper.
  float radius=clamp(shape.y,.75,1.82);
  float u=x/(.42+.81*radius);
  float nose=exp(-.73*u*u-.96*y*y);
  float v=x/max(.1,shape.x);
  float tail=smoothstep(0.,1.7,shape.x)*(1.-smoothstep(-1.,0.,x))
            *exp(-.93*y*y-1.9*v*v)*(1.-smoothstep(.7,1.,abs(v)));
  float spill=exp(-.28*(x*x+1.7*delta.y*delta.y)/radius);
  float amount=road*color.a*(1.34*nose+.88*tail*(1.-nose)+.16*spill);
  frag=vec4(color.rgb*min(amount,1.)*sqrt(lampTransmission()),0.);
}
