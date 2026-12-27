import { beginChallenge } from '../scripts/arcade/challenges.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  award, canGo, commonStage, drop, handover, leader, mergeProgress,
  progress, RELICS, STAGES, unlocks
} from '../scripts/arcade/campaign.js';
import { campaignMap, mapState } from '../scripts/arcade/campaignPanel.js';
import { btn } from '../scripts/arcade/panels.js';

const prefix=n=>Array.from({length:n},(_,i)=>i+1);
function start(stage=1,difficulty='normal'){
  const record=difficulty==='hard'?{cleared:prefix(7),hard:{cleared:prefix(stage-1)}}:{cleared:prefix(stage-1)};
  const players=['阿云','小雨'].map((name,i)=>({
    id:'seat'+i,name,hp:100,progress:progress(record),online:true,remaining:45000,eligible:true
  }));
  const journey={stage,hard:difficulty==='hard',phase:'fight',startedAt:15000,now:22500,deaths:0,awards:[]};
  const m={difficulty,players,journey};
  leader(m);
  return m;
}
function win(m,elapsed=150000,deaths=0){
  Object.assign(m.journey,{phase:'cleared',now:m.journey.startedAt+elapsed,deaths});
  if(deaths)m.players[0].stats={deaths};
  award(m);
}
function replay(m){
  const s=m.journey;
  m.journey={stage:s.stage,hard:s.hard,phase:'fight',startedAt:s.now+15000,deaths:0,awards:[]};
  for(const p of m.players)if(!p.left){
    Object.assign(p,{remaining:45000,eligible:true,earnedStage:0,hp:100,stats:{}});
    beginChallenge(m.journey,p);
  }
}

test('C3 — old clear records grant only owned relics once, preserve skin and never infer unknown stars',()=>{
  for(let n=0;n<=7;n++){
    const r=progress({cleared:prefix(n),relics:['lotus'],best:{3:9}});
    assert.deepEqual(r.titles,STAGES.slice(0,n).map(s=>s.title));
    assert.equal(r.seals,n);
    assert.deepEqual(r.relics,['gold','shard','water','gourd','fire','fan','needle'].slice(0,n));
    assert.equal(r.skin,n===7?'取经归来':'');
    assert.equal(r.hard.unlocked,n===7?1:0);
    assert.deepEqual(r.stars,{});
    assert.deepEqual(progress(JSON.parse(JSON.stringify(r))),r);
    assert.ok(!('best' in r));
  }
  assert.deepEqual(progress({unlocked:7}).cleared,prefix(6));
  assert.deepEqual(progress({cleared:[1,3,6,7],unlocked:7,hard:{cleared:[1]}}),progress({unlocked:2}));
  assert.deepEqual(progress({cleared:[1,2],stars:{1:4,2:1.5,3:3}}).stars,{});
});

test('C3 — hard and normal keep separate best stars and combine only nine permanent rewards',()=>{
  const m=start(1,'hard');
  const [p]=m.players;
  assert.deepEqual(unlocks(p.progress),{normal:7,hard:1});
  const rewards=[];
  for(let n=1;n<=7;n++){
    m.journey.stage=n;
    assert.equal(commonStage(m.players,'hard'),n);
    // Isolate progression from the combat tests that generate these events.
    beginChallenge(m.journey,p).count=n===7?3:n===2?2:1;
    win(m,249000);
    rewards.push(m.journey.awards[0].relic);
    assert.equal(p.progress.hard.stars[n],3);
    assert.deepEqual(p.progress.stars,{});
    assert.equal(p.progress.seals,7);
    assert.equal(p.earnedStage,n);
    replay(m);
    win(m,240001,1);
    assert.equal(p.starResult.stars,1);
    assert.equal(m.players[1].starResult.stars,2);
    assert.equal(m.journey.stars,2);
    assert.equal(p.progress.hard.stars[n],3);
    assert.deepEqual(m.journey.awards,[]);
    assert.equal(canGo(m,p,'next').ok,n<7);
    replay(m);
  }
  assert.deepEqual(rewards,['','','pill','','','','lotus']);
  assert.deepEqual([...p.progress.relics].sort(),Object.keys(RELICS).sort());
  const old=progress({cleared:prefix(7),stars:{1:2,7:3}});
  const combined=mergeProgress(old,p.progress);
  assert.deepEqual(combined,mergeProgress(p.progress,old));
  assert.deepEqual(combined.stars,old.stars);
  assert.deepEqual(combined.hard,p.progress.hard);
  assert.deepEqual(mergeProgress(combined,{unlocked:1}),combined);
});

test('C3 — reaching zero before resurrection loses the clean-run star, only a personal challenge can improve it',()=>{
  const m=start(2);
  win(m,239999,1);
  assert.equal(m.players[0].starResult.stars,1);
  assert.equal(m.players[1].starResult.stars,2);
  replay(m);
  win(m,240001,0);
  assert.equal(m.journey.stars,2);
  replay(m);
  m.players[1].hp=0;
  win(m,240000);
  assert.equal(m.players[0].starResult.stars,2);
  assert.equal(m.players[1].starResult.stars,1);
  replay(m);
  m.players[0].challenge.count=2;
  win(m,299000);
  assert.equal(m.players[0].progress.stars[2],3);
  assert.deepEqual(m.journey.awards,[]);
});

for(const difficulty of ['normal','hard'])for(const stage of [1,7]){
  test('C4 — '+difficulty+' stage '+stage+' reconnects before the last hit, then in a second run misses it and retries',()=>{
    const before=start(stage,difficulty), q=before.players[1];
    q.online=false;
    before.journey.now+=1000;q.remaining-=1000;q.online=true;
    win(before);
    assert.equal(before.journey.awards.length,2);
    assert.equal(before.journey.awards[1].relic,drop(stage,difficulty));
    assert.equal(q.earnedStage,stage);

    const late=start(stage,difficulty);
    late.players[1].online=false;
    win(late);
    const m=JSON.parse(JSON.stringify(late));
    const [a,b]=m.players;
    assert.deepEqual(m.journey.awards.map(r=>r.id),[a.id]);
    assert.match(canGo(m,a,'retry').message,/小雨.*重连/);
    b.online=true;
    award(m);
    assert.deepEqual(m.journey.awards.map(r=>r.id),[a.id]);
    assert.equal(b.earnedStage,undefined);
    assert.equal(canGo(m,a,'next').ok,false);
    if(stage!==7)assert.match(canGo(m,a,'next').message,/小雨.*未解锁/);
    assert.equal(canGo(m,a,'retry').stage,stage);
    assert.ok(canGo(m,a,'retry').ok);
    replay(m);win(m);
    assert.deepEqual(m.journey.awards.map(r=>r.id),[b.id]);
    assert.deepEqual(a.progress,b.progress);
    assert.equal(canGo(m,a,'next').ok,stage<7);
    replay(m);win(m);
    assert.deepEqual(m.journey.awards,[]);
  });
}

test('C4 — expired reservations, voluntary departures and late arrivals are ineligible at the winning tick',()=>{
  for(const state of [{remaining:0},{left:true},{eligible:false},{returned:true}]){
    const m=start();
    Object.assign(m.players[1],state);
    win(m);
    assert.equal(m.journey.awards.length,1);
    assert.equal(m.players[1].progress.seals,0);
  }
});

test('C4 — succession follows entry order, rejects stale commands and waits for reserved teammates',()=>{
  const m=start(),[a,b]=m.players;
  const c={...b,id:'seat2',name:'第三人'};
  m.players.push(c);
  assert.equal(leader(m),a.id);
  assert.ok(!handover(m,b,c.id).ok);
  assert.ok(!handover(m,a,a.id).ok);
  assert.ok(handover(m,a,c.id).ok);
  assert.ok(!handover(m,a,b.id).ok);
  c.online=false;
  assert.equal(leader(m),a.id);
  a.online=false;
  assert.equal(leader(m),b.id);
  c.online=a.online=true;
  assert.equal(leader(m),b.id);
  assert.ok(!canGo(m,b,'retry').ok);
  m.journey.phase='failed';
  assert.ok(!canGo(m,c,'retry').ok);
  assert.ok(!canGo(m,b,'next').ok);
  assert.ok(canGo(m,b,'retry').ok);
  c.online=false;
  assert.ok(!handover(m,b,c.id).ok);
  assert.ok(!canGo(m,b,'retry').ok);
  c.left=true;
  assert.ok(canGo(m,b,'retry').ok);
  a.online=b.online=false;
  assert.equal(leader(m),null);
  a.online=true;
  assert.equal(leader(m),a.id);
});

test('C4 — route shows safe names, party limit, locks, true stars, mechanic, recommendation and gift',()=>{
  const a={lobby:{progress:progress({cleared:prefix(3),stars:{2:3}}),
    players:[{id:'x',name:'<小雨>',unlocks:{normal:4,hard:0}}]},selected:['x'],opts:{chapter:0,difficulty:'normal'}};
  assert.equal(mapState(a).chapter,4);
  const html=campaignMap(a,btn);
  for(const item of ['最高共同关 · 第 4 关','未解锁','可挑战','已通','推荐孙悟空','紫金葫芦','★★★','影子','&lt;小雨&gt;']){
    assert.ok(html.includes(item),item);
  }
  assert.ok(!html.includes('<小雨>'));
  assert.match(html,/data-k="difficulty\/hard"[^>]*disabled/);
  a.opts.chapter=5;
  assert.match(mapState(a).reason,/小雨.*未解锁/);
  a.opts.chapter=0;a.opts.difficulty='hard';a.lobby.progress=progress({cleared:prefix(7)});
  assert.equal(mapState(a).common,0);
  assert.match(mapState(a).reason,/小雨.*普通七关/);
  a.lobby.players[0].unlocks.hard=1;
  assert.equal(mapState(a).chapter,1);
  assert.equal(mapState(a).reason,'');
  a.lobby.players=[];
  assert.match(mapState(a).reason,/已离开/);
});
