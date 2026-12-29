// Optional registered-photo visibility. R still carries N.L, G the visible
// beam, B sky access including contact occlusion and A normal elevation.
// No second lighting buffer, or weather-dependent geometry in this cache.
//
// Approximate the ray/depth interval test in screen space (Bend Studio,
// Screen Space Shadows). The photo records relative order and relief, not
// metric bounds. Only accept a depth discontinuity along the light ray,
// reject the receiver's own plane and fade at unresolved intersections.
float beamContact(vec2 p,vec3 L,vec4 field,float depth){
  float az=skyYaw(p.x);
  float side=L.x*cos(az)+L.y*sin(az);
  float away=L.x*sin(az)-L.y*cos(az);
  float pitch=rayElevation(p);
  vec2 projected=vec2(side,-(L.z*cos(pitch)-away*sin(pitch)));
  float speed=length(projected);
  if(speed<.002)return 1.;
  vec2 dim=vec2(textureSize(depthData,0));
  vec2 dir=projected/speed/dim;
  float focal=dim.x/skyFov();
  // First order perspective derivative. Work in the same camera-relative
  // ordering as the authored distance map. Broaden for depth uncertainty.
  float rangePerPixel=max(.08,depth)/(speed*focal);
  float reach=2., shadow=0.;
  for(int i=0;i<30;i++){
    vec2 q=p+reach*dir;
    if(any(lessThan(q,vec2(0.)))||any(greaterThanEqual(q,vec2(1.))))break;
    float span=reach*rangePerPixel;
    float along=span*away;
    float layer=textureLod(depthData,q,0.).r;
    float diff=layer-depth;
    float bias=1.5/255.;
    float tolerance=.025+.25*abs(along);
    float test=1.-smoothstep(.15*tolerance,tolerance,abs(diff-along));
    test*=smoothstep(bias,bias*3.,diff*sign(away));
    if(test>.002){
      vec4 mask=textureLod(zones,q,0.);
      float open=photoOutside(q,textureLod(details,q,0.).b);
      float solid=max(0.,open-mask.r-mask.g)*(1.-.7*mask.b);
      float other=textureLod(surfaceData,q,0.).b;
      float width=.018+.004675*span;
      float clearance=other-field.b-span*L.z;
      // Never let the penumbra reach below an unobstructed ray.
      float block=smoothstep(0.,1.5*width,clearance);
      shadow=max(shadow,solid*block*test);
    }
    if(shadow>.995 || span>1.)break;
    reach=reach*1.145+1.;
  }
  return 1.-shadow;
}

// Horizon-based AO (Bavoil et al.). Integrate the sine of the largest
// foreground elevation on each side of the surface. Exclude open sky,
// protected foreground, and equal-depth neighbours. A short falloff
// avoids projecting a distant skyline over the entire receiver.
float wallHorizon(vec2 p,float depth,float height,float s){
  vec2 dim=vec2(textureSize(depthData,0));
  float sine=0.,r=2.;
  for(int j=0;j<10;j++){
    vec2 q=p+vec2(s,-.375)*r/dim;
    if(q.x<0. || q.x>=1. || q.y<0.)break;
    float lod=max(0.,log2(r)-3.);
    vec4 z=textureLod(depthData,q,lod);
    float dz=max(0.,depth-z.r-2./255.);
    float dr=r*skyFov()/dim.x;
    float angle=dz*inversesqrt(max(.0000001,dz*dz+dr*dr));
    float falloff=1.-smoothstep(.07,.34,dz);
    vec4 mask=textureLod(zones,q,lod);
    float coverage=dot(mask,vec4(1.))+textureLod(details,q,lod).b;
    // A low bank below a receiver cannot close its sky horizon.
    float above=textureLod(surfaceData,q,lod).b;
    float clearance=smoothstep(-.09,.04,above-height);
    float occlusion=angle*falloff*sat(1.-coverage)*clearance;
    sine=max(sine,occlusion*(1.-smoothstep(.008,.08,dr)));
    r=r*1.56+1.;
  }
  return sine;
}
vec4 structureVisibility(vec2 p,vec4 field,vec3 n,vec3 L,vec4 original){
#ifndef PHOTO_AERIAL_SEGMENT
  if(lightDir.w>0. || L.z<=0.)return original;
#endif
  vec4 mask=textureLod(zones,p,0.);
  float exterior=photoOutside(p,textureLod(details,p,0.).b);
  float support=sat(exterior-dot(mask,vec4(1.)));
  if(support<.001)return original;
  float depth=textureLod(depthData,p,0.).r;
  float left=wallHorizon(p,depth,field.b,-1.),right=wallHorizon(p,depth,field.b,1.);
#ifdef PHOTO_AERIAL_SEGMENT
  // Sky access is geometric even during the handoff to the moon. Weight
  // the two horizons by the projected hemisphere of the receiving face.
  float contact=mix(left,right,.5+.5*n.x);
  original.b*=1.-.67*contact*support;
  if(lightDir.w>0. || L.z<=0.)return original;
#endif
  float sunlit=beamContact(p,L,field,depth);
  // Near-vertical receivers are not a ground heightfield. Upward
  // receivers keep the original terrain shadow as a second constraint.
  float upright=1.-smoothstep(.3,.7,n.z);
  float visible=min(sunlit,mix(original.g,1.,.42*upright));
#ifdef PHOTO_AERIAL_SEGMENT
  original.g=mix(original.g,visible,support*smoothstep(.0,.015,L.z));
  return original;
#else
  float contact=.5*(left+right);
  vec4 result=vec4(original.r,visible,field.a*(1.-.67*contact),n.z);
  return mix(original,result,support*smoothstep(.0,.015,L.z));
#endif
}
