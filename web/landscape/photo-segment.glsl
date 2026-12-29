// Optical distance in the existing V2 depth convention. Shared between
// the environment, the reflected rays and the linear-light surface pass.
float photoPath(float distance0){
  float z=clamp(distance0,0.,1.),z2=z*z;
  return .52*z+2.05*z2+1.8*z2*z2;
}
float segmentT(float z,float density){
  return exp(-density*photoPath(z));
}

// A window's ordinal map spans the room, nearby structures and the
// horizon. Preserve the near cluster instead of treating differences
// between its labels as equally long segments of open air. The continuous,
// monotone remap fixes both endpoints and never changes the dry column.
float wetRange(float z){
  z=clamp(z,0.,1.);
  return z*mix(.62,1.,smoothstep(.45,1.,z));
}

// Rain occupies the whole near field. Its column grows linearly through
// normalized depth, unlike the superlinear far haze in a clear photograph.
// Facade detail and glazing must see exactly the same attenuation as land.
float weatherT(float z,vec4 optics){
  float rainPath=optics.z>1.5?wetRange(z):clamp(z,0.,1.);
  return exp(-optics.x*photoPath(z)-optics.w*rainPath);
}
// V2 photographs and photographed emitters share the clear reference.
// Remove it once. The separately composited fog pass owns optics.y.
float referenceT(float z){
  return exp(log(1.-.14)*photoPath(z)/photoPath(1.));
}
float sourceT(float z,vec4 optics){
  return min(1.,weatherT(z,optics)/referenceT(z));
}
float surfaceT(float z,vec4 optics){
  if(optics.z>1.5){
    float d=wetRange(z);
    return exp(-optics.x*photoPath(z)-optics.y*photoPath(d)-optics.w*d);
  }
  optics.x+=optics.y;
  return weatherT(z,optics);
}
