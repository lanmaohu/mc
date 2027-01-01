import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { featured, getPlayCards } from '../scripts/worldWorkshop/playOptions.js';
import { composeAction, nextCover, playRequest, reviewText } from '../scripts/worldWorkshop/studioActions.js';
import { createStudio } from '../scripts/worldWorkshop/studioSession.js';
import { powerExamples, markup } from '../scripts/worldWorkshop/panelView.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const setup = () => {
  const studio = createStudio({scope:() => 'local',online:() => false});
  studio.open();
  return studio;
};
const idle = {room:{}, running:false};

test('all five original illustrations remain available on the single composer', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const design = read('docs/world-workshop-remix/VISUAL-DESIGN.html');
  const css = read('scripts/worldWorkshop/panel.css');
  for (const { id } of featured) {
    const art = design.split('data-art="' + id + '">')[1].split('</svg>')[0] + '</svg>';
    const expected = ['curse', 'mine'].includes(id)
      ? art.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
      : art.replace('aria-hidden="true" preserveAspectRatio="xMidYMid slice" ', '').replaceAll(id + '-', '');
    assert.equal(read('scripts/worldWorkshop/' + id + '.svg').trimEnd(), expected);
    assert.ok(css.includes('./' + id + '.svg'));
    assert.ok(markup.includes('data-play="' + id + '"'));
  }
});

test('arrow navigation wraps within the strip and Enter uses native button activation', () => {
  assert.equal(nextCover('ArrowLeft',0,5),4);
  assert.equal(nextCover('ArrowRight',4,5),0);
  assert.equal(nextCover('ArrowUp',3,5),2);
  assert.equal(nextCover('Home',2,5),0);
  assert.equal(nextCover('End',2,5),4);
  assert.equal(nextCover('Enter',0,5),null);
});

test('one composer distinguishes free generation, explicit AI use, follow-ups and adding an example', () => {
  const studio = setup();
  assert.equal(composeAction(studio.view()).disabled,true);
  studio.setInput('天黑时夜视 20 秒。');
  const first = {...studio.view(), canGenerate:true};
  assert.equal(composeAction(studio.view()).label,'免费生成');
  assert.equal(composeAction(first).label,'AI 生成 · 1 次');
  assert.equal(composeAction({...first,busy:true}).disabled,true);
  assert.equal(composeAction({...first,input:'月'.repeat(201)}).disabled,true);
  studio.generate(true);
  studio.setInput('时长改成15秒');
  const editing = {...studio.view(), canGenerate:true, canRevise:true};
  assert.equal(composeAction(editing).label,'AI 修改 · 1 次');
  assert.equal(composeAction(editing,true).label,'AI 添加 · 1 次');
  assert.equal(composeAction(studio.view()).label,'免费添加');
  assert.equal(composeAction({...studio.view(),canRetry:true}).label,'重试修改');
});

test('all trial choices have the right play and consent paths in each mode', () => {
  const studio = setup();
  for (const item of featured) {
    studio.load({name:item.name,cards:getPlayCards(item.id)});
    const view = studio.view();
    const solo = playRequest(view,'solo',idle);
    assert.equal(solo.name,item.name);
    assert.equal(solo.issue,'');
    const shared = ['curse','storm'].includes(item.id);
    assert.equal(solo.confirm,shared);
    const free = playRequest(view,'freeplay',idle);
    assert.equal(free.vote,shared);
    if (shared) assert.match(reviewText(free).text,/20 秒内全员同意/);
    const survival = playRequest(view,'survival',idle);
    assert.equal(survival.blocked.length > 0,shared);
    if (survival.blocked.length) {
      assert.equal(survival.confirm,true);
      assert.match(reviewText(survival).text,/受限/);
    }
  }
});

test('a changed vote, active game or draft invalidates a previous start confirmation', () => {
  const studio = setup();
  studio.load({name:'风门',cards:parseLocal(powerExamples[0].text).cards});
  const state = {room:{revision:1},running:true};
  const first = playRequest(studio.view(),'freeplay',state);
  assert.match(reviewText(first).text,/替换.*所有人/);
  assert.equal(first.confirm,true);
  state.room.revision = 2;
  assert.notDeepEqual(playRequest(studio.view(),'freeplay',state),first);
  state.room = {revision:1,proposal:{own:false,proposalId:'a'}};
  assert.match(playRequest(studio.view(),'freeplay',state).issue,/投票/);
  state.room = {revision:1};
  studio.toggle(0);
  assert.match(playRequest(studio.view(),'freeplay',state).issue,/选择/);
  studio.undo();
  assert.notDeepEqual(playRequest(studio.view(),'freeplay',state),first);
});

test('skipped rules are retained through quick edits and undo, never included in the run', () => {
  const studio = setup();
  studio.load({name:'超级跑酷',cards:getPlayCards('jump')});
  studio.toggle(0);
  const plan = playRequest(studio.view(),'solo',idle);
  assert.equal(plan.allowed.length,1);
  assert.match(reviewText(plan).text,/未勾选/);
  studio.choose(0);
  assert.equal(studio.view().snapshot.selected[0],false);
  studio.undo();
  assert.deepEqual(playRequest(studio.view(),'solo',idle).allowed,plan.allowed);
  studio.restore();
  assert.equal(playRequest(studio.view(),'solo',idle).confirm,false);
});

test('five selected rules can still be revised while appending is disabled', () => {
  const studio = setup();
  studio.load({cards:[...getPlayCards('jump'),...getPlayCards('curse')]});
  studio.setInput('跑快些');
  const full = {...studio.view(), canRevise:true};
  assert.equal(full.snapshot.cards.length,5);
  assert.equal(composeAction(full).disabled,false);
  assert.equal(composeAction(full,true).disabled,true);
});
