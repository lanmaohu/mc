import test from 'node:test';
import assert from 'node:assert/strict';
import { cardIssue, checkCard, checkCards, describeCard, hasPower, isShared, parseLocal, restriction } from '../scripts/worldWorkshop/rules.js';
import { WorldDraft, openLibrary } from '../scripts/worldWorkshop/draft.js';

function read(text) {
  const {cards,issues}=parseLocal(text);
  assert.deepEqual(issues,[],text);
  assert.equal(cards.length,1,text);
  return cards[0];
}
const teleport = distance => ({kind:'teleport',distance});
const transform = (form,duration) => ({kind:'transform',form,duration});
const rewind = seconds => ({kind:'rewind',seconds});
const withParts = (card,...effects) => ({...card,effect:{...card.effect,effects}});
const portal=read('创造方块「风门」，放置石头，蓝色圆环，靠近 1 格向前传送 6 格。');
const bottle=read('制作药水「月影」，紫色圆瓶，喝下变成狼 15 秒，冷却 10 秒。');
const rule=read('设计玩法「回溯」，受伤时回到 3 秒前的位置和生命。');

test('WP-1 · all three examples work alongside unnamed, conversational descriptions', () => {
  assert.deepEqual(portal.trigger,{kind:'build',target:'stone',count:1});
  assert.equal(portal.effect.radius,1);
  assert.deepEqual(portal.effect.effects,[teleport(6)]);
  assert.deepEqual(bottle.effect.effects,[transform('wolf',15)]);
  assert.deepEqual(rule.effect.effects,[rewind(3)]);
  assert.match(describeCard(portal),/不穿墙.*安全/);
  assert.match(describeCard(bottle),/狼.*加速 30%/);
  assert.match(describeCard(rule),/位置与生命.*不能复活/);
  const examples=[
    ['做瓶向前传送6格、变身为狼8秒的药水','potion',teleport(6),transform('wolf',8)],
    ['靠近方块向前传送8格','block',teleport(8)],
    ['喝下药水变成兔子15秒','potion',transform('rabbit',15)],
    ['受伤后时间倒流五秒','combo',rewind(5)],
    ['做一个喝了以后能变成兔子10秒的药水','potion',transform('rabbit',10)],
    ['制作药水「返航」，喝下时间倒流3秒，冷却6秒。','potion',rewind(3)],
    ['喝下药水后回到三秒前的位置并恢复当时的生命','potion',rewind(3)],
    ['每击败三只怪物，变身为狼五秒并恢复五点生命','combo',transform('wolf',5),{kind:'heal',amount:5}],
    ['做一瓶叫银河的药水，喝了让我向前闪现八格，然后变成一只猫咪，持续十秒','potion',teleport(8),transform('cat',10)],
    ['每次受伤时，回溯5秒并获得夜视七秒','combo',rewind(5),{kind:'vision',duration:7}],
    ['每喝一瓶药水时间倒流三秒','combo',rewind(3)],
  ];
  for (const [text,kind,...effects] of examples) {
    const card=read(text);
    assert.equal(card.effect.kind,kind,text);
    assert.deepEqual(card.effect.effects,effects,text);
    assert.deepEqual(read(describeCard(card)),card,text);
  }
  assert.equal(read(examples[5][0]).effect.cooldown,6);
  const lines=examples.slice(1,4).map(([text])=>text);
  assert.deepEqual(parseLocal(lines.join('\n')).cards,lines.map(read));
  assert.deepEqual(parseLocal(lines.reverse().join('。')).cards,lines.map(read));
  for (const name of ['闪现','时光回溯','变身','星火']) {
    const card=read('药水「'+name+'」，喝下回复10点生命');
    assert.equal(hasPower(card),false);
    assert.deepEqual(card.effect.effects,[{kind:'heal',amount:10}]);
  }
});

test('WP-1/4 · the same powers work on all carriers, round-trip and survive a mixed save', () => {
  for (const base of [portal,bottle,rule]) {
    for (const form of ['wolf','rabbit','cat']) {
      for (const parts of [
        [teleport(1),transform(form,30),{kind:'heal',amount:5}],
        [rewind(1),transform(form,1),{kind:'jump',percent:20,duration:6}],
        [teleport(12)], [rewind(10)]
      ]) {
        const card=withParts(base,...parts);
        assert.ok(hasPower(card));
        assert.ok(isShared(card));
        assert.equal(restriction(card,'solo'),'');
        assert.equal(restriction(card,'freeplay'),'');
        assert.match(restriction(card,'survival'),/生存房/);
        assert.deepEqual(checkCard(card),card);
        assert.deepEqual(read(describeCard(card)),card);
      }
    }
  }
  const old=read('入夜时夜视 8 秒');
  const original=read('做一瓶草莓药水，喝下回复五点生命');
  assert.equal(hasPower(old),false);
  assert.equal(hasPower(original),false);
  assert.equal(hasPower(null),false);
  const cards=[old,portal,original,bottle,rule];
  const draft=new WorldDraft();
  assert.ok(draft.append(cards,'松林之行'));
  const memory=new Map();
  const library=()=>openLibrary('mine',{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)});
  library().save(draft.current);
  draft.current.cards[1].effect.effects[0].distance=3;
  assert.deepEqual(library().works[0].cards,cards);
  assert.equal(portal.effect.effects[0].distance,6);
});

test('WP-2 · reject duplicate or conflicting powers and wrong shapes, units, fields and types', () => {
  const fail=()=>assert.fail('accessor executed');
  const getter=Object.defineProperty(teleport(5),'distance',{get:fail});
  for (const effect of [
    teleport(0),teleport(-1),teleport(13),teleport('2'),teleport(1.25),getter,
    transform('fox',5),transform('constructor',10),transform('wolf',0),transform('cat',31),
    transform('rabbit',2.5),transform(['cat'],10),transform('cat','5'),
    rewind(0),rewind(11),rewind(NaN),rewind(true),rewind(3.5),rewind('2'),
    {...rewind(2),health:100},{...teleport(3),target:'friend'},{...transform('wolf',5),script:'go'}
  ]) {
    assert.equal(checkCard(withParts(portal,effect)),null);
    assert.equal(checkCard({...rule,effect}),null);
  }
  for (const parts of [[teleport(2),rewind(2)],[rewind(4),{kind:'heal',amount:10}],
    [{kind:'damage',amount:2},rewind(1)],[transform('cat',5),transform('wolf',8)],
    [teleport(5),teleport(8)],[rewind(3),rewind(4)]]) {
    const invalid=withParts(portal,...parts);
    assert.match(cardIssue(invalid),/倒流|重复/);
    assert.equal(checkCards([bottle,invalid]),null);
  }
  for (const bad of [
    '做瓶向前传送十三格的药水','受伤后时间倒流十一秒','天亮时变身为狼31秒','药水「转」，喝下变成一只老虎5秒',
    '受伤后倒流3秒并向前传送5格','方块「空」，靠近2格回溯3秒并扣五点生命',
    '药水「空」，喝下向后传送5格','喝下药水后回到五秒前的背包和位置','回到十秒前复活',
    '药水「空」，喝下传送到队友身边','受伤后传送6格（可以穿墙）','受伤后倒流5秒并回血10点'
  ]) {
    const result=parseLocal('天亮时夜视10秒。'+bad);
    assert.deepEqual(result.cards,[],bad);
    assert.ok(result.issues.length,bad);
  }
});
