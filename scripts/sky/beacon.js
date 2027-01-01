import { mapFor } from './maps.js';
import { rulesFor } from './workshopRules.js';
import { count } from '../arcade/feedback.js';

// Offset the side objective from the 90 s emerald rush. Each full window
// closes before the next rush warning, and before natural bed destruction.
const first=45000, interval=90000, lead=15000, duration=30000;
export const FLAG_HOLD=5000, FLAG_RADIUS=2.5, FLAG_PRIZE=2;

export function flagSite(m) {
  return m.beacon && mapFor(m).mines.find(site=>site.id===m.beacon.site);
}

export function onFlag(p,site) {
  return p.grounded && Math.abs(p.y-site.y)<.05 && Math.hypot(p.x-site.x,p.z-site.z)<=FLAG_RADIUS;
}

// Called after movement, combat and life settlement on the authority.
// Keep a completed window until it rolls over, even after the banner fades.
export function tickBeacon(m) {
  if(m.variant!=='magic'||m.result||m.paused)return;
  const n=Math.floor((m.time+lead-first)/interval), opens=first+n*interval;
  if(n<0 || opens+duration>rulesFor(m).bedMinute*60000 || (!m.teams.red.bed&&!m.teams.blue.bed)){
    delete m.beacon;
    return;
  }
  if(m.time>=opens+duration)return;
  if(m.beacon?.opens!==opens){
    const site=((m.seed??0)+n)%2?'south':'north';
    m.beacon={site,opens,closes:opens+duration};
  }
  const b=m.beacon;
  if(b.wonAt || m.time<opens)return;
  const site=flagSite(m);
  const here=m.players.filter(p=>p.online&&!p.left&&!p.out&&!p.eliminated&&!p.respawnAt&&
    p.hp>0&&!(p.veilUntil>m.time)&&onFlag(p,site));
  const side=here[0]?.team;
  b.contested=here.some(p=>p.team!==side);
  if(!side||b.contested){
    delete b.team;
    delete b.since;
    return;
  }
  // Relays are allowed. Additional occupants never accelerate a capture.
  if(b.team!==side){
    b.team=side;
    b.since=m.time;
  }
  if(m.time-b.since<FLAG_HOLD)return;
  b.wonAt=m.time;
  const distance=p=>Math.hypot(p.x-site.x,p.z-site.z);
  const winner=here.sort((a,b)=>distance(a)-distance(b))[0];
  winner.bag.diamond+=FLAG_PRIZE;
  winner.lastFlagAt=m.time;
  count(winner,'flags');
}

// Only public island and team progress leave the server. No occupants,
// inventory, invisible players, or seat IDs are needed to draw the signal.
export function publicBeacon(m) {
  const b=m.beacon;
  if(!b || m.result || m.time>=(b.wonAt?b.wonAt+4000:b.closes))return;
  return b;
}
