// 空岛生存. The caller owns the room + owner storage key and commits the
// mutated draft before acknowledging an input. Only m.island crosses sessions.
export const ISLAND = {
  chest: { x: -2, y: 1, z: 0 },
  generator: { x: 0, y: 1, z: -2 },
  slots: [{ x: -1, y: 1, z: -2 }, { x: 1, y: 1, z: -2 }],
  supply: { x: 39, y: 1, z: 0 },
  blueprint: '云顶树屋 · 木柱升高 4 格，顶端围铺 5×5 木板，四角加 2 格高的木柱，木板封顶，留一格入口。'
};

const VERSION = 1;
const GROW = { sapling: 60_000, seed: 90_000 };
const GENERATE = 4_000;
const SOURCES = ['water', 'lava'];
const ITEMS = ['wood', 'plank', 'bridge', 'sapling', 'grass', 'stone', 'water', 'lava', 'seed', 'crop'];
const FIXED = new Set(['core', 'basin', 'outlet', 'sign', 'chest', 'supply', 'platform']);
const SOFT = new Set(['water', 'lava', 'sapling', 'seed', 'crop', 'sign']);
const RECIPES = {
  plank: { item: 'wood', cost: 1, count: 4 },
  bridge: { item: 'plank', cost: 2, count: 4 },
  sapling: { item: 'plank', cost: 1, count: 1 }
};
const SPAWNS = [[0, 0], [1, 0], [-1, 0], [0, -1], [0, 1], [1, 1], [-1, -1], [1, -1]];
const HORIZONTAL = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const FACES = [...HORIZONTAL, [0, 1, 0], [0, -1, 0]];
const key = (x, y, z) => x + ',' + y + ',' + z;
const point = id => {
  const [x, y, z] = id.split(',').map(Number);
  return { x, y, z };
};
const idOf = ({ x, y, z }) => key(x, y, z);
const OUTPUT = idOf(ISLAND.generator);
const SLOT_IDS = ISLAND.slots.map(idOf);
const good = reason => ({ ok: true, reason });
const bad = reason => ({ ok: false, reason });
const active = p => p.online && !p.left && !p.respawnAt;
const radius = (x, z) => Math.max(Math.abs(x), Math.abs(z));
const onSide = (x, z) => radius(x - ISLAND.supply.x, z) <= 2;
const inside = (x, y, z) => [x, y, z].every(Number.isInteger)
  && radius(x, z) <= 48 && y >= -8 && y <= 32;
const emptyBag = () => Object.fromEntries(ITEMS.map(item => [item, 0]));

function treeAt(x, y, z) {
  const cells = {};
  for (let h = 0; h < 3; h++) cells[key(x, y + h, z)] = 'wood';
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) cells[key(x + dx, y + 3, z + dz)] = 'leaves';
  }
  cells[key(x, y + 4, z)] = 'leaves';
  return cells;
}

function newIsland(owner) {
  const blocks = {};
  for (let x = -3; x <= 3; x++) {
    for (let z = -3; z <= 3; z++) blocks[key(x, 0, z)] = radius(x, z) <= 1 ? 'core' : 'grass';
  }
  for (const { x, z } of ISLAND.slots) blocks[key(x, 0, z)] = 'basin';
  blocks[key(0, 0, -2)] = 'outlet';
  blocks[key(3, 1, -1)] = 'sign';
  blocks[idOf(ISLAND.chest)] = 'chest';
  Object.assign(blocks, treeAt(2, 1, 2));
  return {
    owner, version: VERSION, age: 0, recoveredAt: null, charge: 0,
    blocks, growth: {}, bridgeSites: {}, bags: {}, claimed: [],
    chest: { ...emptyBag(), water: 1, lava: 1 },
    progress: { mined: 0, bridges: 0, planted: 0, upgraded: false, side: false, returned: false, blueprint: false }
  };
}

function sourceCount(island, item) {
  return island.chest[item] + Object.values(island.bags).reduce((n, bag) => n + bag[item], 0)
    + Object.values(island.blocks).filter(type => type === item).length;
}

function validSave(s, owner) {
  if (s?.version !== VERSION || s.owner !== owner || !s.blocks || !s.bags || !s.chest
    || !s.growth || !s.progress || !s.bridgeSites || !Array.isArray(s.claimed)
    || !Number.isSafeInteger(s.age) || s.age < 0 || !Number.isInteger(s.charge)
    || s.charge < 0 || s.charge > GENERATE || !Object.hasOwn(s.bags, owner)) return false;
  const counts = ['mined', 'bridges', 'planted'];
  if (!counts.every(k => Number.isSafeInteger(s.progress[k]) && s.progress[k] >= 0)) return false;
  if (s.recoveredAt !== null && (!Number.isInteger(s.recoveredAt) || s.recoveredAt < 0 || s.recoveredAt > s.age)) return false;
  if (s.progress.bridges !== Object.keys(s.bridgeSites).length || s.claimed.some(id => !Object.hasOwn(s.bags, id))
    || Object.keys(s.growth).some(id => !Object.hasOwn(GROW, s.blocks[id]))) return false;
  if (![s.chest, ...Object.values(s.bags)].every(bag =>
    ITEMS.every(item => Number.isSafeInteger(bag?.[item]) && bag[item] >= 0))) return false;
  const kinds = new Set([...FIXED, ...ITEMS, 'leaves']);
  for (const [id, type] of Object.entries(s.blocks)) {
    const { x, y, z } = point(id);
    if (!inside(x, y, z) || id !== key(x, y, z) || !kinds.has(type)) return false;
    if (GROW[type] && !(Number.isInteger(s.growth[id]) && s.growth[id] >= 0 && s.growth[id] <= GROW[type])) return false;
  }
  for (const [id, type] of Object.entries(newIsland(owner).blocks)) {
    if (FIXED.has(type) && s.blocks[id] !== type) return false;
  }
  return SOURCES.every(item => sourceCount(s, item) <= 1);
}

function spawn(m, p, seat) {
  const seats = SPAWNS.slice(seat).concat(SPAWNS.slice(0, seat));
  const [x, z] = seats.find(([x, z]) => !m.players.some(q => q !== p && active(q)
    && Math.abs(q.x - x) < 0.65 && Math.abs(q.z - z) < 0.65 && Math.abs(q.y - 0.5) < 1.8)) ?? seats[0];
  Object.assign(p, { x, y: 0.5, z, vy: 0, grounded: true, hp: 100, respawnAt: 0 });
}

export function initIsland(m, saved = null, owner = m.players[0]?.id) {
  const ids = new Set(m.players.map(p => p.id));
  if (!ids.has(owner) || ids.size !== m.players.length || ids.size > 8
    || m.players.some(p => typeof p.id !== 'string' || !p.id)) throw new RangeError('岛主或成员名单无效');
  if (saved !== null && !validSave(saved, owner)) throw new Error('岛档损坏、版本或岛主不匹配');
  const s = m.island = saved === null ? newIsland(owner) : structuredClone(saved);
  m.islandTick = m.time;
  m.players.forEach((p, seat) => {
    // Account IDs are opaque, including names that coincide with Object keys.
    if (!Object.hasOwn(s.bags, p.id)) {
      Object.defineProperty(s.bags, p.id, {
        value: { ...emptyBag(), axe: 1, pick: 1 }, enumerable: true, writable: true, configurable: true
      });
    }
    spawn(m, p, seat);
  });
}

export function islandBag(m, p) {
  return m.players.includes(p) && Object.hasOwn(m.island.bags, p.id) ? m.island.bags[p.id] : null;
}

export function islandSolid(m, x, y, z) {
  const type = m.island.blocks[key(x, y, z)];
  return !!type && !SOFT.has(type);
}

export function islandBlocks(m) {
  const s = m.island;
  return Object.entries(s.blocks).map(([id, type]) => {
    const block = { ...point(id), type };
    if (GROW[type]) block.remaining = GROW[type] - s.growth[id];
    return block;
  });
}

// Check exposed faces as well as the center, so placing a bridge from above
// its back edge is legal even if its center is obscured by the adjoining cube.
function reachable(m, p, target) {
  const dx = target.x - p.x;
  const dy = target.y - (p.y + 1.4);
  const dz = target.z - p.z;
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance <= 4.5)) return false;
  const steps = Math.ceil((distance + 0.5) * 8);
  return [[0, 0, 0], ...FACES].some(([fx, fy, fz]) => {
    for (let i = 1; i < steps; i++) {
      const x = Math.round(p.x + (dx + fx * 0.49) * i / steps);
      const y = Math.round(p.y + 1.4 + (dy + fy * 0.49) * i / steps);
      const z = Math.round(p.z + (dz + fz * 0.49) * i / steps);
      if (x === target.x && y === target.y && z === target.z) break;
      if (islandSolid(m, x, y, z)) return false;
    }
    return true;
  });
}

function occupied(m, x, y, z) {
  return m.players.some(p => active(p) && Math.abs(p.x - x) < 0.8 && Math.abs(p.z - z) < 0.8
    && p.y < y + 0.5 && p.y + 1.8 > y - 0.5);
}

function generated(s) {
  const slots = SLOT_IDS.map(id => s.blocks[id]);
  return SOURCES.every(type => slots.includes(type));
}

function addSide(s) {
  const { x, z } = ISLAND.supply;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) s.blocks[key(x + dx, 0, z + dz)] = 'platform';
  }
  s.blocks[idOf(ISLAND.supply)] = 'supply';
  s.progress.side = true;
}

function mine(m, bag, id) {
  const s = m.island;
  const type = s.blocks[id];
  if (!type) return bad('这里没有方块');
  if (FIXED.has(type)) return bad('保护区域不可拆除');
  if (type === 'crop') {
    bag.crop++;
    bag.seed++;
  } else if (type !== 'leaves') {
    bag[type]++;
  }
  if (type === 'seed' && !s.progress.blueprint) s.progress.planted--;
  delete s.blocks[id];
  delete s.growth[id];
  if (SLOT_IDS.includes(id)) s.charge = 0;
  if (id === OUTPUT) {
    s.charge = 0;
    if (++s.progress.mined === 16) addSide(s);
  }
  return good(type === 'crop' ? '收获作物和种子' : '已采集');
}

function place(m, bag, { item, x, y, z }, id) {
  const s = m.island;
  if (!ITEMS.includes(item) || item === 'crop' || !bag[item]) return bad('缺少可放置的物资');
  if (s.blocks[id]) return bad('该位置已有方块');
  if (id === OUTPUT || (SLOT_IDS.includes(id) && !SOURCES.includes(item))) return bad('请留出集石槽');
  if (!s.progress.side && onSide(x, z) && (y === 0 || id === idOf(ISLAND.supply))) return bad('预留侧岛位置');
  // A single protected planter remains usable even if every grass block has
  // been dug up. The eight distinct spawn columns always stay clear.
  const planter = id === '-1,1,1' && item === 'sapling';
  if (radius(x, z) <= 1 && y > 0 && y <= 3 && !planter) return bad('请留出出生台');
  if (!SOFT.has(item) && occupied(m, x, y, z)) return bad('不能放在玩家身上');
  if (!FACES.some(([dx, dy, dz]) => islandSolid(m, x + dx, y + dy, z + dz))) return bad('方块必须相连');
  const soil = s.blocks[key(x, y - 1, z)];
  if (SOURCES.includes(item) && !islandSolid(m, x, y - 1, z)) return bad('水岩源需要底座');
  if (item === 'seed' && !s.progress.returned) return bad('先把种子带回主岛');
  if (item === 'seed' && soil !== 'grass' && soil !== 'platform') return bad('请在草地或平台上播种');
  if (item === 'sapling' && (!soil || SOFT.has(soil) || y > 28 || radius(x, z) > 47)) return bad('需要树苗底座和生长空间');
  bag[item]--;
  s.blocks[id] = item;
  if (GROW[item]) s.growth[id] = 0;
  if (item === 'bridge' && !s.bridgeSites[id]) {
    s.bridgeSites[id] = true;
    s.progress.bridges++;
  }
  if (item === 'seed' && ++s.progress.planted >= 4) s.progress.blueprint = true;
  return good(s.progress.planted === 4 && item === 'seed' ? '已解锁云顶树屋蓝图' : '放置成功');
}

function transfer(m, p, bag, a) {
  const { item, amount = 1 } = a;
  if (!reachable(m, p, ISLAND.chest)) return bad('请靠近起步箱');
  if (!ITEMS.includes(item) || !Number.isSafeInteger(amount) || amount < 1) return bad('物品或数量无效');
  const chest = m.island.chest;
  const [from, to] = a.type === 'take' ? [chest, bag] : [bag, chest];
  if (from[item] < amount || !Number.isSafeInteger(to[item] + amount)) return bad('物资数量不足或已满');
  from[item] -= amount;
  to[item] += amount;
  return good(a.type === 'take' ? '取出成功' : '存入成功');
}

function recover(s, bag) {
  if (s.recoveredAt !== null && s.age - s.recoveredAt < 60_000) return bad('每 60 秒只能找回一次');
  const bags = Object.values(s.bags);
  const renewable = ['wood', 'plank', 'sapling'];
  const hasWood = [s.chest, ...bags].some(b => renewable.some(k => b[k] > 0))
    || Object.values(s.blocks).some(k => renewable.includes(k));
  const lost = [];
  for (const item of SOURCES) {
    const count = sourceCount(s, item);
    if (count > 1) return bad('岛内水岩源记录异常');
    const holder = bags.find(b => b !== bag && b[item] === 1);
    if (count === 0 || holder) lost.push({ item, holder });
  }
  if (hasWood && !lost.length) return bad('全岛检查完毕，暂无需要找回的物资');
  if (!hasWood) s.chest.sapling++;
  for (const { item, holder } of lost) {
    if (holder) holder[item]--;
    s.chest[item]++;
  }
  s.recoveredAt = s.age;
  return good('起步物资已找回至岛心箱');
}

export function islandAction(m, p, a) {
  const s = m.island;
  const owner = m.players.find(q => q.id === s.owner);
  const bag = islandBag(m, p);
  if (!bag || !active(p) || !owner?.online || owner.left || !a
    || (a.owner !== undefined && a.owner !== s.owner)) return bad('当前不能操作这座岛');
  switch (a.type) {
    case 'take':
    case 'store':
      return transfer(m, p, bag, a);
    case 'craft': {
      if (typeof a.item !== 'string' || !Object.hasOwn(RECIPES, a.item)) return bad('配方不存在');
      const recipe = RECIPES[a.item];
      if (bag[recipe.item] < recipe.cost) return bad('合成材料不足');
      bag[recipe.item] -= recipe.cost;
      bag[a.item] += recipe.count;
      return good('合成成功');
    }
    case 'mine':
    case 'place': {
      if (!inside(a.x, a.y, a.z) || !reachable(m, p, a)) return bad('目标超出范围或被遮挡');
      const id = idOf(a);
      return a.type === 'mine' ? mine(m, bag, id) : place(m, bag, a, id);
    }
    case 'upgrade':
    case 'recover': {
      if (radius(p.x, p.z) > 1.5 || Math.abs(p.y - 0.5) > 0.05) return bad('请站在岛心保护台上');
      if (a.type === 'recover') return p === owner ? recover(s, bag) : bad('仅岛主可以找回起步物资');
      if (s.progress.upgraded) return bad('岛心已升级');
      if (bag.stone < 16) return bad('需要 16 块石头');
      bag.stone -= 16;
      for (let x = -4; x <= 4; x++) {
        for (let z = -4; z <= 4; z++) if (radius(x, z) === 4) s.blocks[key(x, 0, z)] ??= 'platform';
      }
      s.progress.upgraded = true;
      return good('岛心升级，外圈平台已开放');
    }
    case 'seeds':
      if (!s.progress.side || s.progress.bridges < 32) return bad('需累计采石 16 块并在 32 个不同位置搭桥');
      if (!onSide(Math.round(p.x), Math.round(p.z)) || !p.grounded || !reachable(m, p, ISLAND.supply)) return bad('请登上侧岛领取种子');
      if (s.claimed.includes(p.id)) return bad('已领取侧岛物资');
      s.claimed.push(p.id);
      bag.seed += 4;
      return good('获得 4 粒种子，带回主岛种植吧');
    default:
      return bad('空岛不支持该操作');
  }
}

function grow(m, elapsed) {
  const s = m.island;
  for (const id of Object.keys(s.growth)) {
    const { x, y, z } = point(id);
    const plant = s.blocks[id];
    if (plant === 'seed' && !HORIZONTAL.some(([dx, , dz]) => s.blocks[key(x + dx, y, z + dz)] === 'water')) continue;
    s.growth[id] = Math.min(GROW[plant], s.growth[id] + elapsed);
    if (s.growth[id] < GROW[plant]) continue;
    if (plant === 'seed') s.blocks[id] = 'crop';
    else {
      const tree = treeAt(x, y, z);
      const blocked = Object.keys(tree).some(cell => {
        const pos = point(cell);
        if (cell === OUTPUT || SLOT_IDS.includes(cell)) return true;
        if (pos.y > 0 && pos.y <= 3 && radius(pos.x, pos.z) <= 1 && id !== '-1,1,1') return true;
        if (!s.progress.side && onSide(pos.x, pos.z) && (pos.y === 0 || cell === idOf(ISLAND.supply))) return true;
        return (cell !== id && s.blocks[cell]) || occupied(m, pos.x, pos.y, pos.z);
      });
      if (blocked) continue;
      Object.assign(s.blocks, tree);
    }
    delete s.growth[id];
  }
}

export function stepIsland(m) {
  const s = m.island;
  const owner = m.players.find(p => p.id === s.owner);
  const elapsed = Math.max(0, m.time - m.islandTick);
  m.islandTick = m.time;
  if (!owner || owner.left) return { winners: [], draw: false, reason: '岛主已结束共建' };
  if (!owner.online || !elapsed) return null;
  s.age += elapsed;
  if (generated(s) && !s.blocks[OUTPUT]) {
    s.charge = Math.min(GENERATE, s.charge + elapsed);
    if (s.charge === GENERATE && !occupied(m, 0, 1, -2)) {
      s.blocks[OUTPUT] = 'stone';
      s.charge = 0;
    }
  }
  grow(m, elapsed);
  m.players.forEach((p, seat) => {
    if (p.left || !p.online) return;
    if (p.respawnAt) {
      if (m.time >= p.respawnAt) spawn(m, p, seat);
    } else if (p.y < -8.5) p.respawnAt = m.time + 3000;
    if (!s.progress.returned && p.grounded && radius(p.x, p.z) <= 4.5 && s.bags[p.id].seed > 0) {
      s.progress.returned = true;
    }
  });
  return null;
}
