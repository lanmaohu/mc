import test from 'node:test';
import assert from 'node:assert/strict';
import { gear, heroReset, power, gain, harm, heroAct, selfRescue, heroTick } from '../scripts/arcade/heroes.js';

const roles = ['steve', 'wukong', 'bajie', 'shaseng', 'tangseng'];
const relics = ['gold', 'water', 'fire', 'shard', 'gourd', 'fan', 'needle', 'pill', 'lotus'];
function fixture(...chosen) {
  const s = {
    now: 15000, startedAt: 15000, until: 375000, phase: 'fight', count: chosen.length,
    warnings: [], mobs: [], clones: [], boss: { x: 0, z: -2, hp: 400, kind: 'boss' },
    gaps: Array.from({ length: 6 }, (_, z) => ({ x: 2, z, id: 'gap' + z, bridged: false }))
  };
  const m = { journey: s, players: chosen.map((role, i) => ({
    id: 'player' + i, role, online: true, team: 'red', x: 0, y: .5, z: 0, yaw: 0, grounded: true
  })) };
  const ctx = {
    visible: (state, from, to) => !to.behindWall,
    ground: () => true, blocked: () => false,
    reset: (world, p) => Object.assign(p, { hp: p.maxHp, x: 0, z: 9 }),
    slide(world, e, dx, dz, distance) {
      const length = Math.hypot(dx, dz);
      if (!length) return false;
      e.x += dx / length * distance;
      e.z += dz / length * distance;
      return true;
    },
    strike(world, p, e, amount, summoned) {
      assert.ok(summoned, 'summoned damage must never earn energy');
      e.hp -= Math.round(amount);
    }
  };
  m.players.forEach(p => heroReset(m, p));
  const [p, q, r, d] = m.players;
  const use = (type, extra = {}) => heroAct(m, p, { type, ...extra }, ctx);
  return { m, s, p, q, r, d, ctx, use, tick: ms => { s.now += ms; heroTick(m, ctx); } };
}

for (const role of roles) {
  test('C2 energy ledger, invalid hits, fractional credits, successful cast and retry · ' + role, () => {
    const { m, p, q, s, use } = fixture(role, 'steve');
    assert.equal(p.energy, 0);
    for (const [kind, n] of [['miss', 40], ['passive', 5], ['summon', 12], ['hit', 0], ['hit', NaN]]) {
      gain(p, kind, n, s.now);
    }
    p.online = false;
    gain(p, 'hit', 30, s.now);
    p.online = true;
    assert.equal(p.energy, 0);
    for (let i = 0; i < 10; i++) {
      gain(p, 'hit', 1, s.now);
      gain(p, 'hit', 29, s.now + 600);
      assert.equal(p.energy, (i + 1) * 10);
      gain(p, 'heal', 20, s.now + 700);
      gain(p, 'shield', 40, s.now + 800);
      assert.equal(p.energy, (i + 1) * 10);
      s.now += 1000;
    }
    assert.equal(p.energy, 100);
    p.online = false;
    assert.ok(!use('ultimate').ok);
    p.online = true;
    assert.equal(p.energy, 100);
    q.hp = 0; q.reviveAt = s.now + 5000;
    assert.ok(use('ultimate', { target: q.id }).ok);
    assert.equal(p.energy, 0);
    assert.ok(!use('ultimate', { target: q.id }).ok);
    gain(p, 'heal', 2, s.now);
    gain(p, 'hit', 1, s.now);
    gain(p, 'shield', 1, s.now);
    assert.equal(p.energy, 1.25);
    heroReset(m, p);
    assert.equal(p.energy, 0);
    gain(p, 'hit', 300, s.now);
    assert.equal(p.energy, 10);
  });
}

test('C2 capacity, passive sword and duplicate relic handling', () => {
  const { m, p, q } = fixture('wukong', 'bajie');
  assert.equal(power(p, 'sword'), 23);
  assert.equal(power(q, 'sword'), 20);
  assert.equal(q.hp, 130);
  assert.equal(q.maxHp, 130);
  assert.ok(gear(m, p, ['gold', 'shard']).ok);
  assert.equal(power(p, 'sword'), 26);
  assert.equal(power(p, 'bow'), 15);
  assert.ok(!gear(m, p, ['shard', 'shard']).ok);
  assert.ok(!gear(m, p, ['fan', 'shard', 'gold']).ok);
  assert.deepEqual(p.loadout, ['gold', 'shard']);
});

test('C2 basic skills preserve timing and cost, invalid targets spend nothing', () => {
  const a = fixture('steve');
  assert.equal(a.p.blocks, 12);
  assert.ok(!a.use('skill', { target: 'invalid' }).ok);
  assert.equal(a.p.skillAt, 0);
  assert.ok(a.use('skill', { target: 'gap0' }).ok);
  assert.deepEqual([a.p.blocks, a.s.gaps.filter(g => g.bridged).length, a.p.skillAt], [8, 6, 45000]);
  assert.ok(!a.use('skill').ok);
  const b = fixture('wukong');
  assert.ok(!b.use('skill').ok);
  assert.ok(b.use('skill', { x: 0, z: -1 }).ok);
  assert.equal(b.p.z, -8);
  assert.equal(b.p.skillAt, 50000);
  const c = fixture('bajie');
  c.s.boss.behindWall = true;
  assert.ok(!c.use('skill').ok);
  assert.equal(c.p.skillAt, 0);
  c.s.boss.behindWall = false;
  assert.ok(c.use('skill').ok);
  assert.equal(c.s.boss.z, -5);
  assert.equal(c.p.skillAt, 55000);
});

test('C2 active healing uses actual recovery, excludes overheal, downed, offline and hidden allies', () => {
  const { p, q, r, d, use } = fixture('tangseng', 'bajie', 'wukong', 'steve');
  p.hp = 99; q.hp = 50; r.hp = 1; d.hp = 1;
  d.online = false; r.behindWall = true;
  assert.ok(use('skill').ok);
  assert.deepEqual([p.hp, q.hp, r.hp, d.hp], [100, 86, 1, 1]);
  assert.equal(p.stats.healing, 37);
  assert.equal(p.energy, 10);
  assert.equal(p.skillAt, 60000);
  const a = fixture('tangseng', 'wukong');
  a.q.hp = 0;
  assert.ok(a.use('skill').ok);
  assert.equal(a.q.hp, 0);
  assert.equal(a.p.energy, 0);
  const b = fixture('tangseng');
  b.p.hp = 91;
  b.use('skill');
  assert.equal(b.p.energy, 3);
});

test('C2 Wu Kong summons last ten seconds, do not expose decoys, and cannot attack offline', () => {
  const { p, s, use, tick } = fixture('wukong');
  p.energy = 100;
  assert.ok(use('ultimate').ok);
  assert.equal(s.summons.length, 2);
  tick(50);
  assert.equal(s.boss.hp, 400 - 2 * Math.round(23 * .35));
  s.clones.push({ hp: 400 });
  tick(600);
  s.clones = []; p.online = false;
  tick(600);
  p.online = true; s.warnings.push({ kind: 'transition' });
  tick(600);
  assert.equal(s.boss.hp, 384);
  assert.equal(p.energy, 0);
  tick(8150);
  assert.equal(s.summons.length, 0);
});

for(const role of ['steve','wukong'])test('P3 '+role+' can follow a confirmed reveal without finding the next shadow',()=>{
  const {p,s,use,tick}=fixture(role);
  s.clones.push({hp:400});
  p.energy=100;
  assert.ok(use('ultimate').ok);
  tick(50);
  assert.equal(s.boss.hp,400);
  const deadline=s.boss.revealUntil=s.now+2000;
  tick(50);
  assert.ok(s.boss.hp<400);
  tick(1950);
  const hp=s.boss.hp;
  tick(1200);
  assert.equal(s.boss.hp,hp);
  assert.equal(s.boss.revealUntil,deadline);
  assert.equal(p.energy,0);
});

test('C2 tower reaches nine blocks, never fires through walls, exactly 15 shots and no energy', () => {
  const { p, s, use, tick } = fixture('steve');
  p.energy = 100;
  p.grounded = false;
  assert.ok(!use('ultimate').ok);
  assert.equal(p.energy, 100);
  p.grounded = true;
  assert.ok(use('ultimate').ok);
  s.boss.behindWall = true;
  tick(50);
  s.boss.behindWall = false;
  s.boss.z = -9.01;
  tick(50);
  assert.equal(s.boss.hp, 400);
  s.boss.z = -9;
  for (let i = 0; i < 298; i++) tick(50);
  assert.equal(s.summons.length, 0);
  assert.equal(s.boss.hp, 400 - 15 * 12);
  assert.equal(p.energy, 0);
});

test('C2 Pig taunts visible mobs within six, leaves warnings intact and halves combat damage', () => {
  const { m, s, p, use, tick } = fixture('bajie');
  s.mobs = [6, 6.01, 5, 2].map(x => ({ x, z: 0, hp: 20, kind: 'boar' }));
  s.mobs[2].behindWall = true; s.mobs[3].kind = 'cage';
  s.warnings = [{ kind: 'rock', at: 15800 }];
  p.energy = 100;
  assert.ok(use('ultimate').ok);
  assert.deepEqual(s.mobs.map(e => e.tauntId), [p.id, undefined, undefined, undefined]);
  assert.equal(s.mobs[0].tauntUntil, 23000);
  assert.deepEqual(s.warnings, [{ kind: 'rock', at: 15800 }]);
  assert.equal(harm(m, p, 20, true, s.boss), 10);
  assert.equal(p.energy, 2.5);
  tick(8000);
  assert.equal(harm(m, p, 20, true, s.boss), 20);
});

test('C2 shield budgets credit their caster, refresh same source, drop at 12s and respect absence', () => {
  const { m, p, q, r, d, s, use, tick } = fixture('shaseng', 'bajie', 'steve', 'tangseng');
  r.hp = 0; d.online = false; p.energy = 100;
  assert.ok(use('ultimate').ok);
  assert.deepEqual(m.players.map(t => t.barriers.length), [1, 1, 0, 0]);
  assert.equal(harm(m, q, 16, true, s.boss), 0);
  assert.equal(p.energy, 4);
  assert.equal(q.energy, 0);
  assert.equal(q.barriers[0].hp, 24);
  p.energy = 100;
  assert.ok(use('ultimate').ok);
  assert.equal(q.barriers.length, 1);
  assert.equal(q.barriers[0].hp, 40);
  p.online = false;
  assert.equal(harm(m, q, 44, true, s.boss), 4);
  assert.equal(p.energy, 0);
  p.online = true;
  tick(12000);
  assert.equal(p.barriers.length, 0);
  assert.equal(harm(m, p, 20, true, s.boss), 18);
  assert.equal(p.energy, .5);
  assert.ok(use('skill').ok);
  s.hard = true;
  assert.equal(harm(m, p, 20, true, s.boss), 9);
  assert.equal(p.energy, 4.25);
  assert.equal(harm(m, p, .1, true, s.boss), 1);
  const before = p.energy;
  for (const source of [p, q]) harm(m, p, 10, true, source);
  harm(m, p, 10, false);
  assert.equal(p.energy, before);
});

test('C2 revive cancels remaining countdown without restoring tokens, no manual solo self-revive', () => {
  const { p, q, r, s, use } = fixture('tangseng', 'bajie', 'shaseng');
  p.energy = 100; q.hp = 0; q.revives = 1; q.reviveAt = s.now + 5000;
  r.hp = 0; r.out = true; r.online = false;
  assert.ok(!use('ultimate', { target: p.id }).ok);
  assert.ok(!use('ultimate', { target: r.id }).ok);
  assert.equal(p.energy, 100);
  assert.ok(use('ultimate', { target: q.id }).ok);
  assert.deepEqual([q.hp, q.revives, q.reviveAt, q.stats.revives, p.stats.rescues], [65, 1, 0, 1, 1]);
  assert.ok(!use('ultimate', { target: q.id }).ok);
  r.online = true; p.energy = 100;
  assert.ok(use('ultimate', { target: r.id }).ok);
  assert.deepEqual([r.hp, r.out], [50, false]);
  const a = fixture('tangseng');
  a.p.energy = 100;
  assert.ok(!a.use('ultimate', { target: a.p.id }).ok);
  assert.equal(a.p.energy, 100);
});

test('C2 automatic rescue only after all ordinary and pill lives, two-second immunity once per attempt', () => {
  const { m, s, p, ctx } = fixture('tangseng');
  gear(m, p, ['pill']);
  p.energy = 100; p.hp = 0;
  for (const n of [3, 2, 1]) {
    p.revives = n;
    assert.equal(selfRescue(m, p, ctx), false);
  }
  p.revives = 0; p.reviveAt = 15050;
  assert.equal(selfRescue(m, p, ctx), false);
  p.reviveAt = 0;
  assert.ok(selfRescue(m, p, ctx));
  assert.deepEqual([p.hp, p.energy, p.stats.revives], [50, 0, 1]);
  s.now += 1999;
  assert.equal(harm(m, p, 20, true, s.boss), 0);
  s.now++;
  assert.equal(harm(m, p, 20, true, s.boss), 20);
  p.hp = 0; p.energy = 100;
  assert.equal(selfRescue(m, p, ctx), false);
  const b = fixture('tangseng', 'steve');
  b.p.hp = 0; b.p.revives = 0; b.p.energy = 100;
  assert.equal(selfRescue(b.m, b.p, b.ctx), false);
});

test('C3 single and distinct dual slots preserve both items and do not stack across re-equip', () => {
  const sets = [...relics.map(r => [r]), ...relics.flatMap((a, i) => relics.slice(i + 1).map(b => [a, b]))];
  assert.deepEqual([sets.filter(items => items.length === 1).length, sets.length], [9, 45]);
  for (const items of sets) {
    const { m, s, p, use, tick } = fixture('wukong');
    for (const order of [items, [...items].reverse()]) {
      assert.ok(gear(m, p, order).ok);
      assert.deepEqual(p.loadout, order);
      assert.equal(p.relic, order[0]);
      assert.equal(p.revives, items.includes('pill') ? 3 : 2);
      assert.equal(p.oxygen, items.includes('water') ? 16000 : 12000);
      assert.equal(power(p, 'sword'), items.includes('shard') ? 26 : 23);
      assert.equal(power(p, 'bow'), 15);
    }
    assert.ok(use('skill', { x: 0, z: -1 }).ok);
    assert.equal(p.skillAt - s.now, items.includes('lotus') ? 29750 : 35000);
    s.mobs = [1, -1, -5, -5.01, -3, -4].map(z => ({ x: 0, z: p.z + z, hp: 5, kind: 'stone' }));
    s.mobs[4].behindWall = true; s.mobs[5].kind = 'cage';
    const eligible = items.includes('fan');
    assert.equal(use('fan').ok, eligible);
    assert.deepEqual(s.mobs.map(e => Number((e.z - p.z).toFixed(2))),
      [1, eligible ? -4 : -1, eligible ? -8 : -5, -5.01, -3, -4]);
    assert.ok(!use('fan').ok);
    assert.equal(p.fanAt, eligible ? 45000 : 0);
    p.hp = 90;
    tick(9999);
    assert.equal(p.hp, 90);
    tick(1);
    assert.equal(p.hp, items.includes('gourd') ? 95 : 90);
    assert.equal(p.energy, 0);
    p.online = false; tick(10000); p.online = true; tick(50);
    assert.equal(p.hp, items.includes('gourd') ? 95 : 90);
    gear(m, p, []);
    assert.deepEqual([p.loadout, p.relic, p.revives, p.maxOxygen], [[], '', 2, 12000]);
  }
});

test('C3 reset cannot grant a forged or stale slot, even when a previous attempt unlocked it', () => {
  const { m, p } = fixture('wukong');
  p.progress = { relics: ['gold', 'water'] };
  p.loadout = ['pill', 'shard'];
  p.relic = 'pill';
  p.revives = 3;
  heroReset(m, p);
  assert.deepEqual([p.loadout, p.relic, p.revives, power(p, 'sword')], [[], '', 2, 23]);
  assert.ok(!gear(m, p, ['pill']).ok);
  p.loadout = ['gold', 'water', 'water'];
  heroReset(m, p);
  assert.deepEqual([p.loadout, p.relic, p.maxOxygen], [['gold', 'water'], 'gold', 16000]);
  p.loadout = 'pill'; p.relic = 'pill';
  heroReset(m, p);
  assert.deepEqual([p.loadout, p.relic, p.revives, p.maxOxygen], [[], '', 2, 12000]);
  delete p.progress;
  p.loadout = ['shard'];
  heroReset(m, p);
  assert.deepEqual(p.loadout, []);
});
