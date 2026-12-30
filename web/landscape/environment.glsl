// Source-space environment for reflections. Alpha transports a moving cloud
// shadow independently of the full-resolution material pass.
#ifdef PHOTO_AERIAL_SEGMENT
// At a fractional silhouette the sky already owns its exact coverage.
// Reconstruct only the land sample of an isolated unclassified ribbon.
// A foreground tower, wire, pane, canopy or other unmatched colour must
// survive. Require an exposed pair on the same ray column and compare the
// *original* radiance, not a relit sky with a daylight mountain.
vec2 groundSample(vec2 p,vec4 z,vec2 pixel){
  if(z.g+z.b>0.)return p;
  vec2 donor=ridgeDonor(p,z.r);
  if(donor.x!=p.x || z.r>=1.)return donor;
  vec2 dy=vec2(0.,pixel.y);
  vec2 up=p-2.*dy,down=p+2.*dy;
  if(up.y<0. || down.y>=1.)return p;
  vec4 above=textureLod(zones,up,0.);
  vec4 below=textureLod(zones,down,0.);
  // A narrow unclassified seam can also run between two ridges. The
  // steep depth jump then makes it behave like a sunlit vertical wall.
  // Only repair a cold, bright outlier bracketed by more distant land.
  bool between=z.r+z.a==0. && (above.a>.999 || below.a>.999) && above.r==0.;
  if(!between && (above.r<.999 || below.a<.999))return p;
  vec4 front=textureLod(depthData,p,0.);
  if(front.a<.999 || front.r<.53)return p;
#ifdef INCIDENT_MATERIAL
  if(textureLod(scene,p,0.).a>0.)return p;
#endif
  if(between){
    vec3 raw=textureLod(photo,photoUV(p),0.).rgb;
    if(raw.b-raw.r<.08 || raw.g<.45 || textureLod(details,p,0.).b>0.)return p;
    // One side of the gap may be up to four source samples wide.
    // Stop at a foreground object, opening, canopy or water pixel.
    for(int k=3;k<=4;k++){
      if(above.a<.999){
        if(above!=vec4(0.))return p;
        up=p-float(k)*dy;
        if(up.y<0.)return p;
        above=textureLod(zones,up,0.);
      }
      if(below.a<.999){
        if(below!=vec4(0.))return p;
        down=p+float(k)*dy;
        if(down.y>=1.)return p;
        below=textureLod(zones,down,0.);
      }
    }
    if(above.a<.999 || below.a<.999)return p;
    float gap=min(textureLod(depthData,up,0.).r,textureLod(depthData,down,0.).r)-front.r;
    if(gap<4./255.)return p;
    vec3 high=textureLod(photo,photoUV(up),0.).rgb;
    vec3 low=textureLod(photo,photoUV(down),0.).rgb;
    if(lum(raw)<min(lum(high),lum(low))+.035)return p;
    return length(raw-high)<length(raw-low)?up:down;
  }
  vec3 ground=textureLod(photo,photoUV(down),0.).rgb;
  vec3 sky=textureLod(photo,photoUV(up),0.).rgb;
  vec3 delta=textureLod(photo,photoUV(p),0.).rgb-ground;
  // Local colour line for the two endmembers (closed-form matting,
  // Levin et al.). Only trust a match with a small orthogonal residual.
  // Allow ringing along that line, but reject unrelated thin objects.
  vec3 axis=sky-ground;
  float spread=length(ground-textureLod(photo,photoUV(down+dy),0.).rgb);
  float variance=max(dot(axis,axis),sq(2./255.));
  float t=dot(delta,axis)/variance;
  float noise=2./255.+min(spread,.25*sqrt(variance));
  if(length(delta-t*axis)>noise+.25*length(delta))return p;
  if(z.a>=.999 && abs(dot(delta,axis))<=noise*sqrt(variance))return p;
  return down;
}
#endif
void main(){
  vec2 p=uv;
  vec2 pixel=fwidth(p);
  vec4 zone=texture(zones,p);
  vec4 detail=texture(details,p);
#ifdef PHOTO_LIGHTING
  // Absolute, disjoint pixel areas. Window coverage already excludes the
  // frame. Leave the water portion empty for the full-size resolve.
  // The additive sky pass measures the aperture at level zero. A
  // different mip on the land side leaves a fringe on scaled views.
  float outside=photoOutside(p,textureLod(details,p,0.).b);
  float skyArea=photoSkyArea(p);
  float surfaceArea=outside-skyArea;
  float wetArea=textureLod(zones,p,photoGrid.z).g;
  float landArea=max(0.,surfaceArea-wetArea*features.z);
#ifdef AIR_RECEIVER
  float cloud=airRay().a;
#elif defined(AIR_RAYS)
  float cloud=surfaceArea>.001 || reducedAir>.5 ? cloudShadow(p,lightDir.xyz,depthData) : 0.;
#else
  float cloud=surfaceArea>.001 ? cloudShadow(p,lightDir.xyz,depthData) : 0.;
#endif
#ifdef AIR_RAYS
  vec3 linearSky=vec3(0.);
  if(landArea>.001 || reducedAir>.5){
    vec2 at=reducedAir>.5 ? p : groundSample(p,zone,pixel);
    vec3 sky=skyGradient(at,max(0.,rayElevation(at)),length(weatherUV(at-sun.xy)),length(weatherUV(at-moon.xy)));
    linearSky=pow(max(sky,vec3(0.)),vec3(2.2));
  }
  frag=vec4(linearSky,cloud);
#else
  vec3 result=vec3(0.);
  if(landArea>.001){
#ifdef PHOTO_AERIAL_SEGMENT
    vec2 at=groundSample(p,zone,pixel);
    if(any(notEqual(at,p))){
      zone=textureLod(zones,at,0.);
      detail=textureLod(details,at,0.);
    }
    result+=landArea*materialAt(at,zone,detail,cloud,pixel);
#else
    result+=landArea*materialAt(p,zone,detail,cloud,pixel);
#endif
  }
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
#endif
#else
  float cloud=zone.r>.999 ? 0. : cloudShadow(p,lightDir.xyz,depthData);
  // Use unneeded water RGB for off-frame sky rays. Evaluate the sky only
  // once, including fractional coverage along the trees and mountains.
  bool extra=skyLens.z>.5 && features.x>.5 && habitat.y>.5 && habitat.z<.5 &&
      zone.g>.999 && p.y>camera.y+.004 && p.y<1.-camera.y+.12;
  float weight=extra ? 1. : zone.r;
  vec3 result=vec3(0.);
#ifndef SEPARATE_SKY
  if(weight>.001)
    result=skydome(extra ? vec2(p.x,camera.y+.048-p.y) : p);
#endif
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
