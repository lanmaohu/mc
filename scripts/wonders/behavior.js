import { isSolidBlockId } from '../voxelTerrain.js';

const clamp=n=>Math.max(0,Math.min(1,n));
const ease=n=>n*n*(3-2*n);
const mix=(a,b,f)=>a+(b-a)*f;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);

// A site remains authoritative for its discovery. These small excursions are
// local to the observer and expire when its chunk unloads.
export const animalKinds=new Set(['fox','deer','wings','turtle','beetle','moon']);

function guide(m,dt,x,z,near) {
  m.goal??=-7;
  m.pause=Math.max(0,(m.pause??0)-dt);
  const gap=Math.hypot(x-m.x,z);
  if(m.x===m.goal && !m.pause && near && gap<(m.x===-7?3.2:2.35)) {
    m.goal=Math.min(-1.15,m.goal+2.95);
  }
  const before=m.x;
  m.x=Math.min(m.goal,m.x+dt*3.25);
  if(before!==m.goal && m.x===m.goal) m.pause=1.15;
  m.running=m.x<m.goal;
  m.lookBack=near && !m.running && m.x>-7 && x<m.x+.4;
}

function canStand(read,x,z) {
  x=Math.round(x); z=Math.round(z);
  return isSolidBlockId(read(x,0,z)) && !read(x,1,z) && !read(x,2,z);
}

function walk(m,dt,x,z,read,t,visible) {
  const gap=visible ? Math.hypot(x-m.x,z-m.z) : Infinity;
  if (!visible) m.flee=0;
  if(m.flee>0) m.flee=Math.max(0,m.flee-dt);
  const panic=m.flee>0;
  if(!m.target || m.until<t || panic!==m.panic || !canStand(read,m.target.x,m.target.z)) {
    const angle=panic?Math.atan2(m.x-x,m.z-z):t*.71;
    m.target={x:0,z:0};
    for(const off of [0,.69,-.69,1.42,-1.42,2.3,-2.3]) {
      const u=(panic?1.85:1.12)*Math.sin(angle+off);
      const v=(panic?1.85:1.12)*Math.cos(angle+off);
      if(!canStand(read,u,v) || !canStand(read,(m.x+u)/2,(m.z+v)/2)) continue;
      if(panic && Math.hypot(x-u,z-v)<=gap) continue;
      m.target={x:u,z:v};
      break;
    }
    m.until=t+(panic?1.35:3.7);
    m.panic=panic;
  }
  const d=distance(m,m.target);
  const step=Math.min(1,(panic?3.6:.42)*dt/Math.max(.001,d));
  const u=mix(m.x,m.target.x,step),v=mix(m.z,m.target.z,step);
  if(!canStand(read,u,v)) {m.target=null;m.moving=false;return;}
  m.moving=d>.02;
  if(m.moving && (panic||gap>3.3)) m.yaw=Math.atan2(u-m.x,v-m.z);
  else if(gap<4) m.yaw=Math.atan2(x-m.x,z-m.z);
  m.x=u;m.z=v;
}

function butterflies(m,p,flowers,dt,near) {
  if(near && !m.inside) m.startle=1.32;
  m.inside=near;
  m.startle=Math.max(0,(m.startle??0)-dt);
  m.scatter=mix(m.scatter??0,m.startle>0?1:0,1-Math.exp(-(m.startle?5:1.55)*dt));
  if(m.count!==flowers?.size || !m.targets) {
    m.count=flowers?.size;
    m.targets=Array.from(flowers?.values()??[]).filter(f=>
      Math.hypot(f.x-p.x,f.z-p.z)<4.45 && Math.abs(f.y-p.y-1.5)<1.6);
  }
}

export function butterflyPoint(m,p,t,i) {
  const phase=t*.33+i*1.71, n=Math.floor(phase);
  const list=m?.targets??[],f=ease(phase-n);
  const point=j=>list[(j+i*3)%list.length]??{
    x:p.x+2*Math.sin(j*2.2),y:p.y+1.65,z:p.z+1.84*Math.cos(j*2.2)};
  const a=point(n),b=point(n+1),s=m?.scatter??0;
  return [mix(a.x,b.x,f)-p.x+Math.cos(i*2.4)*2.55*s,
    mix(a.y,b.y,f)-p.y-.11+.59*Math.sin(f*Math.PI)+.09*Math.sin(i+t*4)+s*(.75+i*.11),
    mix(a.z,b.z,f)-p.z+Math.sin(i*2.4)*2.55*s];
}

function turtle(m,p,t,read) {
  const wave=.5+.5*Math.sin(t*.52);
  m.tuck=ease(clamp((.44-wave)*3));
  m.rise=ease(clamp((wave-.45)*2.1));
  // The ore is a real, mineable block. Swim in place until it is removed.
  const range=p.showOre ? .09 : .94;
  const x=Math.sin(t*.42)*range,z=Math.cos(t*.42)*range*.56;
  const shallow=read(Math.round(x),0,Math.round(z))===8 && !read(Math.round(x),1,Math.round(z));
  m.x=p.showOre||shallow?x:0;
  m.z=p.showOre||shallow?z:0;
  m.y=p.showOre ? .07*(m.rise-1):.23*m.rise-.48*(1-m.rise);
  m.yaw=.45*Math.sin(t*.41);
}

function beetle(m,t,read) {
  const u=t%10;
  const side=canStand(read,1,0)?1:canStand(read,-1,0)?-1:.35;
  m.leaf=side;
  const flight=clamp((u-2.3)/2.2)-clamp((u-7)/2.1);
  m.airborne=flight>0 && flight<1;
  m.perched=flight===1;
  m.x=side*mix(.32*Math.sin(Math.min(u,2.3)*1.36),1,ease(flight));
  m.y=.18+.53*flight+.68*Math.sin(flight*Math.PI);
  m.z=.25*Math.sin(u*Math.PI/5)*(1-flight);
}

export function stepAnimal(m,p,t,dt,viewer,read,flowers) {
  m.x??=p.kind==='fox'?-7:0;
  m.z??=0;
  const x=viewer.x-p.x,z=viewer.z-p.z,gap=Math.hypot(x,z);
  const near=Math.abs(viewer.y-p.y-2.25)<2.2 && !viewer.hidden;
  if(p.kind==='fox') {
    guide(m,dt,x,z,near);
  } else if(p.kind==='deer') {
    if(near && !viewer.crouching && gap<5 && viewer.closing>3.3) m.flee=2.3;
    walk(m,dt,x,z,read,t,near);
  } else if(p.kind==='wings') {
    butterflies(m,p,flowers,dt,near && gap<2.8);
  } else if(p.kind==='turtle') turtle(m,p,t,read);
  else if(p.kind==='beetle') beetle(m,t,read);
  else if(p.kind==='moon') {
    const u=t%4;
    m.hop=u<2?Math.abs(Math.sin(u*Math.PI)):0;
    m.nibble=u>=2 ? .22+.055*Math.sin(12*t):0;
    m.alpha=ease(clamp((1-viewer.phase)/.065));
    const target=Math.sin(Math.floor(t/4)*1.7)*.85;
    const last=Math.sin((Math.floor(t/4)-1)*1.7)*.85;
    const x=mix(last,target,ease(clamp(u/2)));
    m.x=canStand(read,x,0)?x:0;
  }
  return m;
}
