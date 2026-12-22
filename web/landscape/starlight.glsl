// Add light to the sky environment before lake reflections and exposure.
// This pass only shades the footprints of actual catalogue entries.
in vec4 flux;
uniform vec4 plateSize;
void main(){
  vec2 p=gl_FragCoord.xy*plateSize.zw;
#ifdef PHOTO_LIGHTING
  float openSky=photoSkyArea(p);
#else
  float openSky=textureLod(zones,p,0.).r;
#endif
  if(openSky<.01 || dot(flux.rgb,flux.rgb)<1e-7) discard;
  float moonDistance=length(weatherUV(p-moon.xy));
  // Lunar glare is strongest in the immediate aureole. Keep the rest
  // of the sky legible, especially when the Moon is outside the crop.
  float dim=1.-nocturne.y*(.16+.84*exp(-moonDistance*6.));
  // The sunward part of the twilight arch loses contrast first.
  float eastWest=.5+.5*cos((p.x-sun.x)*skyFov());
  dim*=1.-.55*smoothstep(-12.,-4.,sun.z)*eastWest*eastWest;
  dim*=mix(1.,smoothstep(.0085,.015,moonDistance),smoothstep(-1.,1.,moon.z));
  if(cover.x>.002) dim*=1.-smoothstep(.0,.86,depthCloud(cloudAt(p)));
  dim*=smoothstep(.05,.99,openSky)*(1.-.83*shadeUI(p));
  vec2 d=(gl_PointCoord-.5)*flux.w;
  float r2=dot(d,d);
  // Optical point-spread with faint wings. Fade inside the sprite at
  // every magnitude so bright stars never reveal their rectangular bounds.
  float spread=(exp(-.67*r2)+.055*exp(-.137*r2)+.009*exp(-.042*r2))
              *(1.-smoothstep(.104,.240,r2/(flux.w*flux.w)));
  frag=vec4(flux.rgb*spread*dim,0.);
}
