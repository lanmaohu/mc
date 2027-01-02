import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldWorkshop } from '../scripts/worldWorkshop/controller.js';
import {
  createStatus, describeTriggerHint, liveSummary, triggerHints
} from '../scripts/worldWorkshop/panelStatus.js';
import { inventionExamples } from '../scripts/worldWorkshop/inventions.js';
import { samples } from '../scripts/worldWorkshop/panelView.js';
import { parseLocal, toRule } from '../scripts/worldWorkshop/rules.js';

const {cards} = parseLocal('每10秒加速20%持续4秒；入夜时夜视20秒；受伤时跳得更高25%持续5秒');
const [every,night,hurt] = cards;
const [block,potion,combo] = inventionExamples.map(example => parseLocal(example.text).cards[0]);

function countedRule(kind,target,count = 2) {
  return {...toRule(every),trigger:{kind,target,count}};
}

test('UX-4 building hints name the required material and effect', () => {
  for (const [target,label] of Object.entries({
    stone:'石头',tree:'原木',any:'基础建材',sand:'沙子',dirt:'泥土'
  })) {
    assert.equal(describeTriggerHint(countedRule('build',target)),'放 2 块' + label + '加速');
  }
});

test('UX-4 mining hints distinguish natural ore and specific ore types', () => {
  for (const [target,label] of Object.entries({
    coalOre:'煤矿',ironOre:'铁矿',diamondOre:'钻石矿',any:'天然矿'
  })) {
    assert.equal(describeTriggerHint(countedRule('mine',target)),'挖 2 块' + label + '加速');
  }
});

test('UX-4 combat hints name the enemy and required number of defeats', () => {
  for (const [target,label] of Object.entries({
    patrolZombie:'巡逻兵',boneArcher:'骨弓手',ironWarden:'铁甲亡灵',any:'怪'
  })) {
    assert.equal(describeTriggerHint(countedRule('kill',target)),'击败 2 只' + label + '加速');
  }
});

test('UX-4 health, time and daylight hints work with legacy and normalized rules', () => {
  assert.equal(describeTriggerHint(hurt),'受伤触发跳高');
  assert.equal(describeTriggerHint({...toRule(hurt),condition:'half'}),'受伤触发跳高(半血以下)');
  assert.equal(describeTriggerHint(night),'等天黑触发夜视');
  assert.equal(describeTriggerHint({...toRule(night),trigger:{kind:'dawn'}}),'等天亮触发夜视');
  assert.equal(describeTriggerHint(every),'每 10 秒触发加速');
  assert.equal(describeTriggerHint(toRule(every)),'每 10 秒触发加速');
});

test('UX-4 reward and encounter samples use concise effect phrases', () => {
  const phrases = {heal:'回血',drop:'额外掉落',spawn:'刷怪',weather:'改天气'};
  const seen = new Set();
  for (const {text} of samples) {
    for (const card of parseLocal(text).cards) {
      const {effect} = toRule(card);
      if (!Object.hasOwn(phrases,effect.kind)) continue;
      assert.ok(describeTriggerHint(card).includes(phrases[effect.kind]),text);
      seen.add(effect.kind);
    }
  }
  assert.deepEqual(seen,new Set(['heal','drop','spawn','weather']));
  const rain = parseLocal('入夜时下雨 15 秒').cards[0];
  assert.equal(describeTriggerHint(rain),'等天黑触发改天气');
});

test('UX-4 custom blocks and potions explain how to use the invention', () => {
  const blockHint = describeTriggerHint(block);
  assert.match(blockHint,/石头/);
  assert.ok(blockHint.startsWith('放'));
  assert.ok(blockHint.endsWith('造' + block.effect.name));

  const potionHint = describeTriggerHint(potion);
  assert.equal(potionHint,'按 F7 或点药瓶喝' + potion.effect.name);
  assert.match(potionHint,/F7/);
});

test('UX-4 combos explain drink and standard triggers without repeating 触发', () => {
  const drink = {...combo,trigger:{kind:'drink',count:1}};
  const mine = {...combo,trigger:{kind:'mine',target:'ironOre',count:4}};
  const dusk = {...combo,trigger:{kind:'night'}};
  assert.equal(describeTriggerHint(drink),'喝 1 瓶工坊药水触发' + combo.effect.name);
  assert.equal(describeTriggerHint(mine),'挖 4 块铁矿触发' + combo.effect.name);
  assert.equal(describeTriggerHint(dusk),'等天黑触发' + combo.effect.name);
});

test('UX-4 malformed normalized rules return empty hints without suppressing valid hints', () => {
  const malformed = [
    {format:2,trigger:{kind:'build',target:'stone'},effect:{kind:'speed'}},
    {format:2,trigger:{kind:'every'},effect:{kind:'speed'}},
    {format:2,trigger:{kind:'night'},effect:{kind:'unknown'}},
    {format:2,trigger:{kind:'build',target:'stone',count:1},effect:{kind:'block',name:''}},
    {format:2,trigger:{kind:'use'},effect:{kind:'potion'}},
    {format:2,trigger:{kind:'drink',count:0},effect:{kind:'combo',name:'x'}},
    {format:2,trigger:{kind:'build',target:'unknown',count:1},effect:{kind:'block',name:'x'}},
    {format:2,trigger:{kind:'build',target:'constructor',count:1},effect:{kind:'block',name:'x'}},
    {format:2,trigger:{kind:'build',target:['stone'],count:1},effect:{kind:'block',name:'x'}},
    {format:2,trigger:{kind:'use'},effect:{kind:'potion',name:'   '}},
    {format:2,trigger:{kind:'night'},effect:{kind:'combo',name:42}},
    {format:2,trigger:{kind:'night'},effect:{kind:'combo',name:'   '}},
    {format:2,trigger:{kind:'night'},effect:{kind:'constructor'}},
    {format:2,trigger:{kind:'night'},effect:{kind:['speed']}},
    {format:2,trigger:{kind:'every',interval:0},effect:{kind:'speed'}},
    {format:2,trigger:{kind:'every',interval:1.5},effect:{kind:'speed'}},
    {format:2,trigger:{kind:'every',interval:'10'},effect:{kind:'speed'}},
    countedRule('build','constructor'),
    countedRule('mine','__proto__'),
    countedRule('kill',['any']),
    countedRule('build',{toString:null}),
    countedRule('build','stone',0),
    countedRule('mine','ironOre',1.5),
    countedRule('kill','any',-1),
    countedRule('kill','any','2')
  ];

  for (const rule of malformed) {
    assert.equal(describeTriggerHint(rule),'',JSON.stringify(rule));
  }
  assert.deepEqual(triggerHints([...malformed,every,night]),[
    '每 10 秒触发加速','等天黑触发夜视'
  ]);
});

test('UX-4 triggerHints skips invalid cards, preserves order and deduplicates before limiting', () => {
  assert.equal(describeTriggerHint(null),'');
  assert.equal(describeTriggerHint(undefined),'');
  assert.equal(describeTriggerHint({}),'');
  assert.equal(describeTriggerHint('invalid'),'');
  assert.deepEqual(triggerHints(null),[]);
  assert.deepEqual(triggerHints({cards}),[]);
  assert.deepEqual(triggerHints([]),[]);

  const mixed = [null,every,{},toRule(every),night,night,hurt];
  const expected = ['每 10 秒触发加速','等天黑触发夜视','受伤触发跳高'];
  assert.deepEqual(triggerHints(mixed),expected.slice(0,2));
  assert.deepEqual(triggerHints(mixed,1),expected.slice(0,1));
  assert.deepEqual(triggerHints(mixed,3),expected);
  assert.deepEqual(triggerHints(mixed,Infinity),expected);
  assert.deepEqual(triggerHints(mixed,0),[]);
  assert.deepEqual(triggerHints(mixed,-1),[]);
});

test('UX-4 liveSummary shows pending actions but suppresses completed rules and duplicate hints', () => {
  const details = [
    {card:every},
    {card:toRule(every)},
    {card:night,notice:'夜视已开启'},
    {card:hurt}
  ];
  const summary = liveSummary({running:true,details},{});
  assert.equal(summary.activity,'每 10 秒触发加速 · 受伤触发跳高');
  assert.equal(summary.recent,'');

  const completed = liveSummary({
    running:true,details:[{card:night,notice:'夜视已开启'}],cards:[night]
  },{});
  assert.equal(completed.activity,'');
  assert.equal(liveSummary({running:false,details},{}).activity,'');
});

test('UX-4 liveSummary keeps custom block material instructions within the hint limit', () => {
  const details = [every,night,hurt,potion,block,block].map(card => ({card}));
  const summary = liveSummary({running:true,details},{});
  const hints = summary.activity.split(' · ');
  assert.match(summary.activity,/石头/);
  assert.ok(hints.includes(describeTriggerHint(block)));
  assert.equal(hints.length,3);
  assert.equal(new Set(hints).size,hints.length);
});

test('UX-4 result notices take priority without hiding progress or other runtime feedback', () => {
  const state = {
    running:true,
    details:[{card:block},{card:night}],
    notice:'效果已触发',
    progress:[{label:'挖矿',count:1,total:3}],
    next:7
  };
  const summary = liveSummary(state,{});
  assert.equal(summary.activity,'挖矿 1/3 · 下次 7 秒');
  assert.equal(summary.recent,'效果已触发');
  assert.doesNotMatch(summary.activity,/石头|等天黑/);
});

test('UX-4 liveSummary falls back to two legacy card hints when details are absent', () => {
  // Legacy runtime snapshots stay unchanged: the solo start toast provides first-step
  // guidance, while liveSummary still supports callers that supply state.cards.
  const expected = '每 10 秒触发加速 · 等天黑触发夜视';
  assert.equal(liveSummary({running:true,cards},{}).activity,expected);
  assert.equal(liveSummary({running:true,cards,details:[]},{}).activity,expected);
  assert.equal(liveSummary({running:true,cards,notice:'完成'},{}).activity,'');
  assert.equal(liveSummary({running:false,cards},{}).activity,'');
});

function fakeElement() {
  const children = new Map();
  return {
    hidden:false,
    textContent:'',
    dataset:{},
    addEventListener() {},
    replaceChildren() {},
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector,fakeElement());
      return children.get(selector);
    }
  };
}

test('UX-4 HUD stop buttons and status labels distinguish personal, shared and voting states', () => {
  const hud = fakeElement();
  const header = fakeElement();
  const status = createStatus({
    dialog:{open:false,dataset:{}},
    hud,
    field:() => fakeElement(),
    button:name => {
      assert.equal(name,'status');
      return header;
    },
    mode:() => 'solo'
  });

  assert.match(hud.innerHTML,/<button data-act="stop-shared" class="danger">停止全房玩法<\/button>/);
  assert.match(hud.innerHTML,/<button data-act="stop" class="danger">关闭玩法<\/button>/);

  status.reset();
  assert.equal(header.textContent,'运行状态');
  assert.equal(header.hidden,true);

  status.update({running:true,details:[{card:block}]});
  assert.equal(header.textContent,'查看运行中');
  assert.equal(header.hidden,false);
  assert.equal(hud.querySelector('[data-act=stop]').hidden,false);
  assert.equal(hud.querySelector('[data-act=stop-shared]').hidden,true);
  assert.match(hud.querySelector('[data-act=inspect]').querySelector('span').textContent,/石头/);

  const shared = {runId:'shared-1',name:'花园',own:true,cards:[]};
  status.roomState({shared});
  assert.equal(header.textContent,'共享中 · 查看');
  assert.equal(hud.querySelector('[data-act=stop]').hidden,true);
  assert.equal(hud.querySelector('[data-act=stop-shared]').hidden,false);

  const proposal = {proposalId:'vote-1',remaining:12,agreed:1,total:3,cards:[]};
  status.roomState({proposal});
  assert.equal(header.textContent,'去投票 12s');

  status.roomState({});
  assert.equal(header.textContent,'查看运行中');
  status.update({running:false});
  assert.equal(header.textContent,'运行状态');
  assert.equal(header.hidden,true);
});

function game(solo,hud) {
  const player = {
    playerName:'A',health:100,maxHealth:100,
    startPlaying() { this.isActive = true; },
    setInteractionModalOpen(open) { this.interactionModalOpen = open; }
  };
  if (hud !== undefined) player.hud = hud;

  const requests = [];
  const mpClient = {
    solo,connected:!solo,worldRulesV2:!solo,
    accountGame:solo ? null : {room:'room-1',owner:'A'},
    sendWorldWorkshop(payload) {
      requests.push(payload);
      return true;
    }
  };
  const panel = {
    open(state) { this.update(state); },
    close() {},
    update(state) { this.state = state; },
    roomState(room) { this.room = room; }
  };
  const workshop = new WorldWorkshop({
    player,
    dayNight:{isNight:false},
    mpClient,
    touchControls:{cancelInput() {}},
    createPanel(actions) { return Object.assign(panel,actions); }
  });
  return {workshop,player,panel,requests};
}

test('UX-6 solo start announces the first two steps exactly once after successful activation', () => {
  const toasts = [];
  const {workshop,panel} = game(true,{showToast:(...args) => toasts.push(args)});
  workshop.open();

  assert.equal(workshop.start([],'无效玩法'),false);
  assert.deepEqual(toasts,[]);

  assert.equal(workshop.start(cards,'疾风之夜'),true);
  assert.equal(panel.state.running,true);
  assert.deepEqual(toasts,[
    ['已开启「疾风之夜」：每 10 秒触发加速 · 等天黑触发夜视',3200]
  ]);

  // Legacy runtime snapshots must retain their original public shape.
  assert.equal(Object.hasOwn(panel.state,'cards'),false);
  assert.equal(Object.hasOwn(panel.state,'hints'),false);
  assert.equal(Object.hasOwn(panel.state,'details'),false);

  workshop.close(true);
  assert.equal(toasts.length,1);
  workshop.stop();
  assert.equal(toasts.length,1);
});

test('UX-6 solo activation is safe without a HUD or showToast method', () => {
  for (const hud of [undefined,{}]) {
    const {workshop,panel} = game(true,hud);
    workshop.open();
    assert.equal(workshop.start([night],'夜行'),true);
    assert.equal(panel.state.running,true);
    workshop.stop();
    assert.equal(panel.state.running,false);
  }
});

test('UX-6 unnamed runs and missing hints have actionable fallback messages', () => {
  const toasts = [];
  const {workshop} = game(true,{showToast:(...args) => toasts.push(args)});
  workshop.announceStart('',[night]);
  workshop.announceStart('自由探索',[]);
  workshop.announceStart('',null);
  assert.deepEqual(toasts,[
    ['已开启玩法：等天黑触发夜视',3200],
    ['已开启「自由探索」，按 F8 查看或关闭',3200],
    ['已开启玩法，按 F8 查看或关闭',3200]
  ]);
});

test('UX-6 online start waits for confirmation and announces each new runId only once', () => {
  const toasts = [];
  const {workshop,requests,panel} = game(false,{showToast:(...args) => toasts.push(args)});
  workshop.open();

  assert.equal(workshop.start([night],'夜行'),'pending');
  assert.equal(requests[0].action,'start');
  assert.equal(panel.state.running,false);
  assert.deepEqual(toasts,[]);
  workshop.close(true);

  const ownRun = {runId:'run-1',name:'夜行',cards:[night]};
  workshop.receive({
    action:'room',revision:1,requestId:requests[0].requestId,ownRun
  });
  assert.equal(panel.state.running,true);
  assert.deepEqual(toasts,[['已开启「夜行」：等天黑触发夜视',3200]]);

  workshop.receive({action:'room',revision:2,ownRun:{...ownRun}});
  workshop.receive({action:'room',revision:3,ownRun,message:'房间已更新'});
  workshop.receive({
    action:'runtime',runId:'run-1',drops:[],
    state:{running:true,next:null,effects:[]}
  });
  assert.equal(toasts.length,1);

  const second = {runId:'run-2',cards:[hurt]};
  const shared = {runId:'run-2',own:true,name:'轻盈',cards:[hurt]};
  workshop.receive({action:'room',revision:4,ownRun:second,shared});
  assert.deepEqual(toasts,[
    ['已开启「夜行」：等天黑触发夜视',3200],
    ['已开启「轻盈」：受伤触发跳高',3200]
  ]);

  workshop.receive({action:'room',revision:5,ownRun:{...second},shared});
  workshop.receive({action:'room',revision:6,ownRun:null});
  workshop.receive({action:'room',revision:4,ownRun:second,shared});
  assert.equal(toasts.length,2);
  assert.equal(panel.state.running,false);
});

test('UX-6 a private run does not borrow another player’s shared name', () => {
  const toasts = [];
  const {workshop} = game(false,{showToast:(...args) => toasts.push(args)});
  const shared = {runId:'shared',own:false,name:'别人的花园',cards:[block]};

  workshop.receive({action:'room',revision:1,shared});
  assert.deepEqual(toasts,[]);

  const ownRun = {runId:'private',cards:[every]};
  workshop.receive({action:'room',revision:2,shared,ownRun});
  workshop.receive({action:'room',revision:3,shared,ownRun});
  assert.deepEqual(toasts,[['已开启玩法：每 10 秒触发加速',3200]]);
});

test('UX-6 shared name fallback matches runId regardless of the ownership flag', () => {
  const toasts = [];
  const {workshop} = game(false,{showToast:(...args) => toasts.push(args)});

  workshop.receive({
    action:'room',revision:1,
    ownRun:{runId:'B'},
    shared:{runId:'A',own:true,name:'花园'}
  });
  assert.deepEqual(toasts,[['已开启玩法，按 F8 查看或关闭',3200]]);

  workshop.receive({
    action:'room',revision:2,
    ownRun:{runId:'C'},
    shared:{runId:'C',own:false,name:'共享乐园'}
  });
  assert.deepEqual(toasts,[
    ['已开启玩法，按 F8 查看或关闭',3200],
    ['已开启「共享乐园」，按 F8 查看或关闭',3200]
  ]);
});

test('UX-6 online runs without a nonempty runId are not announced', () => {
  const toasts = [];
  const {workshop} = game(false,{showToast:(...args) => toasts.push(args)});

  workshop.receive({
    action:'room',revision:1,
    ownRun:{runId:'',cards:[night]},
    shared:{runId:'',own:true,name:'花园'}
  });
  workshop.receive({
    action:'room',revision:2,
    ownRun:{name:'未确认玩法',cards:[every]}
  });
  assert.deepEqual(toasts,[]);
});
