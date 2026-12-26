import { BOOSTS } from '../snow/layout.js';
import { boostSpeed, validPress, voteReplay } from '../snow/sledTeam.js';

export function resetTeam(s) {
  s.round = (s.round ?? 0)+1;
  s.team = !!(s.front.sledTeam && s.rear.sledTeam);
  s.pads = BOOSTS.map(()=>({}));
  s.boosts = s.press = s.ballot = 0;
  s.poll = s.replay = null;
  s.decision = '';
  s.results = new Map();
}

function flash(s,text) {
  s.run.event = text;
  s.run.flash = 0.8;
}

function apply(s,pad) {
  const speed = boostSpeed(s.run.speed,pad.hit,pad.press,pad.used);
  if (speed===null) return;
  pad.used = true;
  s.boosts++;
  s.run.speed = speed;
  s.run.bestSpeed = Math.max(s.run.bestSpeed,speed);
  flash(s,speed>=23?'加速 · 已达极速':'加速 · 助推成功 +12%');
}

// Tick gives the interpolated crossing time. A press slightly after crossing
// modifies the current velocity, never rewinds the sled.
export function crossBand(s,index,hit,time) {
  const pad = s.pads[index];
  pad.passed = true;
  if (hit) {
    pad.hit = time;
    apply(s,pad);
  } else if (pad.press!==undefined) flash(s,'错过加速带');
}

export function pressBand(s,p,msg,time) {
  if (!s.team || s.ready>0 || s.run.progress>=1 ||
      !validPress(s.press,msg.seq,s.round,msg.round,p===s.rear?'rear':'front')) return;
  s.press = msg.seq;
  if (!Number.isInteger(msg.pad) || !s.pads[msg.pad]) return;
  const pad = s.pads[msg.pad];
  if (pad.used || (pad.passed && (pad.hit===undefined || time>pad.hit+250)) ||
      (!pad.passed && msg.pad!==s.pads.findIndex(v=>!v.passed))) return;
  pad.press = time;
  if (pad.passed) apply(s,pad);
}

export function teamwork(s,time) {
  let prompt = null;
  for (const [i,pad] of s.pads.entries()) {
    if (pad.used) continue;
    if (pad.hit!==undefined) {
      if (time<=pad.hit+250) prompt = i;
      else if (!pad.expired) {
        pad.expired = true;
        if (pad.press!==undefined) flash(s,'错过助推');
      }
    } else if (!pad.passed && !s.ready && (BOOSTS[i].z-s.run.z)<=s.run.speed*.8) prompt = i;
  }
  const poll = s.poll && {...s.poll,seconds:Math.max(0,Math.ceil((s.poll.until-time)/1000))};
  return {prompt,boosts:s.boosts,ballot:s.ballot,poll,decision:s.decision};
}

export function vote(s,player,msg,time) {
  if (s.team && (msg.round!==s.round || msg.ballot!==s.ballot)) return;
  const seat = player===s.front?'front':'rear';
  const choice = s.team ? msg.choice : 'same';
  const {decision,poll} = voteReplay(s.poll,seat,choice,s.round,time);
  if (decision==='invalid') return;
  s.poll = poll;
  s.decision = decision;
  s.replay = poll && (poll.front?s.front:s.rear);
  if (decision==='cancel') s.ballot++;
  return decision;
}
