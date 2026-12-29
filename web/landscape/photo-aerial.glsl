// The optical column terminates at the visible point, as in Bruneton's
// GetSkyRadianceToPoint. No infinite-sky radiance behind the receiver.
uniform vec4 gain_structure,gain_glazing,gain_canopy,gain_rock;
uniform vec4 citySectors[8];
float openNightSky(){return (1.-max(climate.x,climate.y))*(1.-cover.x);}
// dOmega = cos(elevation) dAzimuth dElevation. The linear camera
// contributes fov/aspect per unit height. For regions.project's warped
// lens, apply the derivative of its inverse relative to that baseline.
float cityAngularWeight(float y){
  float elevation=skyAltitude(y);
  if(lensWarp.x<=0.)return cos(elevation);
  if(abs(elevation)>=.5*PI)return 0.;
  float q=max(1.e-8,1.-sq((skyHorizon()-y)/lensWarp.x));
  float derivative=lensWarp.y*inversesqrt(q)/q;
  return cos(elevation)*derivative*camera.x/skyFov();
}
vec3 cityRadiance(vec2 p){
  // Integrate the observed angular field over a Lambertian receiver.
  // The solid angle belongs to the source camera, never the viewport.
  float u=clamp(p.x*8.-.5,0.,7.);
  int i=int(u);
  vec4 a=citySectors[i],b=citySectors[min(i+1,7)];
  vec3 irradianceSum=mix(a.rgb*cityAngularWeight(a.a),b.rgb*cityAngularWeight(b.a),
                         smoothstep(0.,1.,fract(u)));
  return irradianceSum*sq(skyFov())/(camera.x*PI);
}
vec3 segmentLight(vec2 p,vec3 horizon,vec3 urban,float access,bool land,vec3 receiverRain){
  float diffuse=sceneLight.x*cover.x*(1.-sat(sceneLight.y));
  float fill=mix(pow(lightCurve.x,2.2),1.,sceneLight.x);
  vec3 local=mix(horizon*fill,sceneDiffuse(0.),diffuse);
  // Single scattering sees both hemispheres. Average the open observer
  // end and the obstructed receiver end along the finite segment.
  float nightView=night()*habitat.z;
  vec3 upper=mix(local,horizon,openNightSky());
  local=mix(local,.5*(upper+urban)*mix(.5,1.,access),nightView);
  float daylight=land?habitat.z*(1.-night()):0.;
  float deck=daylight*cover.x*(1.-sat(sceneLight.y));
  if(airOptics.w>0. || deck>0.){
    // Droplets below the deck see its shaded underside, not the clear
    // upper sky. Use the same illumination as the advected rain curtain.
    float weight=(1.-sq(1.-climate.y))*smoothstep(0.,.42,airOptics.w);
    local=mix(local,land?receiverRain:rainLightLinear(p),max(deck,weight));
  }
  // A finite daylight column sees a shaded lower hemisphere. Only
  // the receiver end of the upper hemisphere is occluded by the relief.
  float view=.5*(1.+access);
  float bounce=.22;
  return local*mix(1.,.5*(view+bounce),daylight);
}
vec3 waterSegment(vec2 p,vec3 water,vec3 incoming,float reflected){
  // The environment already travelled along the reflected ray. Apply the
  // camera segment only to the remaining locally scattered component.
  vec4 depth=textureLod(depthData,p,0.);
  float T=weatherT(depth.r,airOptics);
  vec3 sky=skyGradient(p,max(0.,rayElevation(p)),length(weatherUV(p-sun.xy)),length(weatherUV(p-moon.xy)));
  vec3 veil=segmentLight(p,pow(max(sky,vec3(0.)),vec3(2.2)),cityRadiance(p),depth.g,false,vec3(0.));
  return sqrt(max(vec3(0.),photoWaterFog(water*water,incoming,veil,T,sat(reflected))));
}

// Normalized convolution of ordinal path lengths along a continuous
// canopy only. Keep the larger gradient as the filter normal. A gap
// ends the footprint even if another canopy starts behind it.
vec2 crownRange(vec2 p,vec2 stepUV,float centre){
  float sum=centre,total=1.,low=centre,high=centre;
  for(int signum=-1;signum<=1;signum+=2){
    vec2 offset=stepUV*float(signum);
    for(int i=1;i<=6;i++){
      vec2 q=p+offset*float(i);
      vec4 z=textureLod(zones,q,0.);
      if(z.b<.5 || z.g+z.r>0.)break;
      float path=textureLod(depthData,q,0.).r;
      float w=z.b*(1.-sq(float(i)/7.));
      sum+=w*path;
      total+=w;
      low=min(low,path);
      high=max(high,path);
    }
  }
  return vec2(sum/total,high-low);
}
