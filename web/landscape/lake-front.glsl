// The same local freeze potential drives surface coverage, thickness,
// short-wave damping and the wet edge. Coordinates and thermal history
// stay fixed under the moving shadows of clouds, trees and the Moon.
uniform vec4 calibration; // terrain relief, ice sweep, calibrated lake basin, spare
uniform vec4 basin[33]; // package sections, shared with foreground rain contacts

// Convex combinations of two adjacent cross-sections. The rain layer
// bounds the whole footprint with the minimum of their endpoint values.
float basinCost(int i,float x){
  if(i==0)return 0.;
  vec4 b=basin[i];
  if(x<b.x || x>b.z){
    float t=x<b.x?x/b.x:(1.-x)/(1.-b.z);
    float rise=x<b.x?.388-.21*sq(float(i)/32.):.388;
    return .39+(t-1.)*(1.+.52*t)*rise;
  }
  float side=x<b.y?(x-b.x)/(b.y-b.x):(b.z-x)/(b.z-b.y);
  return .39+(b.w-.39)*side;
}
float lakeBasin(float x,float range){
  float row=32.*range;
  int i=min(int(row),31);
  return mix(basinCost(i,x),basinCost(i+1,x),row-float(i));
}
// Piecewise planar strain on an oblique triangular lattice. Three shared
// vertex loads give continuous but kinked fracture paths across each face.
// The secondary fault dies at the first, rather than drawing closed tiles.
vec3 strainAt(vec2 q,out vec2 gradient){
  q.y*=1.1547;
  q.x-=q.y*.5;
  vec2 cell=floor(q), f=fract(q);
  float flip=step(1.,f.x+f.y);
  vec2 a=(cell+.5)/256.;
  vec3 b=textureLod(grain,a+flip/256.,0.).gba;
  vec3 u=textureLod(grain,a+vec2(1./256.,0.),0.).gba;
  vec3 v=textureLod(grain,a+vec2(0.,1./256.),0.).gba;
  vec2 gx=mix((u-b).xy,(b-v).xy,flip);
  vec2 gy=mix((v-b).xy,(b-u).xy,flip);
  gy=(gy-.5*gx)*1.1547;
  gradient=sqrt(gx*gx+gy*gy);
  vec2 weight=mix(f,1.-f.yx,flip);
  return b+(u-b)*weight.x+(v-b)*weight.y;
}

float shelteredLoad(float x,float range,vec2 plane,float drift,float crystals,float shelter,
                    out float icePixel,out float splinter,out float chipLight,out float suture){
  // A flat distant waterline gives no lateral depth information.
  // Use the channel profile, then small, angular irregularities
  // stationary in the projected lake plane. A few fractured facets
  // close before the wet cracks immediately behind them.
  vec2 q=vec2(plane.x,plane.y*.88);
  vec2 g;
  vec3 bend=strainAt(q*vec2(12.,16.)+vec2(82.,25.),g);
  vec3 facet=strainAt(q*vec2(41.,62.)+vec2(19.,75.),g);
  vec3 splinters=strainAt(q*vec2(116.,214.)+vec2(137.,42.),g);
  float breakage=smoothstep(.44,.79,bend.y)*smoothstep(.28,.65,drift);
  float plate=smoothstep(.475,.53,facet.x+.13*(facet.z-.5));
  // Narrow slivers along a secondary fracture, with a separate
  // glint from its tilted face. No planar colour on the parent ice.
  float axis=(facet.z-.53+.07*(bend.r-.5));
  float cut=1.-smoothstep(.025,.081,abs(axis));
  float chip=breakage*plate;
  float split=smoothstep(.3,.77,facet.z+.25*(crystals-.5));
  float shift=.035*(bend.r-.5)+.009*(facet.y-.5)+.013*(drift-.5)
             +.002*(crystals-.5)-.017*chip-.026*cut*breakage
             +(.0011+.006*split)*(splinters.g-.5);
  float basinLoad=lakeBasin(x,range)+clamp(shift,-.035,.035);
  // Limit the outline to its local pixel footprint. A fixed width
  // in temperature space blurs the broad, shallow part of the bay.
  vec2 gradient=vec2(dFdx(basinLoad),-dFdy(basinLoad));
  icePixel=clamp(.81*dot(abs(gradient),vec2(1.)),.00034,.009);
  splinter=cut*breakage;
  // A wet bevel is bright only where the small fracture faces align
  // with the incident light. Different faces light up at sunset.
  float facing=dot(gradient,lightDir.xy)/max(length(gradient),.0001);
  chipLight=sat(.47+.34*facing+.73*(facet.x-.5)+.96*(splinters.x-.5));
  // Parts of the old contact line are sealed into the first skin.
  // A bevel over a dark recess, broken by pressure, remains visible
  // at grazing angles even when the adjoining water is still.
  float pocket=climate.w-.012-basinLoad-.16*state.z*(1.-.62*shelter);
  float seam=pocket-.004-.021*sq(bend.b)+.009*(facet.x-.5);
  float w=clamp(fwidth(seam),.00048,.009);
  float fleck=smoothstep(.37,.76,crystals+.33*(bend.x-.5));
  suture=(1.-smoothstep(.0,1.32,abs(seam/w)))*fleck*w/(w+calibration.y);
  return basinLoad;
}

float freezeBalance(float load,float shelter,float thermal,float thaw){
  // A smooth positive shoulder avoids seeding all shallow sites together.
  float cost=.012+.5*(load+sqrt(load*load+.0036));
  return thermal-cost-.16*thaw*(1.-.62*shelter);
}

struct LakeFront {
  float coverage;
  float thickness;
  float lip;
  float crystal;
  float openFetch;
};

LakeFront lakeFront(float load,float affinity,float shelter,float range,
                    float thermal,float thaw,float frost,bool measured,float footprint){
  float balance=freezeBalance(load,shelter,thermal,thaw);
  float width=measured ? .0027+.0041*(1.-range) : .008+.012*(1.-range);
  if(footprint>0.)width=footprint;
  // Broaden only the swept coverage. The meniscus, ridges and crystals
  // are always narrow, and the original footprint returns at rest.
  float span=width+min(calibration.y,.82*thermal);
  float fraction=smoothstep(-span,span,balance)*smoothstep(.0,.07,affinity);
  float thickness=sqrt(sat(balance*(1.17+.22*frost)))*fraction;
  float lip=1.-smoothstep(.0,width*1.38,abs(balance+.83*width));
  float crystal=1.-smoothstep(.0,width*1.34,abs(balance-.97*width));
  float edgeVisibility=width/span*smoothstep(.001,.025,thermal);
  // Short wind ripples die against the leading fringe. Do not suppress
  // rain impacts on open water or move old pressure seams with the wind.
  float contact=smoothstep(.0,.055,thermal);
  float reach=footprint>0.?.022:.055;
  float openFetch=mix(1.,smoothstep(.0,reach,-balance),contact);
  return LakeFront(fraction,thickness,lip*edgeVisibility,crystal*edgeVisibility,openFetch);
}
