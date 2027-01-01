import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocal, toRule } from '../scripts/worldWorkshop/rules.js';
import { examples, v2Examples, WorldDraft } from '../scripts/worldWorkshop/draft.js';
import { activation, allowedEffects, batchIssue, checkEdit, fillTuner, readTuner } from '../scripts/worldWorkshop/panelTune.js';
import { impact } from '../scripts/worldWorkshop/panelView.js';
import { liveSummary } from '../scripts/worldWorkshop/panelStatus.js';

const [night,[mine],[build]] = v2Examples.map(({text}) => parseLocal(text).cards);
const [storm,spawn,heal] = night;

test('survival activation leaves checked cards, amounts and undo history untouched', () => {
  const draft = new WorldDraft();
  assert.ok(draft.append(night,'雷夜守村'));
  const original = structuredClone(draft.current);
  assert.deepEqual(activation(draft.playable(),'survival'),{allowed:[heal],blocked:[storm,spawn],shared:false});
  assert.deepEqual(activation(draft.playable(),'freeplay'),{allowed:night,blocked:[],shared:true});
  assert.deepEqual(draft.current,original);
  assert.equal(draft.history.length,1);
  const strong = {...heal,effect:{kind:'heal',amount:15}};
  assert.deepEqual(activation([strong,mine],'survival'),{allowed:[],blocked:[strong,mine],shared:false});
  assert.equal(strong.effect.amount,15);
  assert.deepEqual(activation([strong,build],'solo').allowed,[strong,build]);
});

test('manual controls disable unsupported combinations before submitting them', () => {
  const buffs = ['speed','jump','vision'];
  assert.deepEqual(allowedEffects('kill','any'),[...buffs,'heal','drop','weather']);
  assert.deepEqual(allowedEffects('mine','ironOre'),[...buffs,'drop','spawn','weather']);
  assert.deepEqual(allowedEffects('mine','diamondOre'),[...buffs,'spawn','weather']);
  assert.deepEqual(allowedEffects('build','stone'),buffs);
  assert.deepEqual(allowedEffects('hurt'),buffs);
  assert.deepEqual(allowedEffects('every'),[...buffs,'spawn','weather']);
  assert.deepEqual(allowedEffects('night'),[...buffs,'heal','spawn','weather']);
  assert.deepEqual(allowedEffects('dawn'),[...buffs,'heal','weather']);
  assert.match(batchIssue([storm,storm]),/天气/);
  assert.match(checkEdit(mine,[mine]).issue,/重复/);
  assert.match(checkEdit(build,[...night,mine,build]).issue,/5/);
  assert.match(checkEdit({...storm,trigger:{kind:'every',interval:60}},[]).issue,/45/);
  assert.equal(checkEdit(storm,night,0).issue,'');
});

test('manual editor round-trips V1 and V2 cards without adding hidden fields', () => {
  const item = {options:[]};
  const elements = {
    target:{dataset:{}},
    // Like HTMLFormControlsCollection, item is a method. The input is under namedItem.
    item() {},
    namedItem(name) { return name === 'item' ? item : this[name] ??= {options:[]}; },
  };
  const form = {elements,querySelectorAll:()=>[],querySelector:()=>({})};
  for (const {text} of [...examples,...v2Examples]) {
    const cards = parseLocal(text).cards;
    cards.forEach((card,index) => {
      fillTuner(form,card);
      const rule = readTuner(form,'freeplay');
      assert.deepEqual(rule,toRule(card));
      assert.deepEqual(checkEdit(rule,cards,index),{card,issue:''});
    });
  }
});

test('room impact and live summary distinguish consent, consequences and running state', () => {
  assert.match(impact(storm,'freeplay',true),/伤人/);
  assert.match(impact(spawn,'freeplay',true),/攻击所有人/);
  assert.match(impact(heal,'freeplay',true),/仅发起人/);
  assert.match(impact(mine,'freeplay',true),/仅发起人.*30 秒.*留在本世界/);
  const pending = liveSummary({running:false},{proposal:{agreed:2,total:3,remaining:12,voted:true}});
  assert.match(pending.title,/等待全员同意.*2\/3.*12 秒/);
  const active = liveSummary({
    running:true,notice:'条件未满足',progress:[{label:'天然铁矿',count:2,total:3}],
    encounters:{weather:{phase:'storm',remaining:16},mobs:3},
    effects:[{effect:'jump',percent:30,remaining:8}],
  },{shared:{name:'雷夜守村'}});
  assert.match(active.title,/共享中/);
  assert.match(active.activity,/雷暴还剩 16 秒.*敌怪 3 只.*天然铁矿 2\/3.*高跳 \+30% 8 秒/);
  assert.equal(active.recent,'条件未满足');
});
