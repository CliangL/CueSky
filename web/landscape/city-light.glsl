precision highp float;
uniform highp sampler2D zones;
uniform vec4 sourceSize;
flat in vec4 footprint;
flat in vec4 lightEnergy;
flat in vec2 pixelCenter;
out vec4 frag;
void main(){
  vec2 p=gl_FragCoord.xy-pixelCenter;
  // The diffuse fixture is occluded by the scene. Lens scatter belongs
  // after the water resolve, in viewport space, just like stellar PSF.
  if(lightEnergy.w<0.){
    float d=dot(p,p)/(footprint.w*footprint.w);
    float spread=.33*exp(-8.*d)+.12*exp(-1.25*d)+.028*exp(-.48*d);
    frag=vec4(lightEnergy.rgb*vec3(1.,.83,.47)*spread,0.);
    return;
  }
  vec2 q=vec2(p.x,p.y-p.x*footprint.z);
  vec2 delta=abs(q)-footprint.xy;
  vec2 coverage=clamp(.5-delta,0.,1.)*min(vec2(1.),2.*footprint.xy);
  float windowCore=coverage.x*coverage.y;
  float bulb=exp(-1.45*dot(p/footprint.xy,p/footprint.xy));
  float blur=exp(-.78*dot(p,p)/(footprint.w*footprint.w));
  float power=mix(1.56*bulb+.19*blur,.86*windowCore+.061*blur,lightEnergy.w);
  // A finite window emits through a recessed pane and frame. Narrow
  // mullions retain their original dark edge as the room brightens.
  if(lightEnergy.w>0.)power*=1.-.17*smoothstep(-.75,.2,max(delta.x,delta.y));
  // Direct sources only on solid surfaces. Even the halo cannot paint water.
  float water=textureLod(zones,gl_FragCoord.xy/sourceSize.zw,0.).g;
  frag=vec4(lightEnergy.rgb*power*(1.-smoothstep(.0,.15,water)),0.);
}
