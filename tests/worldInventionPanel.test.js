import test from 'node:test';
import assert from 'node:assert/strict';
import { examples, v2Examples, openLibrary, WorldDraft } from '../scripts/worldWorkshop/draft.js';
import { inventionExamples } from '../scripts/worldWorkshop/inventions.js';
import { samples, effectLabel, impact, previewName } from '../scripts/worldWorkshop/panelView.js';
import { batchIssue, checkEdit, fillTuner, readTuner } from '../scripts/worldWorkshop/panelTune.js';
import { liveSummary, potionBar } from '../scripts/worldWorkshop/panelStatus.js';
import { playPlan, presets } from '../scripts/worldWorkshop/playOptions.js';
import { parseLocal, toRule } from '../scripts/worldWorkshop/rules.js';

const [block,potion,combo] = inventionExamples.map(example=>parseLocal(example.text).cards[0]);

test('IN-1/5 new samples can be renamed and keep all quick plays and previous examples', () => {
  assert.deepEqual(presets.map(item=>item.name),['跳跳石','打怪回血','雷夜守村']);
  assert.deepEqual(samples.slice(0,3),inventionExamples);
  assert.deepEqual(samples.slice(3,6).map(item=>item.name),['天黑能看清','受伤跑得快','打怪回血']);
  assert.deepEqual(samples.slice(6),[...v2Examples,...examples]);
  assert.deepEqual([block,potion,combo].map(card=>card.effect.kind),['block','potion','combo']);
  const text = inventionExamples[0].text.replace(inventionExamples[0].name,'秋水镜台');
  const {cards} = parseLocal(text);
  assert.equal(previewName(cards,text),'秋水镜台');
  assert.equal(effectLabel(cards[0]),'秋水镜台');
  assert.equal(previewName([potion,combo],''),'');
  assert.equal(previewName(parseLocal(v2Examples[0].text).cards,v2Examples[0].text),v2Examples[0].name);
});

function editor(card) {
  const elements = {};
  elements.namedItem = name => elements[name] ??= {name,options:[],dataset:{}};
  for (const field of ['subject','shape','target']) elements.namedItem(field);
  const form = {elements,querySelectorAll:()=>[],querySelector:()=>({})};
  fillTuner(form,card);
  const change = values => {
    for (const [name,value] of Object.entries(values)) elements[name].value = String(value);
    return readTuner(form,'solo');
  };
  return change;
}

test('IN-1 hand editor round-trips the three new categories and every old sample', () => {
  for (const item of samples) {
    const {cards} = parseLocal(item.text);
    assert.ok(cards.length);
    for (const card of cards) assert.deepEqual(editor(card)({}),toRule(card));
  }
  const edit = editor(block);
  const custom = edit({creationName:'月光石',color:'#07ffdd',shape:'ring',base:'dirt',delay:4,
    cycle:'loop',active:9,rest:3,radius:1,power2:'damage',hurt2:4,power3:'jump',boost3:25,seconds3:3});
  assert.deepEqual(custom.trigger,{kind:'build',count:1,target:'dirt'});
  assert.deepEqual(custom.effect,{kind:'block',name:'月光石',color:'#07FFDD',shape:'ring',delay:4,
    duration:9,rest:3,radius:1,effects:[...block.effect.effects,{kind:'damage',amount:4},{kind:'jump',percent:25,duration:3}]});
  assert.deepEqual(checkEdit(custom,[]),{card:custom,issue:''});
  assert.deepEqual(editor(custom)({}),custom);
  assert.match(impact(custom,'freeplay',true),/受伤/);
  const always = edit({cycle:'always'});
  assert.equal(always.effect.duration,0);
  assert.equal(always.effect.rest,0);
  for (const invalid of [{power3:'heal'},{power3:'damage'},{power3:'jump',delay:''},{delay:3,creationName:'<script>'}])
    assert.ok(checkEdit(edit(invalid),[]).issue);
});

test('IN-1 custom potions and gated effects do not inherit fields from a previous selection', () => {
  const edit = editor(potion);
  const drink = edit({creationName:'雪酿',shape:'tall',cooldown:60,power1:'vision',seconds1:12,power2:''});
  assert.deepEqual(drink.effect.effects,[{kind:'vision',duration:12}]);
  assert.equal(drink.effect.cooldown,60);
  assert.deepEqual(editor(drink)({}),drink);
  const mine = edit({category:'combo',event:'mine',subject:'ironOre',times:4,gate:'night'});
  assert.deepEqual(mine.trigger,{kind:'mine',target:'ironOre',count:4});
  assert.equal(mine.condition,'night');
  assert.deepEqual(mine.effect,{kind:'combo',name:'雪酿',effects:drink.effect.effects});
  for (const event of ['hurt','night','dawn','every','drink','build','kill']) {
    const rule = edit({event,gate:'half',subject:'any'});
    assert.equal(checkEdit(rule,[]).issue,'');
    assert.deepEqual(editor(rule)({}),rule);
  }
});

test('IN-3/4 mixed works preserve checkboxes and require a selected potion before starting a drink combo', () => {
  const draft = new WorldDraft();
  assert.ok(draft.append([block,potion,combo],'星夜'));
  assert.ok(draft.toggle(1));
  const map = new Map();
  const library = () => openLibrary('solo',{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)});
  library().save(draft.current);
  const loaded = new WorldDraft();
  assert.ok(loaded.replace(library().works[0]));
  assert.deepEqual(loaded.current,draft.current);
  assert.match(playPlan(loaded.playable(),{mode:'solo',partial:true}).issue,/药水/);
  loaded.toggle(1);
  const solo = playPlan(loaded.playable(),{mode:'solo'});
  assert.equal(solo.issue,'');
  assert.equal(solo.confirm,true);
  assert.equal(playPlan(loaded.playable(),{mode:'freeplay'}).vote,true);
  assert.match(playPlan(loaded.playable(),{mode:'survival'}).issue,/生存/);
  assert.match(batchIssue([block,editor(block)({creationName:'同底材'})]),/底材|底座/);
  assert.match(batchIssue([potion,...['甲','乙'].map(creationName=>editor(potion)({creationName}))]),/两瓶/);
  assert.match(batchIssue([potion,editor(combo)({creationName:potion.effect.name})]),/名/);
  assert.ok(loaded.edit(0,null));
  loaded.undo();
  assert.deepEqual(loaded.playable(),[block,potion,combo]);
  assert.match(liveSummary({running:true,details:[{card:block}]},{}).activity,/石头/);
});

test('IN-5 drinking uses the card index, honors cooldown, and clears stale buttons after a stop', t => {
  const original = globalThis.document;
  t.after(()=>{ if (original) globalThis.document=original; else delete globalThis.document; });
  const buttons = [], drinks = [];
  const root = { append(button) { button.parentNode = root; buttons.push(button); } };
  globalThis.document = { createElement:()=>({
    dataset:{}, disabled:false, parts:{}, setAttribute(key,value){ this[key]=value; },
    addEventListener(type,callback){ this[type]=callback; },
    querySelector(tag){ return this.parts[tag] ??= {dataset:{},style:{}}; },
    remove(){ this.parentNode=null; buttons.pop(); },
  }) };
  const draw = potionBar(root,index=>drinks.push(index));
  const pair = [{...potion.effect,index:1,remaining:0},{...potion.effect,name:'晚风',shape:'flask',index:4,remaining:7}];
  draw(pair);
  const [a,b] = buttons;
  assert.equal(a['aria-keyshortcuts'],'F7');
  assert.equal(b['aria-keyshortcuts'],'Shift+F7');
  assert.equal(b.parts.i.dataset.shape,'flask');
  assert.equal(b.parts.b.textContent,'晚风');
  assert.match(b.parts.em.textContent,/7 秒/);
  a.click();
  b.click();
  assert.deepEqual(drinks,[1]);
  draw([{...pair[0],remaining:4},{...pair[1],remaining:0}]);
  assert.equal(buttons[1],b);
  b.click();
  assert.deepEqual(drinks,[1,4]);
  draw();
  assert.equal(buttons.length,0);
  b.click();
  assert.deepEqual(drinks,[1,4]);
});
