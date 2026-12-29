// Inverse response of the photographed V2 light catalogue. Keep the
// capture calibration separate from the live camera gain.
export const catalogGain = 1.55;

// Keep the sparse samples of each lamp together. The compact field is shared
// with the independent optical context, without a synchronous WebGL readback.
// Only dirty tiles are visited on a schedule change. The field carries
// irradiance, not an image of the outside scene or a second reflection.
export function lightField(data,values,pixels) {
  const width=Math.ceil(data.width/2),height=Math.ceil(data.height/2);
  const starts=new Uint32Array(data.count+1);
  let samples=0;
  for(let p=3;p<pixels.length;p+=4)if(pixels[p]===255)samples++;
  const cells=new Uint32Array(samples);
  const radiance=new Float32Array(cells.length*3);
  // Mean source radiance per angular bin and its vertical first moment.
  // Reuse the atlas shoulder inverse once at load, before duty or weather.
  const bins=8,sectors=new Float32Array(bins*4),cores=new Float32Array(data.count*3);
  const buf=new Uint8Array(4*width*height);
  const beacons=[];
  let n=0,beaconSamples=0;
  let top=height, bottom=-1;
  for(let i=0;i<data.count;i++){
    starts[i]=n;
    const j=i*12;
    const [x,y,w,h,u,v]=values.subarray(j,j+6);
    for(let row=0;row<h;row++){
      let p=4*((row+v)*data.atlas.width+u);
      for(let col=0;col<w;col++,p+=4) {
        if(pixels[p+3]!==255)continue;
        const line = (y+row)>>1;
        top = Math.min(top,line);
        bottom = Math.max(bottom,line);
        cells[n]=line*width+((x+col)>>1);
        for(let k=0;k<3;k++){
          const c=pixels[p+k]/255;
          radiance[n*3+k]=c*c;
          cores[i*3+k]+=(c/(1+catalogGain*(1-c)))**2;
        }
        n++;
      }
    }
    if(values[j+10]){
      beacons.push(i);
      beaconSamples+=n-starts[i];
    }
  }
  starts[data.count]=n;
  const field={width,height,buf,sectors,revision:0,flux:[new Float32Array(3),new Float32Array(3)]};
  // Includes every potential lamp, regardless of the current schedule.
  // Allow for the mip chain, linear interpolation and the widest spread
  // tap at LOD 4. Unknown and very small maps use the full interval.
  field.band = height > 128 && bottom >= top
    ? [Math.max(0,(top-64)/height), Math.min(1,(bottom+65)/height)] : [0,1];
  // Sparse beacon pulses do not invalidate the static probe or require a
  // complete cross-context transfer. Fall back to a bulk upload when many
  // small transfers would be more expensive than the original texture.
  if(beaconSamples){
    field.baseRevision=0;
    if(beaconSamples<=128){
      const changed=new Set();
      for(const i of beacons)
        for(let s=starts[i];s<starts[i+1];s++)changed.add(cells[s]);
      field.pulseCells=Array.from(changed);
    }
  }
  const levels=new Float32Array(data.count);
  const packed=new Uint32Array(buf.buffer);
  const saved=beaconSamples?new Uint32Array(beaconSamples):null;
  const ambient=beaconSamples?field.flux.map(v=>v.slice()):null;
  function illuminate(i,f){
    if(!f)return;
    const side=field.flux[+(values[i*12]+values[i*12+2]*.5>=data.width*.5)];
    for(let s=starts[i];s<starts[i+1];s++){
      const p=cells[s]*4;
      for(let k=0;k<3;k++){
        const a=radiance[s*3+k]*f;
        side[k]+=a;
        buf[p+k]=Math.min(255,buf[p+k]+Math.round(63.75*a));
      }
      buf[p+3]=Math.max(buf[p+3],Math.round(255*f));
    }
  }
  function finish(){
    for(const v of field.flux)for(let i=0;i<3;i++)v[i]/=width*height*2;
    field.revision++;
    return field;
  }
  // A 2x2 receiver may contain a steady core and several beacon fragments.
  // Restore all affected cells before reapplying the changing component:
  // never subtract a quantized or saturated previous pulse.
  function pulse(haze,gain){
    let at=0;
    for(const i of beacons){
      for(let s=starts[i];s<starts[i+1];s++)packed[cells[s]]=saved[at++];
    }
    for(let k=0;k<2;k++)field.flux[k].set(ambient[k]);
    for(const i of beacons)illuminate(i,levels[i]*(1-.53*haze)*gain);
    return finish();
  }
  return {levels,field,beacons:beacons.length,pulse,refresh(haze,mode,gain=1) {
    for(let i=0;i<n;i++)packed[cells[i]]=0;
    for(const v of field.flux)v.fill(0);
    sectors.fill(0);
    const normalization=bins/(data.width*data.height);
    for(let i=0;i<data.count;i++){
      const j=12*i;
      // Beacon pulses change the visible cores, not the diffuse meter.
      if(values[j+10]||!levels[i])continue;
      const duty=levels[i]*(1-.53*haze);
      illuminate(i,duty);
      const x=(values[j]+values[j+2]*.5)/data.width;
      const y=(values[j+1]+values[j+3]*.5)/data.height;
      const b=4*Math.min(bins-1,Math.floor(x*bins));
      for(let k=0;k<3;k++){
        const energy=cores[3*i+k]*duty*normalization;
        sectors[b+k]+=energy;
        sectors[b+3]+=energy*y;
      }
    }
    for(let b=0;b<sectors.length;b+=4){
      const energy=sectors[b]+sectors[b+1]+sectors[b+2];
      if(energy>0)sectors[b+3]/=energy;
    }
    field.glow=mode!=="no-glow"&&mode!=="direct";
    if(!beaconSamples)return finish();
    field.baseRevision++;
    let at=0;
    for(const i of beacons){
      for(let s=starts[i];s<starts[i+1];s++)saved[at++]=packed[cells[s]];
    }
    for(let k=0;k<2;k++)ambient[k].set(field.flux[k]);
    return pulse(haze,gain);
  }};
}

// Preintegrate the luminous aperture over the horizontal pixel footprint.
// A tiny list of directional samples shares the *existing* river-bank lookup.
// Nothing here projects to water: projection, visibility, waves and ice remain
// exclusively in the registered bank ray.
export function bankSources(data,values,pixels,moving=false) {
  const {width,count}=data,columns=Array.from({length:width},()=>[]);
  let depth=0;
  for(let i=0;i<count;i++){
    const j=i*12,kind=values[j+6];
    if(kind!==2&&kind!==3)continue;
    const [x,y,w,h,u,v]=values.subarray(j,j+6);
    let sum=0,mx=0,my=0,light=[0,0,0],n=0;
    // A clipped core often measures white. Recover colour from the
    // non-saturated skirt belonging to this aperture only. Never move
    // the centroid or include halo pixels in the geometric footprint.
    const skirt=[0,0,0];
    for(let row=0;row<h;row++){
      let p=4*((row+v)*data.atlas.width+u);
      for(let col=0;col<w;col++,p+=4){
        if(pixels[p+3]!==255){
          if(pixels[p+3] && Math.max(pixels[p],pixels[p+1],pixels[p+2])<246)
            for(let k=0;k<3;k++)skirt[k]+=pixels[p+k]**2*pixels[p+3];
          continue;
        }
        const e=(pixels[p+1]/255)**4;
        sum+=e;mx+=(x+col+.5)*e;my+=(y+row+.5)*e;
        for(let k=0;k<3;k++) light[k]+=(pixels[p+k]/255)**2*e;
        n++;
      }
    }
    if(sum<.2)continue;
    const cx=mx/sum,cy=my/sum;
    const extent=Math.min(4,Math.sqrt(n)*.42);
    const peak=Math.max(...skirt),core=Math.max(...light);
    const fill=.925*peak/(peak+255*48**2*Math.sqrt(n));
    const chroma=light.map((v,k)=>(v+(core*skirt[k]/Math.max(peak,1)-v)*fill)/sum);
    // Undo the colour compression of the photographed shoulder once
    // per source, before weather and circuit gain. White stays neutral.
    const norm=Math.max(.025,...chroma);
    const l={cx,cy,extent,bottom:y+h,light:chroma.map(c=>c*c/norm),i};
    for(let col=Math.max(0,Math.floor(cx-4*extent));col<Math.min(width,cx+4*extent);col++){
      columns[col].push(l);
      depth=Math.max(depth,columns[col].length);
    }
  }
  if(depth>64)return null; // dense unresolved fields retain ordinary scene rays
  const first=moving?3:1;
  const buffer=new Float32Array(width*4*(first+depth*2));
  return function refresh(levels,haze){
    columns.forEach((lights,x)=>lights.forEach(({cx,cy,extent,bottom,light,i},k)=>{
      const p=4*((first+2*k)*width+x),q=p+4*width;
      buffer[p]=cx;buffer[p+1]=cy;buffer[p+2]=extent;buffer[p+3]=bottom;
      buffer[q+3]=Number(values[12*i+6]===2);
      for(let b=0;b<3;b++)buffer[q+b]=light[b]*levels[i]*(1-.53*haze);
    }));
    return buffer;
  };
}
