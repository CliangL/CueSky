// A survey contains source-pixel paths only. Distance along a path is measured
// in travel seconds, accounting for the change in projected speed with depth.
const clamp = x => Math.max(0, Math.min(1,x));
const mix = (a,b,t) => a+(b-a)*t;
export { measureRoads, prepareRoads } from "../../sky/road-survey.js";
const laneLimit=80;

// Exposure in source pixels. Slow or distant motion resolves to a compact
// point. The smooth onset prevents flicker on either side of the threshold.
export function trailLength(pixelsPerSecond,clearance=Infinity) {
  const f=clamp((pixelsPerSecond-16)/14);
  return Math.min(5.5,.74*clearance,.16*pixelsPerSecond*f*f*(3-2*f));
}

function randomStream(seed){
  let n=seed>>>0;
  return ()=>{
    n=(n+0x6d2b79f5)>>>0;
    let v=Math.imul(n^(n>>>15),n|1);
    v^=v+Math.imul(v^(v>>>7),v|61);
    return ((v^(v>>>14))>>>0)/4294967296;
  };
}

// Relative arrivals on the city's civil clock. Ease across the shoulders of
// each commute so the observed rate changes continuously, even at midnight.
const demand=[[0,.48],[3,.16],[5,.29],[6,.57],[7,1.04],[8,1.39],[8.6,1.32],
  [10,.77],[12,.69],[15,.72],[16,.82],[17,1.11],[18,1.43],[18.7,1.4],
  [19.5,1.22],[20.5,1.05],[22,.81],[23,.64],[24,.48]];
export function trafficVolume(clock) {
  const m=/T(\d\d):(\d\d)/.exec(clock??"");
  if(!m)return .75;
  const t=Number(m[1])+Number(m[2])/60;
  for(let i=1;i<demand.length;i++){
    const [a,u]=demand[i-1],[b,v]=demand[i];
    if(t<=b){
      const f=clamp((t-a)/(b-a));
      return mix(u,v,f*f*(3-2*f));
    }
  }
  return .75;
}

// Distance is measured in seconds of travel at the road's reference speed.
// The IDM equations are unchanged by using that unit for distance, speed and
// acceleration. Each lane has its own arrivals, driving styles and slowdowns.
// https://traffic-simulation.de/info/info_IDM.html
// https://eclipse.dev/sumo/docs/Simulation/Randomness.html
function trafficLane(road,dir,index,seed) {
  const arrival=randomStream(seed),style=randomStream(seed^0xf10a28ad);
  const rand=randomStream(seed^0x435a8765);
  const cars=[],multi=road.lanes>1;
  const fast=multi?1-index/(road.lanes-1):.5;
  const cruise=.92+.16*fast;
  const anchor=(dir>0?road.slowAt:1-road.slowAt)*road.duration;
  let wait=0,slow,hold=0,recovery=0,creep=0;
  function interval(volume){
    // Shifted exponential arrivals. Demand is for the entire carriageway,
    // with a minimum headway even in a burst of closely spaced vehicles.
    const mean=(multi ? .96 : 1.26)*road.lanes*road.gap/Math.max(.01,volume);
    return .86-Math.max(.18,mean-.86)*Math.log(1-arrival());
  }
  function car(p,pace){
    const normal=Math.sqrt(-2*Math.log(1-style()))*Math.cos(2*Math.PI*style());
    const speed=cruise*(.78+.44*clamp(.5+.22*normal));
    const power=.37+style()**.83*.68,headway=.77+style()*.56;
    const extent=4.6+style()*10.5,tint=style(),jitter=style()-.5;
    const side=multi ? .96*(index+.5+.105*jitter)/road.lanes:.39+jitter*.23;
    const accel=.135+.075*style(),comfort=.17+.075*style();
    return {p,speed,power,headway,extent,tint,side,accel,closing:1/(2*Math.sqrt(accel*comfort)),
      footprint:(6.3+.46*extent)/road.speed,velocity:speed*pace,brake:0,
      x:0,y:0,projected:null};
  }
  // An intermittent bottleneck slows one driver near the chosen location.
  // Other cars only respond to their actual leaders, including at restart.
  function pressure(dt,volume){
    const f=clamp((volume-1.05)/.34);
    const load=road.congestion*f*f*(3-2*f);
    if(hold>0){
      hold-=dt;
      if(hold<=0||load===0){
        slow=null;hold=0;
        recovery=6+rand()*13;
      }
    }else if(load>0&&(recovery-=dt)<=0){
      // Let an existing queue drain before introducing another bottleneck.
      let queued=0;
      for(const c of cars)if(c.velocity<.34)queued++;
      if(queued>Math.max(3,road.duration*.10)){
        recovery=2+rand()*5;
        return load;
      }
      let distance=Math.min(road.duration*.19,4);
      const point=anchor+(rand()-.5)*distance;
      for(const c of cars){
        const d=Math.abs(c.p-point);
        if(d<distance&&c.velocity>.27){distance=d;slow=c;}
      }
      if(slow){
        hold=4.2+rand()*3.3;
        creep=rand()<.61?0:.09+.18*rand();
      }else recovery=.5;
    }
    return load;
  }
  function advance(dt,volume,pace){
    const load=road.congestion?pressure(dt,volume):0;
    let front=Infinity,leader=0,foot=0,moved=0;
    for(const c of cars){
      const v=c.velocity,free=c.speed*pace;
      // Use the leader's state at the start of this step. Exclude its body
      // but retain the standstill clearance in the IDM net gap.
      const available=Math.max(0,front-c.p-foot);
      const rest=.12;
      const desired=rest+Math.max(0,v*(c.headway+(v-leader)*c.closing));
      const accel=c.accel*(1-(v/free)**4-(desired/(available+rest))**2);
      const limit=c===slow?(mix(free,creep,load)-v)/dt:Infinity;
      const a=Math.max(-.42,Math.min(accel,limit));
      // Ballistic integration, including a partial step when stopping.
      const travel=v+a*dt<0?-.5*v*v/a:dt*(v+.5*a*dt);
      const clearance=available+moved;
      moved=Math.min(travel,clearance);
      c.velocity=travel>clearance?Math.min(leader,moved/dt):Math.max(0,v+a*dt);
      const braking=c.velocity<v-.10*dt||c.velocity<.075;
      c.brake+=(+braking-c.brake)*(1-Math.exp(-dt*(braking?7:3)));
      front=c.p;leader=v;foot=c.footprint;
      c.p+=moved;
    }
    while(cars[0]?.p>road.duration)cars.shift();
    wait-=dt;
    const last=cars.at(-1);
    const room=last?last.p-last.footprint:Infinity;
    // A blocked arrival waits upstream instead of appearing inside a queue.
    const upstream=last&&last.velocity<.33 ? .92 : .38;
    if(wait<=0&&room>upstream&&cars.length<laneLimit){
      const c=car(0,pace);
      if(last)c.velocity=Math.min(c.velocity,room/c.headway,last.velocity+.17);
      cars.push(c);wait=interval(volume);
    }
  }
  function step(dt,volume,pace){
    const n=Math.ceil(dt/.1);
    for(let i=0;i<n;i++)advance(dt/n,volume,pace);
  }
  function populate(volume,pace){
    cars.length=0;hold=0;slow=null;
    const speed=.92*pace*cruise;
    let p=road.duration-interval(volume)*arrival()*speed;
    while(p>=0&&cars.length<laneLimit){
      const c=car(p,pace);
      cars.push(c);
      p-=Math.max(c.footprint+.35,interval(volume)*speed);
    }
    wait=arrival()*interval(volume);
    // Start with some traffic already responding to its leaders.
    recovery=rand()*9;
    const warmup=volume>1.05&&road.congestion?220:20;
    for(let i=0;i<warmup;i++)advance(.1,volume,pace);
  }
  return {dir,road,cars,populate,step};
}

export function roadFlow(survey,seed=Math.floor(Math.random()*4294967296),camera){
  const lanes=[];
  for(const [i,road] of survey.roads.entries()){
    for(const dir of road.direction?[road.direction]:[-1,1]){
      const stream=seed^Math.imul(i*2+(dir===1?2:1),0x9e3779b1);
      for(let k=0;k<road.lanes;k++)
        lanes.push(trafficLane(road,dir,k,stream^Math.imul(k,0x85ebca6b)));
    }
  }
  // No active road is starved when several approaches fill up together.
  const buffer=new Float32Array(lanes.length*laneLimit*12);
  function pace(volume){return 1-.14*clamp((volume-1)/.43);}
  let last,priorVolume,dayCount;
  return {buffer,get dayCount(){return dayCount;},sample(time,volume,light,day=false){
    let count=0;
    dayCount=0;
    const reset=last==null||time<last||Math.abs(volume-priorVolume)>.18;
    const elapsed=reset?0:time-last;
    const dt=Math.min(.25,elapsed);
    const paceFactor=pace(volume);
    last=time;priorVolume=volume;
    for(const lane of lanes){
      const {dir,road}=lane;
      if(reset)lane.populate(volume,paceFactor);
      else if(dt>0)lane.step(dt,volume,paceFactor);
      if(day&&!road.daylight)continue;
      if(road.daylight)dayCount+=lane.cars.length;
      const white=dir===road.toward;
      for(let n=0;n<lane.cars.length;n++){
        const c=lane.cars[n];
        const at=dir>0?c.p:road.duration-c.p;
        const span=road.spans.find(a=>a.at+a.dt>=at)??road.spans.at(-1);
        const t=clamp((at-span.at)/span.dt);
        const r=span.r+span.dr*t,scale=span.s+span.ds*t;
        const ax=mix(span.enter[0],span.exit[0],t),ay=mix(span.enter[1],span.exit[1],t);
        const magnitude=Math.hypot(ax,ay)||1;
        const dx=ax*dir/magnitude,dy=ay*dir/magnitude;
        const offset=r*c.side;
        const laneWidth=r/road.lanes;
        const i=count++*12;
        const x=span.x+span.dx*t-dy*offset,y=span.y+span.dy*t+dx*offset;
        // Measure the distance actually travelled, including following,
        // perspective and lane curvature. Twilight draws twice per tick.
        if(c.projected==null)c.projected=c.velocity*span.len/span.dt;
        else if(elapsed>0)c.projected=Math.hypot(x-c.x,y-c.y)/elapsed;
        c.x=x;c.y=y;
        buffer[i]=x;buffer[i+1]=y;
        buffer[i+2]=dx;buffer[i+3]=dy;
        const edge=clamp(Math.min(c.p,road.duration-c.p)/.67);
        const fade=edge*edge*(3-2*edge);
        if(day){
          // Unproject the tangent into the local road plane before sizing
          // a car. Keep a minimum apparent pitch for subpixel roof coverage
          // near the horizon. The survey already accounts for perspective.
          const slope=camera?(y-camera.horizon)/camera.focal:.14;
          const pitch=.19+.43*clamp(2*slope);
          const foreshortening=1/Math.sqrt(dx*dx+(dy/pitch)**2);
          const rear=lane.cars[n+1];
          const clearance=rear ? (c.p-rear.p)*span.len/span.dt : Infinity;
          const body=Math.min(16,3.25*r,5.6*laneWidth,(.24+.76*scale)*(8.7+.37*c.extent));
          buffer[i+4]=Math.min(body*foreshortening,.84*clearance,c.p*span.len/span.dt);
          buffer[i+5]=Math.min(2.2,.18*body,.86*laneWidth,r-offset+.53);
          buffer[i+6]=light*road.daylight*fade;
          buffer[i+7]=0;
          buffer[i+8]=c.tint;buffer[i+9]=c.power;buffer[i+10]=pitch;
          buffer[i+11]=0;
          continue;
        }
        // Leave a dark gap behind every short exposure, even in a queue.
        const rear=lane.cars[n+1];
        const room=rear ? (c.p-rear.p)*span.len/span.dt : Infinity;
        buffer[i+4]=trailLength(c.projected,room);
        const width=scale*road.beam*(.96+.036*c.extent);
        const brake=white?0:c.brake;
        buffer[i+5]=Math.max(.58,Math.min(width,.34*r,.546*laneWidth))*(1+.07*brake);
        buffer[i+6]=light*road.gain*c.power*fade*(1+.36*brake);
        buffer[i+7]=road.reflection;
        buffer[i+8]=white ? .90+c.tint*.1 : 1;
        buffer[i+9]=white ? .94+.04*c.tint : (.07+.13*c.tint)*(1-.38*brake);
        buffer[i+10]=white ? 1-.27*c.tint : .04+.04*c.tint;
        buffer[i+11]=white?1:0;
      }
    }
    return count;
  }};
}

// The photographic guide is valid only for stationary subjects. Mark the
// surveyed pavement once during attachment, in the guide's top-down grid.
// This keeps the static luminance reconstruction from painting bare asphalt
// through a passing car. No additional texture or per-frame work.
export function excludeTraffic(guide,width,height,{roads}){
  if(guide.length!==width*height*4)throw Error("Unregistered traffic guide");
  for(const road of roads){
    if(!road.daylight)continue;
    for(const {x,y,dx,dy,len,r,dr,margin} of road.spans){
      const x0=Math.max(0,Math.floor(x+Math.min(0,dx)-margin));
      const x1=Math.min(width,Math.ceil(x+Math.max(0,dx)+margin));
      const y0=Math.max(0,Math.floor(y+Math.min(0,dy)-margin));
      const y1=Math.min(height,Math.ceil(y+Math.max(0,dy)+margin));
      for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
        const u=i+.5-x,v=j+.5-y;
        const t=clamp((u*dx+v*dy)/(len*len));
        if((u-t*dx)**2+(v-t*dy)**2<=(r+t*dr+.5)**2)
          guide[4*(j*width+i)+3]=0;
      }
    }
  }
}
