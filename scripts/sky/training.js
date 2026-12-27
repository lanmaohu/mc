import {mapFor} from './maps.js';

export const OPENING_MS = 60000;
const enabled = (m, p) => m.mode === 'bed' && m.practice && m.difficulty === 'easy' && p && !p.bot;

// Only the authority calls this, after a pickup or a fresh successful receipt.
// A player cannot skip the lesson by submitting an invalid order or by
// receiving blocks from the initial loadout. No resources are issued here.
export function trainingEvent(m, p, event) {
  if (!enabled(m, p) || !event || m.paused || m.result || p.training?.done) return;
  if (event.kind === 'iron' && event.id === p.id) {
    const state = p.training ??= {mined:0};
    state.mined = Math.min(4, state.mined + 1);
  } else if (event.type === 'buy' && event.item === 'cloud' && p.training?.mined === 4) {
    p.training.bought = true;
  } else if (event.type === 'bridge' && p.training?.bought) {
    p.training.done = true;
  }
}

const arrows = ['↑','↗','→','↘','↓','↙','←','↖'];
export function trainingHint(m, p=m.me, yaw=p?.yaw) {
  if (!enabled(m,p)) return null;
  const seconds = Math.max(0, Math.ceil((OPENING_MS-m.time)/1000));
  const hint = (step,text,goal) => {
    const distance = goal ? Math.round(Math.hypot(p.x-goal.x,p.z-goal.z)) : 0;
    const angle = goal ? yaw - Math.atan2(p.x-goal.x,p.z-goal.z) : 0;
    const arrow = distance ? arrows[(Math.round(angle*4/Math.PI)%8+8)%8] : '';
    return {step,text,arrow,distance,seconds,done:step==='done'};
  };
  const state = p.training;
  if (state?.done) return hint('done','搭桥成功，注意对岸的动静');
  const map = mapFor(m), home = map.bases[p.team];
  const shortage = Math.max(0,4-p.bag.iron);
  if (!state?.bought || !p.bag.cloud) {
    const mined = state?.mined ?? 0;
    if (mined < 4 || shortage) {
      const mine = map.mines.find(s=>s.team===p.team && s.kind==='iron');
      return hint('mine',mined<4 ? '① 铁矿采铁 '+mined+'/4' : '还差 '+shortage+' 铁，回矿点补齐',mine);
    }
    return hint('shop','② 找商人用 4 铁买 16 云块',home.shop);
  }
  // Avoid routing straight through the bed from the merchant.
  const edge = {x:home.edge,z:map.id==='palace'?-3:map.lanes[0]};
  if (Math.abs(p.x)>Math.abs(edge.x)+1) return hint('bridge','③ 到桥头铺一段桥',edge);
  return hint('bridge',map.id==='rainbow'?'③ 朝接力岛长按搭桥':'③ 朝中岛点搭桥，再长按铺桥',{x:0,z:p.z});
}
