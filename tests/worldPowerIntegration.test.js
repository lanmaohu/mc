import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture, until} from './authenticatedRoom.js';
import {terrainBlocks} from '../scripts/voxelTerrain.js';
import {WorldRules} from '../scripts/worldWorkshop/runtime.js';
import {WorldWorkshop} from '../scripts/worldWorkshop/controller.js';
import {liveSummary} from '../scripts/worldWorkshop/panelStatus.js';

const blink = {kind:'teleport',distance:4};
const back = {kind:'rewind',seconds:2};
const wolf = {kind:'transform',form:'wolf',duration:8};
const bottle = (name,...effects) => ({format:2,condition:'any',trigger:{kind:'use'},
  effect:{kind:'potion',color:'#0088EE',shape:'round',cooldown:5,name,effects}});
const ritual = {format:2,condition:'any',trigger:{kind:'drink',count:1},
  effect:{kind:'combo',name:'奔月',effects:[wolf]}};
const cards = [bottle('归途',back),bottle('风行',blink),ritual];
const sample = {health:60,maxHealth:100,night:false};

test('WP-2 rejected bottle does not spend cooldown or count, successful retry applies each action once',()=>{
  const calls=[];
  let ok=false;
  const rules=new WorldRules({apply(part){
    calls.push(part);
    return {ok,message:ok?'已生效':'还没有足够的记录'};
  }});
  assert.ok(rules.start(cards,sample));
  assert.equal(rules.drink(0,sample),false);
  assert.match(rules.state().notice,/记录/);
  assert.equal(rules.state().potions[0].remaining,0);
  assert.deepEqual(calls,[back]);
  ok=true;
  assert.ok(rules.drink(0,sample));
  assert.equal(rules.drink(0,sample),false);
  assert.deepEqual(calls,[back,back,wolf]);
  assert.equal(rules.state().potions[0].remaining,5);
  const mixed = new WorldRules({apply:()=>({ok:false,message:'没有落点'})});
  assert.ok(mixed.start([bottle('星光',blink,{kind:'vision',duration:4})],sample));
  assert.ok(mixed.drink(0,sample));
  assert.equal(mixed.state().effects[0].effect,'vision');
  assert.equal(mixed.state().potions[0].remaining,5);
});

test('WP-4 a guest can transform independently, keeps stronger bonuses and always restores the skin',()=>{
  const p={isActive:true,setWorkshopForm(form){this.skin=form;}};
  const mpClient={connected:true,worldRulesV2:true};
  const panel={roomState(){},update(state){this.state=state;}};
  const w=new WorldWorkshop({player:p,mpClient,dayNight:{},createPanel:()=>panel});
  const runId='shared';
  w.receive({action:'room',revision:1,shared:{runId}});
  const change=(form,remaining=7)=>w.onPower({runId,kind:'transform',form,remaining});
  change('wolf');
  assert.equal(p.workshopSpeed,1.3);
  assert.match(liveSummary(panel.state,w.room).activity,/狼.*7 秒/);
  w.setAura([{effect:'speed',percent:45,remaining:4}]);
  assert.equal(p.workshopSpeed,1.45);
  change('rabbit');
  assert.equal(p.workshopJump,1.5);
  change('cat');
  assert.equal(w.dayNight.workshopVision,true);
  assert.equal(p.workshopJump,1);
  w.receive({action:'room',revision:2,shared:null});
  assert.equal(w.dayNight.workshopVision,false);
  change('rabbit');
  assert.equal(p.skin,null);
  assert.equal(p.workshopSpeed,1.45);
  w.setAura([]);
  assert.equal(p.workshopSpeed,1);
});

const type='world_workshop';
const room=p=>p.messages.findLast(m=>m.type===type && m.action==='room');
const runtime=p=>p.messages.findLast(m=>m.action==='runtime')?.state;
const remote=p=>p.latest('player_state')?.player;
const caps={worldRulesV2:true,worldInventions:true,worldPowers:true,combatSupported:true,
  arcadeV1:false,arcadeV2:false,arcadeP4:false};
function move(p,x,hp=75,extras={}) {
  p.send({type:'player_update',x,y:26.25,z:160,yaw:Math.PI/2,isActive:true,isDead:false,weatherActive:true,
    combatVersion:(p.latest('combat_state') ?? p.init.combat).version,hp,...extras});
}
async function setup(t,options={}) {
  let now=100000;
  const {login}=await fixture(t,{defaultMode:options.mode ?? 'freeplay',worldRuleNow:()=>now});
  const join=async (name,worldPowers)=>{
    const u=await login(name);
    return u.connect(await u.enter(),{...caps,worldPowers});
  };
  const a=await join('power_owner',true);
  const b=await join('power_guest',!options.old);
  move(a,160);
  move(b,155);
  await until(()=>remote(b)?.x===160 && remote(a)?.x===155,'players ready');
  function start(list) {
    a.send({type,action:'start',requestId:'share',cards:list,name:'旅人'});
    return until(()=>room(a)?.requestId==='share' && room(a),'proposal decision');
  }
  async function agree() {
    const proposal=await until(()=>room(b)?.proposal,'review cards');
    assert.equal(room(a).ownRun,null);
    b.send({type,action:'vote',requestId:'yes',proposalId:proposal.proposalId,agree:true});
    return until(()=>room(a)?.ownRun?.runId,'unanimous');
  }
  async function place(edits,sequence=1) {
    a.send({type:'block_changes',writerId:'a'.repeat(32),sequence,edits});
    await until(()=>a.latest('block_changes_ack')?.sequence===sequence,'platform');
    assert.deepEqual(a.latest('block_changes_ack').edits,[]);
  }
  return {a,b,start,agree,place,advance(ms){now+=ms;}};
}

for (const [options,reason] of [[{old:true},/更新/],[{mode:'survival'},/生存/]]) {
  test('WP-3 power room refuses '+JSON.stringify(options),async t=>{
    const {start}=await setup(t,options);
    const result=await start(cards);
    assert.match(result.message,reason);
    assert.equal(result.ownRun,null);
    assert.equal(result.proposal,null);
  });
}

test('WP-3 authenticated room resolves facing, motion receipts, history, private health and visible form',async t=>{
  const {a,b,start,agree,place,advance}=await setup(t);
  assert.equal(a.init.worldPowers,true);
  await place(Array.from({length:10},(_,i)=>({x:158+i,y:24,z:160,blockId:terrainBlocks.stone.id})));
  await start(cards);
  const runId=await agree();
  const drink=(index,requestId)=>a.send({type,action:'drink',index,runId,requestId,
    position:{x:800,y:900,z:200},form:'cat',health:99});
  drink(0,'early');
  await until(()=>runtime(a)?.notice,'history warning');
  assert.equal(runtime(a).potions[0].remaining,0);
  assert.ok(!a.messages.some(m=>m.position && m.type==='workshop_power'));
  assert.ok(!remote(b).workshopForm);
  drink(2,'move'); // The combo is not a bottle and cannot consume a valid request ID.
  drink(1,'move');
  const moved=await until(()=>a.messages.find(m=>m.type==='workshop_power' && m.position),'server move');
  assert.deepEqual(moved.position,{x:164,y:26.25,z:160});
  await until(()=>remote(b)?.workshopForm==='wolf','visible to guest');
  assert.equal(remote(b).x,164);
  move(a,160,75,{yaw:0});
  await until(()=>remote(b)?.yaw===0,'old frame received');
  assert.equal(remote(b).x,164);
  move(a,165,45,{workshopMotionId:moved.motionId});
  await until(()=>remote(b)?.x===165,'movement resumes after receipt');
  advance(2000);
  drink(0,'early');
  a.send({type,action:'stop',runId:'stale',requestId:'barrier'});
  await until(()=>room(a)?.requestId==='barrier','rejected drink replay processed');
  assert.equal(runtime(a).potions[0].remaining,0);
  drink(0,'replay');
  const rewound=await until(()=>a.messages.find(m=>m.type==='workshop_power' && m.kind==='rewind' && m.position),'restored');
  assert.deepEqual(rewound.position,{x:160,y:26.25,z:160});
  assert.ok(rewound.motionId>moved.motionId);
  assert.equal(a.latest('combat_state').hp,75);
  assert.equal(a.latest('combat_state').rewind,true);
  assert.ok(!b.messages.some(m=>m.type==='workshop_power'));
  b.send({type,action:'stop',runId,requestId:'stop'});
  await until(()=>room(a).shared===null && remote(b).workshopForm===null,'guest restores appearance');
  assert.equal(room(a).ownRun,null);
});

test('WP-3 only the player who approaches a new block transforms, even after a guest respawn',async t=>{
  const {a,b,start,agree,place}=await setup(t);
  await start([{format:2,condition:'any',trigger:{kind:'build',target:'sand',count:1},effect:{
    kind:'block',shape:'ring',color:'#FFAA00',radius:2,delay:0,duration:0,rest:0,name:'金环',effects:[wolf]
  }}]);
  const runId=await agree();
  move(a,160,75,{slot:4,heldItemKey:'sand'});
  await place([{x:157,y:25,z:160,blockId:terrainBlocks.sand.id,workshop:{runId,action:'place',stock:2,remaining:1}}]);
  move(b,156);
  await until(()=>remote(a)?.workshopForm==='wolf','guest shape');
  assert.equal(b.latest('workshop_power').form,'wolf');
  assert.ok(!a.messages.some(m=>m.type==='workshop_power'));
  move(b,155,0,{isDead:true});
  await until(()=>remote(a)?.workshopForm===null,'death resets form');
  move(b,150);
  await until(()=>remote(a)?.x===150,'guest respawn');
  assert.equal(remote(a).workshopForm,null);
  assert.equal(room(b).shared.runId,runId);
});
