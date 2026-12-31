// Read-only route hints. Only board geometry belongs here; in particular,
// searching must not reveal other players via their transient occupancy.
import { ground, reserved, zone } from '../sky/board.js';
import { mapFor } from '../sky/maps.js';

const surface = new WeakMap();
const blocked = -1, deck = 0, gap = 1;

// One impassable cell around the perimeter keeps neighbour lookups in bounds.
// Use the same placement reservations as the authority, only on empty cells.
function baseGrid(m) {
  const map = mapFor(m);
  if (surface.has(map)) return surface.get(map);
  const { x: width, z: depth } = map.bounds;
  const stride = width * 2 + 3;
  const index = (x, z) => (z + depth + 1) * stride + x + width + 1;
  const point = i => ({ x: i % stride - width - 1, z: Math.floor(i / stride) - depth - 1 });
  const cells = new Int8Array(stride * (depth * 2 + 3)).fill(blocked);
  for (let z = -depth; z <= depth; z++) {
    for (let x = -width; x <= width; x++) {
      if (ground(x, z, m)) cells[index(x, z)] = deck;
      else if (!reserved({ x, y: 0, z }, m)) cells[index(x, z)] = gap;
    }
  }
  const grid = { cells, index, point, dirs: [stride, -stride, 1, -1] };
  surface.set(map, grid);
  return grid;
}

function terrain(m, grid, bounds) {
  const cells = grid.cells.slice();
  const walls = new Set();
  for (const key in m.blocks) {
    const [x, y, z] = key.split(',').map(Number);
    const i = grid.index(x, z);
    if (y === 0) cells[i] = deck;
    if (y === 1 || y === 2) walls.add(i);
  }
  for (const [team, base] of Object.entries(mapFor(m).bases)) {
    if (m.teams[team].bed) for (const {x,z} of base.beds) walls.add(grid.index(x,z));
  }
  for (const i of walls) cells[i] = blocked;
  const map = mapFor(m);
  if (bounds.x < map.bounds.x || bounds.z < map.bounds.z) {
    for (let i = 0; i < cells.length; i++) {
      const { x, z } = grid.point(i);
      if (Math.abs(x) > bounds.x || Math.abs(z) > bounds.z) cells[i] = blocked;
    }
  }
  return { cells, walls: Array.from(walls, grid.point) };
}

// First minimise spent material in 0/1 distance layers. Every edge into a
// cell has that cell's cost, so its first visit is already optimal.
function minimumCost(cells, dirs, start, end) {
  const cost = new Int16Array(cells.length).fill(-1);
  cost[start] = 0;
  let free = [start];
  while (free.length) {
    const paid = [];
    for (const pos of free) {
      for (const d of dirs) {
        const next = pos + d;
        if (cells[next] === blocked || cost[next] !== -1) continue;
        cost[next] = cost[pos] + cells[next];
        (cells[next] === deck ? free : paid).push(next);
      }
    }
    // Finish the whole cost layer so equally cheap alternatives survive.
    if (cost[end] === cost[free[0]]) break;
    free = paid;
  }
  return cost;
}

// Among minimum-material walks, BFS gives the shortest. Remember the best
// turn count for each incoming direction to prefer long, straight builds.
function path(grid, cells, start, end) {
  const { dirs, point } = grid;
  const cost = minimumCost(cells, dirs, start, end);
  if (cost[end] < 0) return null;
  const steps = new Int16Array(cells.length).fill(-1);
  const turns = new Int16Array(cells.length * 4).fill(32767);
  steps[start] = 0;
  turns.fill(0, start * 4, start * 4 + 4);
  const queue = [start];
  for (const pos of queue) {
    if (pos === end) break;
    const i = 4 * pos;
    const change = 1 + Math.min(turns[i], turns[i+1], turns[i+2], turns[i+3]);
    for (let d = 0; d < 4; d++) {
      const next = pos + dirs[d];
      if (cells[next] === blocked || cost[next] > cost[end] || cost[pos] + cells[next] !== cost[next]) continue;
      if (steps[next] < 0) {
        steps[next] = steps[pos] + 1;
        queue.push(next);
      }
      if (steps[next] === steps[pos] + 1) turns[next * 4 + d] = Math.min(change, turns[i + d]);
    }
  }
  const route = [];
  let last = -1;
  for (let pos = end; pos !== start;) {
    let dir = 0, score = Infinity;
    for (let d = 0; d < 4; d++) {
      const value = turns[pos * 4 + d] + (d === last ? 0 : 1);
      if (value < score) { dir = d; score = value; }
    }
    route.push({ ...point(pos), fill: cells[pos] === gap, dir });
    last = dir;
    pos -= dirs[dir];
  }
  return { needed: cost[end], path: route.reverse() };
}

function plan(m, target, bounds) {
  const grid = baseGrid(m), { cells, walls } = terrain(m, grid, bounds);
  const me = m.me;
  const here = {x:Math.round(me.x), z:Math.round(me.z)};
  // When edge safety is holding the player on the last fraction of a tile,
  // start on the actual block supporting their feet.
  const feet = [here];
  for (const dx of [-.27, .27]) for (const dz of [-.27, .27]) {
    feet.push({x:Math.round(me.x + dx), z:Math.round(me.z + dz)});
  }
  const from = feet.find(q => cells[grid.index(q.x, q.z)] === deck);
  const inside = q => Math.abs(q.x) <= bounds.x && Math.abs(q.z) <= bounds.z;
  const fail = (reason, short) => ({ walls, reason, short });
  if (!inside(me)) return fail('你在安全区外，请先回到圈内', '先回圈内');
  if (!inside(target)) return fail('目标已在圈外，请改选圈内目标', '目标圈外');
  if (!from || Math.abs(me.y - .5) > .05) return fail('请站回岛面或同高的桥面', '回到平面');
  const result = path(grid, cells, grid.index(from.x, from.z), grid.index(target.x, target.z));
  if (!result) return fail('没有可走的平路，请清除障碍或改选目标', '无可用平路');
  const { path: steps } = result;
  const turn = steps.findIndex(p => p.dir !== steps[0].dir);
  const next = turn < 0 ? target : steps[turn - 1];
  const relay = steps.find(p => ['dawn', 'dusk'].includes(ground(p.x, p.z, m)));
  const gaps = [];
  for (const [i, p] of steps.entries()) {
    if (!p.fill) continue;
    if (!steps[i-1]?.fill) gaps.push(0);
    gaps[gaps.length-1]++;
  }
  return { ...result, from, next, target, gaps, walls, relay:relay && (relay.z < 0 ? '北' : '南') };
}

const routes = new WeakMap();

// Cache by the support cells, not the player's sub-block motion or stock.
// A snapshot mutates the match object in place. A changed tile material
// doesn't alter reachability, but adding or removing any block can.
export function bridgeRoute(m, target) {
  if (!Number.isInteger(target?.x) || !Number.isInteger(target?.z)) {
    return { walls: [], reason: '请重新选择地面目标', short: '无可用目标' };
  }
  const p = m.me, bounds = zone(m.time, m);
  const outside = Math.abs(p.x) > bounds.x || Math.abs(p.z) > bounds.z;
  const key = [m.mapId, Math.round(p.x), Math.round(p.z), outside,
    Math.round(p.x-.27), Math.round(p.x+.27), Math.round(p.z-.27), Math.round(p.z+.27),
    Math.abs(p.y - .5) <= .05, Math.floor(bounds.x), Math.floor(bounds.z),
    m.teams.red.bed, m.teams.blue.bed, Object.keys(m.blocks||{}).join(';')].join('|');
  let cache = routes.get(m);
  if (cache?.key !== key) {
    cache = { key, goals: new Map() };
    routes.set(m, cache);
  }
  const goal = target.x + ',' + target.z;
  if (!cache.goals.has(goal)) cache.goals.set(goal, plan(m, target, bounds));
  return cache.goals.get(goal);
}
