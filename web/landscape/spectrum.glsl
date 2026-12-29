// RG and BA are two complex wave bands. A single inverse transform per
// band yields the X slope in its real part and the Z slope in its imaginary.
uniform highp sampler2D waveSeed;
uniform vec4 waveWind;
uniform vec4 waves; // size, inverse wavelengths * 2pi, simulation seconds
vec2 along(vec2 k,vec2 v) { return k*v.x+vec2(-k.y,k.x)*v.y; }
void main() {
  ivec2 cell=ivec2(gl_FragCoord.xy);
  int n=int(waves.x);
  vec2 mode=vec2((cell+n/2)%n-n/2);
  float f=length(mode);
  vec2 dir=mode/max(f,1.);
  vec4 a=texelFetch(waveSeed,cell,0);
  vec4 b=texelFetch(waveSeed,(n-cell)%n,0);
  vec2 k=f*waves.yz;
  vec2 omega=sqrt(k*(9.81+.000073*k*k));
  // Energy arrives predominantly downwind. Retain cross waves and a
  // little returning energy even in steady wind.
  float c=dot(dir,waveWind.xy);
  vec2 front=mix(vec2(1.),vec2(.22,.36)+vec2(1.93,1.66)*sq(max(c,0.)),waveWind.z);
  vec2 back=mix(vec2(1.),vec2(.22,.36)+vec2(1.93,1.66)*sq(max(-c,0.)),waveWind.z);
  vec2 u=a.yw-omega*waves.w, v=b.yw-omega*waves.w;
  vec2 r=.5*(a.xz*front*cos(u)-b.xz*back*cos(v));
  vec2 i=.5*(a.xz*front*sin(u)+b.xz*back*sin(v));
  frag=encodeWave(vec4(along(dir,vec2(r.x,i.x)),along(dir,vec2(r.y,i.y))),.0);
}
