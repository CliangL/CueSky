// Full physical viewport. With volumetric clouds the full-size environment
// already carries shaded land and its exact cloud phase. Avoid evaluating
// that path again inside the ice/FFT shader (Metal pipeline size limit).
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
  float waterWeight=min(max(0.,outside-z.r*features.y),z.g*features.z);
  vec3 base=environment.rgb;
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
