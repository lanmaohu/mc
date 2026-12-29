import { BEDROCK_Y } from '../worldBounds.js';
import { PEACH_CANOPY } from '../wildland.js';
import { visibleTeammate, landingRisk, canConfirmLanding } from '../teleportSafety.js';
import { arenaContains } from '../arenaRules.js';
import { isSolidBlockId, terrainBlocks } from '../voxelTerrain.js';
import { CARPET_BLOCK_ID } from '../carpetRules.js';

const HEIGHT = 1.75;
const offsets = [[2,0],[-2,0],[0,2],[0,-2],[1,1],[1,-1],[-1,1],[-1,-1],[2,1],[-2,1],[1,2],[1,-2]];
const dangers = new Set([19, CARPET_BLOCK_ID, terrainBlocks.leaves.id, terrainBlocks.jungleLeaves.id, ...PEACH_CANOPY]);

// All candidates are centered so the full player cylinder fits in one column.
export function rallySpot({room,read,source,target,blocked=()=>false},fixed=null) {
  const x0=Math.round(target.x), z0=Math.round(target.z);
  const base=Math.round(target.y-HEIGHT-.5);
  const fuses=room.tnt?.fuses ?? [];
  const cell = (x,y,z)=>{
    if (![x,y,z].every(Number.isSafeInteger) || y<BEDROCK_Y || y>29 || Math.hypot(x-target.x,z-target.z)>3.5) return null;
    const floor=read(x,y,z), feet=read(x,y+1,z), head=read(x,y+2,z);
    if (!Number.isInteger(floor) || !isSolidBlockId(floor) || dangers.has(floor) || floor<0 || feet==null || head==null ||
        isSolidBlockId(feet) || isSolidBlockId(head)) return null;
    const spot={x,y:y+.5+HEIGHT,z};
    if (blocked(spot) || [...room.players.values()].some(p=>p!==source && p.joined && !p.isDead &&
        Math.abs(p.y-spot.y)<HEIGHT && Math.hypot(p.x-x,p.z-z)<1)) return null;
    const inside=arenaContains(room.arena?.site,x,spot.y,z);
    const risk=landingRisk({...spot,y:spot.y-HEIGHT/2},inside,fuses);
    return {...spot,risk,round:room.arena?.round ?? 0};
  };
  if (fixed) {
    const floor = fixed.y-HEIGHT-.5;
    if (Math.abs(fixed.targetY-target.y)>2 || Math.hypot(fixed.targetX-target.x,fixed.targetZ-target.z)>1.5) return null;
    return cell(fixed.x,floor,fixed.z);
  }
  let warning=null;
  for (const dy of [0,-1,1,-2,2]) for (const [dx,dz] of offsets) {
    const found=cell(x0+dx,base+dy,z0+dz);
    if (!found) continue;
    if (!found.risk.arena && !found.risk.ids.length) return found;
    warning ??= found;
  }
  if (warning) return warning;
  for (const [dx,dz] of offsets) for (let y=29;y>=BEDROCK_Y;y--) {
    const found=cell(x0+dx,y,z0+dz);
    if (!found) continue;
    if (!found.risk.arena && !found.risk.ids.length) return found;
    warning ??= found;
    break;
  }
  return warning;
}

export function rallyRequest(ctx,source,message,now=Date.now()) {
  const {room,activeOwner}=ctx;
  const target=room.players.get(message.target);
  const key=activeOwner(source), other=target && activeOwner(target);
  const before=source.rally;
  source.rally=null;
  const fail=error=>({error});
  if (!key || !other || source===target || !source.joined || !target.joined ||
      source.isDead || source.snowRide || source.bedRest || !visibleTeammate(target) ||
      room.profiles.get(other)?.potionEffects?.invisibilityPotion>now) return fail('hidden');
  if (arenaContains(room.arena?.site, source.x, source.y, source.z)) return fail('arena');
  if (ctx.excluded?.(source,target)) return fail('busy');
  if (message.confirm && (!before || before.request!==message.request || before.target!==target.id ||
      before.other!==other || before.identity!==source.saveSession)) return fail('expired');
  const spot=rallySpot({...ctx,source,target},message.confirm?before:null);
  if (!spot) return fail('unsafe');
  const proposal={...spot,target:target.id,session:key,at:now};
  if (message.confirm) {
    if (!canConfirmLanding(before,proposal,now)) return fail('expired');
  } else if (spot.risk.arena || spot.risk.ids.length) {
    source.rally={...proposal,other,identity:source.saveSession,request:message.request,
      targetX:target.x,targetY:target.y,targetZ:target.z};
    return {warn:true,arena:spot.risk.arena,tnt:!!spot.risk.ids.length};
  }
  const {x,y,z}=spot;
  return {position:{x,y,z}};
}
