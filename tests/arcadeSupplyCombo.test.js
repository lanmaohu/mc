import test from 'node:test';
import assert from 'node:assert/strict';
import { comboHit,comboHint } from '../scripts/arcade/combo.js';
import { createGame, action } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { create } from '../scripts/arcade/journey.js';
import { clearFloor,expirePicks } from '../scripts/arcade/endless.js';
import { floorPanel } from '../scripts/arcade/endlessPanel.js';
import { btn } from '../scripts/arcade/panels.js';

function game(endless=false){
  const m=createGame({id:'test',mode:'journey',...(endless?{endlessStart:1}:{})},
    ['first','second','third','fourth'].map(id=>({id,role:'steve',progress:{cleared:[1,2,3,4,5,6,7]}})));
  m.stage='play';m.countdown=0;
  if(endless){m.endless.completed=4;create(m);}
  m.time=m.journey.now=m.journey.until;m.journey.phase=endless?'cleared':'fight';
  return m;
}

test('A4 bonus deltas are individual, bounded, private and stable across ultimates and rejoin',()=>{
  const m=game(),[a,b,c,d]=m.players;
  a.energy=80;b.energy=96;c.energy=100;d.hp=0;
  comboHit(m,a,'sword',m.time);
  comboHit(m,b,'bow',m.time+=4000);
  const hint=p=>comboHint(visibleGame(m,p));
  a.energy=0;
  assert.match(hint(a),/\+10/);assert.match(hint(b),/\+4/);assert.match(hint(c),/已满/);
  assert.equal(hint(d),'合击成功');assert.equal(d.energy,0);
  for(const q of visibleGame(m,a).players)assert.equal(q.comboReward,undefined);
  assert.equal(JSON.parse(JSON.stringify(visibleGame(m,b))).me.comboReward.gain,4);
  m.time+=2300;
  assert.match(hint(b),/冷却 14 秒/);
  comboHit(m,b,'sword',m.time);
  comboHit(m,c,'bow',m.time);
  assert.equal(m.journey.teamCombo.count,1);
  m.time+=13700;assert.equal(hint(b),'合击已就绪');
  m.time+=1500;assert.equal(hint(b),'');
  c.energy=99.98;a.energy=96.45;
  comboHit(m,c,'sword',m.time);
  comboHit(m,b,'bow',m.time);
  assert.match(hint(c),/不足 0\.1/);assert.match(hint(a),/\+3\.5/);
  assert.equal(m.journey.teamCombo.count,2);
});

test('A5 full-stat manual picks are refused, deadline applies each useful default exactly once',()=>{
  const m=game(true),[a,b,c,d]=m.players;
  a.hp=85;b.hp=b.maxHp;b.energy=27;c.hp=c.maxHp;c.energy=100;d.out=true;d.hp=0;
  clearFloor(m);
  const sheet=p=>floorPanel({m:visibleGame(m,p)},btn);
  assert.match(sheet(b).body,/超时自动选择能量 30/);
  assert.match(sheet(c).body,/超时自动选择护盾 20/);
  assert.match(sheet(d).body,/已出局/);
  for(const [p,k] of [[b,'heal'],[c,'energy'],[d,'shield']])
    assert.equal(action(m,p,{seq:p.seq+1,type:'endlessPick',target:k}).ok,false);
  const at=m.endless.pickUntil;
  expirePicks(m,at-1);assert.equal(b.energy,27);
  m.time=m.journey.now=at;
  assert.equal(action(m,b,{seq:b.seq+1,type:'endlessPick',target:'shield'}).ok,false);
  expirePicks(m,at);
  assert.deepEqual([a.hp,b.energy,c.energy,d.hp],[a.maxHp,57,100,0]);
  assert.deepEqual(m.endless.choices,{first:'heal',second:'energy',third:'shield',fourth:'skip'});
  assert.match(sheet(a).body,/实际 \+15/);assert.match(sheet(b).body,/实际 \+30/);
  const copy=JSON.parse(JSON.stringify(m));expirePicks(copy,at+50000);
  assert.equal(copy.players[1].energy,57);
  create(copy,{now:at});assert.deepEqual(copy.players[2].barriers.map(x=>x.hp),[20]);
  assert.equal(copy.players[1].supplyReceipt,undefined);
  assert.equal(copy.players[3].hp,0);
});
