// Geometry shared by local targeting and the authoritative 20 Hz simulation.
export const dist = (a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export const cell = v=>({x:Math.round(v.x),y:Math.round(v.y),z:Math.round(v.z)});
export const add=(v,d,t)=>({x:v.x+d.x*t,y:v.y+d.y*t,z:v.z+d.z*t});
export const look = (yaw,pitch=0)=>({x:-Math.sin(yaw)*Math.cos(pitch),y:Math.sin(pitch),z:-Math.cos(yaw)*Math.cos(pitch)});
export const eye = p=>({...position(p),y:p.y+(p.crouch?1.24:1.55)});
export const position=({x,y,z})=>({x,y,z});

const arrows=['↑','↗','→','↘','↓','↙','←','↖'];
export function bearing(p,goal,yaw=p.yaw){
  if(!goal)return '';
  const distance=Math.round(Math.hypot(p.x-goal.x,p.z-goal.z));
  if(distance<1)return '已到';
  const angle=yaw-Math.atan2(p.x-goal.x,p.z-goal.z);
  return arrows[(Math.round(angle*4/Math.PI)%8+8)%8]+distance+'格';
}
export const clamp=(x,l,h)=>Math.min(h,Math.max(l,x));
export const direction = yaw=> Math.abs(Math.sin(yaw))>Math.abs(Math.cos(yaw))
  ? {x:-Math.sign(Math.sin(yaw)),z:0} : {x:0,z:-Math.sign(Math.cos(yaw))};
export const coord = ({x,y,z})=>[x,y,z].join(',');

// Voxel DDA. Cross one face at a time so a block placement can never be diagonal.
export function ray(origin,d,length,solid) {
  let here=cell(origin), before, t=0;
  const next={}, step={};
  for(const axis of ['x','y','z']){
    step[axis]=Math.sign(d[axis]);
    next[axis]=d[axis]?(here[axis]+.5*step[axis]-origin[axis])/d[axis]:Infinity;
  }
  while(t<=length){
    const type=solid(here.x,here.y,here.z);
    if(type)return {hit:here,before,t,type};
    const axis=next.x<next.y?(next.x<next.z?'x':'z'):(next.y<next.z?'y':'z');
    t=next[axis]; next[axis]+=Math.abs(1/d[axis]);
    before=here;here={...here,[axis]:here[axis]+step[axis]};
  }
  return null;
}

export function facing(p,solid,n=1) {
  const d=direction(p.yaw);
  const target=ray(eye(p),look(p.yaw,p.pitch),4.5,solid);
  const under=cell({...position(p),y:p.y-.5});
  let start=target?.before;
  if(n>1 || !target || (target.hit.y===under.y && p.pitch>-.65)){
    let c={...under};
    for(let i=1;i<=3;i++){
      c={x:c.x+d.x,z:c.z+d.z,y:under.y};
      if(!solid(c.x,c.y,c.z)){start=c;break;}
    }
  }
  return {target,start,dir:d};
}
export function lineOfSight(a,b,solid) {
  const v=eye(a), w={x:b.x,y:b.y+.9,z:b.z};
  const len=dist(v,w)||1;
  return !ray(v,{x:(w.x-v.x)/len,y:(w.y-v.y)/len,z:(w.z-v.z)/len},len-.05,solid);
}
export function pick(a,targets,solid,reach){
  const o=eye(a), v=look(a.yaw,a.pitch);
  let best, nearest=reach;
  for(const t of targets){
    const h=t.height||1.8, x=t.x-o.x, z=t.z-o.z, len=Math.hypot(x,z);
    const f=x*v.x+z*v.z;
    if(f<=0 || len>nearest || !lineOfSight(a,t,solid))continue;
    const off=Math.abs(x*v.z-z*v.x)/Math.max(.01,Math.cos(a.pitch));
    const py=o.y+Math.tan(a.pitch)*len;
    if(off<(t.radius||.53)+len*.03&&py>=t.y-.25&&py<t.y+h+.25){best=t;nearest=len;}
  }
  return best;
}

const CORNERS=[[-.27,-.27],[-.27,.27],[.27,-.27],[.27,.27]];
export function obstructed(terrain,x,y,z,height=1.78){
  return CORNERS.some(([dx,dz])=>{
    for(let j=Math.floor(y+.5001);j<=Math.floor(y+height+.4999);j++){
      if(terrain(Math.round(x+dx),j,Math.round(z+dz)))return true;
    }
    return false;
  });
}
export function move(p,input,terrain,m,boost) {
  const v=look(input.yaw), norm=Math.max(1,Math.hypot(input.forward,input.side));
  p.yaw=input.yaw;p.pitch=input.pitch;
  const slow=p.crouch=!!input.crouch;
  const h=slow?1.46:1.78;
  const haste=m.ruleState && p.speedUntil>m.time ? 1+p.speedPct/100 : 1;
  const speed=(slow?1.65:5.5)*.05/norm*(p.slowUntil>m.time ? .5 : 1)*haste;
  const vx=(v.x*input.forward-v.z*input.side)*speed;
  const vz=(v.z*input.forward+v.x*input.side)*speed;
  if(input.jump){
    if(p.grounded){p.vy=8.8;p.extra=false;}
    else if(boost?.()) {p.vy=8.8;p.extra=true;}
    input.jump=false;
  }
  // Edge assistance acts on voluntary steps only. Never cancel the push
  // component, even when the player is crouching or pressing another key.
  const guard=p.grounded&&(slow||(m.mode==='bed'&&p.safeEdge));
  function step(axis,amount,guard){
    const steps=Math.ceil(Math.abs(amount)/.16);
    for(let j=0;j<steps;j++){
      const x=p.x+(axis==='x'?amount/steps:0),z=p.z+(axis==='z'?amount/steps:0);
      if(obstructed(terrain,x,p.y,z,h))break;
      if(guard&&!obstructed(terrain,x,p.y-.08,z,.08))break;
      p[axis]+=amount/steps;
    }
  }
  for(const [axis,amount,push] of [['x',vx,p.kx||0],['z',vz,p.kz||0]]){
    if(guard&&push){
      step(axis,amount,true);
      step(axis,push,false);
    }else step(axis,amount+push,guard);
  }
  for(const k of ['kx','kz'])p[k]=Math.abs(p[k]||0)>.01?p[k]*.71:0;
  p.vy=Math.max(-23,(p.vy||0)-1.2);
  p.grounded=false;
  const dy=p.vy*.05, count=Math.ceil(Math.abs(dy)/.2);
  for(let i=0;i<count;i++){
    const y=p.y+dy/count;
    if(obstructed(terrain,p.x,y,p.z,h)){
      if(dy<0){p.y=Math.round(p.y-.5)+.5;p.grounded=true;p.extra=false;}
      p.vy=0;break;
    }
    p.y=y;
  }
  if(m.mode==='bed'){
    p.x=clamp(p.x,-34,34);p.z=clamp(p.z,-24,24);
  }
}
