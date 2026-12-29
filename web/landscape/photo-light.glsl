// Diffuse incident light in linear space. A protected photograph sees
// this sky meter, never the directional beam or its moving shadow map.
#define PHOTO_LIGHTING
uniform sampler2D depthData;
#ifdef PHOTO_AERIAL_SEGMENT
uniform vec4 airOptics;
#endif
float photoFog(float distance0,float height,float mistAmount,float vapor){
#ifdef PHOTO_AERIAL_SEGMENT
  if(airOptics.z>1.5)distance0=wetRange(distance0);
#endif
  float path=photoPath(distance0);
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
#ifdef PHOTO_AERIAL_SEGMENT
// Horizontal closing of an isolated sky texel along a terrain edge.
// Require opaque, dry neighbours, with a pair of full terrain samples
// on the same side, beyond any ambiguous boundary texel. Do not join
// two walls, cross an opening in foliage or move a fractional ridgeline.
vec2 ridgeDonor(vec2 p,float original){
  if(original<=0.)return p;
  vec2 dx=vec2(1./float(textureSize(zones,0).x),0.);
  vec4 left=textureLod(zones,p-dx,0.);
  if(left.r+left.g+left.b>0.)return p;
  vec4 right=textureLod(zones,p+dx,0.);
  if(right.r+right.g+right.b>0.)return p;
  if(textureLod(zones,p,0.).gba!=vec3(0.) ||
     textureLod(depthData,p,0.).a<.999 || textureLod(depthData,p-dx,0.).a<.999 ||
     textureLod(depthData,p+dx,0.).a<.999)return p;
  for(int i=-1;i<=1;i+=2){
    vec2 side=float(i)*dx;
    vec2 donor=p+2.*side;
    if(donor.x<=0. || donor.x>=1.)continue;
    if(textureLod(zones,donor,0.).a<.999 || textureLod(depthData,donor,0.).a<.999)continue;
    if((i<0?left.a:right.a)>.999 || textureLod(zones,donor+side,0.).a>.999)return donor;
  }
  // The corner of a silhouette may instead leave a single enclosed
  // pinhole. Only close it when the ridge is continuous vertically.
  vec2 dy=vec2(0.,1./float(textureSize(zones,0).y));
  if(textureLod(zones,p-dy,0.).a>.999 && textureLod(zones,p+dy,0.).a>.999 &&
     textureLod(depthData,p+dy,0.).a>.999)return p+dy;
  return p;
}
#endif
float photoAperture(vec2 p,float original){
#ifdef PHOTO_AERIAL_SEGMENT
  if(ridgeDonor(p,original).x!=p.x)return 0.;
#endif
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
