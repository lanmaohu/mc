import test from 'node:test';
import assert from 'node:assert/strict';
import { BOONS, beginBoons, chooseBoon, expireBoons, resetBoons, boonHit, boonPower, boonTick } from '../scripts/arcade/boons.js';
import { boonPanel, boonSummary } from '../scripts/arcade/boonPanel.js';
import { endlessGear, floorPanel } from '../scripts/arcade/endlessPanel.js';
import { floorPlan } from '../scripts/arcade/endless.js';
import { harm } from '../scripts/arcade/heroes.js';
import { btn } from '../scripts/arcade/panels.js';

function arena(count=1,start=1,seed=92){
  const players=Array.from({length:count},(_,i)=>({
    id:'seat'+i,hp:60,maxHp:100,barriers:[],revives:2,energy:40,online:true,role:'steve',
    growth:{strategyBest:{1:{floor:8}},endlessBest:{1:{floor:91}}}
  }));
  const floor=start===1?5:start;
  const m={strategy:true,time:8000,players,
    endless:{strategy:true,count,start,...floorPlan(floor),practice:start>1,completed:start>1?start-1:floor,
      choices:Object.fromEntries(players.map(p=>[p.id,'shield'])),pickUntil:0,votes:[],lastMs:5000,elapsed:68000},
    journey:{now:8000,stage:floorPlan(floor).stage,seed,startedAt:23000,until:23000,phase:start===1?'cleared':'prepare',
      mobs:[],boss:{id:'boss',kind:'boss',hp:0},clones:[]}};
  resetBoons(m);
  return m;
}

function nextBoss(m,floor){
  Object.assign(m.endless,floorPlan(floor),{completed:floor});
  m.journey.phase='cleared';
  m.time=m.journey.now+=100000;
  assert.ok(beginBoons(m));
}

const choose=(m,p,k=p.boonPick.options[0],time=m.time)=>chooseBoon(m,p,p.boonPick.floor+'-'+k,time);
const snapshot=m=>JSON.parse(JSON.stringify(m));
const sheet=m=>({...m,me:m.players[0]});

test('P4 B3 | 128 seeds × four seats × four draws are stable, unique and exclude held cards',()=>{
  const spread=new Set();
  for(let seed=0;seed<128;seed++){
    const a=arena(4,1,seed),b=arena(4,1,seed);
    for(const floor of [5,10,15,20]){
      nextBoss(a,floor);nextBoss(b,floor);
      const plan=floorPlan(floor);
      for(const [i,p] of a.players.entries()){
        const options=p.boonPick.options;
        assert.deepEqual(options,b.players[i].boonPick.options);
        assert.equal(options.length,3);
        assert.equal(new Set(options).size,3);
        assert.ok(options.every(k=>Object.hasOwn(BOONS,k)&&!p.boons.includes(k)));
        if(floor===5)spread.add(options.join('/'));
        for(const m of [a,b]){
          const q=m.players[i];
          const pick=options[i%3]+(floor===20?'-'+q.boons[i%3]:'');
          assert.ok(choose(m,q,pick).ok);
          assert.equal(q.boons.length,Math.min(3,floor/5));
          assert.ok(q.boons.includes(options[i%3]));
        }
      }
      assert.equal(a.journey.seed,seed);
      for(const [key,value] of Object.entries(plan))assert.equal(a.endless[key],value);
      assert.equal(a.endless.boonUntil,0);
      assert.equal(beginBoons(a),false);
    }
  }
  assert.ok(spread.size>100);
});

test('P4 B3 | supply must finish, partial choices survive reconnect, no earlier vote or duplicate grant',()=>{
  const m=arena(2),r=m.endless,[p,q]=m.players;
  r.pickUntil=18000;
  assert.equal(beginBoons(m),false);
  delete r.choices[q.id];r.pickUntil=0;
  assert.equal(beginBoons(m),false);
  r.choices[q.id]='heal';
  assert.equal(beginBoons(m),true);
  assert.equal(r.boonUntil,m.time+15000);
  assert.equal(r.boonWaiting,2);
  assert.ok(choose(m,p).ok);
  assert.equal(choose(m,p,p.boonPick.options[1]).ok,false);
  assert.equal(r.boonWaiting,1);
  q.online=false;
  const frozen=snapshot(m);
  assert.equal(choose(m,q).ok,false);
  assert.equal(beginBoons(frozen),false);
  const q2=frozen.players[1];
  assert.deepEqual(q2.boonPick,q.boonPick);
  q2.online=true;
  assert.ok(choose(frozen,q2,q2.boonPick.options[2],r.boonUntil-1).ok);
  assert.equal(frozen.endless.boonUntil,0);
  assert.equal(frozen.endless.boonWaiting,0);
  assert.deepEqual(frozen.players.map(a=>a.boons),[[p.boonPick.options[0]],[q.boonPick.options[2]]]);
  assert.equal(expireBoons(frozen,r.boonUntil),false);
});

test('P4 B3 | reject stale rounds, invalid targets, foreign seats and replacing before three',()=>{
  const m=arena(),p=m.players[0];
  beginBoons(m);
  const key=p.boonPick.options[0],other=Object.keys(BOONS).find(k=>!p.boonPick.options.includes(k));
  for(const bad of [null,1,[],{},'','__proto__','5-constructor','5-'+other,'10-'+key,'5-'+key+'-',
    '5-'+key+'-heart','5-'+key+'-heart-','5-keep']){
    assert.equal(chooseBoon(m,p,bad,m.time).ok,false);
  }
  assert.equal(chooseBoon(m,structuredClone(p),'5-'+key,m.time).ok,false);
  assert.equal(chooseBoon(m,p,'5-'+key,NaN).ok,false);
  assert.equal(p.boonPick.choice,'');
  assert.deepEqual(p.boons,[]);
  assert.equal(choose(m,p,p.boonPick.options[2],m.endless.boonUntil).ok,false);
  assert.deepEqual(p.boons,[key]);
  assert.equal(p.boonPick.automatic,true);
});

test('P4 B3 | floor 20 replacement, keep, automatic keep and an ineligible seat',()=>{
  const m=arena(4),r=m.endless,[p,q,t,u]=m.players;
  const held=['focus','heart','spring'];
  for(const a of m.players)a.boons=[...held];
  u.hp=0;u.out=true;u.revives=0;
  nextBoss(m,20);
  assert.equal(u.boonPick.choice,'skip');
  assert.equal(r.boonWaiting,3);
  const key=p.boonPick.options[2];
  for(const bad of [key,key+'-unknown',key+'-focus-extra','keep-spring'])assert.equal(choose(m,p,bad).ok,false);
  assert.ok(choose(m,p,key+'-heart').ok);
  assert.deepEqual(p.boons,['focus',key,'spring']);
  assert.ok(choose(m,q,'keep').ok);
  assert.equal(expireBoons(m,r.boonUntil-1),false);
  assert.equal(expireBoons(m,r.boonUntil),true);
  assert.equal(q.boonPick.automatic,false);
  assert.equal(t.boonPick.automatic,true);
  for(const a of [q,t,u])assert.deepEqual(a.boons,held);
  assert.equal(u.hp,0);assert.equal(u.out,true);
  assert.equal(beginBoons(m),false);
});

for(const start of [6,11])test('P4 B3 | practice starting at '+start+' pauses preparation, no stale confirm on next draw',()=>{
  const m=arena(1,start),r=m.endless,s=m.journey,[p]=m.players;
  p.boons=['flame','breaker'];
  const remaining=s.until-m.time;
  assert.ok(beginBoons(m));
  assert.equal(r.boonFloor,5);
  assert.equal(r.boonUntil,m.time+15000);
  assert.equal(s.until,r.boonUntil+remaining);
  assert.deepEqual(p.boons,[]);
  const first=p.boonPick.options[1];
  assert.ok(choose(m,p,first,m.time+1000).ok);
  let elapsed=1000;
  if(start===11){
    assert.equal(r.boonFloor,10);
    assert.equal(r.boonUntil,m.time+16000);
    assert.ok(!p.boonPick.options.includes(first));
    assert.equal(chooseBoon(m,p,'5-'+first,m.time+1050).ok,false);
    assert.ok(choose(m,p,p.boonPick.options[0],m.time+3000).ok);
    elapsed=3000;
  }
  assert.equal(r.boonUntil,0);
  assert.equal(s.until,m.time+remaining+elapsed);
  assert.equal(s.startedAt,s.until);
  assert.equal(p.boons.length,(start-1)/5);
  assert.equal(beginBoons(m),false);
  assert.equal(r.completed,start-1);
  assert.ok(r.practice);
});

test('P4 B3 | restoring past both deadlines is equivalent to handling them on time',()=>{
  const a=arena(4,11);
  beginBoons(a);
  const b=snapshot(a);
  expireBoons(a,a.time+15000);expireBoons(a,a.time+30000);
  expireBoons(b,b.time+32000);
  assert.deepEqual(a,b);
  for(const p of a.players){
    assert.equal(p.boons.length,2);
    assert.equal(p.boons[1],p.boonPick.options[0]);
    assert.notEqual(p.boons[0],p.boons[1]);
  }
});

function battle(boons,count=1){
  const m=arena(count),s=m.journey,r=m.endless;
  Object.assign(r,floorPlan(6),{completed:5});
  Object.assign(s,{phase:'fight',startedAt:s.now,until:s.now+90000});
  for(const p of m.players)p.boons=[...boons];
  const target=(id,x,hp=100,extra={})=>{
    const e={id,x,z:0,y:.5,kind:'stone',hp,...extra};
    s.mobs.push(e);
    return e;
  };
  const events=[];
  const ctx={visible:(_s,_from,to)=>!to.hidden,strike:(game,source,e,amount,kind)=>{
    assert.equal(game,m);
    events.push([source.id,e.id,amount,kind]);
    e.hp=Math.max(0,e.hp-amount);
  }};
  const tick=t=>{s.now=m.time+t;boonTick(m,ctx);};
  return {m,s,r,p:m.players[0],q:m.players[1],target,events,ctx,tick};
}

test('P4 B3 | three burn ticks, refresh without delaying rapid attacks, independent owners, no recursive rewards',()=>{
  const {m,p,q,target,events,ctx,tick}=battle(['flame','focus','spring'],2);
  const e=target('e',0,14);
  boonHit(m,p,e,'sword',20,ctx);
  boonHit(m,q,e,'sword',20,ctx);
  tick(600);boonHit(m,p,e,'sword',20,ctx);
  tick(999);assert.equal(events.length,0);
  tick(1000);assert.equal(e.hp,10);
  tick(1200);boonHit(m,p,e,'sword',20,ctx);
  tick(2000);tick(3000);tick(4000);tick(5000);
  assert.equal(e.hp,0);
  assert.equal(events.length,7);
  assert.equal(events.filter(([id])=>id===p.id).length,4);
  assert.ok(events.every(([,id,n,kind])=>id==='e'&&n===2&&kind==='burn'));
  for(const a of [p,q]){
    assert.equal(a.energy,43);
    assert.equal(a.hp,60);
    assert.deepEqual(a.boonFires,[]);
  }
});

test('P4 B3 | burn cannot follow a reused monster id into the next floor',()=>{
  const {m,r,p,s,target,ctx,tick,events}=battle(['flame']);
  boonHit(m,p,target('guard0',0),'sword',20,ctx);
  tick(1000);
  s.mobs=[];
  r.floor++;
  const replacement=target('guard0',0);
  tick(3000);assert.equal(replacement.hp,100);
  assert.equal(events.length,1);
  assert.deepEqual(p.boonFires,[]);
});

test('P4 B3 | thunder locks two nearest visible targets in four blocks, excludes guarded enemies and cages',()=>{
  const {m,p,target,ctx,events}=battle(['thunder','spring','focus']);
  const e=target('primary',0,0);
  target('hidden',.2,90,{hidden:true});
  target('cage',.4,20,{kind:'cage'});
  target('guarded',.6,30,{guarded:true});
  target('fake',.7,50,{kind:'clone'});
  target('corpse',.9,0);
  target('far',4.001,90);
  target('b',4,3,{elite:true});
  target('a',1,4);
  target('c',4,100);
  boonHit(m,p,e,'bow',15,ctx);
  assert.deepEqual(events,[[p.id,'a',8,'chain'],[p.id,'b',4,'chain']]);
  assert.equal(p.hp,65);
  assert.equal(p.energy,43);
  const only=battle(['thunder']);
  boonHit(only.m,only.p,only.target('solo',1),'bow',15,only.ctx);
  assert.deepEqual(only.events,[]);
});

test('P4 B3 | spring only once per direct kill, never split children, summons, cages or excess health',()=>{
  const {m,p,target,ctx}=battle(['spring']);
  const e=target('elite',0,0,{elite:'split'});
  boonHit(m,p,e,'sword',18,ctx);boonHit(m,p,e,'sword',18,ctx);
  assert.equal(p.hp,65);
  for(const [id,attrs] of [['child',{splitChild:true}],['cage',{kind:'cage'}],['tower',{owner:'p'}]]){
    boonHit(m,p,target(id,1,0,attrs),'bow',15,ctx);
  }
  for(const kind of ['summon','chain','burn'])boonHit(m,p,target(kind,1,0),kind,20,ctx);
  assert.equal(p.hp,65);
  p.hp=98;
  boonHit(m,p,target('boss',3,0,{kind:'boss'}),'bow',15,ctx);
  assert.equal(p.hp,100);
});

test('P4 B3 | focus cooldown uses one personal clock for both weapons, reaches cap, no summoned bonus',()=>{
  const {m,p,q,target,tick,ctx}=battle(['focus'],2);
  const e=target('e',1);
  boonHit(m,p,e,'sword',20,ctx);
  tick(1999);boonHit(m,p,e,'bow',15,ctx);assert.equal(p.energy,43);
  boonHit(m,q,e,'bow',15,ctx);assert.equal(q.energy,43);
  tick(2000);boonHit(m,p,e,'bow',15,ctx);assert.equal(p.energy,46);
  tick(4000);p.energy=99;boonHit(m,p,e,'summon',8,ctx);assert.equal(p.energy,99);
  boonHit(m,p,e,'bow',15,ctx);assert.equal(p.energy,100);
});

test('P4 B3 | heart is separate, consumed before supply, survives a deferred revival only once per floor',()=>{
  const {m,p,q,r,tick}=battle(['heart'],2);
  const supply={owner:null,hp:20,until:100000};
  p.barriers.push(supply);
  q.hp=0;q.reviveAt=9000;
  tick(0);tick(50);
  assert.deepEqual(p.barriers.map(b=>b.hp),[10,20]);
  assert.deepEqual(q.barriers,[]);
  assert.equal(harm(m,p,7),0);
  assert.equal(supply.hp,20);
  assert.equal(harm(m,p,6),0);
  assert.equal(supply.hp,17);
  q.hp=50;q.reviveAt=0;
  tick(1000);
  assert.deepEqual(q.barriers.map(b=>b.hp),[10]);
  p.barriers=[];tick(1500);
  assert.equal(p.barriers.length,0);
  r.floor++;tick(2000);
  assert.equal(p.barriers[0].hp,10);
});

test('P4 B3 | breaker applies 15% only to living players striking elite enemies',()=>{
  const {m,s,p,target}=battle(['breaker']);
  const e=target('elite',1,80,{elite:'shield'});
  assert.equal(boonPower(m,p,e,20),23);
  assert.equal(boonPower(m,p,e,50),57.5);
  for(const other of [target('mob',2),{...e,kind:'boss'},{...e,splitChild:true},{...e,guarded:true}]){
    assert.equal(boonPower(m,p,other,20),20);
  }
  s.boss.elite=true;
  assert.equal(boonPower(m,p,s.boss,20),20);
  p.hp=0;assert.equal(boonPower(m,p,e,20),20);
});

test('P4 B3 | classic, campaign, old saves and fresh runs cannot activate stale cards',()=>{
  for(const variant of ['classic','campaign','old','ended']){
    const {m,p,r,s,ctx,tick,target,events}=battle(['flame','heart','focus']);
    if(variant==='classic')m.strategy=false;
    if(variant==='campaign')delete m.endless;
    if(variant==='old')delete r.strategy;
    if(variant==='ended')m.result={reason:'end'};
    boonHit(m,p,target('e',0),'sword',20,ctx);tick(1000);
    assert.equal(p.energy,40);assert.equal(p.barriers.length,0);
    assert.equal(events.length,0);
    s.phase='cleared';Object.assign(r,floorPlan(5),{completed:5});
    assert.equal(beginBoons(m),false);
  }
  const {m,p,s,r,target,ctx,tick}=battle(['flame','heart','focus']);
  tick(0);boonHit(m,p,target('guard0',0),'sword',20,ctx);
  s.phase='cleared';nextBoss(m,10);
  resetBoons(m);
  assert.deepEqual(p.boons,[]);
  assert.equal(r.boonUntil,undefined);
  for(const k of ['boonFires','boonFocusAt','boonHeartFloor','boonPick'])assert.equal(p[k],undefined);
  assert.deepEqual(p.barriers,[]);
});

test('P4 B3 | cards preview before confirm, round-bound replacement, recorded choices and separate bests',()=>{
  const m=arena(),[p]=m.players;
  beginBoons(m);
  const first=boonPanel({m:sheet(m)},btn);
  assert.match(first.title,/15 秒/);
  assert.equal(first.body.match(/aria-pressed="true"/g).length,1);
  assert.equal(first.body.match(/boonFocus\//g).length,3);
  const next=p.boonPick.options[1];
  const ui=floorPanel({m:sheet(m),boonFocus:'5-'+next},btn);
  assert.ok(ui.foot.includes('endlessBoon/5-'+next+'"'));
  assert.ok(ui.foot.includes('选择'+BOONS[next]));
  assert.doesNotMatch(ui.foot,/endlessNext/);
  choose(m,p,next);
  assert.equal(boonSummary(p),BOONS[next]);
  const settled=floorPanel({m:sheet(m)},btn);
  assert.match(settled.body,/个人最佳 8 层/);
  assert.match(settled.foot,/endlessNext/);
  assert.ok(endlessGear(sheet(m)).includes(BOONS[next]));
  p.boons=['flame','spring','heart'];
  nextBoss(m,20);
  const swap=boonPanel({m:sheet(m)},btn);
  assert.match(swap.foot,/endlessBoon\/20-keep/);
  assert.equal(swap.body.match(/data-k="endlessBoon\/20-/g).length,3);
  assert.ok(choose(m,p,p.boonPick.options[2]+'-flame').ok);
  assert.match(floorPanel({m:sheet(m)},btn).body,/替换烈焰之力/);
});
