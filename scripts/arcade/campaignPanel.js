import {hallLock,hallMap,hallTile,capeBadge} from './secretPanel.js';
import { dojoEntry } from './dojoPanel.js';
import { challengeGoal } from './challenges.js';
import { STAGES, RELICS, drop, progress } from './campaign.js';

const RECOMMEND = ['沙僧','猪八戒','唐僧','孙悟空','普通角色','孙悟空','沙僧'];
const esc = v => String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

// A friend's exact stars, gear, and cleared chapters stay on their own device.
// Only the highest selectable chapter per difficulty appears in invitations.
export function mapState(a){
  if(a.opts.secret)return {reason:hallLock(a),d:'normal'};
  if(a.opts.endlessStart){
    const key=a.opts.strategy?'strategyStart':'endlessStart';
    const party=[{name:'你',floor:a.lobby[key]||0},...(a.selected||[]).map(id=>{
      const q=a.lobby.players.find(p=>p.id===id);
      return {name:q?.name||'好友',floor:q?.[key]||0};
    })];
    const common=Math.min(...party.map(p=>p.floor));
    const locked=party.filter(p=>p.floor<a.opts.endlessStart).map(p=>p.name).join('、');
    const reason=locked?locked+(common?'尚未解锁这个起点':'还未通关普通七关'):'';
    return {party,common,reason};
  }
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

// Only suggest a chapter that every selected member can play. Daily
// suggestions favor an unfinished level, then stars that can be improved.
export function goalsFor(state,growth){
  const {mine,common,d}=state;
  const claimed=growth?.claimed?.[d];
  const available=n=>claimed && growth.mainLeft>0 && n<=common && !claimed.includes(n);
  const chapters=STAGES.map((_,i)=>i+1).filter(n=>n<=common);
  const stars=n=>mine.stars[n]||0;
  const eligible=chapters.filter(available).sort((a,b)=>Number(mine.cleared.includes(a))-Number(mine.cleared.includes(b))||stars(a)-stars(b));
  const missed=chapters.filter(n=>mine.cleared.includes(n)&&stars(n)<3)
    .sort((a,b)=>stars(a)-stars(b)||Number(!!available(b))-Number(!!available(a)));
  return {sand:eligible[0],star:missed[0],available,claimed};
}

export function campaignMap(a,btn){
  const {chapter,common,reason,party,mine,d}=mapState(a);
  const hard=d==='hard', open=!!progress(a.lobby.progress).hard.unlocked;
  const start=a.opts.endlessStart;
  const tabs='<div class="ca-row ca-map-head"><b>取经地图</b>'+
    btn('difficulty/normal','普通',!a.opts.secret&&!start&&!hard?'chosen':'')+
    btn('difficulty/hard',open?'困难':'困难 · 待解锁',!start&&hard?'chosen':'',!open)+
    (open?btn('endlessStart/1','无尽',start?'chosen':''):'')+'</div>';
  if(a.opts.secret)return tabs+hallMap(a,btn)+
    '<div class="ca-row">'+btn('chapter/7','‹ 返回取经地图')+'</div>';
  if(start){
    const strategy=!!a.opts.strategy;
    const best=a.lobby.growth?.[strategy?'strategyBest':'endlessBest']?.[party.length];
    const variants='<div class="ca-row">'+btn('challenge/classic','经典',strategy?'':'chosen')+
      btn('challenge/strategy','奇策',strategy?'chosen':'')+'</div>';
    const buttons=[1,6,11].map(n=>btn('endlessStart/'+n,(n===1?'正式':'练习')+' · 第 '+n+' 层',
      n===start?'chosen':'',n>common)).join('');
    return tabs+variants+'<div class="ca-chapter"><strong>无尽挑战　'+(strategy?'奇策 · ':'经典 · ')+(start===1?'同房计榜':'练习不计榜')+'</strong>'+
      '<div>每 5 层挑战一位首领，过关选补给。全程共用 2 次基础复活，生命和能量保留到下一层。</div>'+
      (strategy?'<div>补给后每人三选一，最多带三种强化。从第 6 层起迎战精英，奇策单独计榜。</div>':'')+
      (best?'<strong>'+party.length+' 人组个人最佳 · 第 '+best.floor+' 层　'+(best.elapsed/1000).toFixed(2)+' 秒</strong>':'')+
      '<small>每轮阵型有变化。箭雨和营救层可选回春灯或聚气灯，开战 20 秒内进圈站满 1 秒。</small>'+
      '<small>从第 1 层开始计榜。通过第 5、10 层可练习后续层，起点按队内最低资格。任一队员退出即全队结算。</small></div>'+
      '<div class="ca-row">'+buttons+'</div><div class="ca-roster">'+party.map(p=>esc(p.name)+(p.floor?'最高起点 '+p.floor+' 层':'未解锁')).join('　·　')+'</div>'+
      (reason?'<div class="ca-line">'+esc(reason)+'</div>':'');
  }
  const pick=chapter||1, stage=STAGES[pick-1];
  const growth=a.lobby.growth;
  const {sand,star,available,claimed}=goalsFor({mine,common,d},growth);
  const daily=claimed?'<div class="ca-daily"><div><b>今日灵砂</b>　主线剩 '+growth.mainLeft+'/6　镜月剩 '+growth.mirrorLeft+'/2'+
    '<small>普通、困难各关每日首通可领，北京时间零点刷新</small></div>'+
    (sand?btn('chapter/'+sand,(star===sand?'补星拿灵砂':'通关拿灵砂')+' · 第 '+sand+' 关',chapter===sand?'chosen':''):'')+
    (star&&star!==sand?btn('chapter/'+star,'补星 · 第 '+star+' 关',chapter===star?'chosen':''):'')+'</div>':'';
  const gift=drop(pick,d);
  const levels=STAGES.map(({name},i)=>{
    const n=i+1, clear=mine.cleared.includes(n), enabled=n<=common;
    const state=clear?'✓ 已通':n>mine.unlocked?'未解锁':enabled?'可挑战':'队友未开';
    const stars=mine.stars[n]?'★'.repeat(mine.stars[n]):'';
    const sandLabel=available(n)?'<em>灵砂 +1</em>':claimed?.includes(n)?'<em class="claimed">已领</em>':'';
    const label='<span>'+state+'</span><b>'+name+'</b>'+(stars?'<strong>'+stars+'</strong>':'')+sandLabel;
    return btn('chapter/'+n,label,(n===chapter?'chosen ':'')+(clear?'ca-cleared':''),!enabled);
  }).join('');
  const roster=party.map(p=>esc(p.name)+(p.level?'已开第 '+p.level+' 关':'未开放')).join('　·　');
  const hint=hard?'首领生命 ×1.5，伤害 ×1.2。留意连续招式与狂暴。':'';
  const reward=mine.cleared.includes(pick)?(mine.stars[pick]?'最佳 '+mine.stars[pick]+' / 3 星':'已通关 · 暂无星级记录'):
    gift?'首通获得'+RELICS[gift]:pick===7?'完成取经':'首通解锁下一关';
  const sandHint=!claimed?'':claimed.includes(pick)?'　今日已领':!growth.mainLeft?'　今日主线已达上限':
    available(pick)?'　通关可得 1 灵砂':'';
  return tabs+
    (!open?'<small>普通七关全通后开启困难难度与无尽挑战</small>':'')+
    daily+'<div class="ca-route'+(hard?'':' with-hall')+'">'+levels+(hard?'':hallTile(a,btn))+'</div>'+
    (a.lobby.honor?capeBadge(btn,a.lobby.honor):'')+
    '<div class="ca-chapter"><strong>第 '+pick+' 关　'+stage.name+'</strong>　'+stage.boss+
    '<div>★ '+challengeGoal(pick)+'</div><div>'+stage.tip+'。'+hint+'</div><small>推荐'+RECOMMEND[pick-1]+'　·　'+reward+sandHint+'</small></div>'+
    (party.length===1&&common&&!reason?dojoEntry(pick,btn):'')+
    '<div class="ca-row">'+btn('chapter/0','最高共同关'+(common?' · 第 '+common+' 关':''),a.opts.chapter?'':'chosen',!common)+
    '<span class="ca-roster">'+roster+'</span></div>'+
    (reason?'<div class="ca-line">'+esc(reason)+'</div>':'');
}
