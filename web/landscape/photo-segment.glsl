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
  return z*mix(.36,1.,smoothstep(.28,.82,z));
}

// Rain occupies the whole near field. Its column grows linearly through
// normalized depth, unlike the superlinear far haze in a clear photograph.
// Facade detail and glazing must see exactly the same attenuation as land.
float weatherT(float z,vec4 optics){
  float rainPath=optics.z>1.5?wetRange(z):clamp(z,0.,1.);
  return exp(-optics.x*photoPath(z)-optics.w*rainPath);
}
// V2 photographs and photographed emitters share the clear reference.
// Remove it once before the additional camera-to-source fog segment.
float referenceT(float z){
  return exp(log(1.-.14)*photoPath(z)/photoPath(1.));
}
// One advected medium in original top-down photo coordinates. This is also
// available to the sprite shaders, which have no sky or noise samplers.
// xy = integrated wind, z = horizon, w = original width / height.
uniform vec4 uFogFrame;
float fogCell(vec2 p){
  vec2 i=floor(p),s=fract(p);
  s*=s*(3.-2.*s);
  vec4 a=fract((i.x+vec4(0.,1.,0.,1.))*.1031);
  vec4 b=fract((i.y+vec4(0.,0.,1.,1.))*.1137);
  vec4 h=fract((a+b)*(a*b+19.19)*(a+b+3.1));
  return mix(mix(h.x,h.y,s.x),mix(h.z,h.w,s.x),s.y);
}
// Exponential height integral, following Google Filament:
// https://github.com/google/filament/blob/main/shaders/src/surface_fog.fs
// V2 range is ordinal, so integrate in optical path units. The horizontal
// limit is analytic and a descending ray stops thickening at the ground.
float fogPath(float reach,float slope){
  float x=reach*slope;
  if(abs(x)<.01)return reach*(1.-x*(.5-x/6.));
  return (1.-exp(-x))/slope;
}
float fogTransmission(float z,vec2 p,float density){
  if(density<=0.)return 1.;
  float reach=photoPath(z);
  float slope=max(-.16,3.8*(uFogFrame.z-p.y));
  vec2 ray=vec2(p.x*uFogFrame.w,p.y-uFogFrame.z);
  // Two contiguous cells of the same ray, with a shared foreground.
  // Combine Godot's per-cell transmittances as one exponential of the sum:
  // https://github.com/godotengine/godot/blob/master/servers/rendering/renderer_rd/shaders/environment/volumetric_fog_process.glsl
  // Keep the transition fixed in world path units, never at a depth label.
  float nearPath=fogPath(min(reach,.72),slope);
  float farPath=max(0.,fogPath(reach,slope)-nearPath);
  vec2 wind=uFogFrame.xy;
  float local=fogCell((ray-.80*wind)*vec2(2.6,6.8)+vec2(.35,4.17));
  float bank=fogCell((ray-.35*wind)*vec2(4.3,12.5)+vec2(7.81,2.56));
  float column=nearPath*(.27+.80*local)+farPath*(.25+1.18*bank);
  return exp(-density*column);
}
float sourceT(float z,vec4 optics,vec2 p){
  return min(1.,weatherT(z,optics)/referenceT(z))*fogTransmission(z,p,optics.y);
}
float surfaceT(float z,vec4 optics,vec2 p){
  return weatherT(z,optics)*fogTransmission(z,p,optics.y);
}
