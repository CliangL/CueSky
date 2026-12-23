// Source-space environment for reflections. Alpha transports a moving cloud
// shadow independently of the full-resolution material pass.
void main(){
  vec2 p=uv;
  vec2 pixel=fwidth(p);
  vec4 zone=texture(zones,p);
  vec4 detail=texture(details,p);
#ifdef PHOTO_LIGHTING
  // Absolute, disjoint pixel areas. Window coverage already excludes the
  // frame. Leave the water portion empty for the full-size resolve.
  float outside=photoOutside(p,detail.b);
  float skyArea=min(outside,photoAperture(p,zone.r)*features.y);
  float surfaceArea=outside-skyArea;
  float landArea=max(0.,surfaceArea-zone.g*features.z);
  float cloud=surfaceArea>.001 ? cloudShadow(p,lightDir.xyz,depthData) : 0.;
  vec3 result=vec3(0.);
  if(landArea>.001)result+=landArea*materialAt(p,zone,detail,cloud,pixel);
#ifdef SCENE_LIGHTING
  if(outside<.999){
    vec3 original=preserve(p,pixel);
    vec3 interior=ambientOnly(original);
    interior=roomLighting(original,interior,p,outside,detail.b);
    result+=(1.-outside)*interior;
  }
#else
  if(outside<.999)result+=(1.-outside)*ambientOnly(preserve(p,pixel));
#endif
  frag=vec4(result,cloud);
#else
  float cloud=zone.r>.999 ? 0. : cloudShadow(p,lightDir.xyz,depthData);
  // Use unneeded water RGB for off-frame sky rays. Evaluate the sky only
  // once, including fractional coverage along the trees and mountains.
  bool extra=skyLens.z>.5 && features.x>.5 && habitat.y>.5 && habitat.z<.5 &&
      zone.g>.999 && p.y>camera.y+.004 && p.y<1.-camera.y+.12;
  float weight=extra ? 1. : zone.r;
  vec3 result=vec3(0.);
  if(weight>.001)
    result=skydome(extra ? vec2(p.x,camera.y+.048-p.y) : p);
  if(weight<=.999){
    if(zone.g>.999 || detail.b>.999)result=preserve(p,pixel);
    else{
      result=mix(materialAt(p,zone,detail,cloud,pixel),result,weight);
      if(detail.b>.001)result=mix(result,preserve(p,pixel),detail.b);
    }
  }
  frag=vec4(result,cloud);
#endif
}
