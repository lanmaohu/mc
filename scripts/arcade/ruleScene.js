import { solid } from '../sky/board.js';
import { eye, look, ray, lineOfSight } from './motion.js';
import { ruleMatch } from './ruleBattle.js';

const scaleFor=(p,t)=>p.hp>0 && !p.out && !p.eliminated && p.giantUntil>t ? 1.5 : 1;
const metal=[null,'iron','diamond'];
export function battleArmor(p) {
  const piece=metal[p.armor];
  return piece ? {head:piece,chest:piece,legs:piece,feet:piece} : null;
}

// RemotePlayer anchors its body at the feet. Its label and locator are separate
// children, so do not scale the root, the name texture or its hit geometry.
export function syncRuleActor(actor,p,t) {
  const scale=scaleFor(p,t);
  actor.bodyGroup.rotation.y=Math.PI; // Voxel skins face +Z; the simulation faces -Z.
  actor.bodyGroup.scale.setScalar(scale);
  for (const child of actor.children) {
    if (child.isSprite) child.position.y=actor.height*scale+.62;
  }
  return actor.height*scale;
}

const terrain=m=>(x,y,z)=>solid(m,{x,y,z});

export function visibleInWorkshop(m,p,third) {
  if (p.hp<=0 || p.veilUntil>m.time && p.team!==m.me.team) return false;
  // A raised camera cannot use a view around a wall to expose an opponent.
  return !third || !!m.follow || p.team===m.me.team || lineOfSight(m.me,p,terrain(m));
}

// Only the render camera moves. Its center ray still meets the original
// targeting ray at melee range. Shorten the boom before it enters a block.
export function ruleCamera(m,yaw,pitch) {
  const p=m.me, origin=eye(p), first={...origin,pitch,boom:0};
  if (p.hp<=0 || p.out || p.eliminated || Math.abs(pitch)>=1.18) return first;
  const forward=look(yaw,pitch), up=look(yaw,pitch+Math.PI/2);
  const scale=scaleFor(p,m.time);
  const lift=scale*.54*Math.cos(pitch), length=Math.hypot(1,lift);
  const dir={
    x:(up.x*lift-forward.x)/length,
    y:(up.y*lift-forward.y)/length,
    z:(up.z*lift-forward.z)/length,
  };
  const reach=(3.6+(scale-1)*1.6)*length;
  const obstruction=ray(origin,dir,reach,terrain(m));
  const d=obstruction ? obstruction.t-.2 : reach;
  const boom=d/length;
  if (boom<1.6*scale) return first;
  return {x:origin.x+d*dir.x,y:origin.y+d*dir.y,z:origin.z+d*dir.z,boom,
    pitch:pitch-Math.atan2(boom*lift,3.5+boom)};
}

// Reuse the existing cube batch. No per-warning geometry, materials, timers or
// target identities survive the warning. The brief flash has no gameplay role.
export function drawRuleWarning(view,m) {
  if (!ruleMatch(m) || m.result) {
    view.lastWarning=null;
    return;
  }
  const w=m.ruleState?.warning;
  if (w?.at>m.time) {
    const {x,y,z,at}=w;
    view.lastWarning={match:m.id,x,y,z,at};
    const left=at-m.time, n=36;
    for (let i=0;i<n;i++) {
      const a=i*Math.PI*2/n;
      const color=i%2 ? 0xfff6b0 : 0xff961d;
      view.box(x+Math.sin(a)*2,y+.068,z+Math.cos(a)*2,color,.34,.092,.17,a);
    }
    // A second ring closes towards the fixed strike center as the timer runs down.
    const radius=1.65*left/2000;
    for (let i=0;i<12;i++) {
      const a=i*Math.PI/6;
      view.box(x+Math.sin(a)*radius,y+.065,z+Math.cos(a)*radius,0xffbd35,.115,.075,.115);
    }
    for (let i=0;i<9;i++) {
      const dx=i<4 ? (i-1)*.08 : (i-7)*.08;
      view.box(x+dx,y+.2+i*.11,z,0xffcd24,.17,.13,.15);
    }
    view.box(x,y+.61,z,0xffed74,.49,.13,.17);
    // Close players get the HUD warning. A sprite at arm's length would
    // obscure the reticle and can be several screen widths on a phone.
    if (Math.hypot(m.me.x-x,m.me.z-z)>4) {
      view.label(x,y+2.4,z,'⚡ 落雷 '+Math.ceil(left/1000)+' 秒',.42);
    }
    return;
  }
  const last=view.lastWarning;
  const age=m.time-last?.at;
  if (!last || m.id!==last.match || age<0 || age>=300) {
    view.lastWarning=null;
    return;
  }
  const width=.21*(1-age/300);
  for (let i=0;i<36;i++) {
    const d=(i%8<4 ? i%8 : 8-i%8)*.095;
    view.box(last.x+d,last.y+.15+i*.3,last.z-d/2,i%3?0xfff7c6:0xffb41f,width+.1,.31,width+.1);
  }
}
