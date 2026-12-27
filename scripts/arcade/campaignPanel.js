import { challengeGoal } from './challenges.js';
import { STAGES, RELICS, drop, progress } from './campaign.js';

const RECOMMEND = ['沙僧','猪八戒','唐僧','孙悟空','普通角色','孙悟空','沙僧'];
const esc = v => String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

// A friend's exact stars, gear, and cleared chapters stay on their own device.
// Only the highest selectable chapter per difficulty appears in invitations.
export function mapState(a){
  const d=a.opts.difficulty==='hard'?'hard':'normal';
  const r=progress(a.lobby.progress);
  const mine=d==='hard'?r.hard:r;
  const party=[{name:'你',level:mine.unlocked}];
  for(const id of a.selected||[]){
    const friend=a.lobby.players.find(p=>p.id===id);
    party.push({name:friend?.name||'所选好友',level:friend?.unlocks?.[d]??0,missing:!friend});
  }
  const common=Math.min(...party.map(p=>p.level));
  const chapter=a.opts.chapter||common;
  const locked=party.filter(p=>!p.level||p.level<chapter).map(p=>p.name).join('、');
  const reason=party.some(p=>p.missing)?'所选好友已离开，请重新选择':
    !common&&d==='hard'?locked+'尚未通过普通七关':
    !common?'请重新选择好友，确认队伍进度':
    locked?locked+'未解锁第 '+chapter+' 关，请改选最高共同关':'';
  return {chapter,common,reason,party,mine,d};
}

export function campaignMap(a,btn){
  const {chapter,common,reason,party,mine,d}=mapState(a);
  const hard=d==='hard', open=!!progress(a.lobby.progress).hard.unlocked;
  const pick=chapter||1, stage=STAGES[pick-1];
  const gift=drop(pick,d);
  const levels=STAGES.map(({name},i)=>{
    const n=i+1, clear=mine.cleared.includes(n), enabled=n<=common;
    const state=clear?'✓ 已通':n>mine.unlocked?'未解锁':enabled?'可挑战':'队友未开';
    const stars=mine.stars[n]?'★'.repeat(mine.stars[n]):'';
    const label='<span>'+state+'</span><b>'+name+'</b>'+(stars?'<strong>'+stars+'</strong>':'');
    return btn('chapter/'+n,label,(n===chapter?'chosen ':'')+(clear?'ca-cleared':''),!enabled);
  }).join('');
  const roster=party.map(p=>esc(p.name)+(p.level?'已开第 '+p.level+' 关':'未开放')).join('　·　');
  const hint=hard?'首领生命 ×1.5，伤害 ×1.2。留意连续招式与狂暴。':'';
  const reward=gift?'首通获得'+RELICS[gift]:'首通解锁下一关';
  return '<div class="ca-row ca-map-head"><b>取经地图</b>'+
    btn('difficulty/normal','普通',hard?'':'chosen')+
    btn('difficulty/hard',open?'困难':'困难 · 待解锁',hard?'chosen':'',!open)+'</div>'+
    (!open?'<small>普通七关全通后开启困难难度</small>':'')+
    '<div class="ca-route">'+levels+'</div>'+
    '<div class="ca-chapter"><strong>第 '+pick+' 关　'+stage.name+'</strong>　'+stage.boss+
    '<div>★ '+challengeGoal(pick)+'</div><div>'+stage.tip+'。'+hint+'</div><small>推荐'+RECOMMEND[pick-1]+'　·　'+reward+'</small></div>'+
    '<div class="ca-row">'+btn('chapter/0','最高共同关'+(common?' · 第 '+common+' 关':''),a.opts.chapter?'':'chosen',!common)+
    '<span class="ca-roster">'+roster+'</span></div>'+
    (reason?'<div class="ca-line">'+esc(reason)+'</div>':'');
}
