// Full physical viewport. With volumetric clouds the full-size environment
// already carries shaded land and its exact cloud phase. Avoid evaluating
// that path again inside the ice/FFT shader (Metal pipeline size limit).
#ifdef DIRECT_PLATE
uniform vec4 plateTarget;
// Preserve the RGBA8 plate's quantisation before applying the same
// display-to-linear transfer as Three's sRGBTransferEOTF. The sRGB
// attachment encodes once, before mip generation and texture sampling.
vec3 plateLinear(vec3 display){
  vec3 c=roundEven(clamp(display,0.,1.)*255.)/255.;
  return mix(pow(c*.9478672986+vec3(.0521327014),vec3(2.4)),
    c*.0773993808,lessThanEqual(c,vec3(.04045)));
}
#endif
#ifdef PHOTO_LIGHTING
// RGB in the environment is premultiplied by the dry area. Its alpha
// already transports cloud shadow. Reconstruct the complementary water
// weight on the same grid without allocating a second full-size mask.
float waterArea(vec2 p){
  if(photoGrid.w==0.)return textureLod(zones,p,0.).g;
  // Skip uniform blocks only on a regular mip chain. Halving an
  // odd source dimension can drop samples along a narrow shoreline.
  float level=floor(photoGrid.z)+3.;
  if(mod(vec2(textureSize(zones,0)),exp2(level))==vec2(0.)){
    float broad=textureLod(zones,p,level).g;
    if(broad==0. || broad==1.)return broad;
  }
  vec2 size=vec2(textureSize(scene,0));
  vec2 at=clamp(p*size-.5,vec2(0.),size-1.);
  vec2 f=fract(at);
  // The backdrop expands to the registered grid, then that grid is
  // sampled at p. Two neighbouring samples span at most three texels
  // per axis on the smaller grid. Combine the inner weights once.
  vec2 stepSize=photoGrid.xy/size;
  vec2 from=(floor(at)+.5)*stepSize-.5;
  // Clamp in backdrop space before sampling the larger coverage map.
  vec2 a=clamp(from,vec2(0.),photoGrid.xy-1.)-floor(from);
  vec2 b=clamp(from+stepSize,vec2(0.),photoGrid.xy-1.)-floor(from);
  vec2 left=(1.-f)*(1.-a)+f*max(vec2(0.),1.-b);
  vec2 right=f*max(vec2(0.),b-1.);
  vec2 middle=1.-left-right;
  vec2 uv0=(floor(from)+.5)/photoGrid.xy;
  vec2 dx=vec2(1./photoGrid.x,0.);
  float area=0.;
  for(int i=0;i<3;i++){
    vec2 q=uv0+vec2(0.,float(i)/photoGrid.y);
    float row=left.x*textureLod(zones,q,photoGrid.z).g+
              middle.x*textureLod(zones,q+dx,photoGrid.z).g+
              right.x*textureLod(zones,q+2.*dx,photoGrid.z).g;
    area+=row*(i==0?left.y:(i==1?middle.y:right.y));
  }
  return area;
}
#endif
void main(){
  vec2 p=crop.xy+vec2(uv.x,1.-uv.y)*crop.zw;
  vec2 pixel=fwidth(p);
#ifdef OPEN_RAIN_LAKE
  vec4 z=texture(zones,p),environment=texture(scene,p);
#else
  vec4 z=texture(zones,p),d=texture(details,p),environment=texture(scene,p);
#endif
  vec2 controls=controlWeights(p);
  float safe=controls.x;
#ifdef OPEN_RAIN_LAKE
  float waterWeight=z.g*features.z;
  vec3 base=environment.rgb;
  if(waterWeight>.001)
    base=mix(base,lake(p,vec3(0.),safe,pixel,environment.a),waterWeight);
  base=sceneExposure(base);
  base*=1.-.24*controls.y*smoothstep(.26,.78,lum(base));
  frag=vec4(base,1.);
#elif defined(PHOTO_LIGHTING)
  float outside=photoOutside(p,d.b);
  float waterWeight=min(max(0.,outside-z.r*features.y),waterArea(p)*features.z);
  vec3 base=environment.rgb;
#if (defined(FIELD_WIND) || defined(CITY_WINDOWS)) && defined(SEASON_PHOTO)
  // The seasonal plate and the viewport are sampled on separate grids.
  // Recover local luminance on opaque dry ground only. Bound the residual
  // by both the local range and the edge contrast to avoid ringing.
  vec2 stepUV=1./vec2(textureSize(scene,0));
  float native=1.-smoothstep(1.,1.5,max(pixel.x/stepUV.x,pixel.y/stepUV.y));
  if(native>0. && outside>.999 && z.r+waterWeight<.001){
    vec2 dx=vec2(stepUV.x,0.),dy=vec2(0.,stepUV.y);
    vec4 nearY=vec4(lum(textureLod(scene,p-dx,0.).rgb),lum(textureLod(scene,p+dx,0.).rgb),
                    lum(textureLod(scene,p-dy,0.).rgb),lum(textureLod(scene,p+dy,0.).rgb));
    float y=lum(base);
    float lo=min(min(nearY.x,nearY.y),min(nearY.z,nearY.w));
    float hi=max(max(nearY.x,nearY.y),max(nearY.z,nearY.w));
    float gain=native*(1.-smoothstep(.20,.50,hi-lo))*smoothstep(.002,.025,hi-lo);
#ifdef CITY_WINDOWS
    // Preserve facade contrast through dusk. Leave bright windows, water,
    // sky and the room alone. Reuse the existing source-grid neighbourhood.
    float dusk=(1.-smoothstep(1.,9.,sun.z))*smoothstep(-10.,-3.,sun.z);
    float facade=1.-smoothstep(.30,.58,hi);
    float detail=clamp((.24+.40*dusk)*(y-dot(nearY,vec4(.25))),-.025,.025);
    base+=base*(.13*dusk*facade*(1.-smoothstep(.0,.5,y)));
    gain*=facade;
#else
    // Rain already scatters the fine detail in the fields. Avoid boosting
    // local edges through a dense rain curtain. Keep the native grid.
    float fieldDetail=mix(.86,.08,smoothstep(.08,.55,climate.y));
    float detail=clamp(fieldDetail*(y-dot(nearY,vec4(.25))),-.045,.045);
#endif
    base+=gain*clamp(detail,min(0.,lo-y),max(0.,hi-y));
  }
#endif
  if(waterWeight>.001){
    vec3 bed=textureGrad(neutralColor,p,vec2(pixel.x,0.),vec2(0.,pixel.y)).rgb;
#ifdef RIVER
    vec3 channel=riverSurface(p,bed,safe,pixel,waterWeight,base);
    base+=waterWeight*channel;
#else
    base+=waterWeight*lake(p,bed,safe,pixel);
#endif
  }
#ifdef SCENE_LIGHTING
  base=sceneExposure(base);
#else
  base=nightExposure(base);
#endif
  base*=1.-.24*controls.y*smoothstep(.26,.78,lum(base));
#ifdef DIRECT_PLATE
  if(plateTarget.x>0.)base=plateLinear(base);
#endif
  frag=vec4(base,1.);
#else
  vec3 original=preserve(p,pixel);
  if(d.b>.999){frag=vec4(original,1.);return;}
  float skyWeight=z.r*features.y;
  float waterWeight=z.g*features.z;
  vec3 base=environment.rgb;
  // The source-resolution environment already contains the antialiased
  // skyline. Reuse it on those mixed texels, keeping land and water native.
#ifndef VOLUME_CLOUDS
  if(skyWeight<=.001 && waterWeight<.999)
    base=materialAt(p,z,d,environment.a,pixel);
#endif
  if(waterWeight>.001){
#ifdef LAKE_MIST
    ivec2 at=ivec2(gl_FragCoord.xy);
    at.y%=textureSize(neutralColor,0).y;
    vec3 exposed=texelFetch(neutralColor,at,0).rgb;
    float range=sat((p.y-camera.y)/max(.04,1.-camera.y));
    vec3 water=lakeAir(exposed,p,range);
#else
    vec3 water=lake(p,original,safe,pixel);
#ifdef LAKE_SPLIT
    if(climate.x>.001){frag=vec4(water,1.);return;}
#endif
#endif
    base=mix(base,water,waterWeight);
  }
#ifdef SCENE_LIGHTING
  base=sceneExposure(base);
#else
  base=nightExposure(base);
#endif
  if(habitat.z>.5){
    // Window, protected subject and room are disjoint coverages. Artificial
    // interior light does not follow the outside camera's night gain.
    float outside=textureGrad(depthData,p,vec2(pixel.x,0.),vec2(0.,pixel.y)).a;
    vec3 room=original*mix(vec3(.53,.58,.70),vec3(.98,1.,1.),lightCurve.y);
    base=mix(room,base,sat(outside/(1.-d.b)));
  }
  base*=1.-.24*controls.y*smoothstep(.26,.78,lum(base));
  frag=vec4(mix(base,original,d.b),1.);
#endif
}
