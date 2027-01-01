import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Group, Sprite, Vector3 } from 'three';
import { getSkin, createExclusiveWeapon } from '../scripts/characterModels.js';
import { attachAvatarArmor } from '../scripts/avatarArmor.js';
import { ruleAlert, ruleHelp, ruleStatus } from '../scripts/arcade/ruleBattle.js';
import { battleArmor, drawRuleWarning, ruleCamera, syncRuleActor, visibleInWorkshop } from '../scripts/arcade/ruleScene.js';
import { add, dist, eye, look } from '../scripts/arcade/motion.js';

function scene() {
  return {
    id:'match', mode:'bed', stage:'play', practice:'solo', time:30000,
    teams:{red:{bed:true},blue:{bed:true}},blocks:{},
    me:{team:'red', x:0,y:.5,z:0, hp:120,maxHp:200, giantUntil:40000},
    workshop:{mine:true,format:2,cards:[
      {event:'kill',effect:'veil'}, {event:'timer',every:30,effect:'giant'}
    ]},
    ruleState:{warning:null,log:[]}
  };
}

test('V2-05/10 countdown uses match time, skips non-periodic cards and the 15 minute boundary',()=>{
  const m=scene();
  m.time=29950;
  assert.match(ruleStatus(m),/下次巨人.*1 秒/);
  m.time=30000;
  assert.match(ruleStatus(m),/下次巨人.*30 秒.*巨人.*10 秒/);
  assert.match(ruleStatus(m),/max="200" value="120"/);
  m.workshop.cards.push({event:'timer',every:20,effect:'lightning'});
  Object.assign(m.me,{speedUntil:36500,speedPct:20,veilUntil:31000,doubleUntil:32000});
  const live=ruleStatus(m);
  assert.match(live,/下次落雷预警.*10 秒.*隐身.*1 秒.*加速 \+20%.*7 秒.*二段跳.*2 秒/);
  m.paused=true;
  assert.equal(ruleStatus(m),live);
  m.paused=false;
  m.time=40000;
  assert.match(ruleStatus(m),/下次巨人等 2 项.*20 秒/);
  assert.doesNotMatch(ruleStatus(m),/隐身|加速|二段跳/);
  m.time=899950;
  assert.doesNotMatch(ruleStatus(m),/下次/);
  m.result={};
  assert.equal(ruleStatus(m),'');
  for (const workshop of [null,{format:1}]) {
    const old={...scene(),workshop};
    assert.equal(ruleStatus(old)+ruleHelp(old)+ruleAlert(old),'');
  }
});

test('V2-05 private single-player log shows at most five escaped rows, never the target',()=>{
  const m=scene();
  m.ruleState.log=Array.from({length:6},(_,i)=>({at:90000-i*10000,text:'巨人 · <已触发>',target:'private-name'}));
  const out=ruleHelp(m);
  assert.match(out,/01:30.*&lt;已触发&gt;/);
  assert.equal((out.match(/<li>/g)||[]).length,5);
  assert.doesNotMatch(out,/00:40|private-name|<已触发>/);
  m.workshop.mine=false;
  assert.doesNotMatch(ruleHelp(m),/巨人 ·|判定/);
  m.workshop.mine=true;
  m.practice=null;
  assert.doesNotMatch(ruleHelp(m),/巨人 ·|判定/);
});

test('V2-07 giant scales all five skins, attached weapons and armor around the same feet, then resets',()=>{
  assert.equal(battleArmor({armor:0}),null);
  assert.equal(battleArmor({armor:1}).feet,'iron');
  for (const role of ['steve','wukong','bajie','shaseng','tangseng']) {
    const p=scene().me;
    const actor=new Group(), body=new Group(), label=new Sprite();
    actor.height=1.75;
    actor.bodyGroup=body;
    actor.position.set(2,.5,3);
    actor.add(body,label);
    actor.scale.setScalar(1);
    const joints=getSkin(role).build(body);
    const weapon=createExclusiveWeapon(role);
    if (weapon) joints.handMount.add(weapon);
    const gear=attachAvatarArmor(body,joints,role);
    gear.update(battleArmor({armor:2}));
    const size=()=>new Box3().setFromObject(body).getSize(new Vector3());
    syncRuleActor(actor,p,40000);
    const before=size();
    syncRuleActor(actor,p,30000);
    syncRuleActor(actor,p,31000);
    assert.ok(size().distanceTo(before.clone().multiplyScalar(1.5))<1e-6);
    assert.equal(label.position.y,actor.height*1.5+.62);
    assert.equal(label.scale.x,1);
    assert.deepEqual(body.getWorldPosition(new Vector3()).toArray(),[2,.5,3]);
    assert.equal(body.getObjectByName('armor-helmet').getWorldScale(new Vector3()).y,1.5);
    syncRuleActor(actor,p,40000);
    assert.ok(size().distanceTo(before)<1e-6);
    syncRuleActor(actor,{...p,hp:0},35000);
    assert.equal(body.scale.x,1);
    gear.dispose();label.material.dispose();
  }
});

test('V2-07 third-person boom preserves melee aim, retracts at a wall and cannot reveal veiled opponents',()=>{
  const m=scene(), copy=structuredClone(m);
  for (const [yaw,pitch] of [[0,0],[1.4,-.26],[-2.2,.35]]){
    const q=ruleCamera(m,yaw,pitch);
    assert.ok(q.boom>1.6);
    const target=add(eye(m.me),look(yaw,pitch),3.5);
    assert.ok(dist(target,add(q,look(yaw,q.pitch),dist(q,target)))<1e-7);
  }
  assert.deepEqual(m,copy);
  m.blocks['0,2,1']='wood';
  assert.equal(ruleCamera(m,0,0).boom,0);
  const q={team:'blue',x:0,y:.5,z:-4,hp:120,giantUntil:40000};
  assert.equal(visibleInWorkshop(m,q,true),true);
  m.blocks['0,2,-1']='wood';
  assert.equal(visibleInWorkshop(m,q,true),false);
  q.veilUntil=31000;
  m.follow='ally';
  assert.equal(visibleInWorkshop(m,q,false),false);
  assert.equal(visibleInWorkshop(m,q,true),false);
});

test('V2-08 locked warning footprint and player danger use inclusive horizontal and vertical bounds',()=>{
  const m=scene();
  m.ruleState.warning={x:0,y:.5,z:0,at:32000,amount:20};
  const view={box(...args){this.boxes.push(args);},label(...args){this.labels.push(args);}};
  const draw=()=>{
    view.boxes=[];view.labels=[];
    const before=structuredClone(m);
    drawRuleWarning(view,m);
    assert.deepEqual(m,before);
    assert.ok(view.boxes.every(box=>box.every(Number.isFinite)));
    return view.boxes;
  };
  const initial=draw();
  assert.match(ruleAlert(m),/2 秒后落雷.*离开/);
  assert.match(ruleStatus(m),/ca-rule-danger/);
  assert.equal(view.labels.length,0);
  const ring=initial.slice(0,36);
  for (const [x,,z] of ring) assert.ok(Math.abs(Math.hypot(x,z)-2)<1e-7);
  m.time=31000;
  Object.assign(m.me,{x:2,y:2.5});
  assert.match(ruleAlert(m),/1 秒后落雷/);
  m.me.y+=.001;
  assert.equal(ruleAlert(m),'');
  Object.assign(m.me,{x:2.001,y:.5});
  assert.equal(ruleAlert(m),'');
  m.me.x=6;
  assert.deepEqual(draw().slice(0,36),ring);
  assert.match(view.labels[0][3],/1 秒/);
  m.ruleState.warning=null;
  m.time=32000;
  assert.ok(draw().some(([,y])=>y>7));
  assert.equal(ruleAlert(m),'');
  m.time=32300;
  assert.deepEqual(draw(),[]);
  assert.equal(view.lastWarning,null);
  m.ruleState.warning={x:0,y:.5,z:0,at:34000,amount:20};
  draw();
  m.result={};
  assert.deepEqual(draw(),[]);
  assert.equal(view.lastWarning,null);
});
