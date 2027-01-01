import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldWorkshop } from '../scripts/worldWorkshop/controller.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const {cards} = parseLocal('每10秒加速20%持续4秒；入夜时夜视20秒；受伤时跳得更高25%持续5秒');

function game(t, solo = true) {
  const player = {
    playerName:'A', health:100, maxHealth:100,
    setInteractionModalOpen(open) { this.interactionModalOpen = open; },
    startPlaying() { this.isActive = true; }
  };
  const dayNight = { isNight:false };
  const mpClient = {solo, connected:!solo, arcade:{}, accountGame:solo ? null : {room:'r',owner:'A'}};
  const panel = {
    open(state) { this.visible = true; this.update(state); },
    close() { this.visible = false; },
    update(state) { this.state = state; },
    receive(msg) { this.last = msg; }
  };
  const workshop = new WorldWorkshop({player, dayNight, mpClient,
    touchControls:{cancelInput() {}},
    createPanel(actions) { return Object.assign(panel,actions); }
  });
  globalThis.document = {hidden:false};
  t.after(() => {delete globalThis.document;});
  return {player, dayNight, mpClient, workshop, panel};
}

function activate({workshop, panel, player, dayNight}) {
  workshop.open();
  assert.equal(panel.visible,true);
  assert.equal(player.interactionModalOpen,true);
  assert.equal(panel.onStart(cards),true);
  panel.onClose();
  assert.equal(player.interactionModalOpen,false);
  dayNight.isNight = true;
  player.health = 60;
  workshop.update(10);
  assert.equal(player.workshopSpeed,1.2);
  assert.equal(player.workshopJump,1.25);
  assert.equal(dayNight.workshopVision,true);
}

test('solo activation, preview, background, timers, replacing and stopping a snapshot',t=>{
  const g = game(t);
  const {workshop, panel, player,dayNight} = g;
  activate(g);
  workshop.open();
  workshop.update(4);
  assert.equal(panel.state.effects.length,3);
  assert.equal(panel.onStart([]),false);
  panel.onClose();
  document.hidden = true;
  workshop.update(4);
  document.hidden = false;
  assert.equal(player.workshopSpeed,1.2);
  workshop.update(4);
  assert.equal(player.workshopSpeed,1);
  assert.equal(player.workshopJump,1.25);
  workshop.open();
  assert.equal(panel.onStart([cards[0]]),true);
  panel.onClose();
  assert.equal(dayNight.workshopVision,false);
  assert.equal(player.workshopJump,1);
  workshop.update(10);
  assert.equal(player.workshopSpeed,1.2);
  panel.onStop();
  assert.equal(player.workshopSpeed,1);
  assert.equal(panel.state.running,false);
});

test('two players in one room do not share rules or replies',t=>{
  const a=game(t,false), b=game(t,false);
  b.mpClient.accountGame.owner='B';
  activate(a);
  assert.notEqual(a.panel.scope(),b.panel.scope());
  b.workshop.open();
  assert.equal(b.panel.state.running,false);
  a.workshop.receive('late');
  assert.equal(a.panel.last,undefined);
  b.workshop.receive('b');
  assert.equal(b.panel.last,'b');
  b.mpClient.accountGame.owner='C';
  b.workshop.receive('late');
  assert.equal(b.panel.last,'b');
});

for (const [name,interrupt] of Object.entries({
  arena:g=>g.player.arenaRestricted=true,
  ride:g=>g.player.snowRide='race',
  arcade:g=>g.mpClient.arcade.active=true,
  lobby:g=>g.mpClient.arcade.page='lobby',
  death:g=>g.player.isDead=true,
  disconnect:g=>g.mpClient.connected=false,
  logout:g=>g.mpClient.accountGame.ended=true,
  select:g=>g.mpClient.accountGame.selecting=true,
  change:g=>g.mpClient.accountGame.owner='other'
})) {
  test('clears effects and closes an open editor on '+name,t=>{
    const g=game(t,false);
    activate(g);
    g.workshop.open();
    interrupt(g);
    g.workshop.update(0.1);
    assert.equal(g.panel.visible,false);
    assert.equal(g.player.workshopJump,1);
    assert.equal(g.player.workshopSpeed,1);
    assert.equal(g.dayNight.workshopVision,false);
    assert.equal(g.panel.state.running,false);
    assert.equal(g.panel.onStart(cards),false);
    g.workshop.reset();
  });
}

test('a room named solo cannot read the matching solo player library',t=>{
  const a=game(t), b=game(t,false);
  b.mpClient.accountGame.room='solo';
  assert.notEqual(a.panel.scope(), b.panel.scope());
});

test('a transition and lost health while editing do not appear as new events on resume',t=>{
  const {workshop,panel,player,dayNight}=game(t);
  workshop.open();
  assert.ok(panel.onStart(cards));
  panel.onClose();
  workshop.update(2);
  workshop.open();
  player.health=40;
  dayNight.isNight=true;
  workshop.update(7);
  panel.onClose();
  workshop.update(1);
  assert.deepEqual(panel.state,{running:true,next:7,effects:[]});
});

test('new online controller waits for a confirmed run, preserves old state on rejection and ignores stale effects', t=>{
  const {workshop,panel,mpClient,player}=game(t,false);
  const requests=[];
  mpClient.worldRulesV2=true;
  mpClient.sendWorldWorkshop=msg=>{requests.push(msg);return true;};
  workshop.open();
  assert.equal(panel.onStart(cards,'测试'),'pending');
  assert.equal(requests[0].action,'start');
  assert.equal(panel.state.running,false);
  panel.roomState=()=>{};
  panel.onClose();
  const ownRun={runId:'a',cards};
  workshop.receive({action:'room',revision:1,ownRun});
  const state={running:true,next:null,effects:[{effect:'jump',percent:30,remaining:8}]};
  workshop.receive({action:'runtime',runId:'a',state,drops:[]});
  assert.equal(player.workshopJump,1.3);
  workshop.receive({action:'room',revision:2,ownRun,message:'有人拒绝'});
  assert.equal(player.workshopJump,1.3);
  workshop.receive({action:'room',revision:3,ownRun:null});
  workshop.receive({action:'room',revision:1,ownRun});
  workshop.receive({action:'runtime',runId:'a',state,drops:[]});
  assert.equal(player.workshopJump,1);
  assert.equal(panel.state.running,false);
});

test('a late pickup receipt after a retry or stop reconciles inventory exactly once',t=>{
  const {workshop,mpClient,player}=game(t,false);
  const requests=[];
  Object.assign(mpClient,{
    worldRulesV2:true,sendWorldWorkshop:m=>{requests.push(m);return true;},
    isBlockInventoryActionPending:()=>false,isDoorActionPending:()=>false,
    isWeaponUpgradePending:()=>false,isProfileSaveBlocked:()=>false,
    prepareProfileSave:payload=>({...payload,saveSequence:4,saveSession:'session'})
  });
  Object.assign(player,{inventory:{iron:3},salvageLedger:{},position:{x:0,y:4,z:1},
    serializeProgress:()=>({inventory:{...player.inventory},salvageLedger:{}}),
    applyInventoryChange:patch=>Object.assign(player.inventory,patch)});
  workshop.runId='abc';
  workshop.drops=[{id:'abc:1',...player.position}];
  workshop.pickup();
  workshop.claim.until=0;
  workshop.pickup();
  assert.equal(requests.length,2);
  assert.deepEqual(requests[0],requests[1]);
  workshop.stop();
  const result={action:'pickup',ok:true,requestId:requests[0].requestId,item:'iron',amount:1,salvageLedger:{iron:1}};
  workshop.receive(result);
  workshop.receive(result);
  assert.equal(player.inventory.iron,4);
});

test('IN-4 a guest retains visible objects and the shared stop action across respawn', t => {
  const { player, mpClient, workshop, panel } = game(t, false);
  const sent = [], draws = [];
  Object.assign(mpClient, {worldRulesV2:true, sendWorldWorkshop: msg => sent.push(msg)});
  workshop.drawObjects = objects => draws.push(objects);
  panel.roomState = state => { panel.room = state; };
  const shared = {runId:'garden',own:false,cards:parseLocal('入夜时下雨 15 秒').cards};
  workshop.receive({action:'room',revision:1,shared,ownRun:{runId:'private',cards}});
  player.isDead = true;
  workshop.reset({death:true});
  assert.equal(sent[0].runId,'private');
  assert.equal(workshop.running,null);
  assert.equal(panel.room.shared.runId,'garden');
  assert.deepEqual(draws,[]);
  player.isDead = false;
  panel.onStopShared(panel.room.shared.runId);
  assert.deepEqual([sent[1].action,sent[1].runId],['stop','garden']);
  workshop.reset();
  assert.deepEqual(draws,[[]]);
  assert.equal(panel.room.shared,undefined);
});

test('IN-4 the best source wins and ending either source preserves the other', t => {
  const g=game(t);
  activate(g);
  const {workshop,player,dayNight}=g;
  workshop.setAura([{effect:'speed',percent:10,remaining:7},{effect:'jump',percent:45,remaining:3}]);
  assert.equal(player.workshopSpeed,1.2);
  assert.equal(player.workshopJump,1.45);
  workshop.setAura([]);
  assert.equal(player.workshopJump,1.25);
  workshop.setAura([{effect:'vision',percent:0,remaining:5}]);
  workshop.stop();
  assert.equal(player.workshopSpeed,1);
  assert.equal(dayNight.workshopVision,true);
  workshop.reset();
  assert.equal(dayNight.workshopVision,false);
});
