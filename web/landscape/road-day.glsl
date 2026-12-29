precision highp float;
flat in vec4 color;
flat in vec2 shape;
in vec2 delta;
out vec4 frag;
void main(){
  // A distant roof occupies only a few samples. A soft edge is important
  // when a vehicle crosses less than one pixel per frame.
  float x=2.*delta.x/shape.x+1.;
  float y=delta.y*color.b/shape.y;
  float edge=max(abs(x),abs(y)*.92)+.14*abs(x*y);
  float silhouette=1.-smoothstep(.65,1.26,edge);
  float roof=exp(-3.*x*x-3.*pow(abs(y+.38),2.));
  float paint=mix(.16,.69,smoothstep(.23,.86,color.r));
  vec3 tone=mix(vec3(.095,.115,.14),vec3(.88,.93,1.)*paint,
                .82-.37*smoothstep(-.24,.8,y));
  tone+=vec3(.22,.24,.26)*roof*color.g;
  float alpha=silhouette*color.a;
  frag=vec4(tone*alpha,alpha);
}
