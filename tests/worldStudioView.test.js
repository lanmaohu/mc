import assert from 'node:assert/strict';
import test from 'node:test';
import { allExamples, cardNode, markup } from '../scripts/worldWorkshop/panelView.js';
import { featured, getPlayCards, presets } from '../scripts/worldWorkshop/playOptions.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

test('SM-1/3 one prompt and one hidden set of inline controls serve the whole workshop',()=>{
  const ids = [...markup.matchAll(/\bid="(ww-[^"]+)"/g)].map(match=>match[1]);
  assert.equal(new Set(ids).size,ids.length);
  assert.equal(markup.match(/<textarea\b/g).length,1);
  assert.doesNotMatch(markup,/<(dialog|nav)\b|data-page=/);
  for (const key of ['body','compose','prompt','quota','count','feedback','featured','cards','name','state',
    'room','voting','timer','choices','history','confirm-message']) assert.ok(ids.includes('ww-'+key),key);
  for (const key of ['current','slots','examples','quick','tools','confirm','status'])
    assert.match(markup,new RegExp('id="ww-'+key+'"[^>]* hidden'));
  for (const act of ['close','works','generate','more','quick','undo','undo-empty','new','start','save','add',
    'dismiss','restore','cancel','accept','agree','decline','stop','stop-shared'])
    assert.equal(markup.split('data-act="'+act+'"').length,2,act);
});

test('SM-2/4 five covers and three classics load by stable id, with every prior example available',()=>{
  const [main,extra] = markup.split('id="ww-slots"');
  for (const [area,items] of [[main,featured],[extra,presets]]) {
    assert.deepEqual([...area.matchAll(/data-act="play" data-play="([^"]+)"/g)].map(m=>m[1]),items.map(item=>item.id));
    for (const {id,name} of items) {
      assert.ok(area.includes(name));
      assert.ok(getPlayCards(id).length);
    }
  }
  const indices = [...extra.matchAll(/data-act="sample" data-index="(\d+)"/g)].map(m=>Number(m[1]));
  assert.deepEqual(indices.sort((a,b)=>a-b),allExamples.map((_,i)=>i));
  const [visible,folded] = extra.split('<summary>其他例句</summary>');
  assert.equal(visible.match(/data-act="sample"/g).length,6);
  assert.equal(folded.match(/data-act="sample"/g).length,9);
  for (const i of indices) assert.ok(parseLocal(allExamples[i].text).cards.length);
});

function mockDom(t) {
  const original = globalThis.document;
  t.after(()=>{ if (original) globalThis.document=original; else delete globalThis.document; });
  globalThis.document={createElement:tag=>({
    tag,children:[],style:{},dataset:{},textContent:'',
    append(...children){ this.children.push(...children); },
    setAttribute(key,value){ this[key]=value; },
  })};
}

function descendants(root) {
  return [root,...root.children.flatMap(descendants)];
}
const visibleText = node => node.tag==='details' ? visibleText(node.children[0]) :
  node.textContent+node.children.map(visibleText).join('');

test('SM-2/3 each draft row has one checkbox, one edit action and visible hazards even when collapsed',t=>{
  mockDom(t);
  const [block] = parseLocal(allExamples.find(item=>item.kind==='teleport').text).cards;
  block.effect.effects.push({kind:'damage',amount:4});
  const cards = [...getPlayCards('storm'),block];
  const rows = cards.map((card,index)=>cardNode(card,'freeplay',{index,selected:index!==0}));
  for (const [index,row] of rows.entries()) {
    const controls = descendants(row).filter(node=>node.dataset.act);
    assert.deepEqual(controls.map(node=>node.dataset.act),['toggle','edit']);
    assert.ok(controls.every(node=>Number(node.dataset.index)===index));
    assert.equal(controls[0].checked,index!==0);
    assert.equal(controls[0].type,'checkbox');
  }
  assert.match(visibleText(rows[1]),/落雷可能伤人/);
  assert.match(visibleText(rows[2]),/攻击所有人/);
  assert.match(visibleText(rows[3]),/玩家会受伤/);
  assert.match(visibleText(cardNode(block,'survival',{index:0})),/生存房/);
  const guest = cardNode(block,'freeplay',{guest:true});
  assert.equal(descendants(guest).some(node=>node.dataset.act),false);
  assert.match(visibleText(guest),/发起人放.*扣.*保护区/);
});
