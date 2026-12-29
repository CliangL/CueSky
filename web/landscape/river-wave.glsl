uniform highp sampler2D riverData,riverBank;
uniform vec4 riverSettings; // master px/s, freeze enabled, horizon, noise seed
#define riverClock air.x
float riverOpenAt(vec2 p);
vec2 riverSize;
float riverHash(vec2 p) {
    vec3 v=fract(p.xyx*vec3(.1031,.103,.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float riverNoise2(vec2 p) {
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(riverHash(i),riverHash(i+vec2(1,0)),f.x),
               mix(riverHash(i+vec2(0,1)),riverHash(i+1.),f.x),f.y);
}
bool riverWet(vec2 p) {
#ifdef OPENING_CELLS
    return all(greaterThanEqual(p,vec2(0))) && all(lessThan(p,riverSize)) && interior(p);
#else
    return all(greaterThanEqual(p,vec2(0))) && all(lessThan(p,riverSize))
        && texelFetch(responseData,ivec2(p),0).b>0. && texelFetch(zones,ivec2(p),0).g>=.5;
#endif
}
vec2 riverVelocity(vec4 field) {
    vec2 d=field.rg*2.-1.;
    return d*(riverSettings.x*field.b/max(length(d),.01));
}
vec2 riverDrift(vec2 p, float dt) {
    // Trace in master pixels before the nonlinear projection. The B
    // channel is already foreshortened. Never scale riverVelocity by depth twice.
    int steps=clamp(int(ceil(abs(dt)*riverSettings.x*.5)),1,24);
    float stride=dt/float(steps);
    for(int i=0;i<24;i++){
        if(i>=steps) break;
        vec2 delta=riverVelocity(textureLod(riverData,p/riverSize,0.))*stride;
        vec2 mid=p+.5*delta;
        if(!riverWet(mid)) break;
        vec2 q=p+riverVelocity(textureLod(riverData,mid/riverSize,0.))*stride;
        if(!riverWet(q)||!riverWet(.5*(p+q))) break;
        p=q;
    }
    return p;
}
vec2 riverPlane(vec2 p) {
    vec2 uv=p/riverSize;
    return vec2((uv.x-.5)*riverSize.x/riverSize.y,log(1.+4.8*(.08+.92*uv.y)))*riverSize.y;
}
vec3 riverFacets(vec2 p, float sampleId) {
    vec2 q=riverPlane(p)+vec2(riverSettings.w*13.17+sampleId*7.1,riverSettings.w*2.31-sampleId*23.11);
    q+=4.*vec2(riverNoise2(q*.043),riverNoise2(q*.058+31.));
    vec2 a=q*vec2(.084,.20),b=q*vec2(.18,.395);
    float n=riverNoise2(a)*.55+riverNoise2(b)*.3+riverNoise2(q*.57)*.15;
    return vec3(n,riverNoise2(a+2.6)*.72+riverNoise2(b+5.1)*.28,riverNoise2(q*.42));
}
vec3 riverWaves(vec2 p, float phase, float period, float id, out vec2 q) {
    float f=fract(phase);
    q=riverDrift(p,(.5-f)*period);
    return riverFacets(q,2.*floor(phase)+id)*(1.-abs(2.*f-1.));
}
vec3 riverWaves(vec2 p, float phase, float period, float id) {
    vec2 q;
    return riverWaves(p,phase,period,id,q);
}
