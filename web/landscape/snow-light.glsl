uniform highp sampler2D winterData;
uniform vec4 winterLight; // atlas available, moon beam, night adaptation, solar beam
uniform vec4 lightDir, state;
uniform vec4 valley; // cold pool, low stratus, solar lift, stable phase

// One depth-resolved surface for the camera and the lake. The surface
// under the snow stays registered even as it is uncovered at thaw.
// atlas.r is local support, never snow *amount*. Minification averages
// neighbouring support values before the climate-dependent coverage test.
vec3 snowRelief(vec3 previous, vec3 base, vec4 m, vec4 geometry, float cloud,
                float canopy, float bank, float distant, float summit,
                float chill, float depth, float hollow){
  float night0=winterLight.z;
  float moon0=winterLight.y;
  float load=1.-exp(-climate.z*(2.85+state.w));
  float sheltered=m.g;
  vec2 normal=m.ba*2.-1.;
  vec3 n=vec3(normal.x,sqrt(max(0.,1.-dot(normal,normal))),normal.y);
  float oriented=sat(dot(n,lightDir.xyz));
  float beam=(1.-cloud)*mix(.27,1.,geometry.g);
  float direct0=oriented*beam;
  float exposure=geometry.b*sat(n.z);
  float deposition=load*(1.-state.z*(.35+.42*exposure));
  float snow= smoothstep(.02,.28,deposition)
    *smoothstep(.825-.46*deposition,.99-.215*deposition,m.r);
  float rime=chill*smoothstep(.5,.93,m.r)*(.17+.19*bank);
  // Fine exposed needles are already resolved by the albedo. Leave
  // inter-branch gaps open instead of smoothing across dark stems.
  snow*=mix(1.,.67+.33*smoothstep(.044,.23,lum(base)),canopy);
  float cap=1.-(1.-snow)*(1.-rime);
  // Permanent ice veins do not vanish with a dry forecast. Light the
  // same rock facets regardless of which side the moon is on.
  cap=max(cap,smoothstep(.09,.89,summit));
  float high=smoothstep(.18,.81,summit);
  float y=lum(base);
  float opening=sat(.73*sheltered+.27*sat(n.z));
  float front=canopy+bank;
  float far=smoothstep(.57,.89,depth)*(1.-sat(front));
  float air0=(.012+.004*far)*(1.-.72*canopy);
  float terrain=.004+(.067+.029*moon0+.081*canopy)*y+.098*sq(sheltered);
  terrain+=.046*moon0*direct0*sat(y+.29);
  terrain+=air0+.026*hollow;
  terrain+=.003*canopy+.091*far*max(0.,sheltered-.36);
  terrain*=mix(1.,.64+1.75*y,canopy);
  // Reduce fill in deep gullies. Keep the aerial perspective on the
  // light-facing side rather than clipping both slopes to the same blue.
  terrain*=mix(1.,.53+1.19*sheltered,far*(1.-high));
  vec3 shade=vec3(.63,.898,1.32);
  vec3 rock=terrain*shade;
  vec3 bark=clamp((base+.022)/(y+.022),vec3(.38),vec3(1.5));
  rock+=terrain*(bark-1.)*(.39+.19*moon0)*canopy*(1.-smoothstep(.02,.146,base.b-base.g));
  // Collapse the old daytime aerial veil to a thin band of scattered
  // skylight. The moving valley layer applies its own extinction later.
  float ridge=sat(.23+.66*opening+.11*y);
  float gleam=.18+.21*ridge;
  gleam+=moon0*(.046+direct0*(.158+.14*high));
  gleam*=1.-.15*cover.x;
  gleam*=mix(.82,1.,opening);
  gleam*=1.-.15*distant;
  float bough=.22+.73*sheltered+.37*sat(n.z)+.39*direct0*moon0;
  bough*=clamp(.66+1.48*y,.68,1.24);
  gleam*=mix(1.,bough,canopy);
  gleam*=1.+.46*bank*(.6+.4*moon0);
  gleam*=1.-.31*high*(1.-oriented)*moon0;
  gleam*=1.-high*(.028+.086*moon0);
  gleam*=1.-.16*canopy*moon0;
  gleam*=1.-.06*high;
  vec3 lunar=vec3(.69,.88,1.19)*gleam;
  lunar=mix(lunar,vec3(.98,.99,1.06)*gleam,sat(.38*opening+.78*moon0*direct0));
  // Forward scattering on the lee face is blue. The snow covering the
  // rock still carries the broad grooves of the underlying mineral.
  lunar*=mix(vec3(1.),vec3(.63,.79,1.04),high*moon0*(1.-oriented));
  vec3 dark=mix(rock,lunar,cap);
  dark+=vec3(.004,.008,.017)*high*(1.-oriented)*moon0;
  dark+=vec3(.006,.009,.013)*distant*sat(n.z);
  dark*=1.+high*.26*(y-.82);
  // Localised suspended ice crystals lift the bottom of the hollows,
  // not whole ridges. Wind and humidity modulate this separately from
  // weather fronts. Preserve the sharp silhouette on the near side.
  float reach=far*hollow*(1.-high);
  float pool=reach*(.042+min(.82,9.7*valley.x))*(1.-.8*cover.y);
  dark+=vec3(.285,.31,.353)*pool*(.7+.3*moon0);

  // At daylight preserve branch texture inside the translucent dusting
  // while the caps follow the same occlusion and moving sunlight.
  float sun0=winterLight.w*direct0;
  vec3 ambient=vec3(.56,.676,.797)+vec3(.217,.187,.132)*opening;
  ambient*=1.-.18*cover.x-.19*warmth();
  vec3 solar=ambient+sun0*mix(vec3(.27,.205,.135),vec3(.46,.16,.025),warmth());
  vec3 lit=mix(previous*(.79+.21*sheltered),solar*(.81+.19*y),cap);
  float fresh=smoothstep(.04,.82,deposition);
  vec3 result=mix(previous,lit,fresh*(.23+.26*(1.-sat(canopy+high))));
  float freeze=smoothstep(.02,.7,max(chill,load));
  return mix(result,dark,night0*freeze);
}
