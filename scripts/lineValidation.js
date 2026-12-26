import { MIN_BUILD_Y } from './worldBounds.js';
import { arenaPlayerOverlaps } from './arenaRules.js';
import { isSolidBlockId } from './voxelTerrain.js';

export function visibleCell(origin,cell,read) {
  if (!origin || !cell) return false;
  const n=Math.ceil(Math.hypot(origin.x-cell.x,origin.y-cell.y,origin.z-cell.z)*8);
  if (!Number.isFinite(n)||n>64) return false;
  for (let i=1;i<n;i++) {
    const t=i/n;
    const [x,y,z]=['x','y','z'].map(k=>Math.round(origin[k]+(cell[k]-origin[k])*t));
    if (x===cell.x && y===cell.y && z===cell.z) break;
    const id=read(x,y,z);
    if (id==null || isSolidBlockId(id)) return false;
  }
  return true;
}

export function lineReason(cell,origin,read,editable,players) {
  const {x,y,z}=cell;
  if (![x,y,z].every(Number.isSafeInteger)||y<MIN_BUILD_Y||y>=32||!editable(cell)) return '此处受保护';
  if (Math.hypot(origin.x-x,origin.y-y,origin.z-z)>4.5) return '超过 4.5 格';
  if (read(x,y,z)!==0) return '位置被占用';
  if (players.some(p=>arenaPlayerOverlaps(p,cell))) return '玩家挡住了';
  return visibleCell(origin,cell,read)?'':'视线被挡';
}
