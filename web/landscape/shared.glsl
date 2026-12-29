precision highp float;
in vec2 uv;
layout(location=0) out vec4 frag;
uniform sampler2D photo, zones, grain, scene, safety, details;
uniform vec4 habitat; // broadleaf ratio, lake, indoor, original key light side
uniform vec4 crop; // source UV origin and extent
// Only transform reads of the colour reference. Other roles can borrow
// the same sampler unit for global sky data during the water pass.
uniform vec4 photoView; // offset and scale in resident texture coordinates
vec2 photoUV(vec2 p){return p*photoView.zw-photoView.xy;}
vec3 photoGrad(vec2 p,vec2 dx,vec2 dy){
  return textureGrad(photo,photoUV(p),dx*photoView.zw,dy*photoView.zw).rgb;
}
uniform vec4 sun, moon; // xy in uncropped original, elevation, visibility / phase
uniform vec4 cover; // total, low, middle, high
uniform float veilDepth; // additional extinction from a continuous high sheet
uniform vec4 season; // spring, summer, fall, winter
uniform vec4 air; // time, integrated drift, crosswind, wind speed
uniform vec4 cloudDrift, cirrusDrift; // low.xy, mid.zw and high.xy
uniform vec4 climate; // fog, rain, settled snow, ice
uniform vec4 camera; // aspect ratio, waterline, heading-relative sun x, solar altitude sine
uniform vec4 features; // panoramic, sky, water, vegetation
uniform vec4 focus; // navigation interaction, moon illumination, sky shading, precipitation
uniform vec4 impact; // location, age and strength
uniform vec4 lightCurve; // diffuse sky, chromatic adaptation, exposure, sensor gain
uniform float moonRoll;
const float PI = 3.14159265;
float sat(float a) {return clamp(a,0.,1.);}
float sq(float x){return x*x;}
float lum(vec3 c){return dot(c,vec3(.25,.62,.13));}
float field(vec2 p){return textureLod(grain,p,0.).r;}
vec2 weatherUV(vec2 p){return p*vec2(camera.x,1.);}
float day(){return smoothstep(-6.,8.,sun.z);}
// Low-cloud travel and slant of falling water in the original camera.
// Keep in sync with rainColumn in rainPattern.js (including the water pass).
uniform vec4 rainPattern; // gauge multiplier, two phases, per-scene offset
float rainOrigin(vec2 p){
  return p.x-clamp(.021*air.z,-.86,.86)*(p.y-.22)/camera.x-cloudDrift.x;
}
float rainColumn(vec2 p){
  float x=rainOrigin(p);
  float waves=.61*sin(x*13.7+cloudDrift.y*7.3+rainPattern.y)+.39*sin(x*32.1+1.1-cloudDrift.y*9.1+rainPattern.z);
  return 1.+waves*mix(.51,.35,cover.y);
}
float dusk(){return (1.-smoothstep(1.,17.,abs(sun.z)))*smoothstep(-10.,0.,sun.z);}
float warmth(){return dusk()*sun.w*(1.-.78*cover.x)*(1.-climate.x);}
float direct(){return smoothstep(-1.,5.,sun.z)*sun.w*(1.-climate.x);}
float night(){return 1.-smoothstep(-9.,-1.,sun.z);}
// Diffuse fill lasts a little longer than the stars under a cloud deck.
float nightFill(){return 1.-smoothstep(-9.+2.*cover.x,-1.,sun.z);}
// Adapt once, after reflections, before the navigation and wallpaper masks.
// The rational curve keeps black fixed, opening up dim detail without
// boosting the lunar disc. Use the same solar elevation as the scene.
vec3 nightExposure(vec3 color){
  // Keep shadow adaptation through civil twilight. Stopping it when
  // the stars fade leaves a dark gap before diffuse daylight returns.
  float dark=lightCurve.x>0.?lightCurve.z:1.-smoothstep(-7.+2.75*cover.x,3.8,sun.z);
  if(dark<=0.)return color;
  vec3 c=max(color,vec3(0.));
  float gain=lightCurve.x>0.?lightCurve.w:1.92;
  vec3 exposed=c*(1.+gain)/(1.+gain*c);
  // Fading the gain according to input luminance makes a midtone
  // brighter than its neighbour on the inner side of a bright halo.
  return mix(color,exposed,dark);
}
// A single stable sub-code-value error before the RGBA8 environment pass.
// Quantisation in a dark gradient is magnified by night adaptation.
vec3 skyDither(vec3 sky,vec2 p){
  vec2 pixel=floor(weatherUV(p)*2402.);
  float u=fract(52.982*fract(dot(pixel,vec2(.06711056,.00583715))));
  return sky+(u-.5)/255.;
}
// Extinction and the contrast against local skylight are independent of
// moonset. Keep the illuminated phase visible on clear blue mornings.
float lunarContrast(vec3 sky) {
  float altitude=smoothstep(-1.,1.,moon.z);
  float daylight=smoothstep(-9.,1.7,sun.z);
  float transmission=(.26+.74*smoothstep(-1.,24.,moon.z)) *
    (1.-smoothstep(.035,.67,climate.x+.36*cover.w));
  float contrast=1.-smoothstep(.12,.86,lum(sky));
  float phase=.03+.41*sqrt(sat(focus.y));
  return altitude*mix(1.,phase*transmission*contrast,daylight);
}
vec3 moonLight(vec3 sky,vec2 toMoon,float visibility) {
  if(visibility<=0.)return sky;
  float r=length(toMoon);
  float haze=sat(climate.x+.5*cover.w+cover.y*.33);
  vec3 tint=mix(vec3(1.,.76,.56),vec3(.69,.82,1.),smoothstep(0.,20.,moon.z));
  float light=visibility*focus.y*(1.-smoothstep(-7.,3.,sun.z));
  // Broad aerosol scattering, a tighter optical skirt and a soft limb.
  // The crescent has much less power to illuminate the surrounding air.
  float glow=.062*exp(-r*8.)+(.113+.065*haze)*exp(-r*29.)
           +.154*exp(-r*98.);
  sky+=tint*light*glow;
  if(r>=.0106)return sky;
  vec2 d=toMoon/.009;
  float nz=sqrt(max(0.,1.-dot(d,d)));
  float phase=2.*PI*moon.w;
  float lit=dot(d,vec2(cos(moonRoll),sin(moonRoll)))*abs(sin(phase))-nz*cos(phase);
  float detail=.66*field(d*.094+.25)+.34*field(d*.319+.65);
  float maria=.72+.22*smoothstep(.22,.76,detail);
  float limb=1.-smoothstep(.00795,.00995,r);
  float phaseEdge=smoothstep(-.081,.100,lit)*smoothstep(.0,.035,focus.y);
  vec3 disc=mix(vec3(1.,.84,.68),vec3(.96,.983,1.),smoothstep(0.,18.,moon.z));
  disc*=maria*(.68+.32*nz)*(.8+.20*smoothstep(.0,.54,lit));
  sky+=tint*light*.043*exp(-sq((r-.0086)/.0011))*(1.-smoothstep(.0095,.0106,r))*phaseEdge;
  // Daylight scattered between the camera and moon also lies in front
  // of the lunar disc. Its dark seas cannot punch grey holes in the sky.
  vec3 daylight=sky+(1.-sky)*.73*disc;
  disc=mix(disc,daylight,smoothstep(-5.,.8,sun.z));
  return mix(sky,max(sky,disc),visibility*phaseEdge*limb);
}
float shadeUI(vec2 p){return texture(safety,(p-crop.xy)/crop.zw).a;}
// Focus can quiet motion anywhere. Only an explicit local mask can dim
// the image, so entering a search never changes the scene's exposure.
vec2 controlWeights(vec2 p){
  vec4 mask=texture(safety,(p-crop.xy)/crop.zw);
  return vec2(max(focus.x,mask.a),mask.a*mask.r);
}
float mist(vec2 p) {
  return climate.x*(.50+.42*field(vec2(p.x*.55-air.y*.7,p.y*1.6+air.x*.003)));
}
