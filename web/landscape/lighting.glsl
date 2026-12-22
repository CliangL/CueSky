// Compiled only for a separately opted-in physical renderer.
#define SCENE_LIGHTING
uniform vec4 sceneLight;
vec3 sceneExposure(vec3 color){
  if(sceneLight.x<=0.)return nightExposure(color);
  // Bounded shoulder, fixed black and white. Expose the resolve only.
  vec3 c=clamp(color,0.,1.);
  return c*sceneLight.w/(1.+(sceneLight.w-1.)*c);
}
uniform vec4 skyFill, skyBounce;
uniform vec4 sunTint;
uniform vec4 localEmitter; // centre in upright source UV, radius / height, energy
vec3 roomLighting(vec3 original,vec3 ambient,vec2 p,float windowArea,float fixedArea){
  float room=max(0.,1.-windowArea-fixedArea);
  if(habitat.z<.5 || localEmitter.w<=0. || room<=0.)return ambient;
  vec2 delta=(p-localEmitter.xy)*vec2(camera.x,1.)/localEmitter.z;
  float r2=dot(delta,delta);
  if(r2>=1.)return ambient;
  float power=localEmitter.w*sq(1.-r2)/(1.+3.*r2);
  vec3 linear=pow(ambient,vec3(2.2))+power*vec3(1.,.58,.25)*pow(original,vec3(2.2));
  vec3 lit=pow(min(linear,vec3(1.)),vec3(1./2.2));
  return mix(ambient,lit,room/max(.001,1.-windowArea));
}
vec3 sceneBeamColour(vec3 prior){
  return mix(prior,sunTint.rgb,sceneLight.x);
}
// Only local scattering receives this fill. Reflections are metered
// by the source scene, and ice coverage is independent of irradiance.
vec3 waterFill(vec3 prior,float opening){
  return mix(prior,.73*skyFill.rgb*opening,sceneLight.x);
}
// Isotropic sky/ground view factors on the current slope. Occlusion
// and sky openings are local to the material and applied afterwards.
vec3 sceneDiffuse(float up){
  return mix(skyBounce.rgb,skyFill.rgb,.5+.5*sat(up));
}
