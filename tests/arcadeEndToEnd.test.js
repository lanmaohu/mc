import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import {fixture,until,home} from './authenticatedRoom.js';

async function ready(host, guest, mode = guest ? 'bed' : 'journey') {
  host.arcade('create', { mode, size: 1, others: guest ? [guest.id] : [] });
  if (guest) {
    const invite = await until(() => guest.arc('lobby')?.table, 'guest invitation');
    assert.equal(invite.phase, 'invite');
    guest.arcade('accept', { game: invite.id });
  }
  const table = await until(() => {
    const table = host.arc('lobby')?.table;
    return table?.phase === 'ready' && table;
  }, 'ready table');
  const group = guest ? [host, guest] : [host];
  for (const peer of group) peer.arcade('ready', { game: table.id });
  for (const peer of group) assert.equal((await peer.wait('save')).game, table.id);
  return { arcadeEntry: table.id };
}

async function walk(peer, goal) {
  let previous;
  await until(() => {
    const { me, time } = peer.state;
    const dx = goal.x - me.x, dz = goal.z - me.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.75) return true;
    if (previous !== time) {
      previous = time;
      peer.arcade('input', { yaw: Math.atan2(-dx, -dz), forward: Math.min(1, distance / 1.1) });
    }
    return false;
  }, 'walk to ' + goal.x + ',' + goal.z);
  peer.arcade('input', { forward: 0 });
}

test('D1–D4 — authenticated host transfer, independent third player, dropped purchase ACK and device takeover',
  { timeout: 60_000 }, async t => {
    const { login, world } = await fixture(t);
    const first = await login('cloud_host');
    const second = await login('cloud_guest');
    const a = await first.join(), b = await second.join();
    const c = await (await login('cloud_builder')).join();
    assert.equal(a.init.hostId, a.init.selfId);
    assert.ok(a.init.arcadeV1);
    const flags = await ready(a, b);
    c.arcade('create', { mode: 'race', others: [] });
    assert.match((await c.wait('notice')).message, /玩法已下线/);
    a.save(1, 17, flags);
    assert.ok((await until(() => a.latest('save_ack'), 'host save')).ok);
    assert.equal(a.state, undefined, 'last participant still has to save');
    b.save(1, 23, flags);
    await Promise.all([a.wait('state'), b.wait('state')]);
    assert.equal(a.state.id, b.state.id);
    assert.equal(a.state.stage, 'countdown');
    assert.equal(a.state.me.bag.cloud, 16);
    assert.equal(a.state.me.bag.iron, 0);
    assert.ok(!b.state.players.some(p => 'bag' in p || 'receipts' in p));
    await until(() => c.latest('host_change')?.hostId === c.init.selfId, 'third player becomes host');

    const edit = { x: 35, y: 22, z: 32, blockId: 3 };
    c.send({ type: 'block_change', ...edit });
    c.save(1, 31);
    assert.ok((await until(() => c.latest('save_ack'), 'builder save')).ok);
    c.arcade('sync', { game: a.state.id });
    a.save(2, 777);
    a.send({ type: 'block_change', ...edit, blockId: 1 });
    assert.equal(await a.stale(), 409);
    await until(() => a.state.stage === 'play' && !a.state.paused, 'countdown', 13_000);
    assert.equal(c.state, undefined);
    assert.equal(world().profiles[a.game.owner].inventory.iron, 17);
    assert.equal(world().profiles[c.game.owner].inventory.iron, 31);

    const iron = a.state.mines.find(site => site.id === 'red-iron');
    await walk(a, iron);
    await until(() => a.state.me.bag.iron >= 4, 'iron production', 8500);
    await walk(a, { x: -26, z: -4 });
    const before = a.state.me.bag.iron;
    const purchase = { seq: 1, action: 'buy', item: 'cloud' };
    a.dropAck = true;
    a.arcade('action', purchase);
    await until(() => a.state.me.seq === 1 && !a.dropAck, 'committed first purchase');
    assert.equal(a.arc('ack'), undefined);
    assert.equal(a.state.me.bag.cloud, 32);
    assert.equal(a.state.me.bag.iron, before - 4);

    const device = await login('cloud_host', true);
    const prompt = await device.enter();
    assert.equal(prompt.conflict, 'online');
    const transfer = device.enter({ confirm: prompt.challenge });
    const { nonce } = await until(() => a.latest('account_save'), 'device confirmation');
    a.save(3, 888, { handover: nonce });
    const game = await transfer;
    const next = await device.connect(game);
    assert.ok(next.init.inArcade);
    await next.wait('state');
    assert.equal(next.state.id, a.state.id);
    assert.equal(next.state.me.bag.cloud, 32);
    assert.equal(await a.stale(), 403);
    await until(() => !next.state.paused && next.state.stage === 'play', 'resumption', 10_000);
    next.arcade('action', purchase);
    assert.equal((await next.wait('ack')).ok, true);
    assert.equal(next.state.me.bag.iron, before - 4);
    assert.equal(next.state.me.bag.cloud, 32);

    next.arcade('exit');
    await next.wait('return');
    await until(() => b.state.stage === 'result', 'winner result');
    assert.ok(b.state.report.winner);
    assert.ok(b.state.report.ignore);
    b.arcade('exit');
    await b.wait('return');
    const back = await device.connect(game);
    assert.equal(back.init.restoredArcade, true);
    assert.notEqual(back.init.saveSession, next.init.saveSession);
    assert.equal(back.init.savedProfile.inventory.iron, 17);
    assert.equal(back.init.savedProfile.inventory.cloud, undefined);
    assert.equal(back.init.savedProfile.health, 83);
    assert.deepEqual(back.init.savedProfile.position, home);
    assert.equal(back.init.hostId, c.init.selfId);
    assert.ok(back.init.blocks.some(v => Object.keys(edit).every(k => v[k] === edit[k])));
    assert.equal(await next.stale(), 409);
    back.arcade('history');
    const history = await back.wait('history');
    assert.equal(history.recent.length, 1);
    assert.equal(history.recent[0].game, a.state.id);
    assert.equal(history.recent[0].winner, false);
    assert.deepEqual(history.boards, {});
    c.arcade('history');
    assert.deepEqual((await c.wait('history')).recent, []);
    const returned = await second.connect(b.game);
    assert.equal(returned.init.savedProfile.inventory.iron, 23);
  });

test('C2 — failure of the last entry save cancels the table and unlocks the previous owner', async t => {
  const { login, file } = await fixture(t);
  const a = await (await login('first_seat')).join();
  const b = await (await login('last_seat')).join();
  const flags = await ready(a, b);
  a.save(1, 1, flags);
  assert.ok((await until(() => a.latest('save_ack'), 'first save')).ok);
  fs.renameSync(file, file + '.previous');
  fs.mkdirSync(file);
  try {
    b.save(1, 2, flags);
    assert.equal((await until(() => b.latest('save_ack'), 'failed save')).ok, false);
    await Promise.all([a.wait('cancel'), b.wait('cancel')]);
    assert.equal(a.state, undefined);
    assert.equal(b.state, undefined);
  } finally {
    fs.rmdirSync(file);
    fs.renameSync(file + '.previous', file);
  }
  a.save(2, 3);
  await until(() => a.messages.filter(f => f.type === 'save_ack' && f.ok).length === 2, 'unlocked host');
});

test('P2 — an old client cannot enter during a journey, new clients resume with main bag intact', async t => {
  const { login } = await fixture(t);
  const user = await login('runner');
  const p = await user.join();
  p.save(1, 12, await ready(p));
  await p.wait('state');
  await until(() => p.state.stage === 'play' && !p.state.paused, 'journey starts', 10_000);
  p.socket.close();
  await once(p.socket, 'close');
  const old = await user.connect(p.game, { arcadeV2: false });
  assert.equal(old.init, undefined);
  assert.ok(old.latest('account_end'));
  const previous = await user.connect(p.game, { arcadeP4: undefined });
  assert.equal(previous.init, undefined);
  assert.match(previous.latest('account_end').message,/刷新/);
  const resume = await user.connect(p.game);
  await resume.wait('state');
  assert.equal(resume.state.id, p.state.id);
  assert.equal(resume.state.mode, 'journey');
  assert.ok(resume.state.time >= p.state.time);
  resume.arcade('exit');
  await resume.wait('return');
  const back = await user.connect(p.game);
  assert.equal(back.init.savedProfile.inventory.iron, 12);
  assert.equal(back.init.inArcade, false);
});

for (const [mode, size] of [['bed', 4], ['journey', 4]]) {
  test('C5 — ' + size + ' networked participants and one independent builder (' + mode + ')',
    { timeout: 45_000 }, async t => {
      const { login } = await fixture(t);
      const peers = [];
      for (let i = 0; i <= size; i++) {
        const acc = await login('pavilion_' + i);
        peers.push(await acc.join());
      }
      const builder = peers.pop(), [host, ...others] = peers;
      host.arcade('create', { mode, size: 2, variant: 'magic', others: others.map(c => c.id) });
      const table = await until(() => host.arc('lobby')?.table, 'invitation');
      assert.equal(table.players.length, size);
      for (const c of others) c.arcade('accept', { game: table.id });
      await until(() => host.arc('lobby')?.table?.phase === 'ready', 'ready');
      for (const c of peers) c.arcade('ready', { game: table.id });
      for (const c of peers) {
        assert.equal((await c.wait('save')).game, table.id);
        c.save(1, 32, { arcadeEntry: table.id });
      }
      await until(() => peers.every(c => c.state?.stage === 'play'), 'all in play', 12000);
      assert.equal(new Set(peers.map(c => c.state.me.id)).size, size);
      for (const c of peers) {
        assert.equal(c.state.players.length, size);
        assert.ok(c.state.players.every(q => !q.bag && !q.receipts && !q.progress));
      }
      builder.arcade('action', { game: host.state.id, action: 'sword', seq: 1, id: host.id });
      builder.save(1, 15);
      assert.equal((await until(() => builder.latest('save_ack'), 'unrelated save')).ok, true);
      assert.equal(builder.state, undefined);
      assert.equal(host.state.me.seq, 0);
      if (mode === 'bed') {
        assert.equal(host.state.players.filter(p => p.team === 'red').length, 2);
        const ally = others.find(c => c.state.me.team === host.state.me.team);
        ally.arcade('exit');
        await ally.wait('return');
        await until(() => host.state.players.find(p => p.id === ally.id)?.left, 'ally left');
        assert.equal(host.state.stage, 'play');
        assert.equal(host.state.paused, false);
        host.arcade('exit');
        await until(() => others.find(c => c !== ally).state.result, 'other team wins');
        assert.equal(others.find(c => c !== ally).state.report.winner, true);
      } else {
        assert.equal(host.state.journey.stage, 1);
        assert.ok(others.every(c=>c.state.me.revives===2));
      }
    });
}

test('A3 — two independent live games and a builder with isolated saves', { timeout:45000 }, async t => {
  const { login } = await fixture(t);
  const members = [];
  const enterWithChat=async name=>{
    const account=await login(name);
    return account.connect(await account.enter(),{community:true,p4:true,crouchSupported:true,
      roomDoorActions:true,bedsSupported:true,signsSupported:true});
  };
  for (const name of ['bedone','bedtwo','westone','westtwo','builder']) {
    members.push(await enterWithChat(name));
  }
  const [a,b,c,d,builder] = members;
  const [bed,west] = await Promise.all([ready(a,b),ready(c,d,'journey')]);
  a.save(1,11,bed); b.save(1,12,bed); c.save(1,13,west); d.save(1,14,west);
  await until(()=>[a,b,c,d].every(p=>p.state?.stage==='play'), 'both games playing',13000);
  assert.notEqual(a.state.id,c.state.id);
  for (const [x,y] of [[a,b],[c,d]]) {
    assert.equal(x.state.id,y.state.id);
    assert.deepEqual(x.state.players.map(p=>p.id).sort(),[x.id,y.id].sort());
  }
  const start=c.state.time;
  a.socket.close();
  await until(()=>b.state.paused,'only bed paused');
  const freeze=b.state.time;
  c.arcade('exit',{game:b.state.id});
  builder.save(1,20);
  await until(()=>d.state.time>=start+500&&builder.latest('save_ack')?.ok,'builder and journey continue');
  assert.equal(b.state.time,freeze);
  assert.ok(!d.state.paused&&!c.arc('return')&&!builder.state);
  const replacement=await enterWithChat('westthree');
  replacement.arcade('lobby');
  await until(()=>replacement.arc('lobby')?.activeGames===2,'two games advertised');
  assert.equal(replacement.arc('lobby').roomBusy,false);
  assert.ok(!replacement.arc('lobby').players.some(p=>[a.id,b.id,c.id,d.id].includes(p.id)));
  // World chat must reach the other builder but neither match. Players
  // inside a match cannot send messages to an unrelated world either.
  c.send({type:'chat_send',id:'isolated',text:'副本输入'});
  builder.send({type:'chat_send',id:'outside',text:'同房建造'});
  const chat=await until(()=>replacement.latest('room_chat'),'world chat outside both games');
  assert.ok(JSON.stringify(chat).includes('同房建造'));
  assert.ok([b,c,d].every(q=>!q.latest('room_chat')));
  assert.ok(!replacement.messages.some(msg=>JSON.stringify(msg).includes('副本输入')));
});

test('P4 | a cached client can still join the world, but needs a refresh before entering a match', async t => {
  const {login}=await fixture(t);
  const user=await login('before_p4');
  const game=await user.enter();
  const old=await user.connect(game,{arcadeP4:undefined});
  assert.ok(old.init);
  assert.equal(old.init.arcadeV1,false);
  assert.equal(old.init.inArcade,false);
  old.arcade('create',{mode:'journey',others:[]});
  await old.wait('notice');
  assert.match(old.latest('arcade').message,/刷新/);
  assert.equal(old.state,undefined);
});
