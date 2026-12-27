import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { action, advance, createGame, readInput, terrain } from '../scripts/server/arcadeGame.js';
import { pick, move } from '../scripts/arcade/motion.js';
import { targets, hit } from '../scripts/arcade/journey.js';
import { escapeRoute } from '../scripts/arcade/journeySafety.js';
import { challengeHint, lockCast, resolveChallenge } from '../scripts/arcade/challenges.js';

const command=(m,p,type,target)=>action(m,p,{seq:p.seq+1,type,target});
function create(stage,hard=false,count=1){
  const prior=Array.from({length:stage-1},(_,i)=>i+1);
  const progress=hard?{cleared:[1,2,3,4,5,6,7],hard:{cleared:prior}}:{cleared:prior};
  const seats=Array.from({length:count},(_,i)=>({id:'seat'+i,role:'tangseng',progress}));
  const m=createGame({mode:'journey',id:'test',chapter:stage,difficulty:hard?'hard':'normal',seed:count===2?0:1},seats);
  m.stage='play';m.countdown=0;
  for(const p of m.players){
    for(const item of ['shard','gourd'])if(p.progress.relics.includes(item))assert.ok(command(m,p,'equip',item).ok);
    assert.ok(command(m,p,'prepareNow').ok);
  }
  while(m.journey.phase==='prepare')advance(m,new Map());
  return m;
}

const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
// Drive through the same movement and targeting code as normal player controls.
// Hold damage before each required phase, draw a charge along the centre line,
// turn away from decoys and follow the public telegraph to safety.
function tactic(m,p){
  const s=m.journey,b=s.boss,n=s.stage,w=s.warnings[0];
  const k=p.challenge.count,range=distance(p,b);
  const aim=Math.atan2(p.x-b.x,p.z-b.z);
  const pitch=Math.atan2(b.y-p.y-.65,range);
  const upper=n===2&&k<2?60:n===7&&k<b.phase?b.maxHp*(3-b.phase)/3+30:0;
  let attack=b.hp>upper&&!p.webUntil&&!s.mobs.some(e=>e.kind==='cage'&&e.player===p.id);
  if(p.hp<=62&&m.time>=p.skillAt)command(m,p,'skill');
  const bow=range>3.25;
  if(w&&w.kind!=='transition'){
    const route=escapeRoute(s,p,s.now,0);
    if(route.state==='move')return readInput({yaw:0,forward:-route.dz,side:route.dx});
    if(route.state==='hold')return readInput({});
  }
  if(!attack&&b.hp>upper)return readInput({attack:true});
  const nearest=pick({...p,yaw:aim,pitch},targets(m),terrain(m),bow?24:3.2);
  if(nearest?.kind==='clone')attack=false;
  let point;
  if(n===2&&k<2||n===7&&b.phase===2&&k<2)point={x:0,z:9};
  else if(n===3&&(!k||p.oxygen<5000))point=s.bubbles.toSorted((a,b)=>distance(a,p)-distance(b,p))[0];
  else if(n===5){
    const dir=b.x>p.x?-1:1;
    point={x:b.x+dir*2.6,z:6};
  }

  let input;
  if(point){
    const x=point.x-p.x,z=point.z-p.z,len=Math.max(.275,Math.hypot(x,z));
    input=readInput({yaw:aim,pitch,attack,bow,forward:(-x*Math.sin(aim)-z*Math.cos(aim))/len,
      side:(x*Math.cos(aim)-z*Math.sin(aim))/len});
  }else{
    const turn=b.x*p.z-b.z*p.x>0?-1:1;
    input=readInput({yaw:aim,pitch,attack,bow,forward:range>3.5?1:range>2.75?.55:range<2.05?-.8:0,
      side:turn*(n===4 ? .8 : .45)});
  }
  if(s.clones.length&&input.attack){
    const next={...p};
    move(next,input,terrain(m),m,()=>false);
    const chosen=pick(next,targets(m),terrain(m),bow?24:3.2);
    if(chosen?.kind==='clone')input.attack=false;
  }
  return input;
}

for(const count of [1,2])for(const hard of [false,true])for(let stage=1;stage<=7;stage++){
  test('P1 | real inputs earn three stars at '+stage+(hard?' hard':' normal')+' × '+count,()=>{
    const m=create(stage,hard,count),s=m.journey;
    while(s.phase==='fight'){
      const inputs=new Map(m.players.filter(p=>p.hp>0).map(p=>[p.id,tactic(m,p)]));
      advance(m,inputs);
    }
    console.log('cleared',stage,m.difficulty,count,(s.now-s.startedAt)/1000);
    assert.equal(s.phase,'cleared');
    for(const p of m.players){
      assert.equal(p.starResult.stars,3);
      assert.equal(p.starResult.best,3);
      assert.equal(p.challenge.count,stage===7?3:stage===2?2:1);
      assert.equal(p.challenge.attempt,s.attempt);
      assert.equal(p.challenge.stage,stage);
      assert.equal(p.challenge.hard,hard);
      if(stage===7)assert.deepEqual(p.challenge.events.map(e=>e.kind),['rock','pillar','fire']);
      if(stage===2)assert.equal(new Set(p.challenge.events.map(e=>e.cast)).size,2);
    }
  });
}

// Isolated boundary fixtures use fixed positions and impact times. The 28
// full runs above do not mutate combat state or introduce artificial kills.
function to(m,at){
  while(m.time<at&&m.journey.phase==='fight')advance(m,new Map());
}
function point(p,x,z){Object.assign(p,{x,z,y:.5});}

test('P1 | skipping the first cast gives no challenge star and never lowers a legacy best',()=>{
  const m=create(1),p=m.players[0],s=m.journey;
  p.progress.cleared=[1];p.progress.stars={1:3};
  s.boss.hp=0;
  advance(m,new Map());
  assert.equal(s.casts,0);
  assert.equal(p.starResult.stars,2);
  assert.match(p.starResult.reason,/尚未完成挑战/);
  assert.equal(p.progress.stars[1],3);
  assert.equal(p.starResult.best,3);
  assert.ok(command(m,p,'retry').ok);
  assert.equal(m.journey.attempt,2);
  assert.equal(p.starResult,null);assert.equal(p.challenge.events.length,0);
});

test('P1 | an actual fall, return and rock impact affect only the owner',()=>{
  const m=create(1,false,2),[p,q]=m.players,s=m.journey;
  p.hp=0;
  advance(m,new Map());to(m,p.reviveAt);
  assert.equal(p.stats.deaths,1);assert.equal(p.stats.revives,1);
  to(m,s.boss.castAt);
  const at=s.warnings[0].at;
  point(q,5,-5);
  to(m,at);
  assert.match(challengeHint(s,q),/反击 3 秒/);
  assert.equal(q.challenge.count,1);assert.match(p.challenge.failure,/落石/);
  s.boss.hp=0;advance(m,new Map());
  assert.equal(p.starResult.stars,1);
  assert.equal(q.starResult.stars,3);
  assert.deepEqual([p.progress.stars[1],q.progress.stars[1]],[1,3]);
});

test('P1 | a shared charge requires the same live seats at lock and collision, including after restore',()=>{
  const m=create(2,false,4),[a,b,c,d]=m.players,s=m.journey;
  to(m,s.boss.castAt-50);
  point(a,0,6);point(s.boss,0,0);b.online=false;
  to(m,s.boss.castAt);
  assert.ok(s.warnings[0].collision);
  b.online=true;c.online=false;d.hp=0;
  for(const q of [a,b,c,d])point(q,4,4);
  const copy=JSON.parse(JSON.stringify(m));
  to(copy,s.warnings[0].at);
  const [owner]=copy.players;
  assert.deepEqual(copy.players.map(q=>q.challenge.count),[1,0,0,0]);
  assert.deepEqual(owner.challenge.events[0].actors,[a.id]);
  assert.equal(copy.journey.boss.stunUntil-copy.time,3000);
  assert.ok(copy.journey.pillars.length>=2);
  copy.journey.boss.hp=0;advance(copy,new Map());
  assert.equal(copy.players[2].starResult.stars,0);
  assert.equal(copy.players[2].earnedStage,0);
  assert.match(owner.starResult.reason,/还差 1 次/);
});

test('P1 | restored oxygen must actually fall first, later suffocation and lava invalidate individual stars',()=>{
  const m=create(3),[p]=m.players,s=m.journey;
  point(p,0,0);
  advance(m,new Map());assert.equal(p.challenge.count,0);
  point(p,0,-3);advance(m,new Map());assert.ok(p.oxygen<p.maxOxygen);
  point(p,0,0);advance(m,new Map());assert.equal(p.challenge.count,1);
  assert.match(challengeHint(s,p),/氧气已补满/);
  point(p,0,-3);p.oxygen=0;p.suffocating=950;
  advance(m,new Map());assert.match(p.challenge.failure,/缺氧/);
  const fire=create(5),[q]=fire.players;
  point(q,6,6);
  to(fire,fire.journey.boss.castAt+1500);
  assert.match(challengeHint(fire.journey,q),/石台安全/);
  point(q,0,3);q.heat=950;
  advance(fire,new Map());assert.match(q.challenge.failure,/熔岩/);
  for(const game of [m,fire]){
    game.journey.boss.hp=0;advance(game,new Map());
    assert.equal(game.players[0].starResult.challenge,false);
  }
});

test('P1 | the real shadow must be hit personally, and a later decoy revokes the star',()=>{
  const m=create(4,false,3),s=m.journey,[p,q,r]=m.players;
  assert.ok(hit(m,p,'boss','bow').ok);
  assert.ok(hit(m,q,'boss','bow').ok);
  assert.equal(s.boss.revealUntil,s.now+2000);
  assert.match(challengeHint(s,p),/真身显形 2 秒/);
  to(m,s.now+1000);assert.ok(hit(m,q,s.clones[0].id,'bow').ok);
  s.boss.hp=0;advance(m,new Map());
  assert.deepEqual([p,q,r].map(a=>a.starResult.stars),[3,2,2]);
  assert.match(q.starResult.reason,/分身/);
  assert.match(r.starResult.reason,/尚未完成/);
});

test('P1 | rescue at exactly 3 seconds counts, late rescues free the victim without a star',()=>{
  for(const delay of [3000,3050]){
    const m=create(6,false,2),s=m.journey,[p,q]=m.players;
    to(m,s.boss.castAt+1500);const web=s.webs[0];
    assert.equal(s.webs.length,2);
    assert.ok(hit(m,q,web.id).ok);
    assert.match(challengeHint(s,p),/破网 1\/2/);
    to(m,web.createdAt+delay);
    assert.ok(hit(m,q,web.id).ok);
    assert.equal(q.stats.rescues,1);
    assert.equal(p.webImmuneUntil,m.time+4000);
    assert.equal(q.challenge.count,Number(delay===3000));
    assert.equal(p.challenge.count,0);
    s.boss.hp=0;advance(m,new Map());
    assert.equal(q.starResult.challenge,delay===3000);
    assert.equal(p.starResult.challenge,false);
  }
});

test('P1 | a failed round awards zero and retry starts without old credit',()=>{
  const m=create(1),s=m.journey,[p]=m.players;
  to(m,s.boss.castAt);point(p,7,0);to(m,s.warnings[0].at);
  assert.equal(p.challenge.count,1);
  p.revives=0;p.hp=0;
  advance(m,new Map());
  assert.equal(s.phase,'failed');assert.equal(p.starResult.stars,0);
  assert.equal(p.starResult.reason,'全队阵亡');
  assert.ok(command(m,p,'retry').ok);
  assert.equal(p.challenge.count,0);
  assert.equal(p.challenge.attempt,2);
});

test('P1 | a temporary refuge or jumping over a pad cannot fill the last seal',()=>{
  const m=create(7),s=m.journey,[p]=m.players;
  s.boss.phase=3;
  const fire={kind:'fire',refuges:[{x:0,z:14,radius:1}]};
  p.challenge.count=2;
  point(p,0,14);
  lockCast(s,fire,[p]);resolveChallenge(s,fire,[p],new Set());
  assert.equal(p.challenge.count,2);
  point(p,0,0);p.grounded=false;p.y=1.7;
  lockCast(s,fire,[p]);resolveChallenge(s,fire,[p],new Set());
  assert.equal(p.challenge.count,2);
  point(p,0,0);p.grounded=true;
  lockCast(s,fire,[p]);resolveChallenge(s,fire,[p],new Set());
  assert.equal(p.challenge.count,3);
});
