import { starResult } from './challenges.js';

export const STAGES = [
  { name: '五行山', boss: '山石巨人', move: 'rock', title: '破山行者', tip: '避开三处落石，趁首领硬直 3 秒出击' },
  { name: '高老庄', boss: '野猪妖王', move: 'charge', title: '伏妖先锋', tip: '横移躲冲锋，引首领撞柱眩晕 3 秒' },
  { name: '流沙河', boss: '河底妖王', move: 'current', title: '踏浪客', tip: '碰气泡补氧，躲开水流' },
  { name: '白骨洞', boss: '白骨精', move: 'clone', title: '火眼金睛', tip: '只攻击脚下有影子的真身' },
  { name: '火焰山', boss: '牛魔王', move: 'fire', title: '踏火英雄', tip: '越过熔岩，站上石台躲避火浪' },
  { name: '盘丝洞', boss: '蜘蛛精', move: 'web', title: '破网游侠', tip: '自己或队友攻击蛛网两次即可脱困' },
  { name: '雷音寺', boss: '最终妖王', move: 'rock', title: '功德圆满', tip: '躲落石、引冲锋、上石台，认准有影子的真身' }
];
export const RELICS = {
  gold:'金箍配饰', water:'避水珠', fire:'避火甲', shard:'金箍棒碎片', gourd:'紫金葫芦',
  fan:'芭蕉扇', needle:'定海神针', pill:'九转金丹', lotus:'莲花宝座'
};
const ORDINARY = ['gold','shard','water','gourd','fire','fan','needle'];
const HARD = {3:'pill', 7:'lotus'};
const last = STAGES.length;
const valid = n => Number.isInteger(n) && n >= 1 && n <= last;
const present = p => p && !p.left && !p.returned;
const online = p => present(p) && p.online !== false && p.remaining !== 0;
const name = p => p.name || '队友';
const track = (r,difficulty) => difficulty === 'hard' ? r.hard : r;

export function drop(stage,difficulty){
  return (difficulty === 'hard' ? HARD[stage] : ORDINARY[stage-1]) || '';
}

// Legacy saves either have a contiguous list or just the next chapter number.
// Never infer the seventh clear from unlocked=7, or stars from an old victory.
function path(record,enabled=true) {
  const cleared=[], stars={};
  const next=valid(record?.unlocked) ? record.unlocked : 1;
  for(let n=1;enabled && n<=last;n++){
    if(Array.isArray(record?.cleared) ? !record.cleared.includes(n) : n>=next)break;
    cleared.push(n);
    const score=record?.stars?.[n];
    if(Number.isInteger(score) && score>=1 && score<=3)stars[n]=score;
  }
  return {cleared, unlocked:enabled ? Math.min(last,cleared.length+1) : 0, stars};
}

export function progress(record) {
  const normal=path(record), complete=normal.cleared.length===last;
  const hard=path(record?.hard,complete);
  // First-clear ownership is derived from the same account's saved path.
  // A repeated migration has no additional effect, even after a restart.
  return {
    ...normal, hard, seals:normal.cleared.length,
    titles:normal.cleared.map(n=>STAGES[n-1].title),
    skin:complete ? '取经归来' : '',
    relics:[...normal.cleared.map(n=>drop(n,'normal')), ...hard.cleared.map(n=>drop(n,'hard')).filter(Boolean)]
  };
}

export function mergeProgress(before,after) {
  const prior=progress(before), next=progress(after);
  for(const difficulty of ['normal','hard']){
    const a=track(prior,difficulty), b=track(next,difficulty);
    if(a.cleared.length>b.cleared.length)b.cleared=a.cleared;
    for(const n of a.cleared)if(a.stars[n])b.stars[n]=Math.max(b.stars[n]||0,a.stars[n]);
  }
  return progress(next);
}

export function unlocks(record) {
  const r=progress(record);
  return {normal:r.unlocked,hard:r.hard.unlocked};
}

const available = (p,difficulty) => p.progress ? track(progress(p.progress),difficulty).unlocked :
  p.unlocks?.[difficulty] ?? (difficulty==='hard'?0:1);
export function commonStage(players,difficulty='normal'){
  const party=players.filter(present);
  return party.length?Math.min(...party.map(p=>available(p,difficulty))):0;
}

export function leader(m){
  const party=m.players.filter(online);
  if(!party.some(p=>p.id===m.leader))m.leader=party[0]?.id??null;
  return m.leader;
}

export function handover(m,p,target){
  if(!online(p)||leader(m)!==p.id)return {ok:false,message:'只有队长可移交'};
  const next=m.players.find(q=>q.id===target&&online(q));
  if(!next||next.id===p.id)return {ok:false,message:'请选择在线队友'};
  m.leader=next.id;
  return {ok:true,message:'已移交给'+name(next)};
}

export function canGo(m,p,type){
  const s=m.journey, retry=type==='retry', stage=s.stage+(retry?0:1);
  const deny=message=>({ok:false,message,stage});
  if(!['next','retry'].includes(type))return deny('操作无效');
  if(!online(p)||leader(m)!==p.id)return deny('由队长选择关卡');
  if(s.phase!=='cleared'&&!(retry&&s.phase==='failed'))return deny('本关尚未通关');
  if(stage>last)return deny('七关已通，可重打本关');
  const party=m.players.filter(present);
  const missing=party.filter(q=>!online(q));
  if(missing.length)return deny('请等待'+missing.map(name).join('、')+'重连或保位到期');
  const d=s.hard?'hard':m.difficulty||'normal';
  const locked=party.filter(q=>available(q,d)<stage);
  if(locked.length)return deny(locked.map(name).join('、')+'未解锁第 '+stage+' 关，请先重打补关');
  return {ok:true,message:STAGES[stage-1].name,stage};
}

export function award(m){
  const s=m.journey;
  // Freeze eligibility at the winning tick. A late reconnect cannot turn a
  // replay of the result packet into a second first-clear grant.
  if(s.phase!=='cleared'||s.awarded)return;
  s.awarded=true;
  const n=s.stage, d=s.hard||m.difficulty==='hard'?'hard':'normal';
  // Compatibility for old replays. Reports and rewards use the player's
  // own three checks. A teammate's death cannot cost you a star.
  s.stars=0;
  s.awards=[];
  for(const p of m.players){
    const updated=progress(p.progress), route=track(updated,d);
    const clear=online(p)&&!!p.eligible&&valid(n)&&n<=route.unlocked;
    p.starResult=starResult(s,p,clear,route.stars[n]);
    if(!clear)continue;
    s.stars=Math.max(s.stars,p.starResult.stars);
    route.stars[n]=p.starResult.best;
    if(!route.cleared.includes(n)){
      route.cleared.push(n);
      s.awards.push({
        id:p.id,stage:n,difficulty:d,title:d==='hard'?'困难 · '+STAGES[n-1].name:STAGES[n-1].title,
        relic:drop(n,d),skin:d==='normal'&&n===last?'取经归来':''
      });
    }
    p.progress=progress(updated);
    p.earnedStage=n;
  }
}
