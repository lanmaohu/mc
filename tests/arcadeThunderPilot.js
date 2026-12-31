import { thunderGoal } from '../scripts/arcade/thunder.js';

// Accept only what a single client receives. The resulting controls work
// both in a 20 Hz simulation and with 100 ms multiplayer snapshots.
export function thunderPilot(m){
  const s=m.journey,t=s?.thunder,p=m.me;
  if(!t||m.stage!=='play'||m.paused||m.result)return {};
  if(s.phase==='prepare'){
    if(s.readyIds.includes(p.id)||s.until-m.time<=2000)return {};
    const item=['shard','gourd'].find(k=>p.progress?.relics?.includes(k)&&!p.loadout.includes(k));
    if(item&&p.loadout.length<2)return {action:{type:'equip',target:item}};
    return {action:{type:'prepareNow'}};
  }
  if(s.phase!=='fight'||!p.hp||p.out)return {};
  const boss=s.boss;
  const d=Math.hypot(p.x-boss.x,p.z-boss.z);
  const yaw=Math.atan2(p.x-boss.x,p.z-boss.z);
  const pitch=Math.atan2(boss.y-p.y-.65,d);
  const stay=t.phase==='wave'||t.phase==='locked'||t.phase==='mark'&&t.target===p.id;
  const goal=thunderGoal(s,p);
  let forward=0,side=0;
  if(goal){
    const dx=goal.x-p.x,dz=goal.z-p.z;
    const length=Math.hypot(dx,dz);
    forward=(-dx*Math.sin(yaw)-dz*Math.cos(yaw))/length;
    side=(dx*Math.cos(yaw)-dz*Math.sin(yaw))/length;
  }else if(!stay){
    forward=d>2.65?1:d<1.75?-1:0;
  }
  const result={input:{yaw,pitch,forward,side,attack:true,bow:stay&&d>3}};
  if(p.role==='tangseng'&&p.hp<=p.maxHp-35&&m.time>=p.skillAt)result.action={type:'skill'};
  return result;
}
