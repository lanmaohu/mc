import { inPark, protectedSnowCell } from './snow/layout.js';
import { FEIYU_LANDMARK_SITES } from './feiyuLandmarkLayout.js';
import { arenaCanEdit, arenaProtects } from './arenaRules.js';
import { bedIsIntact } from './bedState.js';
import { placementError, unlocks } from './keepsakeRules.js';
import { deathPoint } from './returnTarget.js';

const items = ['cup','flag'];
export const validCell = p => p && [p.x,p.y,p.z].every(Number.isSafeInteger) &&
  Math.abs(p.x)<2**30 && Math.abs(p.z)<2**30 && p.y>=1 && p.y<=30;
const same = (a,b) => a.x===b.x && a.y===b.y && a.z===b.z;

export function boundBed(state,key,read) {
  const id = state?.claims?.find(c=>c.owner===key)?.bed;
  const b = id && state.beds.find(b=>b.id===id && b.owner===key);
  return b && bedIsIntact(b,read) ? {id,x:b.x,y:b.y,z:b.z} : null;
}

export function withDeath(record,p) {
  return {...record, death:deathPoint(record.death,p,(Number(record.death?.id)||0)+1)};
}

export function withRecords(data,patches) {
  const entries = new Map(data.records);
  for (const [key,patch] of patches) entries.set(key,{...entries.get(key),...patch});
  return {...data,records:[...entries]};
}

export function exhibits(data) {
  const list = [];
  for (const [,record] of data.records) {
    for (const item of items) {
      const p = record.display?.[item];
      if (validCell(p)) list.push({item,x:p.x,y:p.y,z:p.z});
    }
  }
  return list;
}

export function reserved(context,x,y,z) {
  const {arena,castle} = context;
  return inPark(x,z) || protectedSnowCell(x,y,z) || protectedSnowCell(x,y-1,z) ||
    (castle && Math.abs(x-castle.x)<=16 && Math.abs(z-castle.z)<=16) ||
    arenaCanEdit(arena,x,y,z) || arenaProtects(arena,x,y,z) ||
    (Math.abs(x-32)<=2 && Math.abs(z-32)<=2) ||
    FEIYU_LANDMARK_SITES.some(v=>Math.abs(v.x-x)<=10 && Math.abs(v.z-z)<=10);
}

function space(world,p) {
  const {site,read} = world;
  const {x,y,z} = p;
  const gate = site && Math.abs(x-site.x)<=24 && z>=site.z-24 && z<=site.z+25;
  const route = world.escort.run;
  const road = route && [route.last,...route.path].some(v=>v.x===x && v.z===z);
  const protectedArea = gate || road || reserved(world.context,x,y,z);
  const occupied = read(x,y,z)!==0 || read(x,y+1,z)!==0;
  const supported = [1,2,3,4,5,6,8,10,11,14,35].includes(read(x,y-1,z));
  return {protectedArea,occupied,supported};
}

function canReach(from,p,read) {
  if (!from?.alive || Math.hypot(from.x-p.x,from.y-p.y,from.z-p.z)>5) return false;
  for (let i=1;i<20;i++) {
    const cell = ['x','y','z'].map(axis=>Math.round(from[axis]+(p[axis]-from[axis])*i/20));
    if (read(...cell)) return false;
  }
  return true;
}

export function decorate(world,key,msg) {
  const record = world.record(key);
  const enabled = unlocks(record);
  if (msg.action==='wear' || msg.action==='removeTitle') {
    if (!enabled.title) return '两项挑战都完成后才能佩戴。';
    return world.edit(key,{title:msg.action==='wear'});
  }
  const {item,point} = msg;
  if (!items.includes(item) || !enabled[item]) return '尚未解锁这件收藏。';
  const display = {...record.display};
  if (msg.action==='recall') {
    if (!display[item]) return '这件收藏已收回。';
    delete display[item];
  } else {
    if (!validCell(point)) return '请重新选择落点。';
    const {x,y,z} = point;
    const p = {x,y,z};
    const check = space(world,p);
    const occupied = check.occupied || exhibits(world.data).some(v=>same(p,v)) ||
      [...world.actors.values()].some(v=>Math.abs(x-v.x)<0.8 && Math.abs(z-v.z)<0.8 && Math.abs(y-v.y)<2);
    const error = placementError({...check,unlocked:true,placed:!!display[item],occupied,
      reachable:canReach(world.actors.get(key),p,world.read)});
    if (error) return error;
    display[item] = p;
  }
  return world.edit(key,{display});
}

export function retractUnsafe(world) {
  if (world.pending) return;
  const patches = [];
  for (const [key,record] of world.data.records) {
    if (!record.display) continue;
    const display = {...record.display};
    let changed = false;
    for (const item of items) {
      const p = display[item];
      if (!p) continue;
      const check = validCell(p) && space(world,p);
      if (!check || check.occupied || !check.supported || check.protectedArea) {
        delete display[item];
        changed = true;
      }
    }
    if (changed) patches.push([key,{display}]);
  }
  if (patches.length) {
    world.pending = withRecords(world.data,patches);
    world.retry();
    world.revision++;
  }
}
