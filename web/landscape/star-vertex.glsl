#version 300 es
precision highp float;
layout(location=0) in vec4 record; // RA (hours), declination, apparent magnitude, B-V
uniform vec4 clocks; // sin/cos latitude, local sidereal time, camera azimuth
uniform vec4 camera, skyLens, lensWarp, nocturne;
uniform vec4 plateSize, stellarLens;
out vec4 flux;
out vec2 uv;
void main(){
  const float pi=3.14159265359;
  float hour=clocks.z-radians(15.*record.x);
  float dec=radians(record.y);
  float east=-cos(dec)*sin(hour);
  float meridian=cos(dec)*cos(hour);
  float north=sin(dec)*clocks.y-meridian*clocks.x;
  float up=sin(dec)*clocks.x+meridian*clocks.y;
  // Model sky contrast as a changing limiting magnitude. The dim stars
  // disappear well before the bright ones under haze, moonlight and dawn.
  float stars=smoothstep(.04,.43,up);
  float limit=7.42-.72*nocturne.y-4.60*(1.-nocturne.x)-.83*(1.-stars);
  float reveal=smoothstep(-.40,.61,limit-record.z);
  // Cull before sprite expansion, particularly important at full Moon.
  if(stars*reveal<=0.){
    gl_Position=vec4(0.,0.,2.,1.);
    gl_PointSize=1.;
    flux=vec4(0.);
    uv=vec2(0.);
    return;
  }
  float altitude=asin(clamp(up,-1.,1.));
  float azimuth=mod(atan(east,north)-clocks.w+pi,2.*pi)-pi;
  float fov=radians(skyLens.y);
  float h=altitude*camera.x/fov;
  if(stellarLens.y>0. && up>stellarLens.w){
    float v=(up-stellarLens.w)/(1.-stellarLens.w);
    h=stellarLens.x+stellarLens.y*v*mix(stellarLens.z,1.,v);
  }else if(lensWarp.x>0.){
    h=altitude/lensWarp.y;
    h*=inversesqrt(1.+(h/lensWarp.x)*(h/lensWarp.x));
  }
  uv=vec2(.5+azimuth/fov,skyLens.x-h);
  gl_Position=vec4(uv*2.-1.,0.,1.);
  // Scintillation varies independently with path length, brightness and
  // the seed of this star. Keep the position fixed on its celestial ray.
  float seed=float(gl_VertexID+1);
  float phase=fract(.61803399*seed)*6.283;
  float t=nocturne.z*(.71+.68*fract(seed*.41421356));
  float shimmer=sin(t*4.16+phase+sin(.9*t+seed))*.54
               +sin(t*8.93+seed*.92)*.30+sin(t*13.62+phase*2.)*.16;
  float strength=1.+(.26+.24*(1.-up))*shimmer;
  float bright=clamp(1.-record.z/7.1,.0,1.);
  float mag=.052+.206*bright+(.888-.21*bright*bright)*bright*bright;
  float size=clamp(plateSize.y/2402.,.51,1.25);
  float core=(.78+1.12*bright)*size;
  gl_PointSize=ceil(12.*core);
  float warmth=smoothstep(-.20,1.53,record.w);
  vec3 tint=mix(vec3(.78,.88,1.),vec3(1.,.83,.65),warmth);
  flux=vec4(tint*mag*strength*stars*nocturne.x*reveal,gl_PointSize/core);
}
