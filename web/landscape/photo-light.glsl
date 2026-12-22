// Diffuse incident light in linear space. A protected photograph sees
// this sky meter, never the directional beam or its moving shadow map.
#define PHOTO_LIGHTING
uniform sampler2D depthData;
// Depth is a calibrated relative distance, not a measurement in metres.
// Convert it to a continuous optical path before applying extinction.
float photoFog(float distance0,float height,float mistAmount,float vapor){
  float z=sat(distance0),z2=z*z;
  float path=.52*z+2.05*z2+1.8*z2*z2;
  float density=mistAmount*mix(.26,1.,mistAmount);
  float local=(1.+.32*(vapor-.5))*(1.-.15*smoothstep(.0,.55,height));
  return exp(-density*path*local);
}
// The bank and sky have already travelled through the air. Only the
// contribution local to the surface sees the new camera-to-water path.
vec3 photoWaterFog(vec3 colour,vec3 incoming,vec3 veil,float transmission,float reflected){
  return mix(mix(veil,incoming,reflected),colour,transmission);
}

// Registration uses absolute area, including fractional coverage at
// branches and frames. Sky, stars and the final water resolve agree.
float photoOutside(vec2 p,float fixedArea){
  float outside=1.-fixedArea;
  if(habitat.z>.5)outside=min(outside,textureLod(depthData,p,0.).a);
  return outside;
}
float photoAperture(vec2 p,float original){
#ifdef CANOPY_MOTION
  if(textureLod(zones,p,0.).g>0.)return original;
  return crownOpening(p,vec2(textureSize(depthData,0)),depthData,original);
#else
  return original;
#endif
}
float photoSkyArea(vec2 p){
  float outside=photoOutside(p,textureLod(details,p,0.).b);
  return min(outside,photoAperture(p,textureLod(zones,p,0.).r)*features.y);
}
vec3 photoAmbient(){
  vec3 tint=mix(vec3(.265,.53,1.18),vec3(.54,.65,.78),lightCurve.y);
  return tint*pow(lightCurve.x,2.2)*(1.-.25*cover.x);
}
vec3 ambientOnly(vec3 base){
  vec3 linear=pow(max(base,vec3(0.)),vec3(2.2))*photoAmbient();
  return pow(clamp(linear,0.,1.),vec3(1./2.2));
}
