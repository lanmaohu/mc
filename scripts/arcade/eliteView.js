import { blastPending, elitePlan, traits } from './elites.js';
import { escapeRoute } from './journeySafety.js';

export function elitePreview(m,floor) {
  if (!m.endless?.strategy) return '';
  const plan=elitePlan(m.journey.seed,floor);
  if (!plan) return '';
  const s=m.journey, here=floor===m.endless.floor;
  const guard=here&&s.mobs.find(e=>e.elite);
  const name=guard?.kind==='archer'?'弓手':guard||floor%5===1?'石卫':'敌人';
  const chips=Object.entries(traits).map(([key,t])=>key===plan.kind?
    '<strong>【'+t.name+'】</strong>':t.name.slice(2)).join('　');
  return '<div class="ca-line">'+(here?'本层':'下一层')+' · 精英'+name+
    '<div>'+chips+'</div><small>'+traits[plan.kind].tip+'</small></div>';
}

export function eliteHint(m) {
  const s=m.journey;
  if (!s.elite?.first || s.phase!=='fight' || m.time-s.startedAt>=5000 ||
      !s.mobs.some(e=>e.id===s.elite.id&&e.hp>0)) return '';
  const t=traits[s.elite.kind];
  return t.name+' · '+t.hint;
}

// A crouched player at the very centre cannot cover three blocks in 1.5 s.
// Test the extra input and explicitly ask them to release crouch. The floor
// arrow and HUD must agree, including after a camera turn or a reconnect.
export function blastRoute(m,yaw) {
  const s=m.journey, p=m.me;
  const route=escapeRoute(s,p,m.time,yaw);
  if (route.state!=='blocked'||!p.crouch) return route;
  return {...escapeRoute(s,{...p,crouch:false},m.time,yaw),release:true};
}

export function blastHint(m,yaw) {
  if (!blastPending(m)) return '';
  const route=blastRoute(m,yaw);
  const text=route.state==='move'?(route.release?'松开蹲键 ':'')+route.label+'出圈':
    route.state==='hold'?'圈外安全':'立即出圈';
  const left=Math.max(0,m.journey.warnings[0].at-m.time);
  return '◆ 自爆 · '+text+' · '+(left/1000).toFixed(1)+'秒';
}

const dark=0x1b243d, gold=0xffd764, blue=0x57edff, ember=0xff544c;

// Distinct silhouettes keep the icon and name legible without relying on
// colour. All additions share the scene's existing instanced box batch.
export function drawElite(view,e,part) {
  const liveShield=e.elite==='shield'&&e.eliteShield>0;
  part(0,1.63,0,dark,1.05,.12,.94);
  if (e.elite==='drain') {
    for (const d of [-1,1]) {
      part(.36*d,1.77,0,0xf33862,.23,.31,.23);
      part(.21*d,.81,.48,0xffecda,.105,.31,.12);
    }
    part(0,1.58,.48,0xff699f,.23,.21,.12);
  } else if (e.elite==='split') {
    for (const d of [-1,1]) {
      part(.26*d,1.76,0,0xcd99ff,.36,.26,.4);
      part(.26*d,1.8,.2,0xffecff,.17,.12,.09);
    }
  } else if (e.elite==='blast') {
    part(0,1.75,0,gold,.2,.26,.21);
    part(0,1.92,0,ember,.29,.2,.29);
    part(0,.54,.4,dark,.57,.56,.13);
    part(0,.54,.5,ember,.34,.33,.07);
  } else if (liveShield) {
    part(0,.57,.46,dark,.76,.71,.17);
    part(0,.57,.55,blue,.62,.55,.11);
    part(0,.26,.55,blue,.36,.17,.11);
    const width=1.65*e.eliteShield/20;
    part(0,1.91,0,dark,1.76,.22,.12);
    part((width-1.65)/2,1.91,.08,blue,width,.13,.05);
  }
  const shield=e.elite==='shield'?(liveShield?' 盾'+Math.ceil(e.eliteShield):' 盾破'):'';
  const tag=(e.guarded?'封印 · ':'')+e.name+' '+Math.ceil(e.hp)+shield;
  view.label(e.x,e.y+2.35,e.z,tag,.44);
}

export function drawBlast(view,w,now) {
  view.circle(w,ember,.69);
  // Four arrows point outward. The radius stays locked until the impact.
  for (let i=0;i<4;i++) {
    const a=i*Math.PI/2, dx=Math.sin(a), dz=Math.cos(a);
    for (const d of [-1,1]) {
      view.box(w.x+dx*2.37+dz*.18*d,.64,w.z+dz*2.37-dx*.18*d,gold,.16,.06,.65,a-d*.73);
    }
  }
  const width=Math.max(0,Math.min(1,(w.at-now)/w.windup));
  view.box(w.x,.62,w.z,dark,1.1,.06,.27);
  if (width>0) view.box(w.x+(width-1)/2,.66,w.z,ember,width,.06,.16);
}
