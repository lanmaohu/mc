import { readLayouts, saveLayout } from './personalLayouts.js';
import { changePlace, readPlaces } from './privatePlaces.js';
import { compareRide, readBests } from './snow/personalBests.js';
import { START, FINISH, PARK, inPark } from './snow/layout.js';

export function readPersonal(raw) {
  return {
    version:Number.isSafeInteger(raw?.version) && raw.version >= 0 ? raw.version : 0,
    layouts:readLayouts(raw?.layouts), places:readPlaces(raw?.places), bests:readBests(raw?.bests)
  };
}

const stale = {error:'stale'};
const failed = {error:'save_failed'};
const starts = {bunny:-59,slalom:-45,jump:-30,solo:45};

function onCourse(owner,actor,group,start) {
  if (!Object.hasOwn(starts,group) || !inPark(actor.x,actor.z)) return false;
  if (owner.sledSeat || (owner.joined && owner.snowRide!==(group==='solo'?'sled':'ski'))) return false;
  if (start) return Math.abs(actor.x-PARK.x-starts[group])<1 && Math.abs(actor.z-PARK.z-START)<1;
  return actor.z>=PARK.z+FINISH-1;
}

// Keep these alongside the player's other private world records. A whole-profile
// save (especially from an older client) must never replace this namespace.
function write(game,key,personal,patch) {
  if (game.pending) return failed;
  const error = game.edit(key,{personal:{...personal,...patch,version:personal.version+1}});
  return {error};
}

function finish(game,key,ride) {
  if (ride.receipt) return ride.receipt;
  const data = readPersonal(game.record(key).personal);
  const score = compareRide(data.bests,ride.group,ride.result);
  if (!score) return stale;
  const {bests,first,delta} = score;
  if (write(game,key,data,{bests}).error) return failed;
  return ride.receipt = {error:'',value:{first,delta,best:bests[ride.group]}};
}

// Called only by the room's physics tick. Clients can retry this receipt,
// never submit a score for either seat.
export function finishTandem(game,key,owner,id,run) {
  const ride = owner.personalRide = {id,key,group:'duo',result:{
    finished:true, time:run.time, speed:run.bestSpeed*3.6, pads:run.count
  }};
  return finish(game,key,ride);
}

export function personalAction(game,key,owner,msg,apply) {
  const actor = game.actors.get(key);
  if (!actor?.alive) return {error:'not_ready'};
  const {op,group,id} = msg;
  if (op==='start') {
    if (!onCourse(owner,actor,group,true) || typeof id!=='string' || !/^[\w.-]{1,80}$/.test(id)) return stale;
    if (owner.personalRide?.id===id) return stale;
    owner.personalRide = {key,id,group,started:game.now()};
    return {error:''};
  }
  if (op==='finish') {
    const ride = owner.personalRide;
    if (!ride && msg.verify && group!=='duo') return {error:'unregistered'};
    if (!ride || ride.key!==key || ride.id!==id || ride.group!==group) return stale;
    if (group!=='duo' && owner.joined && owner.snowRide!==(group==='solo'?'sled':'ski')) return stale;
    if (!ride.result) {
      const r = msg.result;
      if (!onCourse(owner,actor,group,false) || !r?.finished ||
          r.time<5 || r.speed>83 || r.time*1000>game.now()-ride.started+1500 ||
          !compareRide({},group,r)) return stale;
      // A retry may only save the original finish.
      ride.result = {finished:true,time:r.time,speed:r.speed,gates:r.gates,jumps:r.jumps,pads:r.pads};
    }
    return finish(game,key,ride);
  }
  const data = readPersonal(game.record(key).personal);
  if (msg.version!==data.version) return stale;
  if (op==='apply') {
    if (!Object.hasOwn(data.layouts,msg.slot)) return {error:'layout_invalid'};
    return {error:apply([...data.layouts[msg.slot]])};
  }
  if (op==='save') {
    const next = saveLayout(data.layouts,msg.slot,msg.slots,msg.overwrite===true);
    return next.error ? next : write(game,key,data,next);
  }
  const next = changePlace(data.places,{action:op,id:op==='add'?'p'+(data.version+1):id,
    name:msg.name,position:actor});
  return next.error ? next : write(game,key,data,next);
}
