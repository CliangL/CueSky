uniform highp sampler2D depthData;
uniform vec4 airOptics;
flat in vec4 color;
flat in vec2 shape;
in vec2 delta;
out vec4 frag;
// Signed distances to the three pairs of silhouette edges of a short
// projected box. The first two edge pairs also bound its top face.
vec2 vehicleBody(vec2 p,vec2 down,vec2 front,vec2 lateral,vec2 span,float rise){
  vec2 side=vec2(down.y,-down.x);
  vec2 deck=vec2(span.x*front.x,span.y*lateral.y);
  vec2 slant=vec2(dot(down,front),down.y);
  vec2 roof=vec2(dot(p,front),p.y)+rise*slant;
  vec2 cap=abs(roof)-deck;
  vec2 wall=abs(roof-.5*rise*slant)-deck-.5*rise*abs(slant);
  float width=span.x*abs(side.x)+span.y*abs(dot(side,lateral));
  return vec2(max(max(wall.x,wall.y),abs(dot(side,p))-width),max(cap.x,cap.y));
}
void main(){
  // Source rows increase downwards. Recover screen-down in the tangent
  // frame so the roof stays above the tyres through a turn or reversal.
  vec2 down=normalize(dFdy(delta));
  float pitch=color.b;
  vec2 heading=normalize(vec2(down.y,down.x/pitch));
  vec2 lateral=vec2(dot(down,heading*vec2(pitch,-1.)),pitch/length(heading*vec2(1.,pitch)));
  vec2 front=normalize(vec2(lateral.y,-lateral.x));
  vec2 span=vec2(.5*shape.x,shape.y);
  vec2 p=delta+vec2(span.x,0.);
  float height=1.18*span.y*sqrt(1.-pitch*pitch);
  vec2 base=vehicleBody(p,down,front,lateral,span,.47*height);
  vec2 cabin=vehicleBody(p+vec2(.07*span.x,0.),down,front,lateral,span*vec2(.61,.88),height);
  float shell=1.-smoothstep(-.56,.48,min(base.x,cabin.x));
  float roof=1.-smoothstep(-.46,.44,cabin.y);
  float hood=1.-smoothstep(-.44,.46,base.y);
  float glass=(1.-smoothstep(-.45,.36,cabin.x))*(.43+.57*smoothstep(-.45,.51,base.x+.39));
  float contact=vehicleBody(p-down*.15*height,down,front,lateral,span,.0).x;
  float shadow=1.-smoothstep(-.22,.78,contact);
  vec3 paint=color.r<.20 ? vec3(.12,.19,.26) :
             color.r<.30 ? vec3(.68,.21,.14) :
             color.r<.59 ? vec3(.54,.64,.72) : vec3(.91,.91,.88);
  vec3 tone=paint*(.45+.46*hood);
  tone=mix(tone,vec3(.09,.15,.21),glass);
  tone=mix(tone,paint+vec3(.09,.11,.14)*color.g,roof);
  float coverage=shell+(1.-shell)*shadow*.67;
  tone=mix(vec3(.038,.046,.063),tone,shell/max(.001,coverage));
  float alpha=coverage*color.a;
  if(alpha>0. && airOptics.z>0.){
    // Compare against the depth at the centre of the tyre footprint,
    // so foreground silhouettes can occlude a roof on a surveyed road.
    vec2 dim=vec2(textureSize(depthData,0));
    vec2 xy=gl_FragCoord.xy;
    vec2 tyre=xy-vec2(dot(p,vec2(down.y,-down.x)),dot(p,down));
    float depth=texelFetch(depthData,ivec2(xy),0).r;
    float road=textureLod(depthData,clamp(tyre,vec2(.5),dim-.5)/dim,0.).r;
    alpha*=1.-smoothstep(.09,.17,road-depth);
    alpha*=surfaceT(road,airOptics,tyre/dim);
  }
  frag=vec4(tone*alpha,alpha);
}
