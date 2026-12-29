precision highp float;
uniform highp sampler2D apertures;
uniform vec4 view;
in vec2 texel;
flat in vec2 emission;
flat in vec4 tileBounds;
flat in vec2 beacon;
out vec4 frag;
void main(){
  bool scatter=beacon.x>=0.;
  // Expanded quads can cross neighbouring atlas allocations. Never
  // sample those texels, including at the physical edges of the atlas.
  vec4 a=vec4(0.);
  if(!scatter || (all(greaterThanEqual(texel,tileBounds.xy)) &&
                  all(lessThan(texel,tileBounds.zw))))
    a=texelFetch(apertures,ivec2(texel),0);
  if((a.a==0. && !scatter) || (view.w>0. && a.a<1.))discard;
  float coverage=a.a==1.?1.:a.a*.72;
  float gain=coverage*emission.x;
  // The environment buffer uses a square transfer (see riverScene).
  // A photographed source is already exposed. Invert the adapted
  // shoulder before writing to the shared pre-exposure colour buffer.
  vec3 linearIn=a.rgb/(1.+catalogGain*(1.-a.rgb));
  vec3 rgb=sqrt(linearIn*linearIn*gain);
  if(scatter && a.a<1.){
    // Same three-lobe fixture PSF as the legacy lens pass, in source
    // pixels. Fall off to zero before the edge of the expanded quad.
    vec2 p=texel-beacon;
    float r2=dot(p,p);
    if(a.a==0. && r2>=49.)discard;
    float d=r2/9.;
    float spread=.33*exp(-8.*d)+.12*exp(-1.25*d)+.028*exp(-.48*d);
    float power=sqrt(emission.x)*spread*(1.-smoothstep(25.,49.,r2));
    rgb+=vec3(1.,.16,.09)*power*(1.-rgb);
  }
  // The destination already holds the scattered light. Attenuate
  // coverage as well as premultiplied colour to keep it behind the lamp.
  frag=vec4(rgb,sqrt(gain))*sqrt(lampTransmission());
}
