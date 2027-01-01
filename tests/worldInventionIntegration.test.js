import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, until } from './authenticatedRoom.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';
import { terrainBlocks } from '../scripts/voxelTerrain.js';

const thorns = {format:2,condition:'any',trigger:{kind:'build',target:'sand',count:1},effect:{
  kind:'block',name:'仙人掌',color:'#75DA30',shape:'plant',radius:1,delay:10,duration:15,rest:10,
  effects:[{kind:'damage',amount:5}]
}};
const tonic = {format:2,condition:'any',trigger:{kind:'use'},effect:{
  kind:'potion',name:'湖萤',shape:'tall',color:'#44AADD',cooldown:5,
  effects:[{kind:'speed',percent:15,duration:3}]
}};
const ritual = {format:2,condition:'any',trigger:{kind:'drink',count:2},effect:{
  kind:'combo',name:'开夜眼',effects:[{kind:'jump',percent:25,duration:7},{kind:'vision',duration:12}]
}};

const type = 'world_workshop';
const room = p => p.messages.findLast(m => m.type === type && m.action === 'room');
const plants = p => p.latest('workshop_objects')?.objects;
const hits = p => p.messages.filter(m => m.type === 'combat_state' && m.hit?.kind === 'workshop');
const origin = { x: 160, y: 25, z: 160 };

function move(p, dx) {
  const combat = p.latest('combat_state') ?? p.init.combat;
  p.send({type:'player_update', x:origin.x+dx, y:origin.y+1.25, z:origin.z,
    slot:4, heldItemKey:'sand', hp:combat.hp, combatVersion:combat.version,
    isActive:true, isDead:false, weatherActive:true});
}

async function setup(t, guestSupports = true, mode = 'freeplay', extra = [], base = thorns) {
  let time = 100000;
  const {login,world} = await fixture(t, {defaultMode: mode, worldRuleNow: () => time});
  async function join(name, worldInventions) {
    const user = await login(name);
    const peer = await user.connect(await user.enter(), {
      combatSupported:true, worldRulesV2:true, worldInventions, arcadeV1:false, arcadeV2:false, arcadeP4:false
    });
    move(peer, 2);
    return peer;
  }
  const a = await join('plant_author', true);
  const b = await join('plant_guest', guestSupports);
  const cards = [base];
  a.send({type,action:'start',requestId:'plant',name:'深林',cards:[...cards,...extra]});
  await until(() => room(a)?.requestId === 'plant','room decision');
  async function place(p, dx, runId) {
    const writerId = (p === a ? 'a' : 'b').repeat(32);
    const sequence = (p.latest('block_changes_ack')?.sequence ?? 0) + 1;
    const cell = {...origin,x:origin.x+dx,blockId:terrainBlocks.sand.id};
    if (runId) cell.workshop = {runId,action:'place',stock:2,remaining:1};
    p.send({type:'block_changes',writerId,sequence,edits:[cell]});
    await until(() => p.latest('block_changes_ack')?.sequence === sequence,'sand saved at '+cell.x);
    assert.deepEqual(p.latest('block_changes_ack'),{type:'block_changes_ack',writerId,sequence,edits:[]});
    assert.ok(world().blocks.some(([x,y,z,id]) => x===cell.x && y===cell.y && z===cell.z && id===cell.blockId));
  }
  return {a,b,place,world,advance:ms => { time += ms; }};
}

async function accept(a,b) {
  const {proposalId} = await until(() => room(b)?.proposal,'guest receives proposal');
  b.send({type,action:'vote',requestId:'approve',proposalId,agree:true});
  await until(() => room(a)?.shared && room(a).shared.runId === room(b)?.shared?.runId,'both agree');
  return room(a).shared.runId;
}

test('IN-4 older clients can still play, but cannot be exposed to unseen thorns', async t => {
  const {a,b} = await setup(t,false);
  assert.match(room(a).message,/更新/);
  assert.equal(room(a).shared,null);
  assert.equal(room(b),undefined);
  a.send({type,action:'start',requestId:'ordinary',cards:parseLocal('入夜时下雨 15 秒').cards});
  await until(() => room(b)?.proposal,'ordinary V2 vote');
});

test('IN-4 survival rooms cannot activate a cactus even with a direct start request', async t => {
  const {a} = await setup(t,true,'survival');
  assert.match(room(a).message,/生存/);
  assert.equal(room(a).proposal,null);
  assert.equal(room(a).ownRun,null);
});

test('IN-4 a veto cancels the cactus proposal and a late approval cannot revive it', async t => {
  const {a,b,place,advance} = await setup(t);
  const {proposalId} = await until(() => room(b)?.proposal,'guest vote');
  b.send({type,action:'vote',requestId:'veto',proposalId,agree:false});
  await until(() => [a,b].every(p => room(p)?.proposal === null),'veto sent to both clients');
  assert.match(room(a).message,/拒绝/);
  b.send({type,action:'vote',requestId:'late',proposalId,agree:true});
  await until(() => room(b)?.requestId === 'late','late vote response');
  assert.match(room(b).message,/失效/);
  move(a,1);
  await place(a,0,proposalId);
  advance(10_000);
  await place(a,-1);
  for (const p of [a,b]) {
    assert.equal(room(p).shared,null);
    assert.equal(room(p).ownRun,null);
    assert.equal(plants(p),undefined);
    assert.equal(hits(p).length,0);
  }
});

test('IN-2/4 authenticated planting, shared lifecycle, authoritative hits and guest stop', async t => {
  const {a,b,advance} = await setup(t);
  const {proposalId} = await until(() => room(b)?.proposal,'consent');
  assert.equal(room(a).ownRun,null);
  assert.equal(plants(b)?.length ?? 0,0);
  b.send({type,action:'vote',requestId:'accept',proposalId,agree:true});
  const {runId} = await until(() => room(a)?.shared,'start after both agree');
  const base = {...origin, blockId:terrainBlocks.sand.id,
    workshop:{runId,action:'place',stock:2,remaining:1}};
  const batch = {type:'block_changes',writerId:'d'.repeat(32),sequence:1,edits:[base]};
  a.send(batch);
  a.send(batch);
  await until(() => plants(a)?.length && plants(b)?.length,'both see one seedling');
  assert.equal(plants(a).length,1);
  assert.deepEqual(plants(a),plants(b));
  assert.equal(plants(a)[0].stage,'waiting');
  assert.equal(plants(a)[0].y,origin.y+1);
  move(b, 1);
  await until(() => a.latest('player_state')?.player.x === origin.x+1,'guest one block away');
  assert.equal(hits(b).length,0);
  const stage = s => until(() => [a,b].every(p => plants(p)?.[0]?.stage === s), s);
  advance(10000);
  await stage('active');
  await until(() => hits(b).length, 'first prick');
  assert.equal(hits(b)[0].hp,b.init.combat.hp-5);
  assert.equal(hits(b)[0].hit.amount,5);
  assert.equal(hits(a).length,0);
  advance(4000);
  await until(() => plants(b)[0].remaining===11,'still near');
  assert.equal(hits(b).length,1);
  advance(11000);
  await stage('rest');
  move(a,-1);
  await until(() => b.latest('player_state')?.player.x === origin.x-1,'author nearby');
  assert.equal(hits(a).length,0);
  advance(10000);
  await stage('active');
  await until(() => hits(b).length===2 && hits(a).length===1,'next growth can prick both');
  assert.equal(hits(b)[1].hp,b.init.combat.hp-10);
  assert.equal(hits(a)[0].hp,a.init.combat.hp-5);
  b.send({type,action:'stop',requestId:'end',runId});
  await until(() => [a,b].every(p=>!room(p).shared && plants(p)?.length===0),'room clear');
});

test('IN-4 opening the backpack during a sand save preserves the plant but pauses personal bonuses', async t => {
  const bonus = parseLocal('每放置1块沙子，跳跃高度提升30%持续8秒').cards;
  assert.equal(bonus.length,1);
  const {a,b} = await setup(t,true,'freeplay',bonus);
  const {proposalId} = await until(() => room(b)?.proposal,'plant vote');
  b.send({type,action:'vote',requestId:'approve',proposalId,agree:true});
  const {runId} = await until(() => room(a)?.shared,'shared garden');
  a.send({type:'block_changes',writerId:'a'.repeat(32),sequence:1,edits:[
    {...origin,blockId:terrainBlocks.sand.id,workshop:{runId,action:'place',stock:1,remaining:0}}
  ]});
  a.send({type:'player_update',...origin,x:origin.x+2,isActive:false,workshopPaused:true});
  await until(() => plants(b)?.length === 1, 'saved seed visible while author is paused');
  const live = a.messages.findLast(m => m.type === type && m.action === 'runtime');
  assert.deepEqual(live.state.effects,[]);
});

const state = p => p.messages.findLast(m => m.type === type && m.action === 'runtime')?.state;

test('IN-2/4 only the author can drink, the room chooses all effects and a replay cannot count twice',async t => {
  const {a,b,advance} = await setup(t,true,'freeplay',[ritual],tonic);
  const runId = await accept(a,b);
  await until(() => state(a)?.potions?.length === 1,'active bottle');
  const drink={type,action:'drink',requestId:'sip',runId,index:0,effects:[{kind:'heal',amount:999}]};
  b.send(drink);
  a.send({...drink,runId:'stale'});
  a.send({...drink,index:1});
  a.send(drink);
  a.send(drink);
  a.send({...drink,requestId:'too-soon'});
  await until(() => state(a).potions[0].remaining===5,'cooldown starts');
  assert.deepEqual(state(a).effects,[{effect:'speed',percent:15,remaining:3}]);
  assert.equal(state(a).progress[0].count,1);
  advance(5000);
  await until(() => !state(a).potions[0].remaining,'cooldown ends');
  a.send(drink);
  a.send({type,action:'stop',runId:'old',requestId:'barrier'});
  await until(() => room(a)?.requestId==='barrier','room processed replay');
  assert.deepEqual(state(a).effects,[]);
  assert.equal(state(a).progress[0].count,1);
  a.send({...drink,requestId:'second'});
  await until(() => state(a).effects.length===3,'three concurrent effects');
  assert.equal(state(a).progress[0].count,0);
  assert.equal(state(b),undefined);
  advance(7000);
  await until(() => state(a).effects.length===1,'vision outlives jump');
  assert.deepEqual(state(a).effects,[{effect:'vision',percent:0,remaining:5}]);
  b.socket.close();
  await until(() => !room(a)?.shared && !room(a)?.ownRun,'no continuation without consent');
});

test('IN-2/4 a second custom shape grants temporary effects to a guest and disconnect clears them',async t => {
  const gate = {...thorns,effect:{...thorns.effect,name:'紫霞环',color:'#7733AF',shape:'ring',radius:2,
    delay:0,duration:0,rest:0,effects:[{kind:'jump',percent:50,duration:12},{kind:'vision',duration:6}]}};
  const {a,b,place,world} = await setup(t,true,'freeplay',[],gate);
  await place(a,-1);
  const runId=await accept(a,b);
  await place(b,3,runId);
  await place(a,0,runId);
  await until(() => b.latest('workshop_aura')?.effects.length===2,'guest receives two powers');
  assert.deepEqual(plants(b),[{...origin,y:26,name:'紫霞环',color:'#7733AF',shape:'ring',radius:2,
    stage:'active',remaining:0}]);
  assert.equal(hits(b).length,0);
  assert.equal(state(b),undefined);
  a.socket.close();
  await until(() => !room(b)?.shared && plants(b)?.length===0 && b.latest('workshop_aura')?.effects.length===0,
    'author departure clears both aura and shared objects');
  assert.ok(world().blocks.some(([x,y,z,id])=>x===origin.x && y===origin.y && z===origin.z && id===terrainBlocks.sand.id));
});

test('IN-4 voting rejects unsupported effects, nested payloads and unpaired drink rules before activation',async t=>{
  const {a,b}=await setup(t,true,'freeplay',[],ritual);
  assert.match(room(a).message,/药水/);
  const invalid=[
    {...tonic,effect:{...tonic.effect,name:'<script>'}},
    {...tonic,effect:{...tonic.effect,effects:[{kind:'damage',amount:1}]}},
    {...thorns,effect:{...thorns.effect,effects:[{kind:'damage',amount:21}]}},
    {...thorns,effect:{...thorns.effect,effects:[{kind:'damage',amount:1,inventory:{iron:500}}]}}
  ];
  for(const [i,card] of invalid.entries()){
    const requestId='invalid'+i;
    a.send({type,action:'start',requestId,cards:[card]});
    await until(()=>room(a)?.requestId===requestId,'server-side rejection');
    assert.match(room(a).message,/无效/);
    assert.equal(room(a).ownRun,null);
    assert.equal(room(a).proposal,null);
    assert.equal(room(b),undefined);
  }
});
