import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controls,playSheet,lobbySheet } from '../scripts/arcade/panels.js';
import { visibleGame } from '../scripts/server/roomArcade.js';
import { createGame,action,advance } from '../scripts/server/arcadeGame.js';
import { ArcadeStore } from '../scripts/server/arcadeStore.js';

const settings={id:'one',mode:'journey',seed:1};
const people=[{id:'x',team:'red',name:'red',role:'wukong'}];

test('J2 — the last player to fall can still request a retry from the result controls',()=>{
  const g=createGame(settings,people),p=g.players[0];
  g.stage='play';g.countdown=0;
  for(let i=0;i<301;i++)advance(g,new Map());
  p.hp=p.revives=0;
  advance(g,new Map());
  assert.equal(g.journey.phase,'failed');
  const m=visibleGame(g,p);
  assert.match(controls({m}).gear,/do\/retry/);
  assert.equal(action(g,p,{type:'retry',seq:1}).ok,true);
  assert.equal(p.hp,100);
});

test('First clear reaches the correct board before the group starts its next chapter',t=>{
  const dir=mkdtempSync(join(tmpdir(),'cloud-first-'));
  const db=new ArcadeStore(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const {id}=db.seat('r','player');
  const m=createGame(settings,[{...people[0],id}]);
  for(let i=0;i<301;i++)advance(m,new Map());
  m.journey.boss.hp=0;
  advance(m,new Map());
  db.save('r',m);
  assert.equal(db.stats('r',id).boards['journey-1'][0].score,1);
  assert.equal(action(m,m.players[0],{type:'next',seq:1}).ok,true);
  db.save('r',m);
  assert.equal(db.seat('r','player').progress.unlocked,2);
  assert.equal(db.stats('r',id).boards['journey-1'][0].score,1);
});

test('Magic and classic shop sheets match rules, no enemy positions for an eliminated viewer',()=>{
  for(const variant of ['magic','classic']){
    const g=createGame({...settings,mode:'bed',size:1,variant},[...people,{...people[0],team:'blue',id:'y'}]);
    const p=g.players[0];
    const sheet=playSheet({m:visibleGame(g,p),page:'shop'});
    assert.equal(sheet.body.match(/data-k="buy\//g).length,variant==='classic'?11:21);
    p.out=true;
    assert.equal(visibleGame(g,p).players.length,1);
  }
});

test('Lobby escapes player names in every invitation',()=>{
  const table={...settings,phase:'invite',players:[{...people[0],name:'<b>Hi</b>'}]};
  const s=lobbySheet({lobby:{id:'x',table},opts:{}});
  assert.ok(s.body.includes('&lt;b&gt;Hi'));
});
