import { relicEffect } from './relics.js';
import { lockCast, resolveChallenge, supplyAir, hazardLoss } from './challenges.js';
import { escapeRoute, threatened, walkable } from './journeySafety.js';
export { threatened };

// Journey combat uses the same fixed 50 ms clock as movement and the server.
// A warning stores its final geometry; neither the impact nor the renderer
// tracks a moving target once the wind-up has begun.
const STEP = 50;
const WINDUP = 1500;
const RECOVERY = 2000;
const LIMIT = 6;
const dist = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const clamp = x => Math.max(-14,Math.min(x,14));
const living = q => q && q.hp>0 && !q.left && q.online!==false;
const nearest = (list,from) => list.reduce((a,b)=>!a || dist(b,from)<dist(a,from)?b:a,null);

export function bossSetup(m) {
  const s=m.journey;
  s.hard=m.difficulty==='hard'||!!s.hard;
  s.mobs=[];
  s.safeAt=0;
  s.combo=null;
  s.boss.enraged=false;
  s.boss.armorUntil=0;
  // Extra refuge at the rim keeps even the corners within a normal walk of
  // safety during the 1.5 second wind-up. Leave the marked bridges clear.
  if(s.stage===5||s.stage===7){
    // The lava bands divide stage five into disconnected walkable strips.
    if(s.stage===5)for(const x of [-6,6])s.platforms.push({x,z:0,radius:1.5});
    for(const x of [-13,13])s.platforms.push({x,z:0,radius:1.5});
    for(const x of [-12,12])for(const z of [-12,12])s.platforms.push({x,z,radius:2});
    for(const x of [-4,4])for(const z of [-12,12])s.platforms.push({x,z,radius:1.6});
  }
}

export function fightStart(m) {
  const s=m.journey;
  s.boss.castAt=s.now+8000;
  s.boss.attackAt=s.now+1500;
  if(s.stage===4)split(s);
}

function split(s) {
  const b=s.boss,sites=[[-5,-5],[5,-5],[0,5]];
  b.revealUntil=0;
  [b.x,b.z]=sites.splice((s.seed+s.casts)%3,1)[0];
  s.clones=sites.map(([x,z])=>({
    id:'clone'+s.serial++,kind:'clone',name:b.name,x,y:b.y,z,
    hp:b.hp,maxHp:b.maxHp,shadow:false
  }));
}

function sweep(s) {
  s.combo=null;
  s.warnings=[];
  s.mobs=[];
  s.clones=[];
  s.webs=[];
  s.boss.armorUntil=0;
}

export function bossCleanup(m) {
  sweep(m.journey);
  for(const p of m.players)p.webUntil=0;
}

export function bossDamage(m,e,amount) {
  const s=m.journey;
  if(e===s.boss && s.boss.armorUntil>s.now && s.mobs.some(q=>q.kind==='stone'&&q.hp>0)){
    return Math.max(1,Math.round(amount*.65));
  }
  return Math.max(1,Math.round(amount));
}

function mark(s,kind,text,p,radius,extra={}) {
  s.warnings.push({kind,text,x:p.x,z:p.z,radius,at:s.now+WINDUP,...extra});
}

function line(s,aim,kind,text) {
  const b=s.boss, dx=aim.x-b.x,dz=aim.z-b.z,len=Math.hypot(dx,dz);
  const ux=len?dx/len:0,uz=len?dz/len:1;
  const edgeX=ux?(Math.sign(ux)*14-b.x)/ux:Infinity;
  const edgeZ=uz?(Math.sign(uz)*14-b.z)/uz:Infinity;
  const reach=Math.min(edgeX,edgeZ);
  let stop=reach;
  for(const p of s.pillars){
    const x=p.x-b.x,z=p.z-b.z;
    const projection=x*ux+z*uz;
    const side=x*uz-z*ux;
    if(projection<=0||Math.abs(side)>p.radius+.5)continue;
    const entry=projection-Math.sqrt(Math.max(0,(p.radius+.5)**2-side**2));
    stop=Math.min(stop,Math.max(0,entry));
  }
  mark(s,kind,text,b,1.5,{endX:b.x+ux*stop,endZ:b.z+uz*stop,width:3,collision:stop<reach});
}

function warn(s,party,kind,secondary=false) {
  const b=s.boss,aim=party[s.casts%party.length];
  switch(kind){
    case 'rock':
      for(const [i,[x,z]] of [[0,0],[-4,2],[4,-2]].entries()){
        const site=party[i]||{x:clamp(aim.x+x),z:clamp(aim.z+z)};
        mark(s,kind,'三处落石 · 离开光圈',site,2);
      }
      break;
    case 'charge':
      line(s,aim,kind,secondary?'再冲一次 · 横移避开':'横移躲避 · 引首领撞柱');
      break;
    case 'current':
      line(s,aim,kind,s.hard?'漩涡牵引 · 侧移躲水柱':'水流冲击 · 离开蓝纹');
      break;
    case 'clone':
      mark(s,kind,s.hard?'骨牢将落 · 横移避开':'分身移形 · 认准影子',aim,2);
      break;
    case 'web':
      for(const p of party)mark(s,kind,'蛛网将落 · 离开光圈',p,2);
      break;
    case 'poison':
      for(const p of party)mark(s,kind,'毒液喷洒 · 离开紫圈',p,1.8);
      break;
    case 'fire':
      mark(s,kind,'火浪将至 · 登上青色石台',{x:0,z:0},21);
      break;
    case 'flame':
      line(s,aim,kind,'烈焰冲锋 · 侧移再上石台');
      break;
  }
  // Validate before publishing. If a web/cage overlaps the next strike,
  // leave a full walk after it expires even if no teammate frees the player.
  let start=s.now;
  for(const p of party){
    const cage=s.mobs.find(e=>e.kind==='cage'&&e.player===p.id&&e.hp>0);
    start=Math.max(start,p.webUntil||0,cage?cage.until+STEP:0);
  }
  const future={...s,mobs:s.mobs.filter(e=>e.kind!=='cage')};
  for(const duration of [WINDUP,WINDUP*2]){
    for(const w of s.warnings){
      w.at=start+duration;
      w.windup=w.at-s.now;
    }
    const missed=party.filter(p=>escapeRoute(future,p,start).state==='blocked');
    // A pillar or open bridge can isolate a corner during an arena-wide
    // wave. Lock a small refuge there for this wave only, so camping that
    // corner cannot stall all subsequent casts for the rest of the party.
    if(kind==='fire'&&duration>WINDUP&&s.platforms.length&&missed.length){
      const wave=s.warnings[0];
      wave.refuges=missed.filter(p=>walkable(s,p)).map(p=>({x:p.x,z:p.z,radius:1}));
    }
    if(missed.every(p=>escapeRoute(future,p,start).state!=='blocked')){
      lockCast(s,s.warnings[0],party);
      if(secondary)for(const w of s.warnings)w.secondary=true;
      else{
        s.casts++;
        b.lastCast=s.now;
        b.castAt=s.now+(b.enraged?6000:8000);
      }
      return true;
    }
  }
  // No reachable solution (for example a player falling into a gap).
  // Retry before locking, never move a circle during a wind-up.
  s.warnings=[];
  if(secondary)s.combo.at=s.now+250;
  else b.castAt=s.now+250;
  return false;
}

// Name, health and base damage of the limited number of supporting enemies.
const adds={
  stone:['小石人',30,4],boar:['小野猪',18,3],skeleton:['骷髅兵',20,4],
  spider:['小蜘蛛',14,3],cage:['骨牢',20,0]
};

function summon(s,kind,at) {
  if(s.mobs.length>=LIMIT)return;
  const [name,hp]=adds[kind];
  const cage=kind==='cage';
  const e={id:'mob'+s.serial++,name,kind,hp,maxHp:hp,x:at.x,z:at.z,y:.5,
    until:s.now+(cage?4000:20000),attackAt:s.now+1800};
  if(cage)e.player=at.id;
  s.mobs.push(e);
}

function callPair(s,kind) {
  // New adds never pile up indefinitely if the players ignore them.
  if(s.mobs.some(e=>e.kind===kind&&e.hp>0))return;
  for(const side of [-1,1])summon(s,kind,{x:side*8,z:-7});
}

function resolve(m,party,ctx) {
  const s=m.journey,b=s.boss,marks=s.warnings,w=marks[0];
  s.warnings=[];
  if(w.kind==='transition'){
    if(b.phase===3)split(s);
    b.castAt=Math.max(s.now,s.safeAt);
    return;
  }
  s.safeAt=s.now+RECOVERY;
  const struck=new Set();
  for(const p of party){
    if(!marks.some(area=>threatened(s,area,p)))continue;
    struck.add(p.id);
    ctx.hurt(m,p,w.secondary?10:20,true,b);
    if(!living(p))continue;
    if(w.kind==='current')ctx.slide(m,p,w.endX-w.x,w.endZ-w.z,3);
    if(w.kind==='web'&&!(p.webImmuneUntil>s.now)&&!(p.webUntil>s.now)){
      p.webUntil=s.now+4000;
      s.webs.push({id:'web'+s.serial++,kind:'web',player:p.id,x:p.x,y:p.y,z:p.z,
        hp:2,maxHp:2,createdAt:s.now,cast:w.cast,until:p.webUntil});
    }
    if(w.kind==='clone'&&s.hard)summon(s,'cage',p);
  }
  resolveChallenge(s,w,party,struck);
  if(w.kind==='rock'||w.collision)b.stunUntil=s.now+3000;
  if(w.kind==='charge'||w.kind==='flame'){
    b.x=w.endX;b.z=w.endZ;
  }
  if(w.kind==='clone')split(s);
  if(s.dojo||!s.hard||w.secondary)return;
  if(w.kind==='rock'){
    callPair(s,'stone');
    if(!s.armorUsed){
      s.armorUsed=true;
      b.armorUntil=s.now+20000;
    }
  }
  if(w.kind==='charge')callPair(s,'boar');
  if(w.kind==='clone'||(s.stage===7&&w.kind==='fire'))callPair(s,'skeleton');
  if(w.kind==='web')callPair(s,'spider');
  const second={charge:'charge',web:'poison',flame:'fire'}[w.kind];
  if(second&&!b.enraged)s.combo={at:Math.max(s.safeAt,b.stunUntil),kind:second};
}

function follow(m,e,p,ctx) {
  const s=m.journey;
  if(dist(e,p)<1.45)return;
  const angle=Math.atan2(p.z-e.z,p.x-e.x);
  const speed=e.kind==='spider' ? .12 : .09;
  for(const offset of [0,.8,-.8,1.6,-1.6]){
    const x=e.x+Math.cos(angle+offset)*speed,z=e.z+Math.sin(angle+offset)*speed;
    if(ctx.blocked(m,x,z)||!ctx.ground(m,x,z))continue;
    if((e===s.boss||e.kind==='clone')&&s.clones.length&&[s.boss,...s.clones].some(other=>
      other!==e&&dist({x,z},other)<1.65&&dist({x,z},other)<dist(e,other)))continue;
    e.x=x;e.z=z;
    break;
  }
}

function minions(m,party,ctx) {
  const s=m.journey;
  s.mobs=s.mobs.filter(e=>e.hp>0&&s.now<e.until&&
    (e.kind!=='cage'||party.some(p=>p.id===e.player&&living(p))));
  if(s.boss.armorUntil<=s.now||!s.mobs.some(e=>e.kind==='stone'))s.boss.armorUntil=0;
  for(const e of s.mobs){
    if(e.kind==='cage')continue;
    const allies=party.filter(living);
    const p=(e.tauntUntil>s.now&&allies.find(q=>q.id===e.tauntId))||nearest(allies,e);
    if(!p)break;
    if(!ctx.ground(m,e.x,e.z)||ctx.blocked(m,e.x,e.z)||e.stuck>=2500){
      e.x=e.x>0?8:-8;e.z=-7;e.stuck=0;
      e.attackAt=s.now+1800;
    }
    const d=dist(e,p);
    follow(m,e,p,ctx);
    e.stuck=d>2&&dist(e,p)>=d-.001?(e.stuck||0)+STEP:0;
    if(s.now>=e.attackAt&&dist(e,p)<1.8&&ctx.visible(s,e,p)){
      ctx.hurt(m,p,adds[e.kind][2],true,e);
      e.attackAt=s.now+2000;
    }
  }
}

function bossTurn(m,party,ctx) {
  const s=m.journey,b=s.boss,w=s.warnings[0];
  if(s.hard&&!b.enraged&&b.hp*10<b.maxHp*3){
    b.enraged=true;
    if(!w?.secondary){
      s.combo=null;
      b.castAt=Math.min(b.castAt,(b.lastCast??s.startedAt??s.now)+6000);
    }
  }
  if(w?.kind==='transition'){
    if(s.now>=w.at)resolve(m,party,ctx);
    return;
  }
  if(!s.dojo&&s.stage===7&&s.now>=s.safeAt&&b.phase<3&&b.hp*3<=b.maxHp*(3-b.phase)){
    b.phase++;
    b.move=b.phase===2?'charge':'fire';
    b.stunUntil=0;
    sweep(s);
    mark(s,'transition',b.phase===2?'即将冲锋 · 找好石柱':'即将分身 · 认影子找石台',b,0);
    return;
  }
  if(w){
    if(s.now>=w.at)resolve(m,party,ctx);
    else if(w.kind==='current'&&s.hard){
      for(const p of party){
        // 0.07 blocks/tick = 1.4 blocks/s, below 70% of 5.5 blocks/s.
        const d=dist(p,b);
        if(d>1&&d<10)ctx.slide(m,p,b.x-p.x,b.z-p.z,.07);
      }
    }
    return;
  }
  if(!party.length)return;
  if(s.combo&&s.now>=s.combo.at){
    if(warn(s,party,s.combo.kind,true))s.combo=null;
    return;
  }
  if(s.now<b.stunUntil)return;
  if(s.now>=b.castAt&&s.now>=s.safeAt){
    warn(s,party,!s.dojo&&s.hard&&s.stage===5&&!b.enraged?'flame':b.move);
    return;
  }
  if(s.dojo)return; // Hold the practice formation between casts.
  for(const e of [b,...s.clones]){
    const p=nearest(party,e);
    follow(m,e,p,ctx);
    if(e===b&&s.now>=b.attackAt&&dist(b,p)<=1.8&&ctx.visible(s,b,p)){
      ctx.hurt(m,p,12,true,b);
      b.attackAt=s.now+1500;
    }
  }
}

function hazards(m,p,ctx) {
  const s=m.journey;
  if(p.y< -8)p.hp=0;
  if(!living(p))return;
  if(s.stage===3){
    if(s.bubbles.some(a=>dist(p,a)<=a.radius)){
      supplyAir(s,p);
      p.oxygen=p.maxOxygen;
      p.suffocating=0;
    }else if(p.oxygen>0)p.oxygen-=STEP;
    else if((p.suffocating+=STEP)>=1000){
      p.suffocating=0;
      if(ctx.hurt(m,p,5,false)>0)hazardLoss(s,p,'air');
    }
  }
  if(s.stage===5){
    const hot=p.y<=.6&&s.lava.some(a=>Math.abs(p.x-a.x)<=a.width/2&&Math.abs(p.z-a.z)<=a.depth/2);
    p.heat=hot?p.heat+STEP:0;
    if(p.heat>=1000){
      p.heat=0;
      if(ctx.hurt(m,p,p.loadout?.includes('fire')||p.relic==='fire'?relicEffect(p,'fire'):5,false)>0)hazardLoss(s,p,'lava');
    }
  }
}

export function bossTick(m,party,ctx) {
  bossTurn(m,party,ctx);
  minions(m,party,ctx);
  for(const p of party)hazards(m,p,ctx);
}
