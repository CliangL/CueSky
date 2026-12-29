// Adapted from @takram/three-atmosphere 0.19.1, Bruneton common.glsl
// and runtime.glsl. Licenses are embedded in takram/dusk-table.js.
// GetSkyRadiance, unoccluded: sun elevation and radius are CPU interpolated.
// Each view ray still uses both the full Rayleigh/multiple and single Mie
// RGB fields. The scene and its apertures composite against this sky later.
layout(std140) uniform SkyScattering {
  vec4 opticalSlice[1024];
};
layout(std140) uniform GroundRadiance {
  vec4 skyDirections[1024];
};
uniform vec4 duskState, duskProjection, duskMeter;
float duskMix(){return duskState.x;}
vec3 sampleDusk(int i,vec2 w){
  return mix(mix(opticalSlice[i].rgb,opticalSlice[i+2].rgb,w.x),
    mix(opticalSlice[i+16].rgb,opticalSlice[i+18].rgb,w.x),w.y);
}
/*! ACES fitted tone mapping from Three.js r186 (Stephen Hill fit).
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
vec3 displayDusk(vec3 v){
  const mat3 toACES=mat3(.59719,.076,.0284, .35458,.90834,.13383, .04823,.01566,.83777);
  const mat3 fromACES=mat3(1.60475,-.10208,-.00327, -.53108,1.10813,-.07276, -.07367,-.00605,1.07602);
  v=toACES*v;
  v=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081);
  v=clamp(fromACES*v,0.,1.);
  return mix(12.92*v,1.055*pow(v,vec3(1./2.4))-.055,step(.0031308,v));
}
// Prague ground model, bilinear reconstruction in the baked angular grid.
vec3 groundRadiance(float elevation,float azimuth){
  vec2 angles=vec2(abs(mod(azimuth+PI,2.*PI)-PI),2.*elevation);
  vec2 st=31.*sqrt(clamp(angles/PI,0.,1.));
  ivec2 i=min(ivec2(st),ivec2(30));
  vec2 f=st-vec2(i);
  int b=32*i.y+i.x;
  return mix(mix(skyDirections[b].rgb,skyDirections[b+1].rgb,f.x),
             mix(skyDirections[b+32].rgb,skyDirections[b+33].rgb,f.x),f.y)*duskMeter.w;
}
// Khronos PBR Neutral via Three.js r186 (MIT notice above). Apply only
// to linear radiance. Compress the peak before desaturating highlights.
vec3 neutralDusk(vec3 c){
  c=max(c,vec3(0.));
  float x=min(c.r,min(c.g,c.b));
  c-=x<.08?x-6.25*x*x:.04;
  float peak=max(c.r,max(c.g,c.b));
  if(peak>.76){
    float shoulder=1.-.24*.24/(peak+.24-.76);
    c=mix(c*(shoulder/peak),vec3(shoulder),1.-1./(1.+.15*(peak-shoulder)));
  }
  return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));
}
// Low rays from the sunward side still intersect illuminated aerosol
// after the surface beam has set. Model the *relative* column length,
// keeping the measured radiance and the actual camera/solar azimuth.
// This is a chromatic adaptation on the angular field, not on the frame.
vec3 twilightColumn(vec3 sky,float elevation,float towards){
  float height=max(0.,sin(elevation));
  float scatter=smoothstep(-8.,-3.5,sun.z)*(1.-smoothstep(.5,7.,sun.z));
  float forward=smoothstep(-.4,1.,towards);
  float lobe=forward*forward*forward*(.28+.72*pow(max(0.,towards),5.));
  float layer=exp(-sq((height-.090)/.136));
  float glow=scatter*lobe*layer*(1.-.38*smoothstep(.56,.96,cover.x));
  float y=dot(sky,vec3(.2126,.7152,.0722));
  // Preserve highlights using the remaining channel headroom. Short
  // wavelengths are preferentially attenuated along the long solar path.
  float thin=glow*smoothstep(.08,.52,y);
  float path=exp(-height*12.);
  float red=glow*path;
  sky.r+=(1.-sky.r)*min(.985,thin*1.65+.66*red);
  sky.g+=(1.-sky.g)*thin*.67*(1.-path);
  sky.g*=1.-.31*red;
  sky.b*=1.-thin*.75;
  // A low solar path reddens the band below the amber lobe. Preserve a
  // blue dome overhead even when the sun is on the camera axis.
  sky.b*=1.-.18*red;
  // In the upper, shorter column retain the cooler diffuse component.
  float blue=scatter*smoothstep(.13,.40,height)*(1.-.36*forward);
  sky*=1.-vec3(.28,.12,.018)*blue;
  return sky;
}
vec3 scatteredDusk(float elevation,float azimuth){
  float mu=sin(elevation), towards=cos(azimuth);
  float nu=clamp(mu*sin(radians(sun.z))+cos(elevation)*cos(radians(sun.z))*towards,-1.,1.);
  float a=duskProjection.x*mu;
  float d=sqrt(a*a+duskProjection.y)-a;
  vec2 coord=clamp(vec2(3.5*(nu+1.),(d-duskProjection.z)*duskProjection.w),vec2(0.),vec2(7.,63.));
  ivec2 i=min(ivec2(coord),ivec2(6,62));
  vec2 w=coord-vec2(i);
  int base=2*(8*i.y+i.x);
  // Normalise the common 3/(16*pi) factor against diffuseMeter. Keep
  // Takram's spectral chromaticity for forward-scattered and long-path
  // light; adapting the direct beam as diffuse turns amber into white.
  float mie=(2.*.36/2.64)/pow(1.64-1.6*nu,1.5);
  vec3 rayleigh=sampleDusk(base,w)*(1.+nu*nu);
  vec3 aerosol=mie*sampleDusk(base+1,w)*(1.+nu*nu);
  vec3 sky=rayleigh+aerosol;
  vec3 spectral=vec3(114974.916437,71305.954816,65310.548555)/71305.954816;
  float slant=coord.y/63.;
  float forward=mie/(1.+mie);
  float directColour=mix(forward,1.,smoothstep(.1,.66,slant)*sqrt(forward));
  vec3 balance=mix(duskMeter.rgb,spectral*duskMeter.g,directColour);
#ifdef CALIBRATED_DOME
  // Radiance tables already include the forward aerosol lobe, attenuation
  // and the twilight spectrum. Interpolate the two angular fields before
  // applying one display shoulder. No second arch or RGB band on this path.
  // Adapt diffuse blue skylight to the grey card; the aerosol peak
  // retains the colour of the transmitted solar spectrum.
  vec3 incident=rayleigh*duskMeter.rgb+aerosol*spectral*duskMeter.g;
  if(duskState.w>0.){
    vec3 directional=groundRadiance(elevation,azimuth);
    // Approximate the lower-atmosphere share by the grazing angle.
    // Both measurements use the same reference sky direction.
    float weight=(1.-mu)*(1.-mu);
    incident=mix(incident,directional,duskState.w*weight);
  }
  return neutralDusk(incident);
#else
  // Apply the display chroma control (Three HueSaturationShader) only
  // to the sky radiance, prior to the neutral weather and cloud layers.
  vec3 display=displayDusk(.54*sky*balance);
  if(duskState.w>0.){
    vec3 directional=groundRadiance(elevation,azimuth);
    // Separate diffuse skylight from the narrow aerosol lobe. The
    // Rayleigh fill predominates above the haze and away from the beam.
    // Retain the measured relative horizon falloff on both sides.
    vec3 diffuse=rayleigh*duskMeter.rgb;
    float lobe=mie/(3.+mie);
    float openAir=exp(-10.*slant*slant)*(1.-lobe*lobe);
    vec3 fill=diffuse*.60;
    vec3 radiance=mix(directional,fill,openAir);
    // Recover the warm forward haze from the transmitted solar spectrum
    // without adding a second Mie aureole to the measured radiance.
    vec3 beam=aerosol*spectral*duskMeter.g;
    vec3 forwardLight=beam/(1.+max(beam.r,max(beam.g,beam.b)));
    // The diffuse field broadens the solar lobe above the horizon.
    // Its spectrum is attenuated again over the slant path. Stop using
    // the direct component once the geometric sun is out of view.
    float beamWeight=smoothstep(-2.,.5,sun.z);
    vec3 haze=diffuse*diffuse*forwardLight.r*lobe;
    haze*=1.-smoothstep(.47,.88,slant);
    radiance+=mix(.24,.39,beamWeight)*forwardLight+.68*beamWeight*haze;
    radiance*=mix(1.,.81,openAir);
    radiance=mix(radiance,vec3(dot(radiance,vec3(.2126,.7152,.0722))),
                 -.42*sqrt(lobe)-.30*openAir);
    display=mix(display,neutralDusk(radiance),duskState.w);
  }
  float avg=dot(display,vec3(1./3.));
  // Reduce chroma near the display boundary instead of clipping a
  // featureless patch around the solar disk.
  float span=max(.0001,max(max(display.r,display.g),display.b)-avg);
  float headroom=max(0.,1.-avg-span);
  float chroma=1.+.65*headroom/(headroom+.65*span);
  vec3 skyColour=clamp(mix(vec3(avg),display,chroma),0.,1.);
  return twilightColumn(skyColour,elevation,towards);
#endif
}
