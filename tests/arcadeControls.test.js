import test from 'node:test';
import assert from 'node:assert/strict';
import { controls,lobbySheet,playSheet } from '../scripts/arcade/panels.js';
import { BattleFeedback,describeEvent,touchAim } from '../scripts/arcade/hudFeedback.js';
import { defaults,layout,moveKey,collides,saveLayout,loadLayout,positionKeys } from '../scripts/arcade/touchLayout.js';

const screens=[[320,568],[390,844],[667,375],[844,390],[820,1024],[1024,820],[1280,900]];

test('A2 双入口显示可用状态，在同一房间还可以开新局',()=>{
  const a={mpClient:{accountGame:{}},available:true,page:'lobby',lobby:{players:[]}};
  assert.match(lobbySheet(a).body,/正在读取/);
  a.requestError=true;
  assert.match(lobbySheet(a).body,/重试/);
  a.requestError=false;
  a.mpClient.accountGame=null;
  assert.match(lobbySheet(a).body,/返回登录/);
  a.mpClient.accountGame={};
  Object.assign(a.lobby,{id:'me',activeGames:2,wins:11,progress:{unlocked:2,cleared:[1]}});
  const {body}=lobbySheet(a);
  assert.deepEqual([...body.matchAll(/data-k="mode\/(\w+)"/g)].map(x=>x[1]),['bed','journey']);
  assert.match(body,/暂无可邀请/);assert.match(body,/真人 11 胜/);
  assert.match(body,/2 场对局/);assert.match(body,/高老庄/);
  assert.doesNotMatch(body,/disabled/);
  const s=lobbySheet({...a,page:'mode',mode:'bed',opts:{size:1},selected:['peer']});
  assert.match(s.body,/名额已满/);assert.doesNotMatch(s.foot,/disabled/);
});

test('A2 战报按模式显示，旧模式和非法标签不可见',()=>{
  const stats={ms:117000,damage:220,deaths:3,kills:5,beds:1,resources:83,reason:'<b>对局结束</b>'};
  const bed={...stats,mode:'bed'},journey={...stats,mode:'journey',healing:60,taken:70,rescues:2,revives:1,
    rewards:[{title:'胜者'}]};
  const history={boards:{'old-mode':[{name:'bad'}]},recent:[{mode:'old',reason:'bad'},bed,journey,...Array(12).fill(journey)]};
  const {body}=lobbySheet({lobby:{},page:'stats',history});
  assert.equal(body.match(/用时/g).length,10);
  assert.doesNotMatch(body,/bad|<b>对局结束/);
  assert.match(body,/击杀.*死亡.*拆床.*伤害.*资源/);
  assert.match(body,/治疗.*承伤.*救援.*复活.*胜者/);
  const m={mode:'bed',me:{id:'1'},report:bed,result:{},rematch:true,players:[{},{}],votes:['1'],wait:14000};
  const r=playSheet({m,page:'result'});
  assert.match(r.foot,/回大厅.*disabled>换边再战 1\/2/);
  assert.doesNotMatch(playSheet({m:{...m,report:journey,mode:'journey',rematch:false}}).body,/拆床/);
});

test('A4 同帧反馈按个人序号去重，血量和方向来自真实事件，快照不会重播',()=>{
  const f=new BattleFeedback();
  const feedback=['hit','hurt','heal','shield','bed'].map((kind,id)=>({kind,id,at:1000,value:id+2,yaw:Math.PI/2}));
  const m={id:'a',time:1000,me:{feedback}};
  f.update(m,0,20);
  assert.equal(f.labels.size,5);
  assert.equal(f.labels.get('hurt').text,'← 左侧 −3');
  assert.equal(f.labels.get('heal').text,'回复 +4');
  assert.equal(f.labels.get('shield').text,'护盾挡下 5');
  assert.equal(describeEvent(feedback[1],Math.PI),'→ 右侧 −3');
  f.update(m,Math.PI,800);
  assert.equal(f.labels.get('hurt').until,1270);
  f.update({...m,id:'other',time:2400},0,1000);
  assert.equal(f.labels.size,0);
});

test('A4 危险预警优先，蓄力、冷却、能量显示服务端反馈',()=>{
  const p={hp:100,id:'1',role:'wukong',energy:45,revives:1,chargeMs:800,skillAt:5000};
  const m={mode:'journey',time:2000,me:p,players:[p],journey:{stage:1,phase:'fight',until:30000,
    boss:{name:'首领',hp:144,maxHp:600},warnings:[{text:'躲避'}]}};
  const u=controls({m,bow:true,preview:{text:'消耗'}});
  assert.match(u.alert,/躲避/);assert.doesNotMatch(u.alert,/消耗/);
  assert.match(u.charge,/0.8 \/ 1 秒/);assert.match(u.info,/45\/100/);assert.match(u.gear,/3 秒/);
  assert.match(controls({m,hold:'暂停'}).alert,/暂停/);
});

test('A5 七种屏幕、七档缩放和左右手镜像均保留准星与触屏目标',()=>{
  for(const [w,h] of screens){
    for(let size=80;size<=140;size+=10){
      const a=layout(w,h,{...defaults(),size});
      const b=layout(w,h,{...defaults(),size,left:true});
      assert.ok(a.restored&&b.restored);
      const boxes=Object.values(a.boxes);
      for(const [key,r] of Object.entries(a.boxes)){
        assert.ok(r.size>=44&&r.x>=4&&r.y>h/2+27&&r.x+r.size<=w-4&&r.y+r.size<=h-4);
        assert.ok(!boxes.some(t=>r!==t&&collides(r,t)));
        assert.equal(b.boxes[key].x,w-r.x-r.size);
      }
      const joy={dataset:{slot:'joy'},style:{}};
      positionKeys({querySelectorAll:()=>[joy]},a);
      assert.ok(parseFloat(joy.style.width)>74&&parseFloat(joy.style.top)>h/2);
    }
  }
  assert.ok(layout(320,568,{...defaults(),size:140}).constrained);
});

test('A5 拖动可换位，禁止遮挡退出和准星，横竖屏独立保存和复位',()=>{
  const prefs=defaults(),w=390,h=844;
  const {jump,attack}=layout(w,h,prefs).boxes;
  assert.equal(moveKey(w,h,prefs,'jump',w/2,h/2),false);
  assert.equal(moveKey(w,h,prefs,'jump',w-60,10),false);
  assert.equal(moveKey(w,h,prefs,'jump',attack.x,attack.y),true);
  const after=layout(w,h,prefs).boxes;
  assert.deepEqual(after.jump,attack);assert.deepEqual(after.attack,jump);
  const values=new Map(),previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},configurable:true});
  try{
    saveLayout(false,prefs);saveLayout(true,{...defaults(),left:true,look:75,stick:90});
    assert.deepEqual(loadLayout(false),prefs);
    assert.equal(loadLayout(true).look,75);assert.equal(loadLayout(true).stick,90);
    saveLayout(false,defaults());assert.deepEqual(loadLayout(false),defaults());
    assert.equal(loadLayout(true).left,true);
  }finally{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  }
});

test('A5 辅助瞄准默认关闭，不锁守床、墙后、远处或分身中的首领',()=>{
  assert.equal(defaults().assist,false);
  const m={mode:'journey',me:{hp:100,x:0,y:.5,z:0},journey:{phase:'fight',pillars:[],clones:[],webs:[],
    boss:{hp:100,x:.6,y:.5,z:-8}}};
  assert.ok(touchAim(m,0,0).yaw<0);
  assert.equal(touchAim({...m,mode:'bed'},0,0),null);
  assert.equal(touchAim(m,1,0),null);
  m.journey.clones=[{}];assert.equal(touchAim(m,0,0),null);
  m.journey.clones=[];m.journey.pillars=[{x:0,z:-4,radius:1}];
  assert.equal(touchAim(m,0,0),null);
  m.journey.pillars=[];m.journey.boss.z=-27;
  assert.equal(touchAim(m,0,0),null);
});
