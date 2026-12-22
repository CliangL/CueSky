#version 300 es
// Height-dependent twist and wind adapted from three.js's smoke material.
// See smoke.glsl for the accompanying license.
precision highp float;
layout(location=0) in vec4 vent;
uniform vec4 crop,plume,smokeView,windTrail;
out vec2 uv;
out vec4 puff;

void main(){
  float t=smokeView.z;
  float age=fract(vent.w+t/7.8);
  float seed=dot(vent.xy,vec2(147.,79.));
  float field=seed+age*(15.+3.*sin(seed))-t*(1.8+.32*cos(seed));
  float shear=smokeView.w;
  float twist=5.+3.*sin(field*.52)+1.3*sin(field*.84);
  float swirl=.65*sin(field)+.35*sin(twist);
  // The newest smoke turns first. Older parcels retain some of the
  // previous wind instead of rotating as one rigid column.
  float crosswind=mix(plume.x,windTrail.x,smoothstep(.02,.82,age));
  float pressure=mix(plume.z,windTrail.y,age);
  float size=smokeView.y/crop.w*.062;
  float rise=age*(1.-.55*pressure)*(1.+.08*plume.y);
  rise+=age*age*.021*sin(field*1.25);
  float drift=age*sqrt(age)*crosswind*(.98+.36*shear)+age*age*.127*swirl;
  vec2 screen=(vent.xy-crop.xy)/crop.zw+vec2(drift,-rise)*size/smokeView.xy;
  gl_Position=vec4(screen*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  // Thin mouth, entrainment and spreading fan. Crosswind mixes more air.
  float width=.056+age*(.20+age*.61+.10*swirl+.18*shear);
  gl_PointSize=max(2.,size*width);
  float fade=smoothstep(0.,.035,age)*(1.-smoothstep(.43,.995,age));
  float alpha=vent.z*plume.w*fade*(.39+.06*sin(field))/(1.+age*6.);
  // Stripping progressively removes the tail; it is not a global dimmer.
  alpha*=exp(-shear*age*(3.6+1.7*swirl));
  uv=vent.xy;
  puff=vec4(age,alpha,seed,twist);
}
