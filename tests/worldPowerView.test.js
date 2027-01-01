import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Box3, Group, Texture, TextureLoader } from 'three';
import { createServer } from 'vite';
import { WorkshopAvatar } from '../scripts/worldWorkshop/formModel.js';
import { checkEdit, fillTuner, readTuner } from '../scripts/worldWorkshop/panelTune.js';
import { allExamples, cardNode, markup, powerExamples, previewName, samples } from '../scripts/worldWorkshop/panelView.js';
import { playPlan } from '../scripts/worldWorkshop/playOptions.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

function editor(card) {
  const elements = {};
  elements.namedItem = name => elements[name] ??= {name,options:[],dataset:{}};
  for (const name of ['target','shape','subject']) elements.namedItem(name);
  const form = {elements, querySelectorAll:()=>[], querySelector:()=>({})};
  fillTuner(form,card);
  const choices = ['teleport','rewind','transform','heal','damage','jump'];
  const options = elements.power2.options = choices.map(value=>({value}));
  const edit = (values={}) => {
    for (const [key,value] of Object.entries(values)) elements[key].value=String(value);
    return readTuner(form,'solo');
  };
  return {edit,disabled:()=>options.filter(o=>o.disabled).map(o=>o.value)};
}

const cards = powerExamples.map(item=>parseLocal(item.text).cards[0]);

test('WP-1/4 sample buttons keep prior indices and produce editable cards with their own names',()=>{
  assert.deepEqual(allExamples.slice(0,samples.length),samples);
  assert.deepEqual(cards.map(c=>c.effect.kind),['block','potion','combo']);
  for (const [i,example] of powerExamples.entries()) {
    const card = cards[i];
    assert.ok(markup.includes('data-index="'+allExamples.indexOf(example)+'" data-power="'+example.kind+'"'));
    assert.equal(previewName([card],example.text),example.name);
    assert.equal(card.effect.effects[0].kind,example.kind);
    assert.deepEqual(editor(card).edit(),card);
    assert.match(playPlan([card],{mode:'survival'}).issue,/生存/);
    assert.ok(playPlan([card],{mode:'freeplay'}).vote);
  }
});

test('WP-1/2 every invention category accepts all three powers and blocks incompatible selections',()=>{
  for (const card of cards) {
    const {edit,disabled} = editor(card);
    const travel = edit({power1:'teleport',distance1:12});
    assert.deepEqual(travel.effect.effects,[{kind:'teleport',distance:12}]);
    assert.ok(disabled().includes('rewind'));
    assert.equal(checkEdit(travel,[]).issue,'');
    const rewind = edit({power1:'rewind',rewind1:10});
    assert.deepEqual(rewind.effect.effects,[{kind:'rewind',seconds:10}]);
    assert.deepEqual(disabled(),['teleport','rewind','heal','damage']);
    assert.equal(checkEdit(rewind,[]).issue,'');
    assert.match(checkEdit(edit({power2:'teleport'}),[]).issue,/传送.*倒流/);
    for (const form of ['wolf','rabbit','cat']) {
      const mixed = edit({power1:'transform',form1:form,seconds1:30,power2:'teleport',distance2:1,
        power3:'jump',boost3:15,seconds3:1});
      assert.deepEqual(mixed.effect.effects,[{kind:'transform',form,duration:30},
        {kind:'teleport',distance:1},{kind:'jump',percent:15,duration:1}]);
      assert.equal(checkEdit(mixed,[]).issue,'');
      assert.deepEqual(editor(mixed).edit(),mixed);
    }
  }
});

test('WP-2/3 preview and vote explain risks and distinguish single and mixed potion cooldowns',t=>{
  const original = globalThis.document;
  t.after(()=>{ if (original) globalThis.document=original; else delete globalThis.document; });
  globalThis.document = {createElement:()=>({
    style:{},dataset:{},classList:{add(){}},setAttribute(){},textContent:'',
    append(...nodes){for (const child of nodes) this.textContent+=child.textContent;},
  })};
  assert.match(markup,/方块会影响靠近它的所有人/);
  const vote = cardNode(cards[0],'freeplay',{guest:true}).textContent;
  assert.match(vote,/发起人放.*不穿墙.*保护区/);
  const {edit} = editor(cards[1]);
  const single = cardNode(edit({power1:'rewind'}),'solo',{preview:true}).textContent;
  assert.match(single,/不能复活.*保护区.*启动后.*失败不扣冷却/);
  const mixed = cardNode(edit({power2:'transform'}),'solo',{preview:true}).textContent;
  assert.match(mixed,/其他效果生效也会进入冷却/);
  assert.doesNotMatch(mixed,/不扣冷却/);
});

test('WP-4 animal rigs animate independently, retain equipment and release replaced materials',()=>{
  const parent = new Group(), gear = new Group();
  const actor = new WorkshopAvatar(parent);
  actor.skin.add(gear);
  const visible = [];
  for (const form of ['wolf','rabbit','cat']) {
    actor.setForm(form);
    const model = actor.model;
    actor.setForm(form);
    assert.equal(actor.model,model);
    assert.equal(actor.skin.visible,false);
    const box = new Box3().setFromObject(model.root);
    assert.equal(box.min.y,0);
    assert.ok(box.max.y>1 && box.max.y<=1.75);
    const before = model.root.children.map(mesh=>mesh.quaternion.clone());
    model.update(.1,5,.3);
    assert.ok(model.root.children.some((mesh,i)=>!mesh.quaternion.equals(before[i])));
    model.root.children[0].material.addEventListener('dispose',()=>visible.push(form));
    actor.setInvisible(true);
    assert.equal(model.root.visible,false);
    actor.setInvisible(false);
    assert.equal(model.root.visible,true);
  }
  actor.setForm(null);
  assert.equal(actor.skin.visible,true);
  assert.deepEqual(parent.children,[actor.skin]);
  assert.equal(gear.parent,actor.skin);
  assert.deepEqual(visible,['wolf','rabbit','cat']);
});

test('WP-3/4 remote skin updates survive a transformation, death and older snapshots',async t=>{
  const vite = await createServer({configFile:false,
    server:{middlewareMode:true,hmr:{server:new EventEmitter()},watch:null}});
  const original = globalThis.document, load=TextureLoader.prototype.load;
  t.after(async()=>{
    TextureLoader.prototype.load=load;
    if (original) globalThis.document=original; else delete globalThis.document;
    await vite.close();
  });
  TextureLoader.prototype.load=()=>new Texture();
  const {RemotePlayer}=await vite.ssrLoadModule('/scripts/multiplayer/remotePlayer.js');
  globalThis.document={createElement:()=>({getContext:()=>({clearRect(){},fillRect(){},strokeRect(){},fillText(){}})})};
  const actor = new RemotePlayer({name:'队友',x:20,y:12,z:5,workshopForm:'wolf',slot:9});
  t.after(()=>actor.dispose());
  assert.equal(actor.workshopForm,'wolf');
  actor.applyNetworkState({name:'队友',role:'shaseng',workshopForm:'cat',armorAppearance:{head:'diamond'}});
  actor.update(.1);
  assert.equal(actor.bodyGroup.getObjectByName('workshop-wolf'),undefined);
  assert.equal(actor.bodyGroup.getObjectByName('workshop-cat').visible,true);
  actor.applyNetworkState({workshopForm:'cat',isInvisible:true});
  assert.equal(actor.bodyGroup.getObjectByName('workshop-cat').visible,false);
  actor.applyNetworkState({x:20,y:12,z:5,isInvisible:false});
  assert.equal(actor.workshopForm,null);
  assert.equal(actor.skinType,'shaseng');
  assert.equal(actor.workshopAvatar.skin.visible,true);
  assert.ok(actor.bodyGroup.getObjectByName('armor-helmet').visible);
  assert.ok(actor.handMount.children[0].visible);
  actor.applyNetworkState({workshopForm:'rabbit'});
  actor.applyNetworkState({isDead:true,workshopForm:'rabbit'});
  assert.equal(actor.workshopForm,null);
  assert.equal(actor.bodyGroup.visible,false);
  assert.equal(actor.height,1.75);
  assert.equal(actor.radius,.5);
});
