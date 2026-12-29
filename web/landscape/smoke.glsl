/* Height-squared drift, twist and rising opacity mask adapted from
   three.js examples/webgpu_postprocessing_3dlut.html (smoke material).
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
// Post-composite pass, premultiplied in the same display space as land.
uniform vec4 smokeView;
in vec4 puff;

float smokeVisibility(vec2 p){
  ivec2 size=textureSize(depthData,0);
  ivec2 mouth=clamp(ivec2(uv*vec2(size)),ivec2(0),size-1);
  float source=texelFetch(depthData,mouth,0).r;
  if(source<=0. || source>=1.)return 0.;
  vec4 space=texelFetch(depthData,ivec2(p*vec2(size)),0);
  float visible=step(source-.5/255.,space.r);
#ifdef CANOPY_MOTION
  // Project only once. Inlining both crownSource and crownOpening here
  // overflows the Windows D3D compiler stack on the Intel D3D11 path.
  vec2 local=p*vec2(size)-seasonRect.xy;
  vec4 gate=vec4(0.);
  if(all(greaterThanEqual(local,vec2(0.))) && all(lessThan(local,seasonRect.zw))){
    gate=crownData(ivec2(local),1);
  }
  bool aperture=gate.b>.5;
  vec4 layer=aperture?textureLod(depthData,p,0.):space;
  vec4 rear;
  float reveal,turn;
  vec2 q=crownSource(p,vec2(size),layer,rear,reveal,turn);
  if(aperture){
    // Moving foliage can cover an opening that was clear in the photo.
    visible=crownOpeningAt(p,vec2(size),gate,q);
  }else{
    float nearZ=texelFetch(depthData,ivec2(q*vec2(size)),0).r;
    visible=mix(step(source-.5/255.,nearZ),step(source-.5/255.,rear.a),reveal);
  }
#endif
  return visible*photoOutside(p,textureLod(details,p,0.).b);
}

void main(){
  vec2 screen=gl_FragCoord.xy/smokeView.xy;
  screen.y=1.-screen.y;
  vec2 p=crop.xy+screen*crop.zw;
  if(p.y>uv.y || textureLod(safety,screen,0.).a>0.)discard;
  vec2 q=gl_PointCoord*2.-1.;
  float r=dot(q,q);
  if(r>=1.)discard;
  float a=puff.y*smokeVisibility(p);
  if(a<=0.)discard;
  // Gustavson / McEwan, Puffy Smoke. Accumulate the gradients from
  // larger swirls before sampling finer structure in the same rising air.
  // Leave the source tight and let the top separate into thinner wisps.
  vec2 d=(p-uv)*smokeView.xy/crop.zw*(crop.w/(.062*smokeView.y));
  float t=smokeView.z;
  float airmix=smoothstep(.035,.68,puff.x);
  float rate=t*.39+puff.z;
  vec2 v=vec2(5.5*d.x,4.5*(d.y+t/7.8))+vec2(puff.z,0.);
  vec2 g;
  float n=.5+.4*psrdnoise(v,vec2(0.),2.*rate,g);
  vec2 offset=.12*g;
  n+=.2*psrdnoise(2.*v+offset,vec2(0.),4.1*rate,g);
  offset+=.06*g;
  n+=.1*psrdnoise(4.*v+offset,vec2(0.),8.1*rate,g);
  vec2 curl=vec2(offset.y,-offset.x);
  q+=airmix*(.39*curl+.095*vec2(cos(puff.w),sin(puff.w)));
  float body=exp(-4.3*dot(q,q))*(1.-smoothstep(.4,1.,r));
  float density=smoothstep(.17,.85,n);
  a*=body*mix(1.,.08+1.88*density,airmix);
  float warmth=(1.-smoothstep(0.,14.,abs(sun.z)))*smoothstep(-9.,-1.,sun.z);
  vec3 tint=mix(vec3(.93,.95,.97),vec3(.99,.84,.72),warmth);
  vec3 radiance=ambientOnly(tint)*mix(.36,1.,lightCurve.y);
  frag=vec4(nightExposure(radiance)*a,a);
}
