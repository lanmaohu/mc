import { clearPath } from './rules.js';
import { validCell, reserved } from '../questRecords.js';
import { isSolidBlockId } from '../voxelTerrain.js';

export const hatchMs=30_000;
export const growMs=90_000;
export function stage(record,now=Date.now()) {
  if (!record?.finds?.egg) return '';
  if (!record.nest) return 'carry';
  const age=now-record.nest.since;
  if(age<hatchMs) return 'nest';
  return age<growMs?'young':'adult';
}
export function safeNest(world,p) {
  const {x,y,z}=p;
  return validCell(p) && !reserved(world.context,x,y,z) &&
    !(world.site && Math.max(Math.abs(world.site.x-x),Math.abs(world.site.z-z))<=25) &&
    isSolidBlockId(world.read(x,y-1,z)) && !world.read(x,y,z) && !world.read(x,y+1,z);
}
export function dragonAction(world,key,msg,now=Date.now()) {
  const actor=world.actors.get(key), record=world.record(key);
  if(!actor?.alive || !record.finds?.egg) return 'not_ready';
  const state=stage(record,now);
  if(msg.op==='set' && state==='carry'){
    const {x,y,z}=msg.point??{};
    const point={x,y,z};
    if(!validCell(point) || Math.hypot(actor.x-x,actor.y-y,actor.z-z)>4 ||
      !safeNest(world,point) || !clearPath(actor,point,world.read))
      return '前方需要无遮挡的两格空位和坚实地面，请换个方向';
    // An overdue egg can still be visible while its owner's save is being retried.
    if(world.data.records.some(([owner,r])=>r.nest?.x===x && r.nest.z===z && r.nest.y===y &&
      !r.finds?.dragon && (stage(r,now)==='nest' || world.actors.get(owner)?.alive)))
      return '这里已经有一颗龙蛋，请换个位置';
    return world.edit(key,{nest:{x,y,z,since:now}});
  }
  if(msg.op==='take' && record.nest && !record.finds.dragon) {
    const error=world.edit(key,{nest:null});
    if(!error) world.nestRetries.delete(key);
    return error;
  }
  if(msg.op==='retry' && world.nestRetries.has(key)) {
    world.nestRetries.delete(key);
    advanceDragons(world,now);
    return world.nestRetries.has(key)?'save_failed':'';
  }
  if((msg.op==='ride'||msg.op==='walk') && state==='adult' && record.finds.dragon) {
    if(msg.op==='ride') world.riders.add(key);
    else world.riders.delete(key);
    world.revision++;
    return '';
  }
  return 'not_ready';
}

// Epoch timestamps preserve incubation and growth across disconnections.
// Mount state is transient and never restored on respawn.
export function advanceDragons(world,now=Date.now()) {
  for(const rider of world.riders) if(!world.actors.get(rider)?.alive) {
    world.riders.delete(rider);
    world.revision++;
  }
  if(world.pending) return;
  for(const [key,actor] of world.actors){
    const r=world.record(key);
    if(!r.nest || !actor.alive || !r.finds?.egg) continue;
    if(!r.finds.dragon) {
      const retry=world.nestRetries.get(key);
      if(retry && retry>now) continue;
      const patch=!safeNest(world,r.nest)?{nest:null}:
        stage(r,now)!=='nest'?{finds:{...r.finds,dragon:'幼龙伙伴'}}:null;
      if(patch){
        if(world.edit(key,patch)){
          world.nestRetries.set(key,now+5000);
          if(!retry) world.revision++;
          continue;
        }
        world.nestRetries.delete(key);
      }
    }
    const value=stage(r,now);
    if(world.growth.get(key)!==value) { world.growth.set(key,value);world.revision++; }
  }
}
export function dragonState(world,key,now=Date.now()){
  const creatures=[];
  for(const [owner,actor] of world.actors??[]) {
    const r=world.record(owner);
    if(!r.nest || !actor.alive) continue;
    if(!r.finds?.dragon) {
      const {x,y,z}=r.nest;
      creatures.push({x,y,z});
    } else if(actor.id && !actor.hidden && owner!==key)
      creatures.push({id:actor.id,large:stage(r,now)==='adult',ride:world.riders.has(owner)});
  }
  const record=world.record(key);
  const state=stage(record,now);
  return {creatures:creatures.length?creatures:undefined,
    companion:state?{state:record.nest&&!record.finds.dragon?'nest':state,
      ride:world.riders.has(key),saveFailed:world.nestRetries.has(key),since:record.nest?.since}:undefined};
}
