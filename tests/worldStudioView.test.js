import assert from 'node:assert/strict';
import test from 'node:test';
import { allExamples, cardNode, markup, powerExamples, samples } from '../scripts/worldWorkshop/panelView.js';
import { featured, getPlayCards, presets } from '../scripts/worldWorkshop/playOptions.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

test('SM-1/3 one prompt and one hidden set of inline controls serve the whole workshop',()=>{
  const ids = [...markup.matchAll(/\bid="(ww-[^"]+)"/g)].map(match=>match[1]);
  assert.equal(new Set(ids).size,ids.length);
  assert.equal(markup.match(/<textarea\b/g).length,1);
  assert.doesNotMatch(markup,/<(dialog|nav)\b|data-page=/);
  for (const key of ['body','guide','mode-hint','featured-wrap','compose','compose-title','compose-hint',
    'prompt-controls','prompt','quota','count','feedback','featured','cards','name','draft-tag','state',
    'status-title','message','room','room-controls','author','room-name','room-cards','voting','tally',
    'time','timer','vote-hint','personal','live','details','choices','history','confirm-message'])
    assert.ok(ids.includes('ww-'+key),key);
  for (const key of ['current','slots','manual','examples','quick','tools','confirm','status'])
    assert.match(markup,new RegExp('id="ww-'+key+'"[^>]* hidden'));
  for (const act of ['close','works','manual','try-demo','status','generate','local','more','quick',
    'undo','undo-empty','new','start','save','add','dismiss','restore','cancel','accept',
    'agree','decline','stop','stop-shared'])
    assert.equal(markup.split('data-act="'+act+'"').length,2,act);

  const actions = [...markup.matchAll(/data-act="([^"]+)"/g)].map(match=>match[1])
    .filter(action=>action!=='play' && action!=='sample');
  assert.equal(new Set(actions).size,actions.length);
  assert.ok(markup.includes('方块会影响靠近它的所有人'));
});

test('UX-1 the guide, covers, current rules and composer have a stable reading order',()=>{
  const order = ['body','guide','featured-wrap','current','compose','slots'];
  const positions = order.map(key=>markup.indexOf('id="ww-'+key+'"'));
  assert.ok(positions.every(position=>position>=0));
  assert.deepEqual(positions,[...positions].sort((a,b)=>a-b));

  assert.match(markup,/id="ww-guide" data-step="compose"/);
  assert.ok(markup.includes('给当前世界加临时规则、新方块或魔法药水——随时可关，不改原存档。'));
  for (const step of ['① 选玩法或写一句','② 勾选/微调','③ 点开始玩生效'])
    assert.ok(markup.includes(step));
  assert.ok(markup.includes('① 选一个现成玩法（点开就能玩）'));
  assert.ok(markup.includes('② 或者自己写一句新规则'));
  assert.ok(markup.includes('草稿 · 点「开始玩」生效'));
  assert.ok(markup.includes('勾选的规则才会生效，最多 5 条；点「调参数」可改数值'));

  const [main,extra] = markup.split('id="ww-slots"');
  const composer = main.split('id="ww-compose"')[1];
  assert.match(composer,/class="row prompt-actions"[\s\S]*data-act="add"[^>]*>手动搭规则<\/button>/);
  assert.doesNotMatch(extra,/data-act="add"/);
  assert.match(composer,/data-act="more"[^>]*aria-controls="ww-examples"[^>]*>参考例句<\/button>/);
});

test('UX-1 all five covers expose gameplay in visible text and a compact mobile tag',()=>{
  const [main] = markup.split('id="ww-slots"');
  for (const {id,name,summary} of featured) {
    const match = main.match(new RegExp(
      '<button data-act="play" data-play="'+id+'"[^>]*>([\\s\\S]*?)<\\/button>'
    ));
    assert.ok(match,id);
    const contents = match[1];
    assert.ok(contents.includes('<span class="full-name">'+name+'</span>'),name);
    assert.ok(contents.includes('<span class="card-summary">'+summary+'</span>'),summary);
    assert.match(contents,/class="scene"/);
    assert.match(contents,/class="short-name">[^<]+<\/span>/);
    const tag = contents.match(/class="short-summary">([^<]+)<\/span>/);
    assert.ok(tag,id);
    assert.ok([...tag[1]].length>=4 && [...tag[1]].length<=6,tag[1]);
  }
});

test('UX-2/3 header and manual distinguish help, saved drafts and running status',()=>{
  const header = markup.split('</header>')[0];
  const controls = [...header.matchAll(/data-act="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(controls,['works','manual','status','close']);
  assert.match(header,/data-act="works"[^>]*>我的作品<\/button>/);
  assert.match(header,/data-act="manual" aria-controls="ww-manual" aria-expanded="false">怎么玩<\/button>/);
  assert.match(header,/data-act="status" aria-controls="ww-status" hidden>运行状态<\/button>/);

  const manual = markup.split('id="ww-manual"')[1].split('</section>')[0];
  assert.match(manual,/class="stack" hidden/);
  assert.equal(manual.match(/class="mcard"/g).length,4);
  for (const text of ['30 秒看懂 AI 创造工坊','它是什么？','3 步怎么玩？','房间模式区别',
    '局内快捷键','进阶说明：AI 次数与三大能力边界','不能复活','不限次数'])
    assert.ok(manual.includes(text),text);
  for (const key of ['F8','F7','Shift+F7','F5'])
    assert.ok(manual.includes('<kbd>'+key+'</kbd>'),key);
  assert.match(manual,/data-act="try-demo" class="primary">试试「超级跑酷」<\/button>/);
  assert.doesNotMatch(manual,/data-act="play"/);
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
  assert.equal(indices.length,15);
  assert.deepEqual(indices.sort((a,b)=>a-b),allExamples.map((_,i)=>i));
  const [visible,folded] = extra.split('<summary>其他例句</summary>');
  assert.equal(visible.match(/data-act="sample"/g).length,6);
  assert.equal(folded.match(/data-act="sample"/g).length,9);
  for (const i of indices) assert.ok(parseLocal(allExamples[i].text).cards.length);
});

test('UX-2 illustrated examples explain their effects without changing sample indices',()=>{
  const examples = markup.split('id="ww-examples"')[1].split('</section>')[0];
  assert.ok(examples.includes('经典整套玩法（点一下直接载入）'));
  assert.ok(examples.includes('创意例句（点一下填入输入框，再点生成）'));
  const summaries = [
    ['传送 · 风门','放石头造传送门'],
    ['变身 · 月影','喝药变狼 15 秒'],
    ['时间倒流 · 回溯','受伤回到 3 秒前'],
    ['方块 · 水晶塔','放石头获夜视'],
    ['药水 · 流星','喝药回血加速'],
    ['玩法 · 逐风','喝药触发高跳夜视'],
  ];
  for (const [title,summary] of summaries)
    assert.ok(examples.includes(title+'<small>'+summary+'</small>'),title);
  for (const [index,item] of powerExamples.entries()) {
    assert.ok(examples.includes('data-act="sample" data-index="'+(samples.length+index)+'" data-power="'+item.kind+'"'));
  }
  assert.ok(markup.includes('点一下快速改数值（不扣 AI 次数）'));
  assert.ok(markup.includes('重置为初始规则'));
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
    assert.equal(controls[1].textContent,'调参数');
    assert.equal(controls[1]['aria-label'],'调参数：规则 '+(index+1));
  }
  assert.match(visibleText(rows[1]),/落雷可能伤人/);
  assert.match(visibleText(rows[2]),/攻击所有人/);
  assert.match(visibleText(rows[3]),/玩家会受伤/);
  assert.match(visibleText(cardNode(block,'survival',{index:0})),/生存房/);
  const guest = cardNode(block,'freeplay',{guest:true});
  assert.equal(descendants(guest).some(node=>node.dataset.act),false);
  assert.match(visibleText(guest),/发起人放.*扣.*保护区/);
});
