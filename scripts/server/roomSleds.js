import { resetTeam, teamwork, crossBand, pressBand, vote } from './sledCoop.js';
import { PARK, inPark } from '../snow/layout.js';
import { advanceRide, sledSeat, startRide } from '../snow/rides.js';

// A seat belongs to a live connection in this room, never to a saved profile.
export function createRoomSleds({ sendJson, publishPlayer, height, tandem, now = () => performance.now(), paused = () => false }) {
  const rides = new Map();
  const seats = new Map();
  let sequence = 0, timer;
  const members = s => s.rear ? [s.front, s.rear] : [s.front];
  const send = (p, message) => sendJson(p.socket, message);
  const eligible = p => p.joined && p.isActive && !p.isDead && inPark(p.x, p.z);

  function place(s, p) {
    const seat = p === s.front ? 'front' : 'rear';
    const point = sledSeat(s.run, seat);
    Object.assign(p, {
      x: PARK.x + point.x, y: point.y + height, z: PARK.z + point.z,
      yaw: s.run.yaw, pitch: -s.run.pitch, snowRide: 'sled', sledSeat: seat,
      sledOffer: s.rear ? null : s.id, isCrouching: false
    });
  }

  function snapshot(s, changed = false) {
    const r = s.run;
    const frame = {
      type: 'sled_state', id: s.id, front: s.front.id, rear: s.rear?.id,
      ready: s.ready, replay: s.replay?.id, round:s.round ?? 1,
      team:s.team ? teamwork(s,now()) : undefined,
      run: { x: r.x, y: r.y, z: r.z, yaw: r.yaw, pitch: r.pitch, lean: r.lean,
        time: r.time, speed: r.speed, bestSpeed: r.bestSpeed, progress: r.progress,
        drift: r.drift, count: r.count, flash: r.flash, event: r.event, finished: r.finished }
    };
    for (const p of members(s)) {
      place(s, p);
      const result = s.results?.get(p);
      send(p, result ? {...frame,result} : frame);
      if (changed) publishPlayer(p);
    }
  }

  function remove(p) {
    const s = seats.get(p);
    if (!s) return;
    rides.delete(s.id);
    for (const rider of members(s)) {
      seats.delete(rider);
      rider.sledSeat = rider.sledOffer = rider.snowRide = null;
      send(rider, { type: 'sled_end', id: s.id, partnerLeft: p !== rider });
      if (rider.joined) publishPlayer(rider);
    }
    if (!rides.size) {
      clearInterval(timer);
      timer = null;
    }
  }

  function board(s, p, time) {
    seats.set(p, s);
    s.seen.set(p, time);
    s.loaded.delete(p);
    place(s, p);
  }

  function action(p, msg) {
    const time = now();
    const s = seats.get(p);
    if (s) {
      if (s.id !== msg.id) return;
      if (s.team && msg.round!==s.round) return;
      if (msg.action === 'leave') return remove(p);
      if (msg.action === 'boost') return pressBand(s,p,msg,time);
      if (msg.action === 'again' && s.run.finished) {
        const decision = vote(s,p,msg,time);
        if (!decision) return;
        if (decision==='same' || decision==='swap') {
          if (decision==='swap') [s.front,s.rear] = [s.rear,s.front];
          resetTeam(s);
          s.run = startRide('sled');
          s.ready = 2;
          s.loaded.clear();
          s.input = {};
          s.last = s.loadingSince = time;
        }
        snapshot(s, true);
      }
      return;
    }
    if (!p.joined || !['open', 'join'].includes(msg.action)) return;
    const deny = () => send(p, { type: 'sled_unavailable' });
    if (!eligible(p) || p.snowRide || p.isCrouching) return deny();
    if (msg.action === 'open') {
      const ride = { id: String(++sequence), front: p, rear: null, run: startRide('sled'),
        last: time, ready: 2, input: {}, seen: new Map(), loaded: new Set() };
      rides.set(ride.id, ride);
      board(ride, p, time);
      snapshot(ride, true);
      if (!timer) {
        timer = setInterval(tick, 50);
        timer.unref();
      }
    } else {
      const ride = rides.get(msg.id);
      if (!ride || ride.rear || !eligible(ride.front)) return deny();
      ride.rear = p;
      resetTeam(ride);
      ride.last = ride.loadingSince = time;
      board(ride, p, time);
      snapshot(ride, true);
    }
  }

  function update(p, msg) {
    const s = seats.get(p);
    if (!s) return;
    if (!eligible(p) || msg.weatherActive === false) return remove(p);
    place(s, p);
    const data = msg.sled;
    if (data?.id !== s.id || (s.team && data.round!==s.round)) return;
    s.seen.set(p, now());
    if (data.loaded === true && Math.hypot(msg.x - p.x, msg.z - p.z) < 3) s.loaded.add(p);
    if (p !== s.front || s.ready > 0 || s.run.finished) return;
    s.input = { turn: Number.isFinite(data.turn) ? data.turn : 0,
      push: Number.isFinite(data.push) ? data.push : 0, jump: data.jump === true };
  }

  function tick() {
    if (paused()) return;
    const time = now();
    for (const s of rides.values()) {
      const gone = members(s).find(p => !eligible(p) || time - s.seen.get(p) > 5000);
      if (gone) { remove(gone); continue; }
      if (s.rear && s.loaded.size < 2 && time - s.loadingSince > 15000) {
        remove(s.front);
        continue;
      }
      const dt = Math.min(0.25, (time - s.last) / 1000);
      s.last = time;
      if (s.run.finished) {
        if (s.poll) {
          if (time>=s.poll.until) vote(s,s.front,{round:s.round,ballot:s.ballot,choice:'cancel'},time);
          snapshot(s);
        }
        continue;
      }
      if (!s.rear || s.loaded.size < 2) continue;
      if (s.ready > 0) s.ready = Math.max(0, s.ready - dt);
      else {
        advanceRide(s.run,time-s.seen.get(s.front)<400?s.input:{},dt,
          s.team ? (i,hit,remaining)=>crossBand(s,i,hit,time-remaining*1000) : undefined);
        if (tandem && s.run.progress===1 && !s.results.size) {
          for (const rider of members(s)) {
            const id = 'duo-'+s.id+'-'+s.round;
            s.results.set(rider,{...tandem(rider,id,s.run),id});
          }
        }
      }
      snapshot(s);
    }
  }
  return { action, update, remove, tick, close: () => clearInterval(timer) };
}
