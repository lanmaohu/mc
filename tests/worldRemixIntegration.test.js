import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldWorkshop } from '../scripts/worldWorkshop/controller.js';
import { createRemixBinding, playSelection } from '../scripts/worldWorkshop/panelRemix.js';
import { featured, getPlayCards } from '../scripts/worldWorkshop/playOptions.js';
import { applyEdits } from '../scripts/worldWorkshop/remixRules.js';

const cave = { name:'矿洞', cards:getPlayCards('curse'), selected:[true,false,true] };

function editors(t) {
  const sent = [];
  const user = { scope:'a/r1', online:true };
  const binding = createRemixBinding({
    scope:() => user.scope, online:() => user.online,
    send:msg => { sent.push(msg); return true; },
  }, () => {}, () => {});
  t.after(binding.close);
  function reply(values, request = sent.at(-1)) {
    const { action, requestId, sessionId, baseRevision } = request;
    binding.receive({ type:'world_workshop', action, requestId, sessionId, baseRevision,
      enabled:true, remaining:8, ...values });
  }
  return { ...binding, user, sent, reply };
}

test('RM-03/05 generation and revision share only matched quotas and preserve the original preview', t => {
  const { proposals, session, sent, enter, reply } = editors(t);
  proposals.open();
  const old = sent[0];
  reply({ reviseV1:true });
  proposals.generate('我想去挖矿',[]);
  assert.deepEqual(sent.at(-1).cards,[]);
  reply({ cards:cave.cards, issues:[], remaining:7 });
  proposals.preview.selected[1] = false;
  assert.equal(session.view().remaining,7);
  assert.ok(enter(proposals.preview));
  assert.deepEqual(sent.map(m => m.action),['status','suggest','status']);
  reply({ reviseV1:true, remaining:10 },old);
  assert.equal(session.available,false);
  reply({ reviseV1:true, remaining:7 });
  assert.equal(session.available,true);
  session.setInput('每次来 3 只');
  assert.ok(session.submit());
  assert.equal(session.submit(),false);
  const req = sent.at(-1);
  const ops = [{op:'update',id:'r2',patch:{effect:{amount:3}}}];
  const { rows, nextId } = applyEdits(req.rows,ops,req.nextId);
  reply({ ops, rows, nextId, remaining:0, baseRevision:9 });
  assert.equal(proposals.remaining,7);
  assert.equal(session.view().busy,true);
  reply({ ops, rows, nextId, remaining:6 });
  assert.equal(proposals.remaining,6);
  assert.equal(session.snapshot().cards[1].effect.amount,3);
  assert.deepEqual(session.snapshot().selected,cave.selected);
  assert.deepEqual(proposals.preview.cards,cave.cards);
  session.setInput('换个怪物');
  session.submit();
  reply({ remaining:0, error:'今日次数用完' });
  reply({ remaining:9, ops, rows, nextId },req);
  reply({ remaining:10, reviseV1:true },old);
  assert.equal(session.view().remaining,0);
  assert.equal(proposals.available,false);
  assert.equal(sent.length,5);
});

test('RM-05/07 old services, interrupted requests and changed owners cannot enable stale editing', t => {
  const { session, enter, sent, user, close, reply } = editors(t);
  enter(cave);
  reply({});
  assert.equal(session.available,false);
  assert.ok(session.choose(0));
  const edited = session.snapshot();
  close();
  assert.ok(enter());
  reply({ reviseV1:true });
  session.setInput('换怪物');
  session.submit();
  const pending = sent.at(-1);
  user.online = false;
  close();
  assert.equal(enter(),false);
  user.online = true;
  assert.ok(enter());
  reply({ error:'旧回复', remaining:0 },pending);
  assert.deepEqual(session.snapshot(),edited);
  user.scope = 'a/r2';
  reply({ reviseV1:true });
  assert.equal(session.view().active,false);
  assert.equal(session.view().remaining,null);
  user.scope = 'a/r1';
  assert.equal(enter(),false);
});

test('RM-05 a late failure retires the closed editor retry without changing its quota or preview', t => {
  const { proposals, session, enter, close, reply } = editors(t);
  enter(cave);
  reply({ reviseV1:true, remaining:4 });
  session.setInput('改一下');
  session.submit();
  close();
  assert.ok(session.view().canRetry);
  reply({ error:'失败', remaining:0 });
  assert.equal(session.view().canRetry,false);
  assert.equal(proposals.remaining,4);
  assert.equal(session.view().remaining,4);
  assert.deepEqual(session.snapshot(),cave);
});

test('RM-02/04/06 only a draft may opt into a partial start, and review tracks copy and room revisions', () => {
  const env = {mode:'survival',running:false,room:{revision:1}};
  for (const {id,name} of featured) {
    const game = playSelection('home',{name,cards:getPlayCards(id)},env);
    assert.equal(!!game.issue,['curse','storm'].includes(id));
    assert.equal(game.confirm,false);
  }
  const blocked = playSelection('remix',cave,env,1);
  assert.match(blocked.issue,/掉落/);
  assert.equal(blocked.confirm,false);
  const draft = playSelection('draft',cave,env);
  assert.ok(draft.confirm);
  assert.equal(draft.allowed.length,1);
  assert.equal(draft.blocked.length,1);
  assert.equal(draft.skipped.length,1);
  const own = {...cave,selected:[false,false,true]};
  const game = playSelection('remix',own,env,2);
  assert.deepEqual(game.allowed,[cave.cards[2]]);
  assert.equal(game.confirm,true);
  assert.equal(game.skipped.length,2);
  assert.notDeepEqual(playSelection('remix',own,env,3),game);
  env.room.revision++;
  assert.notDeepEqual(playSelection('remix',own,env,2),game);
  env.mode = 'freeplay';
  assert.equal(playSelection('remix',cave,env).vote,true);
  env.room.shared = {runId:'other',own:false};
  assert.match(playSelection('remix',cave,env).issue,/停止共享/);
  assert.equal(playSelection('remix',own,env).issue,'');
});

test('RM-04/06/07 controller remembers a paused copy but clears on logout or room change even while closed', t => {
  const requests = [];
  const game = { owner:'a', room:'first' };
  const mpClient = { accountGame:game, connected:true, worldRulesV2:true,
    sendWorldWorkshop(msg) { requests.push(msg); return true; } };
  let binding;
  const workshop = new WorldWorkshop({
    mpClient, player:{ startPlaying() {}, setInteractionModalOpen() {} },
    dayNight:{}, touchControls:{cancelInput() {}},
    createPanel(transport) {
      binding = createRemixBinding(transport, () => {}, () => {});
      return { open() {}, close:binding.close, clear:() => binding.session.clear(),
        receive:binding.receive, update() {}, roomState() {} };
    },
  });
  t.after(binding.close);
  workshop.open();
  binding.enter(cave);
  binding.session.choose(0);
  const edited = binding.session.snapshot();
  mpClient.connected = false;
  workshop.reset();
  mpClient.connected = true;
  workshop.open();
  assert.deepEqual(binding.session.snapshot(),edited);
  assert.equal(workshop.start(cave.cards,'矿洞'),'pending');
  assert.equal(workshop.start(cave.cards,'矿洞'),false);
  assert.equal(requests.filter(m => m.action === 'start').length,1);
  workshop.close(false);
  game.room = 'second';
  workshop.update(0);
  game.room = 'first';
  workshop.open();
  assert.equal(binding.session.snapshot(),null);
  binding.enter(cave);
  workshop.close(false);
  game.ended = true;
  workshop.reset();
  game.ended = false;
  workshop.open();
  assert.equal(binding.session.snapshot(),null);
});
