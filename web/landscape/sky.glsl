// Low cumulus, mid-level sheets and high streaks move at distinct speeds.
// Sampling the same density toward the light makes cloud shadows follow it.
vec3 cloudAt(vec2 uv0){
  vec2 p=vec2(uv0.x,uv0.y*1.9);
  vec2 drift=cloudDrift.xy;
  vec3 layers=clamp(cover.yzw,0.,1.);
  float a=field(p*.69-drift);
  a+=.24*(field(p*2.52-drift*3.48)-.5);
  float b=field(p*vec2(.40,.48)+vec2(.52,.41)-cloudDrift.zw);
  float c=field(p*vec2(.36,1.2)+vec2(.37,.16)-cirrusDrift.xy);
  vec3 cloud=smoothstep(vec3(.39),vec3(.64),vec3(a,b,c)+(layers-.5)*.83)*
             smoothstep(vec3(.0),vec3(.12),layers);
  cloud.z*=.46;
  if(veilDepth>0.){
    // Keep moving structure even after the coverage threshold closes.
    float folds=clamp(.24+1.52*c,.4,1.7);
    cloud.z=1.-(1.-cloud.z)*exp(-veilDepth*folds);
  }
  return cloud;
}
float depthCloud(vec3 c){
  return 1.-(1.-c.x*.97)*(1.-c.y*.86)*(1.-c.z);
}
float rand2d(vec2 p){
  vec3 t=fract(p.xyx*vec3(.1031,.1030,.0973));
  t+=dot(t,t.yzx+33.33);
  return fract((t.x+t.y)*t.z);
}
vec3 skydome(vec2 p){
  vec2 toSun=weatherUV(p-sun.xy), toMoon=weatherUV(p-moon.xy);
  float sr=length(toSun),mr=length(toMoon);
  float high=sat((camera.y-p.y)*2.6);
  float glow=warmth(), dayLight=day(), darkness=night();
  float edge=1.-smoothstep(.0,.5,sr);
  vec3 horizon=mix(vec3(.115,.19,.295),vec3(.81,.902,.965),dayLight);
  vec3 zenith=mix(vec3(.013,.038,.106),vec3(.175,.454,.755),dayLight);
  vec3 sky=mix(horizon,zenith,pow(high,.85));
  sky=mix(sky,mix(vec3(1.,.48,.235),vec3(.35,.345,.58),smoothstep(.27,.96,high)),glow*(.58+.38*edge));
  sky+=vec3(.39,.21,.10)*glow*exp(-sr*4.);
  sky=mix(sky,vec3(.33,.39,.48)*(.27+.94*dayLight),.36*cover.x);
  float mask=1.-.8*shadeUI(p);
  if(darkness>.01){
    vec2 cells=weatherUV(p)*138.;
    float rnd=rand2d(floor(cells));
    vec2 s=fract(cells)-.17-.66*vec2(rand2d(floor(cells)+23.),rand2d(floor(cells)+7.));
    float star = step(.943,rnd)*exp(-dot(s,s)*105.)*(.36+.12*sin(rnd*519.+air.x*.75));
    sky+=vec3(.78,.86,1.)*star*darkness*mask*smoothstep(.11,.72,high);
  }
  // The luminous disc is small; forward scattering produces most of the glow.
  vec3 sunTint=mix(vec3(1.,.64,.30),vec3(1.,.96,.83),smoothstep(0.,21.,sun.z));
  float flare = smoothstep(-2.,.3,sun.z)*sun.w*(1.-climate.x);
  sky+=sunTint*flare*(.30*exp(-sr*8.)+.25*exp(-sr*31.)+.36*exp(-sr*125.))*(.48+.52*mask);
  sky=mix(sky,vec3(1.,.996,.94),mask*(1.-smoothstep(.005,.0068,sr))*flare);
  float moonVis=lunarContrast(sky)*mask;
  sky=moonLight(sky,toMoon,moonVis);
  if(cover.x>.003){
    vec3 a=cloudAt(p);
    float cloud=depthCloud(a);
    float rim=0.;
    if(direct()+glow>.012){
      vec2 off=toSun/max(.006,sr)*vec2(.009/camera.x,.009);
      rim=sat((cloud-depthCloud(cloudAt(p-off)))*1.15);
    }
    float wet=smoothstep(.78,1.,max(cover.y,cover.z));
    float white=.88+.12*field(p*vec2(2.,4.)-air.y*3.)+.12*rim-.16*a.x-.056*a.y-.15*climate.y-.12*wet;
    // Broad skylight remains under a solid cloud deck. The horizon tends
    // toward the same scattered colour as the distant, hazy slopes.
    white+=.065*(1.-high)*cover.x-.045*high*a.x;
    vec3 plume=mix(vec3(.070,.13,.24),vec3(.89,.951,1.),dayLight)*white;
    plume-=vec3(.082,.044,.0)*wet*dayLight;
    plume+=mix(vec3(1.,.44,.19),vec3(1.),dayLight)*(.47*rim+.12*edge)*direct();
    plume+=vec3(.4,.17,.05)*glow*(.35+.65*edge);
    plume+=vec3(.09,.13,.2)*darkness*focus.y*exp(-mr*6.);
    sky=mix(sky,plume,max(cloud,.88*wet));
  }
  return skyDither(mix(sky,vec3(.63,.70,.75)*(.25+.75*dayLight),mist(p)),p);
}
