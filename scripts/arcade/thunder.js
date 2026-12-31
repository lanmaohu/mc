// Four non-solid conductors, two stone platforms per row. From anywhere in
// [-7,7]² the farthest walk to *either* row is hypot(3.5, 9.4) - 2 < 8.04
// blocks. Straight paths have no gaps or colliders. At 5.5 blocks/sec that
// leaves over half a second to react, including before the second wave.
const HALF=7, RADIUS=1.4;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const inside=(p,zone)=>distance(p,zone)<=zone.radius;
const circles=sites=>sites.map(([x,z])=>({x,z,radius:2}));
const alive=p=>!!p&&p.hp>0&&!p.out&&!p.left&&!p.returned&&p.online!==false;
const health=count=>1200+800*(count-1);

export function thunderSetup(m){
  const s=m.journey;
  const hp=health(s.count);
  Object.assign(s.boss,{name:'鸣雷大王',move:'thunder',x:0,z:0,hp,maxHp:hp});
  s.gaps=[];
  s.pillars=[];
  s.platforms=[];
  s.thunder={
    half:HALF,pillars:circles([[0,-5],[5,0],[0,5],[-5,0]]),
    platforms:circles([[-3.5,-2.4],[3.5,-2.4],[-3.5,2.4],[3.5,2.4]]),
    phase:'ready',nextAt:s.until,target:'',lit:-1,brokenUntil:0,last:'',wave:0,
    cursor:0,column:s.seed%4,pair:(s.seed>>>2)%2,breaks:0
  };
  for(const p of m.players){
    p.z=6;
    p.yaw=Math.atan2(p.x,p.z);
  }
}

function phase(s,name,ms,warning){
  const t=s.thunder;
  t.phase=name;
  t.nextAt=s.boss.castAt=s.now+ms;
  s.warnings=warning?[{...warning,at:t.nextAt,windup:ms}]:[];
}

export function thunderStart(m){
  const s=m.journey;
  s.boss.hp=s.boss.maxHp=health(s.count);
  s.until=s.now+180000;
  s.startedAt=s.now;
  phase(s,'ready',1500);
}

export function thunderDamage(m,amount){
  const s=m.journey;
  // Direct weapon input precedes the journey tick by one physics frame.
  const armored=s.thunder&&Math.max(s.now,m.time??0)>=s.thunder.brokenUntil;
  return armored?amount*3/10:amount;
}

// Keep the mark rotation stable by seat, skipping absent or defeated seats.
// Try the next distinct, reachable pillar first. At least one is always
// within hypot(7,2) blocks, so the route to the capture circle is <= 5.29.
function mark(m,party){
  const s=m.journey,t=s.thunder;
  const seats=m.players.length;
  for(let i=0;i<seats;i++){
    const p=m.players[t.cursor];
    t.cursor=(t.cursor+1)%seats;
    if(!alive(p)||!party.includes(p))continue;
    const order=t.pillars.map((_,j)=>(t.column+j)%4);
    const choices=order.filter(j=>distance(p,t.pillars[j])<=9);
    t.lit=choices.find(j=>!inside(p,t.pillars[j]))??choices[0];
    t.column=(t.lit+1)%4;
    t.target=p.id;
    s.casts++;
    phase(s,'mark',2000,{kind:'mark',text:'引雷到亮柱',player:p.id,x:p.x,z:p.z,radius:RADIUS});
    return;
  }
  t.target='';
  t.lit=-1;
  phase(s,'ready',50); // all seats may be waiting to revive
}

function lock(m,party){
  const s=m.journey,t=s.thunder;
  const p=party.find(q=>q.id===t.target&&alive(q));
  // Never pass a partially elapsed telegraph to a replacement player.
  if(!p)return mark(m,party);
  const w=s.warnings[0];
  w.x=p.x;
  w.z=p.z;
  if(s.now<t.nextAt)return;
  phase(s,'locked',1000,{kind:'thunder',text:'雷击锁定 · 离开红圈',player:p.id,x:p.x,z:p.z,radius:RADIUS});
}

function strike(m,party,ctx){
  const s=m.journey,t=s.thunder,w=s.warnings[0];
  const marked=party.find(p=>p.id===t.target&&alive(p));
  const broken=marked&&inside(w,t.pillars[t.lit])&&!inside(marked,w);
  if(broken){
    t.brokenUntil=s.now+6000;
    t.breaks++;
  }
  t.last=broken?'broken':'missed';
  for(const p of party)if(alive(p)&&inside(p,w))ctx.hurt(m,p,25,true,s.boss);
  phase(s,'rest',4000);
}

function warnWave(s,wave){
  const t=s.thunder;
  t.target=t.last='';
  t.lit=-1;
  t.wave=wave;
  s.platforms=t.platforms.slice(t.pair*2,t.pair*2+2);
  t.pair=1-t.pair;
  s.casts++;
  phase(s,'wave',2000,{kind:'fire',thunder:true,wave,x:0,z:0,radius:10,
    text:wave===2?'再踏光 · 换另一对石台':'踏光避浪 · 站稳亮台'});
}

function resolveWave(m,party,ctx){
  const s=m.journey,t=s.thunder;
  for(const p of party){
    if(!alive(p))continue;
    const grounded=p.grounded!==false&&Math.abs(p.y-.5)<=.01;
    if(!grounded||!s.platforms.some(o=>inside(p,o)))ctx.hurt(m,p,20,true,s.boss);
  }
  if(t.wave===1&&s.boss.hp*2<=s.boss.maxHp)return warnWave(s,2);
  s.platforms=[];
  t.wave=0;
  phase(s,'cooldown',2000);
}

export function thunderTick(m,party,ctx){
  const s=m.journey,t=s.thunder;
  if(s.phase!=='fight')return;
  if(s.boss.hp*2<=s.boss.maxHp)s.boss.phase=2;
  if(t.phase==='mark')return lock(m,party);
  if(s.now<t.nextAt)return;
  switch(t.phase){
    case 'ready':
    case 'cooldown':return mark(m,party);
    case 'locked':return strike(m,party,ctx);
    case 'rest':return warnWave(s,1);
    case 'wave':return resolveWave(m,party,ctx);
  }
}

// A movement hint is computed solely from the published geometry. Aim
// toward the centre when the player has no preferred escape direction.
export function thunderGoal(s,p){
  const t=s.thunder;
  if(!t||!alive(p))return null;
  if(t.phase==='mark'&&t.target===p.id){
    const pole=t.pillars[t.lit];
    return inside(p,pole)?null:pole;
  }
  if(t.phase==='locked'){
    const w=s.warnings[0];
    if(!inside(p,w))return null;
    const d=distance(p,w);
    const length=Math.hypot(w.x,w.z);
    const dx=d?(p.x-w.x)/d:length?-w.x/length:1;
    const dz=d?(p.z-w.z)/d:length?-w.z/length:0;
    const step=w.radius+.5;
    const goal={x:w.x+dx*step,z:w.z+dz*step};
    if(Math.max(Math.abs(goal.x),Math.abs(goal.z))<=t.half)return goal;
    return {x:w.x-w.x/length*step,z:w.z-w.z/length*step};
  }
  if(t.phase==='wave'){
    const nearest=s.platforms.reduce((a,b)=>distance(p,a)<distance(p,b)?a:b);
    return inside(p,nearest)?null:nearest;
  }
  return null;
}
