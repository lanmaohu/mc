import assert from 'node:assert/strict';
import test from 'node:test';
import { action, advance, createGame, disconnectGame, readInput, verdict } from '../scripts/server/arcadeGame.js';
import { floorPlan } from '../scripts/arcade/endless.js';
import { escapeRoute } from '../scripts/arcade/journeySafety.js';
import { controls, playSheet } from '../scripts/arcade/panels.js';
import { targets, create } from '../scripts/arcade/journey.js';

const idle=new Map();
const dist=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
const normal=[1,2,3,4,5,6,7];
function arena(n=1,start=1,role='tangseng',cleared=normal){
  const seats=Array.from({length:n},(_,i)=>({id:'test-'+i,name:'行者'+i,role,
    progress:{cleared,stars:{1:3},hard:{cleared:[1,2,3]}}}));
  const m=createGame({id:'run',mode:'journey',endlessStart:start,seed:42},seats);
  m.stage='play';m.countdown=0;
  return m;
}

const act=(m,p,type,target)=>action(m,p,{seq:p.seq+1,type,target});
const must=(m,p,type,target)=>{
  const a=act(m,p,type,target);
  assert.ok(a.ok,type+' '+(target||'')+' '+a.message);
};
function until(m,at){
  let result;
  while(!result&&m.time<at)result=advance(m,idle);
  return result;
}
function ready(m){
  for(const p of m.players){
    must(m,p,'equip','shard');
    must(m,p,'equip','pill');
    must(m,p,'prepareNow');
  }
  assert.equal(m.journey.until-m.time,2000);
}

function fight(m){
  const s=m.journey,r=m.endless;
  until(m,s.until);
  assert.equal(s.phase,'fight');
  assert.equal(s.until-s.startedAt,r.boss?180000:90000);
  let frames=0,marks=0;
  while(s.phase==='fight'){
    const inputs=new Map();
    const mobs=targets(m).filter(e=>e.hp>0);
    assert.ok(mobs.length<=6);
    for(const p of m.players){
      if(p.hp<=0)continue;
      if(p.role==='tangseng'&&p.hp<=65&&m.time>=p.skillAt)must(m,p,'skill');
      const q=mobs.filter(e=>e.kind!=='clone').sort((a,b)=>dist(p,a)-dist(p,b))[0];
      if(!q)continue;
      const d=dist(p,q),yaw=Math.atan2(p.x-q.x,p.z-q.z);
      const pitch=Math.atan2(q.y-p.y-.65,d);
      const side=s.clones.length ? .55 : 0;
      inputs.set(p.id,readInput({yaw,pitch,side,forward:d>2.65?1:d<2?-1:0,attack:true,bow:d>8}));
    }
    advance(m,inputs);
    frames+=inputs.size;
    if(s.warnings[0]?.at===s.now+1500){
      for(const p of m.players.filter(q=>q.hp>0)){
        assert.notEqual(escapeRoute(s,p).state,'blocked');
        marks++;
      }
    }
  }
  assert.equal(s.phase,'cleared',JSON.stringify([s.reason,r.floor,m.players.map(p=>[p.hp,p.revives,p.x,p.z,p.damage])]));
  return {frames,marks};
}

for(const n of [1,4])test('endless genuine inputs solo and party through floor eleven, size '+n,()=>{
  const m=arena(n),r=m.endless;
  const main=structuredClone(m.players.map(p=>p.progress));
  ready(m);
  let elapsed=0,frames=0,marks=0;
  const times=[];
  for(let layer=1;layer<=11;layer++){
    const s=m.journey;
    assert.equal(r.floor,layer);
    assert.equal(r.pattern,['melee','ranged','mixed','rescue','boss'][(layer-1)%5]);
    assert.equal(s.phase,'prepare');
    if(r.pattern==='rescue')assert.deepEqual(targets(m).map(e=>e.id),['guide']);
    const hits=fight(m);
    frames+=hits.frames;marks+=hits.marks;
    times.push(s.now-s.startedAt);
    elapsed+=s.now-s.startedAt;
    assert.equal(r.elapsed,elapsed);
    assert.equal(r.completed,layer);
    assert.equal(m.players.some(p=>p.starResult||p.earnedStage),false);
    assert.deepEqual(m.players.map(p=>p.progress),main);
    assert.deepEqual(s.awards,[]);
    if(layer===11)break;
    const [p]=m.players;
    if(layer===5){
      assert.equal(r.pickUntil,m.time+10000);
      assert.equal(act(m,p,'endlessNext').ok,false);
      const before=p.hp;
      const defaults=m.players.map(q=>q.hp<q.maxHp?'heal':q.energy<100?'energy':'shield');
      until(m,m.time+9950);
      assert.equal(p.hp,before);
      advance(m,idle);
      assert.equal(p.hp,Math.min(p.maxHp,before+30));
      assert.deepEqual(m.players.map(q=>r.choices[q.id]),defaults);
    }
    if(layer===10){
      for(const [i,q] of m.players.entries()){
        const key=i===0?'shield':i===1&&q.energy<100?'energy':q.hp<q.maxHp?'heal':'shield';
        const energy=q.energy;
        must(m,q,'endlessPick',key);
        assert.equal(q.energy,key==='energy'?Math.min(100,energy+30):energy);
        assert.equal(act(m,q,'endlessPick','heal').ok,false);
      }
    }
    const state=()=>m.players.map(q=>[q.hp,q.energy,q.revives,q.out,q.selfSaved]);
    const old=state();
    for(const [i,q] of m.players.entries()){
      assert.equal(r.floor,layer);
      must(m,q,'endlessNext');
      if(i<n-1)assert.equal(s.phase,'cleared');
    }
    assert.equal(r.floor,layer+1);
    assert.deepEqual(state(),old);
    assert.equal(act(m,p,'equip','pill').ok,false);
    if(layer===10)assert.deepEqual(p.barriers.map(b=>b.hp),[20]);
  }
  assert.equal(m.players[0].barriers.length,0);
  assert.ok(frames>0&&marks>0);
  console.log('endless input proof',JSON.stringify({n,elapsed,frames,marks,times,revives:m.players.map(p=>p.revives)}));
});

// Isolated boundary fixtures dispatch the real next floor builder. Once in
// combat, use only movement, targeting, attack and ability inputs.
function checkpoint(floor,n=1){
  const m=arena(n);
  ready(m);
  m.endless.completed=floor-1;
  create(m,{now:m.time,seed:42});
  return m;
}

test('seven bosses rotate, scale linearly and keep rotating beyond the cap',()=>{
  for(let group=0;group<18;group++){
    const f=group*5+5,s=checkpoint(f).journey;
    assert.equal(s.stage,group%7+1);
    assert.equal(s.boss.maxHp,Math.round((300+100*s.stage)*(10+Math.min(10,group))/10));
    const plan=floorPlan(f);
    assert.equal(plan.damagePercent,100+5*Math.min(10,group));
    assert.equal(plan.hpPercent,100+10*Math.min(10,group));
    for(let i=1;i<=4;i++){
      const w=checkpoint(f-i,4).journey;
      assert.ok(w.mobs.length<=6);
      assert.ok(w.mobs.every(e=>e.hp===Math.round(({archer:20,stone:30,cage:40})[e.kind]*plan.hpPercent/100)));
    }
  }
});

for(const floor of [35,40])test('battle at boss rotation boundary '+floor,()=>{
  const m=checkpoint(floor,4),s=m.journey;
  assert.equal(s.stage,floor===35?7:1);
  const proof=fight(m);
  console.log('endless rotation proof',JSON.stringify({floor,hp:s.boss.maxHp,elapsed:m.endless.elapsed,...proof}));
  assert.equal(m.endless.completed,floor);
  assert.equal(m.endless.pickUntil,m.time+10000);
  if(floor===35)assert.equal(s.boss.phase,3);
});

test('timers and damage use actual enemy hits at base, after one increment, at and beyond cap',()=>{
  for(const group of [0,1,5,10,17]){
    const wave=checkpoint(group*5+2);
    const actor=wave.players[0];
    until(wave,wave.journey.until);
    const initial=actor.hp;
    until(wave,wave.time+3450);
    assert.equal(actor.hp,initial);
    advance(wave,idle);
    assert.equal(initial-actor.hp,Math.round(8*(100+5*Math.min(group,10))/100));
  }
  for(const [floor,amount] of [[5,12],[40,16],[75,18]]){
    const m=checkpoint(floor),p=m.players[0];
    for(let n=0;n<300&&p.hp===100;n++)advance(m,idle);
    assert.equal(100-p.hp,amount);
  }
});

test('practice starts do not create ranked progress, retry/next/equip gates and exits',()=>{
  assert.throws(()=>arena(4,1,'steve',normal.slice(0,6)),/七关/);
  assert.throws(()=>arena(1,3),/七关/);
  for(const start of [6,11]){
    const m=arena(2,start),[p,q]=m.players;
    assert.ok(m.endless.practice);
    assert.equal(m.endless.floor,start);
    assert.equal(m.endless.completed,start-1);
    assert.equal(m.endless.elapsed,0);
    ready(m);fight(m);
    for(const type of ['retry','next','equip','endlessPick'])assert.equal(act(m,p,type).ok,false);
    disconnectGame(m,q);
    assert.equal(act(m,p,'endlessNext').ok,false);
    q.online=true;
    must(m,p,'endlessNext');
    must(m,p,'endlessNext');
    assert.deepEqual(m.endless.votes,[p.id]);
    const result=verdict(m,q);
    assert.match(result.reason,/离场/);
    assert.equal(m.endless.completed,start);
    assert.equal(act(m,p,'endlessNext').ok,false);
  }
});

test('last personal revive, party wipe, 90s wave timeout and 180s boss timeout',()=>{
  const m=arena(1,1,'steve');
  ready(m);
  const p=m.players[0];
  until(m,m.journey.until);
  const loss=until(m,m.journey.until);
  assert.equal(loss.reason,'全队阵亡');
  assert.equal(p.stats.revives,3);
  assert.equal(p.revives,0);
  assert.equal(p.out,true);
  assert.equal(m.endless.completed,0);
  assert.equal(m.endless.elapsed,0);
  for(const floor of [4,5]){
    const run=checkpoint(floor),s=run.journey,q=run.players[0];
    until(run,s.until);
    if(floor===5){
      // Expiring the clock is the subject of this boundary fixture.
      q.protectedUntil=s.until;
    }
    assert.equal(until(run,s.until-50),null);
    assert.equal(s.phase,'fight');
    const expired=advance(run,idle);
    assert.match(expired.reason,/超时/);
    assert.equal(s.phase,'failed');
    assert.equal(run.endless.completed,floor-1);
    assert.equal(run.endless.elapsed,0);
  }
});

test('a real death consumes one shared-across-floors pill life and transition never grants a refill',()=>{
  const m=arena(1,1,'steve'),p=m.players[0];
  ready(m);
  until(m,m.journey.until);
  while(!p.reviveAt&&m.journey.phase==='fight')advance(m,idle);
  assert.equal(p.revives,2);
  until(m,p.reviveAt);
  assert.equal(p.stats.revives,1);
  const s=m.journey;
  while(s.phase==='fight'){
    const [q]=targets(m).sort((a,b)=>dist(a,p)-dist(b,p));
    const yaw=Math.atan2(p.x-q.x,p.z-q.z);
    advance(m,new Map([[p.id,readInput({yaw,forward:dist(p,q)>2.6?1:0,attack:true})]]));
  }
  assert.equal(s.phase,'cleared');
  assert.equal(p.revives,2);
  const {hp,energy}=p;
  assert.ok(hp>0&&hp<p.maxHp);
  assert.ok(energy>0);
  must(m,p,'endlessNext');
  assert.equal(p.revives,2);
  assert.equal(p.hp,hp);
  assert.equal(p.energy,energy);
  assert.equal(p.stats.revives,1);
  assert.equal(act(m,p,'equip','pill').ok,false);
  assert.deepEqual(p.barriers,[]);
});

test('JSON restart at single-use selection, automatic heal and next layer barrier',()=>{
  const m=checkpoint(5,4);
  fight(m);
  const [p,q]=m.players;
  assert.equal(act(m,p,'endlessPick','other').ok,false);
  const pick={type:'endlessPick',seq:p.seq+1,target:'shield'};
  assert.ok(action(m,p,pick).ok);
  must(m,q,'endlessPick','energy');
  const energy=q.energy;
  const after=JSON.parse(JSON.stringify(m));
  const [a,b,c,d]=after.players;
  assert.ok(action(after,a,pick).ok);
  assert.equal(act(after,b,'endlessPick','energy').ok,false);
  assert.equal(b.energy,energy);
  const hp=c.hp;
  const expected=d.hp<d.maxHp?'heal':d.energy<100?'energy':'shield';
  until(after,after.endless.pickUntil);
  assert.equal(c.hp,Math.min(c.maxHp,hp+30));
  assert.equal(after.endless.choices[d.id],expected);
  assert.equal(act(after,c,'endlessPick','shield').ok,false);
  assert.equal(after.endless.pickUntil,0);
  for(const player of after.players)must(after,player,'endlessNext');
  assert.equal(after.endless.floor,6);
  assert.deepEqual(a.barriers.map(b=>b.hp),[20]);
  assert.deepEqual(after.endless.choices,{});
  fight(after);
  assert.equal(a.barriers.length,0);
  for(const player of after.players)must(after,player,'endlessNext');
  assert.deepEqual(a.barriers,[]);
});

test('endless HUD, rescue, bonus display, practice, exit warning and unanimous vote',()=>{
  const m=checkpoint(4);
  m.me=m.players[0];
  assert.match(controls({m}).status,/无尽.*第 4 层.*营救引路人/);
  assert.match(controls({m}).alert,/引路人/);
  assert.match(playSheet({m,page:'gear'}).body,/跨层保留/);
  assert.match(playSheet({m,page:'exit'}).body,/所有队员结算/);
  const run=checkpoint(5,2);
  const [p]=run.players;
  run.me=p;
  fight(run);
  const sheet=()=>playSheet({m:run,page:'chapter'});
  assert.match(sheet().title,/第 5 层已过/);
  assert.match(sheet().body,/10 秒/);
  for(const k of ['shield','energy','heal'])assert.match(sheet().body,new RegExp('endlessPick/'+k));
  assert.doesNotMatch(sheet().foot,/endlessNext/);
  must(run,p,'endlessPick','shield');
  assert.match(sheet().body,/已选护盾 20/);
  assert.match(sheet().foot,/继续第 6 层/);
  must(run,p,'endlessNext');
  assert.match(sheet().foot,/已同意.*1\/2/);
  run.endless.practice=true;
  assert.match(sheet().body,/练习不计榜/);
});

test('clearing during a pending revival preserves the spent life and grants only one shield when back',()=>{
  const m=checkpoint(5,2);
  fight(m);
  const [p,q]=m.players;
  // Boundary fixture represents a teammate still down as the last blow landed.
  p.hp=0;p.revives=1;p.reviveAt=m.time+3500;
  must(m,p,'endlessPick','shield');
  must(m,q,'endlessPick','heal');
  must(m,q,'endlessNext');
  must(m,p,'endlessNext');
  assert.equal(p.hp,0);
  assert.equal(p.revives,1);
  assert.equal(p.barriers.length,0);
  until(m,p.reviveAt+100);
  assert.equal(p.hp,p.maxHp);
  assert.equal(p.revives,1);
  assert.deepEqual(p.barriers.map(b=>b.hp),[20]);
  assert.equal(p.floorShield,0);
});
