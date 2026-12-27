// The server locks each footprint once. Camera, hints and damage all read
// the same world coordinates, including both end caps of a charge.
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function threatened(s,w,p){
  if(w.kind==='transition')return false;
  if(w.kind==='fire'){
    const inside=o=>distance(p,o)<=o.radius;
    return !s.platforms.some(inside)&&!w.refuges?.some(inside);
  }
  if(!Number.isFinite(w.endX))return distance(w,p)<=w.radius;
  const x=w.endX-w.x,z=w.endZ-w.z;
  const f=Math.max(0,Math.min(1,((p.x-w.x)*x+(p.z-w.z)*z)/(x*x+z*z||1)));
  return Math.hypot(w.x+x*f-p.x,w.z+z*f-p.z)<=w.radius;
}

const labels=['← 向左','→ 向右','↑ 向前','↓ 后退','↖ 左前','↗ 右前','↙ 左后','↘ 右后'];
const directions=[[-1,0],[1,0],[0,1],[0,-1],[-1,1],[1,1],[-1,-1],[1,-1]];
const dangers={arrow:'躲箭雨',rock:'躲落石',charge:'躲冲锋',current:'躲水柱',fire:'上石台',flame:'躲烈焰',
  clone:'躲移形',web:'躲蛛网',poison:'躲毒液'};
const hot=(s,q)=>s.lava.some(o=>Math.abs(q.x-o.x)<=o.width/2&&Math.abs(q.z-o.z)<=o.depth/2);
const trapped=(s,p)=>s.mobs?.find(e=>e.kind==='cage'&&e.player===p.id&&e.hp>0);

// Pillars use a cross of solid voxels. Inflate each by the walker's .27
// half-width so a path grazing a corner cannot pass through it.
export function walkable(s,q){
  if(Math.max(Math.abs(q.x),Math.abs(q.z))>14)return false;
  if(s.gaps.some(o=>!o.bridged&&Math.abs(o.x-q.x)<=.5&&Math.abs(o.z-q.z)<=.5))return false;
  return !s.pillars.some(o=>{
    const x=Math.abs(o.x-q.x),z=Math.abs(o.z-q.z);
    return Math.min(x,z)<=.77&&Math.max(x,z)<=o.radius+.77;
  });
}

// Evaluate only directions the player can actually input from this yaw.
// Check along the path, not just the endpoint. A player inside lava or a
// warning may leave it, but cannot be steered back through it.
export function escapeRoute(s,p,now=s.now,yaw=p?.yaw||0){
  if(!p||p.hp<=0)return {state:'none'};
  if(p.webUntil>now)return {state:'web'};
  if(trapped(s,p))return {state:'cage'};
  // Legacy announcements may contain only text, without a locked footprint.
  if(!Number.isFinite(p.x)||!Number.isFinite(p.z)||!s.lava||!s.pillars)return {state:'none'};
  const marks=s.warnings.filter(w=>w.kind&&w.kind!=='transition'&&Number.isFinite(w.at));
  if(!marks.length)return {state:'none'};
  const at=Math.min(...marks.map(w=>w.at));
  const steps=Math.floor((at-now)/50);
  const current=s.hard&&marks.find(w=>w.kind==='current');
  const pull=current?(p.loadout?.includes('needle') ? .028 : .07):0;
  const avoid=marks.filter(w=>!threatened(s,w,p)&&w.kind!=='fire');
  const inLava=hot(s,p);
  const unsafe=q=>hot(s,q)||marks.some(w=>threatened(s,w,q));
  // On hard mode, the current still drags a stationary player each tick.
  function drift(q){
    const d=distance(q,current);
    if(d<=1||d>=10)return;
    q.x+=pull*(current.x-q.x)/d;
    q.z+=pull*(current.z-q.z)/d;
  }
  function canStay(q,left){
    if(unsafe(q))return false;
    if(!pull)return true;
    const end={...q};
    while(left-->0){
      drift(end);
      if(!walkable(s,end))return false;
    }
    return !unsafe(end);
  }
  if(walkable(s,p)&&canStay(p,steps-1))return {state:'hold'};
  const cos=Math.cos(yaw),sin=Math.sin(yaw);
  let best;
  for(const [i,[side,forward]] of directions.entries()){
    const scale=1/Math.hypot(side,forward);
    const dx=(side*cos-forward*sin)*scale,dz=(-side*sin-forward*cos)*scale;
    const q={x:p.x,z:p.z};
    let lava=inLava;
    const clear=()=>{
      if(!walkable(s,q)||avoid.some(w=>threatened(s,w,q)))return false;
      if(hot(s,q))return lava;
      lava=false;
      return true;
    };
    for(let tick=1;tick<=steps&&(!best||tick<best.tick);tick++){
      const d=(p.crouch?1.65:5.5)*.05*(p.slowUntil>now+tick*50 ? .5 : 1);
      q.x+=dx*d;
      if(!clear())break;
      q.z+=dz*d;
      if(!clear())break;
      if(pull&&tick<steps){
        drift(q);
        if(!clear())break;
      }
      if(canStay(q,steps-1-tick)){
        best={state:'move',...q,dx,dz,tick,label:labels[i]};
        break;
      }
    }
  }
  return best||{state:'blocked'};
}

export function warningHint(s,p,yaw,now=s.now){
  const route=escapeRoute(s,p,now,yaw);
  if(route.state==='none')return '';
  const w=s.warnings.find(o=>o.kind!=='transition');
  const countdown=w?' · '+(Math.max(0,w.at-now)/1000).toFixed(1)+'秒':'';
  if(route.state==='web')return '近战破网脱困'+countdown;
  if(route.state==='cage')return '攻击骨牢脱困'+countdown;
  if(route.state==='hold')return '已安全 · 保持位置'+countdown;
  if(route.state==='blocked')return '暂无安全路线'+countdown;
  return route.label+(w.kind==='clone'&&s.hard?'躲骨牢':dangers[w.kind]||'躲避')+countdown;
}
