import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { featured, getPlayCards } from '../scripts/worldWorkshop/playOptions.js';
import { composeAction, nextCover, playRequest, reviewText, startButtonLabel } from '../scripts/worldWorkshop/studioActions.js';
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
  const local = composeAction(studio.view());
  assert.deepEqual(Object.keys(local),[
    'label','localLabel','title','hint','ai','revise','length','full','disabled','placeholder',
  ]);
  assert.equal(local.label,'免费生成规则');
  assert.equal(local.localLabel,'按格式免费生成');
  assert.equal(local.title,'② 或者自己写一句新规则');
  assert.equal(local.hint,'按例句格式写，不限次数（只生成草稿，不会立刻改动世界）。');
  assert.equal(local.placeholder,'想玩什么？试试「天黑时夜视 20 秒」（只生成草稿，不会立刻改动世界）');
  assert.equal(local.ai,false);
  assert.equal(local.revise,false);
  assert.equal(local.disabled,false);

  const ai = composeAction(first);
  assert.equal(ai.label,'AI 生成（1 次）');
  assert.equal(ai.localLabel,'按格式免费生成');
  assert.equal(ai.title,local.title);
  assert.equal(ai.hint,'点主按钮让 AI 自由理解想法（耗 1 次）；也可按例句格式免费生成。');
  assert.equal(ai.ai,true);
  assert.equal(ai.revise,false);
  assert.equal(composeAction({...first,busy:true}).disabled,true);
  assert.equal(composeAction({...first,input:'月'.repeat(201)}).disabled,true);
  assert.equal(composeAction({...first,input:'月'.repeat(200)}).disabled,false);
  assert.equal(composeAction({...first,input:'   '}).disabled,true);

  studio.generate(true);
  studio.setInput('时长改成15秒');
  const editing = {...studio.view(), canGenerate:true, canRevise:true};
  const revise = composeAction(editing);
  assert.equal(revise.label,'AI 修改（1 次）');
  assert.equal(revise.localLabel,'按格式免费添加');
  assert.equal(revise.title,'继续对话改这套玩法');
  assert.equal(revise.hint,'继续说怎么改会消耗 1 次；改完点上方「开始玩」才会更新生效。');
  assert.equal(revise.placeholder,'想怎么改？比如「时间改长一点」（改完点「开始玩」生效）');
  assert.equal(revise.ai,true);
  assert.equal(revise.revise,true);

  const append = composeAction(editing,true);
  assert.equal(append.label,'AI 添加（1 次）');
  assert.equal(append.localLabel,'按格式免费添加');
  assert.equal(append.title,'添加一条新规则');
  assert.equal(append.hint,'输入新规则（耗 1 次），或点旁边的免费添加按格式解析。');
  assert.equal(append.placeholder,'再加一条规则，比如「天亮时夜视 10 秒」（不改动已有规则）');
  assert.equal(append.ai,true);
  assert.equal(append.revise,false);

  const freeAppend = composeAction(studio.view());
  assert.equal(freeAppend.label,'免费加这条');
  assert.equal(freeAppend.localLabel,'按格式免费添加');
  assert.equal(freeAppend.title,'添加一条新规则');
  assert.equal(freeAppend.hint,'按例句格式添加一条新规则（不限次数）；点上方「开始玩」才会生效。');
  assert.equal(freeAppend.ai,false);
  assert.equal(freeAppend.revise,false);
  const retry = composeAction({...studio.view(),canRetry:true});
  assert.equal(retry.label,'重试修改');
  assert.equal(retry.localLabel,'按格式免费添加');
  assert.equal(retry.revise,true);
  assert.equal(retry.ai,true);
  assert.equal(retry.hint,revise.hint);
});

test('start button explains invalid, immediate, confirmation, vote, partial and replacement states', () => {
  assert.equal(startButtonLabel(),'开始玩');
  assert.equal(startButtonLabel(null),'开始玩');
  assert.equal(startButtonLabel({issue:'请先选择至少一条规则。'}),'开始玩');
  assert.equal(startButtonLabel({issue:'正在投票',vote:true,running:true,confirm:true}),'开始玩');
  assert.equal(startButtonLabel({issue:'',blocked:[],running:false}),'开始玩（立即生效）');
  assert.equal(startButtonLabel({confirm:true,vote:false,running:false,blocked:[]}),'确认并开始玩');
  assert.equal(startButtonLabel({vote:true,blocked:[],running:false,confirm:true}),'发起全房投票开始');
  assert.equal(startButtonLabel({blocked:[{}],running:false,confirm:true}),'只开可用规则');
  assert.equal(startButtonLabel({running:true,blocked:[],confirm:true}),'替换并开始玩');
  assert.equal(startButtonLabel({running:true,blocked:[{}],confirm:true}),'只开可用规则');
  assert.equal(startButtonLabel({vote:true,running:true,blocked:[{}],confirm:true}),'发起全房投票开始');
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
    assert.equal(solo.vote,false);
    assert.equal(solo.running,false);
    assert.deepEqual(solo.blocked,[]);
    assert.equal(startButtonLabel(solo),shared ? '确认并开始玩' : '开始玩（立即生效）');
    const free = playRequest(view,'freeplay',idle);
    assert.equal(free.vote,shared);
    assert.equal(startButtonLabel(free),shared ? '发起全房投票开始' : '开始玩（立即生效）');
    if (shared) assert.match(reviewText(free).text,/20 秒内全员同意/);
    const survival = playRequest(view,'survival',idle);
    assert.equal(survival.blocked.length > 0,shared);
    if (survival.blocked.length) {
      assert.equal(survival.confirm,true);
      assert.equal(startButtonLabel(survival),'只开可用规则');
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
  const revise = composeAction(full);
  assert.equal(revise.disabled,false);
  assert.equal(revise.full,false);
  assert.equal(revise.label,'AI 修改（1 次）');
  assert.equal(revise.title,'继续对话改这套玩法');
  const append = composeAction(full,true);
  assert.equal(append.disabled,true);
  assert.equal(append.full,true);
  assert.equal(append.revise,false);
  assert.equal(append.title,'规则已满（5/5）');
  assert.equal(append.hint,'已有 5 条规则，不能再添加；清空例句即可对话修改，或点「调参数」修改/移除。');
  assert.equal(append.placeholder,'已有 5 条规则，点规则旁的「调参数」来修改');
  const retry = composeAction({...full,canRevise:false,canRetry:true},true);
  assert.equal(retry.full,true);
  assert.equal(retry.disabled,true);
  assert.equal(retry.hint,append.hint);
});

test('a local-only five-rule draft offers manual editing without promising conversation edits', () => {
  const studio = setup();
  studio.load({cards:[...getPlayCards('jump'),...getPlayCards('curse')]});
  studio.setInput('天黑时夜视 20 秒。');
  const view = studio.view();
  assert.equal(view.snapshot.cards.length,5);
  for (const append of [false,true]) {
    const action = composeAction(view,append);
    assert.equal(action.full,true);
    assert.equal(action.ai,false);
    assert.equal(action.revise,false);
    assert.equal(action.disabled,true);
    assert.equal(action.title,'规则已满（5/5）');
    assert.equal(action.hint,'已有 5 条规则，请先点规则旁的「调参数」修改或移除一条。');
    assert.doesNotMatch(action.hint,/对话|AI/);
    assert.equal(action.placeholder,'已有 5 条规则，点规则旁的「调参数」来修改');
  }
  const generateOnly = composeAction({...view,canGenerate:true},true);
  assert.equal(generateOnly.full,true);
  assert.equal(generateOnly.disabled,true);
  assert.doesNotMatch(generateOnly.hint,/对话/);
});
