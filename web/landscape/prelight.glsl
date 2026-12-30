// First native draw while the full physical materials link. Read only the
// verified master and its resident masks. No alternate scene asset, no
// moving geometry. Layer offsets come from the continuous weather clock.
precision highp float;
in vec2 uv;
out vec4 frag;
uniform sampler2D photo,zones,grain,details;
uniform vec4 crop,photoView,sky,weather,drift,flow;
float noiseAt(vec2 p){return textureLod(grain,p,0.).r;}
void main(){
  vec2 p=crop.xy+vec2(uv.x,1.-uv.y)*crop.zw;
  vec3 base=textureLod(photo,p*photoView.zw-photoView.xy,0.).rgb;
  // Embedded zones are coarse. Keep the photographed silhouettes and
  // grade their light continuously. Only add motion inside broad regions.
  float outside=1.-textureLod(details,p,1.).b;
  vec2 mask=smoothstep(vec2(.55),vec2(.99),textureLod(zones,p,2.).rg)*outside;
  float day=sky.x, warm=sky.y, cover=sky.z, haze=weather.x;
  vec2 q=p*vec2(sky.w,1.);
  float t=flow.x;
  vec3 source=base*mix(vec3(.12,.19,.32),vec3(1.),day);
  source*=1.-.21*cover;
  source+=warm*base*vec3(.34,.095,-.06);
  float horizon=clamp(p.y/max(.1,flow.w),0.,1.);
  float high=1.-smoothstep(.92,1.25,p.y/max(.1,flow.w));
  float luma=dot(base,vec3(.24,.67,.09));
  float veil=smoothstep(.35,.86,luma)*high;
  source=mix(source,vec3(luma)*vec3(.78,.85,.93)*(.26+.54*day),veil*cover);
  vec3 glow=mix(vec3(.28,.39,.73),vec3(1.,.61,.34),pow(horizon,2.6));
  source=mix(source,glow*min(1.,1.24*luma),veil*warm);
  if(mask.x>.0){
    vec2 ray=vec2(q.x-sky.w*.5,1.)/(1.25-.83*horizon);
    float deck=noiseAt(ray*.38-drift.xy);
    float edge=noiseAt(ray*.81-drift.zw+vec2(0.,t*.001));
    float cloud=smoothstep(.69-.47*cover,.94-.36*cover,.64*deck+.36*edge);
    vec3 scatter=mix(vec3(.075,.12,.22),vec3(.99,.99,1.),day);
    scatter=mix(scatter,glow*1.08,warm);
    source+=mask.x*(.51*cloud*(1.-cover)*max(scatter-source,vec3(0.))+
      .18*cover*(deck-.5)*scatter);
  }
  if(mask.y>.0){
    vec2 wave=q*vec2(1.7,26.);
    float ripple=noiseAt(wave-vec2(flow.y,t*.13))+
      noiseAt(wave*1.51+vec2(flow.z,t*.09))-1.;
    source+=mask.y*((1.-weather.z)*.15*day*ripple*base+warm*vec3(.23,.08,.01));
  }
  float extinction=clamp(haze+.39*weather.y,0.,1.);
  float column=1.-smoothstep(flow.w*.88,1.,p.y);
  source=mix(source,mix(vec3(.07,.12,.19),vec3(.74,.80,.86),day),
    extinction*column*outside);
  frag=vec4(source,1.);
}
