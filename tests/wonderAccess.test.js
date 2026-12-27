import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { QuestWorld } from '../scripts/questWorld.js';
import { naturalWonders, naturalBlockId } from '../scripts/server/combatTerrain.js';
import { atSpring, collect, intact, letters, unobstructed } from '../scripts/wonders/rules.js';
import { discoveryNotices } from '../scripts/wonders/view.js';
import { WonderField } from '../scripts/wonders/field.js';
import { advanceDragons, dragonAction } from '../scripts/wonders/dragon.js';

const site = (kind,x,z) => naturalWonders(x,z).find(p => p.kind === kind);
const edit = (x,y,z,id) => (u,v,w) => u===x && v===y && w===z ? id : naturalBlockId(u,v,w);

function quest(x,y,z) {
  const q=new QuestWorld({clock:{dayCount:1,timeOfDay:.75},read:naturalBlockId,persist:()=>true});
  q.sites=naturalWonders;
  q.actors=new Map([['A',{x,y,z,alive:true}]]);
  return q;
}

test('the real turtle can be recorded from all sides with its ore intact and after mining',()=>{
  const turtle=site('turtle',-124,-137);
  for(const [dx,dz] of [[0,2],[0,-2],[2,0],[-2,0]]) {
    const q=quest(turtle.x+dx,5.25,turtle.z+dz);
    assert.equal(q.read(turtle.x,4,turtle.z),5);
    assert.equal(collect(q,'A',turtle),'');
    assert.equal(q.record('A').finds.turtle,'玄龟甲片');
    assert.equal(q.read(turtle.x,4,turtle.z),5);
    q.read=edit(turtle.x,4,turtle.z,0);
    assert.equal(collect(q,'A',turtle),'');
    assert.equal(q.revision,1);
  }
  const q=quest(-122,5.25,-137);
  q.read=edit(-123,5,-137,5);
  assert.equal(collect(q,'A',turtle),'not_ready','another iron block still blocks the path');
  q.read=edit(-124,4,-137,3);
  assert.equal(collect(q,'A',turtle),'not_ready');
});

test('spring healing requires an open path even inside the horizontal radius',()=>{
  const sites=naturalWonders(48,144);
  const actor={x:50,y:12.25,z:144};
  assert.ok(atSpring(sites,actor,naturalBlockId));
  assert.ok(!atSpring(sites,actor,edit(49,12,144,17)));
  assert.ok(atSpring(sites,actor,edit(49,12,144,18)));
  assert.ok(atSpring(sites,actor,edit(49,11,144,33)),'thin carpet does not fill a whole cell');
});

test('a missing source or a broken fox route disables both the model and the receipt',()=>{
  for(const [kind,x,z,missing] of [
    ['fox',27,-14,edit(24,11,-14,0)], ['fox',27,-14,edit(25,12,-14,3)],
    ['falls',-48,-12,edit(-48,17,-14,0)]
  ]){
    const p=site(kind,x,z);
    const q=quest(x,p.y+2.25,z);
    assert.ok(intact(p,naturalBlockId));
    q.read=missing;
    assert.ok(!intact(p,q.read));
    assert.equal(collect(q,'A',p),'not_ready');
    q.read=naturalBlockId;
    assert.equal(collect(q,'A',p),'');
  }
});

test('an egg cannot pass through a wall or occupy an egg waiting for a failed save',()=>{
  const q=quest(27,13.25,-12);
  q.actors.set('B',{...q.actors.get('A')});
  for(const key of ['A','B']) q.edit(key,{finds:{egg:'金斑龙蛋'}});
  const set={op:'set',point:{x:27,y:12,z:-14}};
  q.read=edit(27,13,-13,3);
  assert.ok(dragonAction(q,'A',set,1000));
  assert.ok(!q.record('A').nest);
  q.read=naturalBlockId;
  assert.equal(dragonAction(q,'A',set,1000),'');
  q.persist=()=>false;
  advanceDragons(q,32000);
  q.persist=()=>true;
  assert.ok(dragonAction(q,'B',set,32100));
  assert.ok(!q.record('B').nest);
  assert.equal(dragonAction(q,'A',{op:'retry'},32200),'');
  assert.equal(dragonAction(q,'B',set,32300),'');
});

function fieldAt(position,wonders,read) {
  const receipts=[], notices=[];
  const getBlock=(...cell)=>({id:read(...cell)});
  const panel={
    scene:new Scene(), state:{}, player:{position}, mpClient:{},
    world:{children:[{loaded:true,position:{x:0,z:0},wonders,getBlock}],getBlock,strikes:new Set()},
    hud:{showToast:text=>notices.push(text)}, dayNight:{dayCount:3,timeOfDay:.75},
    submit(action,msg){assert.equal(action,'wild');receipts.push(msg.kind)}
  };
  return {field:new WonderField(panel),panel,receipts,notices};
}

test('a wall blocks both the white deer boost and the receipt, then opening the route grants one boost',()=>{
  const p=site('deer',68,-11);
  let read=edit(68,11,-10,3);
  const pos=new Vector3(68,12.25,-9);
  const {field,panel,receipts,notices}=fieldAt(pos,[p],(...cell)=>read(...cell));
  assert.ok(!unobstructed(p,pos,read));
  field.update(.1,true,{});
  assert.deepEqual(notices,[]);
  assert.ok(!panel.player.deerUntil);
  assert.deepEqual(receipts,[]);
  read=naturalBlockId;
  field.update(.1,true,{});
  assert.ok(panel.player.deerUntil>performance.now());
  panel.state.finds={deer:'鹿角符'};
  field.update(.1,true,{});
  assert.equal(notices.length,1);
  assert.deepEqual(receipts,['deer']);
});

test('occluded lightning cannot take the discovery slot, distinct sites do not share retry delays',()=>{
  const pos=new Vector3(0,5.25,0);
  const wonders=[{kind:'egg',x:0,y:3,z:1,base:1},{kind:'beetle',x:4,y:3,z:0,base:1}];
  const read=(x,y,z)=>x===0 && z===-1 && y>=4?3:x===0 && z===-2 && y===4?52:y===3?1:0;
  const {field,panel,receipts}=fieldAt(pos,wonders,read);
  panel.world.strikes.add('0,4,-2');
  field.update(.1,true,{});
  assert.deepEqual(receipts,['egg']);
  field.update(.1,true,{});
  assert.equal(receipts.length,1,'do not retry the same unacknowledged site immediately');
  pos.x=2;
  panel.pending={request:'in-flight'};
  field.update(.1,true,{});
  assert.equal(receipts.length,1);
  panel.pending=null;
  field.update(.1,true,{});
  assert.deepEqual(receipts,['egg','beetle']);
  pos.set(1,5.25,-2);
  field.update(.1,true,{});
  assert.deepEqual(receipts,['egg','beetle','thunder']);
  field.reset();
  field.update(.1,true,{});
  assert.equal(receipts.at(-1),'thunder');
  assert.equal(receipts.length,4);
});

test('either member of a flower pair shares the retry delay, but another meadow does not',()=>{
  const pair=x=>['bloom','wings'].map(kind=>({kind,x,y:3,z:0,base:1}));
  const pos=new Vector3(0,5.25,0);
  const {field,panel,receipts}=fieldAt(pos,[...pair(0),...pair(5)],(x,y)=>y===3?1:0);
  panel.dayNight.timeOfDay=.28;
  for(let i=0;i<4;i++) field.update(.1,true,{});
  assert.deepEqual(receipts,['bloom']);
  pos.x=5;
  field.update(.1,true,{});
  assert.deepEqual(receipts,['bloom','bloom']);
  for(let i=0;i<12;i++) field.update(.1,true,{});
  assert.deepEqual(receipts,['bloom','bloom','bloom']);
});

test('notices combine a meadow receipt, preserve rare titles, and never replay an old letter or deer boost',()=>{
  const finds={bloom:'百花笺',wings:'金蝶书签',deer:'鹿角符'};
  assert.deepEqual(discoveryNotices(null,{finds}),[]);
  const messages=discoveryNotices({},{finds});
  assert.equal(messages.length,1);
  assert.match(messages[0],/百花笺.*金蝶书签/);
  assert.deepEqual(discoveryNotices({finds},{finds:{...finds}}),[]);
  assert.deepEqual(discoveryNotices({finds:{bottle:letters[2]}},
    {finds:{bottle:[letters[1],letters[2]].join(' ')}}),['瓶中信 · '+letters[1]]);
  assert.deepEqual(discoveryNotices({finds:{bow:'彩虹石'}},{finds:{bow:'七彩宝匣'}}),['发现雨后彩虹 · 七彩宝匣']);
});
