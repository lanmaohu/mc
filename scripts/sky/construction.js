// Preview and confirm run the same geometry on the visible snapshot and then
// on the authoritative state. No coordinates supplied by a player are written.
import { BASES, bridge, key, occupied, place, reserved, solid } from './board.js';
import { cell, dist, facing } from '../arcade/motion.js';

const kinds = ['cloud', 'wood', 'stone'];
const neighbors = [[1,0], [-1,0], [0,1], [0,-1]];
const fail = (reason, cells = []) => ({ ok: false, reason, cells });
const stamp = p => [p.buildEpoch || 0, p.deaths || 0, p.stats?.taken || 0].join('/');
function unavailable(m, p, item) {
  if (!kinds.includes(item)) return '请选择云块、云木或云石';
  if (m.result || m.paused || p.online === false || p.out || p.left || p.respawnAt || !(p.hp > 0)) {
    return '当前不能建造';
  }
}

export function bridgePlan(m, p, item, n = 0) {
  const reason = unavailable(m, p, item);
  if (reason) return fail(reason);
  if (!Number.isInteger(n) || n < 0 || n > 4) return fail('请选择自动或固定 1–4 格');
  const block = (x, y, z) => solid(m, {x,y,z});
  const aim = facing(p, block, n || 4);
  const {dir} = aim;
  const foot = cell({x:p.x, y:p.y - .5, z:p.z});
  let {start} = aim;
  // Feet can still overlap a ledge after the centre crosses the voxel seam.
  if (p.grounded && !solid(m, foot) && block(foot.x - dir.x, foot.y, foot.z - dir.z)) {
    start = foot;
  }
  if (!start || (n !== 1 && start.y !== foot.y)) return fail('前方已铺满，请走到桥头');
  let cells = bridge(start, dir, n || 4);
  if (!cells.length) return fail('搭建起点已越界');
  const stop = cells.findIndex(c => solid(m, c));
  if (stop >= 0) {
    if (n) return fail('固定长度遇到障碍，请缩短或切换自动', cells);
    cells = cells.slice(0, stop);
  }
  if (!cells.length) return fail('前方已铺满');
  if (n !== 1) {
    // Refuse to bridge behind a wall or directly under somebody's feet.
    const length = Math.abs(start.x-foot.x) + Math.abs(start.z-foot.z) + cells.length;
    for (let i=1; i<length; i++) {
      const x = foot.x + i*dir.x, z = foot.z + i*dir.z;
      if (block(x,foot.y+1,z) || block(x,foot.y+2,z)) return fail('前方有障碍，请改道',cells);
    }
  }
  if (cells.some(c => m.players.some(q => q.id !== p.id && !q.out && !q.left && !q.respawnAt &&
    q.hp>0 && Math.abs(q.x-c.x)<.8 && Math.abs(q.z-c.z)<.8 && q.y>=c.y+.5 && q.y<c.y+1.5))) {
    return fail('预览位置被占用，请重新确认',cells);
  }
  const check = place(m, p, cells, item, {preview:true});
  if (!check.ok) return fail(check.reason, cells);
  const origin = key(start);
  return {ok:true, cells, item, n, origin, dir,
    token:[stamp(p), item, n, origin, dir.x, dir.z, cells.length].join('|')};
}

// Manhattan distance from either half of the bed. Generated once, in a
// stable order, so a bit per hole describes a layer without sending a list.
function shells(beds) {
  const layers = [[], [], []];
  const [a,b] = beds;
  for (let y = 1; y <= 4; y++) {
    for (let x = a.x-3; x <= a.x+3; x++) {
      for (let z = a.z-3; z <= b.z+3; z++) {
        const c = {x,y,z};
        const d = Math.abs(x-a.x) + y-1 + Math.max(0, a.z-z, z-b.z);
        if (d && d <= 3 && !reserved(c)) layers[d-1].push(c);
      }
    }
  }
  return layers;
}
export const layers = {red:shells(BASES.red.beds), blue:shells(BASES.blue.beds)};

// Check for an actual exposed face. Flood from open sky through empty space;
// a sealed hole inside a wall must not be patched through the outer layer.
function exposed(cells, blocked, bx) {
  const air = new Set(), queue = [{x:bx,y:9,z:0}];
  const faces = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  const around = (c, [dx,dy,dz]) => ({x:c.x+dx,y:c.y+dy,z:c.z+dz});
  for (const c of queue) {
    for (const f of faces) {
      const q = around(c, f);
      if (Math.abs(q.x-bx)>4 || q.z < -4 || q.z>5 || q.y<1 || q.y>9) continue;
      const k = key(q);
      if (air.has(k) || blocked(q)) continue;
      air.add(k);
      queue.push(q);
    }
  }
  return cells.every(c => faces.some(f => air.has(key(around(c,f)))));
}

// A free face alone is not enough clearance for a player. At least one
// walkable exit (including one-block jumps) must survive the new layer.
function canExit(player, blocked, bx) {
  const start = cell({...player, y:Math.floor(player.y+.5001)});
  while (start.y>1 && !blocked({...start,y:start.y-1})) start.y--;
  const queue = [start], seen = new Set([key(start)]);
  for (const {x,y,z} of queue) {
    if (Math.abs(x-bx)>3 || z < -3 || z>4) return true;
    for (const [dx,dz] of neighbors) {
      const q = {x:x+dx, y, z:z+dz};
      if (blocked({...q,y:y+1})) continue;
      if (blocked(q)) {
        if (blocked({x,y:y+2,z}) || blocked({...q,y:y+2})) continue;
        q.y++;
      } else {
        while (q.y>1 && !blocked({...q,y:q.y-1})) q.y--;
      }
      const k = key(q);
      if (!seen.has(k)) { seen.add(k); queue.push(q); }
    }
  }
  return false;
}

export function wrapPlan(m, p, item) {
  const reason = unavailable(m, p, item);
  if (reason) return fail(reason);
  const beds = BASES[p.team].beds;
  if (!m.teams[p.team].bed) return fail('自家床已被破坏');
  if (!beds.some(b => dist(p,b) <= 3)) return fail('请靠近自家床 3 格内');
  const index = kinds.indexOf(item), shell = layers[p.team][index];
  const cells = shell.filter(c => !solid(m,c)).map(c => ({...c}));
  if (!cells.length) return fail('这一层已经完整');
  if (layers[p.team].slice(0,index).some(layer => layer.some(c => !solid(m,c)))) {
    return fail('请先补齐内层',cells);
  }
  if (!(p.bag[item] >= cells.length)) return fail('材料不足，还差 '+(cells.length-(p.bag[item]||0))+' 块',cells);
  if (cells.some(c => occupied(m,c))) return fail('预览位置被占用，请让出施工区',cells);
  const holes = new Set(cells.map(key));
  const before = c => solid(m,c);
  const after = c => holes.has(key(c)) || before(c);
  const bx = beds[0].x;
  if (!exposed(cells,after,bx)) return fail('内层被封住了，请先打开外层',cells);
  for (const q of m.players) {
    if (q.hp>0 && !q.out && !q.left && !q.respawnAt && Math.abs(q.x-bx)<4 && q.z>-4 && q.z<5 &&
        !canExit(q,after,bx) && canExit(q,before,bx)) return fail('需留出安全通道',cells);
  }
  const origin = key(beds[0]);
  const mask = shell.reduce((value,c,i) => value + (holes.has(key(c)) ? 2**i : 0),0);
  return {ok:true, cells, item, n:cells.length, origin, token:[stamp(p),item,origin,mask.toString(36)].join('|')};
}

export function buildAction(m, p, a) {
  const wrap = a.type === 'wrap';
  if (!wrap && a.type !== 'bridge') return fail('未知建造操作');
  if (!wrap && m.time - p.bridgeAt < 750) return fail('搭桥间隔 0.75 秒');
  const plan = wrap ? wrapPlan(m,p,a.item) : bridgePlan(m,p,a.item,a.n);
  if (!plan.ok) return plan;
  if ((!wrap && a.origin !== plan.origin) ||
      (!(wrap && p.bot && a.token === undefined) && a.token !== plan.token)) {
    return fail('预览已变化，请重新确认');
  }
  if (!wrap) p.bridgeAt = m.time;
  for (const c of plan.cells) m.blocks[key(c)] = a.item;
  p.bag[a.item] -= plan.cells.length;
  p.protectedUntil = p.veilUntil = 0;
  return plan;
}
