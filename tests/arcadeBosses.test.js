import {test} from 'node:test';
import assert from 'node:assert/strict';
import { bossSetup, bossTick, bossDamage, fightStart, bossCleanup, threatened } from '../scripts/arcade/bosses.js';
import { drawJourney } from '../scripts/arcade/journeyView.js';

const point=(x,z)=>({x,z,y:.5});
const squares=(r,list)=>list.map(([x,z])=>({x,z,radius:r}));
const moves=['','rock','charge','current','clone','fire','web','rock'];
const distance=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z);
const ctx={
  ground:(m,x,z)=>Math.abs(x)<=14&&Math.abs(z)<=14,
  blocked:(m,x,z)=>m.journey.pillars.some(q=>distance(q,{x,z})<=q.radius),
  visible:()=>true,
  hurt(m,p,amount,combat,source){
    p.hp-=amount;
    p.hits.push([m.journey.now,amount,combat,source?.kind||'terrain']);
  },
  slide(m,p,x,z,steps){
    p.x+=x/(Math.hypot(x,z)||1)*steps;
    p.z+=z/(Math.hypot(x,z)||1)*steps;
    p.shift=steps;
  }
};

function arena(stage,hard=true,n=1){
  const players=Array.from({length:n},(_,i)=>({
    ...point(i-1,9),hp:10000,online:true,id:'p'+i,hits:[],oxygen:12000,maxOxygen:12000,
    heat:0,suffocating:0,loadout:[]
  }));
  const refuge=[[6,6],[-6,6],[6,-6],[-6,-6],[0,0]];
  const s={
    now:15000,stage,serial:1,casts:0,seed:1,warnings:[],clones:[],webs:[],gaps:[],
    platforms:[5,7].includes(stage)?squares(2,refuge):[],
    lava:stage===5?[{x:0,z:3,width:29,depth:2}]:[],
    pillars:[2,7].includes(stage)?squares(1,[[0,12],[0,-12],[7,0],[-7,0]]):[],
    bubbles:stage===3?squares(1.35,refuge):[],
    startedAt:15000,phase:'fight',
    boss:{...point(0,-6),kind:'boss',id:'boss',name:'妖王',shadow:true,move:moves[stage],
      phase:1,hp:1000,maxHp:1000,stunUntil:0}
  };
  const m={players,me:players[0],journey:s,difficulty:hard?'hard':'normal'};
  bossSetup(m,ctx);fightStart(m,ctx);
  const go=time=>{
    for(;s.now<time;){
      s.now+=50;
      m.time=s.now;
      bossTick(m,players.filter(q=>q.online&&q.hp>0),ctx);
    }
  };
  return {m,s,go,p:players[0],boss:s.boss};
}

test('All seven scenes and both difficulties lock marks and leave a walkable refuge',()=>{
  const scenes=new Set();
  for(const hard of [false,true])for(let stage=1;stage<=7;stage++){
    const {m,s,go,p}=arena(stage,hard);
    go(22950);
    assert.equal(s.warnings.length,0);
    go(23000);
    const w=s.warnings[0],frozen=structuredClone(s.warnings);
    assert.equal(w.at,24500);
    assert.equal(w.kind,hard&&stage===5?'flame':moves[stage]);
    let refuge;
    for(let x=-14;x<=14;x++)for(let z=-14;z<=14;z++){
      const q=point(x,z);
      if(!ctx.blocked(m,x,z)&&distance(q,p)<5.5*1.5&&!s.warnings.some(a=>threatened(s,a,q)))refuge=q;
    }
    assert.ok(refuge,stage);
    const calls=[],circles=[];
    drawJourney({
      box(...v){assert.ok(v.every(Number.isFinite));calls.push(v);},
      label(x,y,z,t){assert.ok(t.length>0&&[x,y,z].every(Number.isFinite));},
      circle(o){circles.push(o);}
    },m);
    if(!hard)scenes.add(JSON.stringify(calls.slice(-30)));
    if(w.radius<20)assert.ok(circles.includes(w));
    if(w.kind==='fire')assert.ok(s.platforms.every(o=>circles.includes(o)));
    const hp=p.hp;
    go(24450);
    assert.deepEqual(s.warnings,frozen);
    assert.equal(p.hp,hp);
    Object.assign(p,refuge);
    go(24500);
    assert.equal(p.hp,hp);
    assert.equal(s.warnings.length,0);
    go(26450);
    assert.equal(s.warnings.length,0);
  }
  assert.equal(scenes.size,7);
});

test('Closed edges, both ends of charge, frozen touch points and exact impact times',()=>{
  const a={x:0,z:0,endX:3,endZ:0,radius:1.5,kind:'charge'};
  for(const x of [0,1,3]){
    assert.ok(threatened({},a,point(x,1.5)));
    assert.ok(!threatened({},a,point(x,1.5001)));
  }
  assert.ok(threatened({},a,point(4.5,0)));
  assert.ok(!threatened({},a,point(-1.5001,0)));
  const {s,p,go}=arena(1,false);
  go(23000);
  p.z+=2;
  const before=p.hp;
  go(24450);assert.equal(p.hp,before);
  go(24500);assert.equal(p.hp,before-20);
  assert.equal(s.boss.stunUntil,27500);
});

test('Hard rage is latched below 30%, eight then six seconds without shaving the warning',()=>{
  const {boss,s,go}=arena(1);
  go(23000);
  boss.hp=300;
  go(30950);
  assert.equal(boss.enraged,false);
  go(31000);
  assert.equal(s.warnings[0].at,32500);
  boss.hp=299;
  go(31050);assert.equal(boss.enraged,true);
  boss.hp=301;
  go(36950);assert.equal(s.warnings.length,0);
  go(37000);assert.equal(s.warnings[0].at,38500);
  go(43000);assert.equal(s.warnings[0].at,44500);
  assert.ok(boss.enraged);
  const normal=arena(1,false);
  normal.boss.hp=1;normal.go(23000);
  assert.equal(normal.boss.enraged,false);
});

test('Stone armor lifts on kill or at twenty seconds; stranded mobs return to the arena',()=>{
  const {s,boss,go,m}=arena(1);
  go(24500);
  assert.equal(s.mobs.length,2);
  assert.equal(bossDamage(m,boss,20),13);
  assert.equal(bossDamage(m,s.mobs[0],20),20);
  s.mobs[0].x=30;
  go(24550);assert.ok(Math.abs(s.mobs[0].x)<10);
  go(44450);assert.ok(boss.armorUntil>s.now);
  go(44500);assert.equal(bossDamage(m,boss,20),20);
  const early=arena(1);
  early.go(24500);early.s.mobs.forEach(q=>q.hp=0);early.go(24550);
  assert.equal(early.boss.armorUntil,0);
  assert.equal(early.s.mobs.length,0);
});

test('Charge sequel, vortex speed and bubble on the safe side, flame rush and refuge',()=>{
  const pig=arena(2);
  pig.go(24500);
  assert.equal(pig.s.mobs[0].kind,'boar');
  pig.go(27500);
  assert.equal(pig.s.warnings[0].kind,'charge');
  assert.equal(pig.s.warnings[0].secondary,true);
  pig.go(60000);assert.ok(pig.s.pillars.length>=2);
  const river=arena(3);
  river.go(23050);
  assert.ok(river.p.shift>0&&river.p.shift/.05<=5.5*.7);
  assert.ok(river.s.bubbles.some(a=>!threatened(river.s,river.s.warnings[0],a)));
  river.go(24500);assert.equal(river.p.shift,3);
  const fire=arena(5);
  fire.go(23000);assert.equal(fire.s.warnings[0].kind,'flame');
  fire.go(26500);assert.equal(fire.s.warnings[0].kind,'fire');
  for(const a of fire.s.platforms)assert.ok(!threatened(fire.s,fire.s.warnings[0],a));
});

test('Breakable cage, rotating true shadow, limited additions and spider control immunity',()=>{
  const bone=arena(4,true,4);
  bone.go(24500);
  const cage=bone.s.mobs.find(q=>q.kind==='cage');
  assert.ok(cage&&cage.player===bone.p.id);
  assert.ok(bone.s.mobs.some(q=>q.kind==='skeleton'));
  cage.hp=0;
  bone.go(24550);assert.ok(!bone.s.mobs.includes(cage));
  for(let t=25000;t<100000;t+=250){
    bone.go(t);
    assert.ok(bone.s.mobs.length<=6);
    assert.equal([bone.boss,...bone.s.clones].filter(e=>e.shadow).length,1);
  }
  const spider=arena(6,true,2);
  spider.p.webImmuneUntil=24550;
  spider.go(24500);
  assert.equal(spider.s.webs.length,1);
  assert.equal(spider.s.webs[0].until,28500);
  assert.ok(spider.s.mobs.some(q=>q.kind==='spider'));
  spider.go(26500);
  assert.equal(spider.s.warnings[0].kind,'poison');
});

test('Temple clears adds between phases, hints before each change and clears hazards on completion',()=>{
  const {m,s,go,boss}=arena(7);
  go(24500);assert.ok(s.mobs.length>0);
  boss.hp=666;go(26450);
  assert.equal(s.warnings.length,0);
  go(26500);
  go(26550);
  assert.equal(s.warnings[0].kind,'transition');
  assert.equal(s.mobs.length,0);
  assert.equal(boss.armorUntil,0);
  go(28100);assert.equal(s.warnings[0].kind,'charge');
  boss.hp=333;go(28150);
  assert.equal(s.warnings[0].kind,'transition');
  go(29700);
  assert.equal(boss.phase,3);
  assert.equal(s.warnings[0].kind,'fire');
  assert.equal(s.clones.length,2);
  go(31200);
  assert.ok(s.mobs.length>0);
  bossCleanup(m);
  for(const key of ['mobs','clones','webs','warnings'])assert.deepEqual(s[key],[]);
});
