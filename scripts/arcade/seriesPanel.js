const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const colour=team=>team==='red'?'☀ 红':'☾ 蓝';
const result=win=>win===null?'平局':win?'胜':'负';
const seconds=ms=>Math.ceil(ms/1000)+' 秒';
const numbers=p=>'拆床 '+p.beds+' · 击杀 '+p.kills+' · 伤害 '+p.damage;
const tally=r=>'我方 '+r.mine+' 比 '+r.theirs+' 对方';
export const seriesRules='同一张图，逐局换边，比分跟队伍走。先赢两局获胜，平局也占一局。最多三局，计胜局数。离场或断线超时判全队负。友谊赛只留独立战报，不计排位和胜场。';

export function seriesHud(m,clock){
  const s=m.series,team=m.me.team;
  const bed=k=>colour(k)+(m.teams[k].bed?'✓':'×');
  return clock+'　'+s.round+'局 我'+bed(team)+' '+s.mine+'-'+s.theirs+' 敌'+bed(team==='red'?'blue':'red');
}

function overview(s,heading){
  const rows=s.rounds.map((r,i)=>'<div class="ca-line"><b>第 '+(i+1)+' 局 · '+colour(r.team)+' · '+result(r.win)+
    '</b><small>　'+numbers(r)+'</small></div>').join('');
  const mvp=s.mvp?.length?'<h3>'+(s.mvp.length>1?'并列 ':'')+'MVP · 按拆床、击杀、有效伤害依次比较</h3>'+
    s.mvp.map(p=>'<div class="ca-line"><strong>'+escape(p.name)+'</strong>　'+numbers(p)+'</div>').join(''):'';
  return '<div class="ca-chapter"><strong>'+heading+'</strong><div>'+tally(s)+'</div></div>'+rows+mvp;
}

export function seriesPanel(m,btn){
  const s=m.series,final=m.result;
  const title='好友三局两胜 · '+(final?'总战报':'局间战报');
  if(final){
    const label=final.abort?'系列赛中止':final.draw?'平局':final.winner===m.me.team?'我方获胜':'对方获胜';
    const reason=final.forfeit?(final.winner===m.me.team?'对方':'我方')+final.reason:final.reason;
    return {title,body:overview(s,label+' · '+colour(m.me.team)+'队')+
      '<p>'+escape(reason)+'。友谊赛不计排位或单局胜场。'+seconds(m.wait)+'后返回。</p>',
      foot:btn('exit','返回世界')+btn('returnLobby','回大厅','gold')};
  }
  const offline=m.players.filter(q=>!q.online).map(q=>q.remaining);
  const status=m.paused?offline.length?'暂停 · 等待重连 '+seconds(Math.min(...offline)):'即将恢复 · '+seconds(m.resume):
    seconds(s.wait)+'后换边 · 已就绪 '+s.ready+'/'+m.players.length;
  const next=m.me.team==='red'?'blue':'red';
  return {title,body:overview(s,'第 '+s.round+' 局 · '+result(s.rounds.at(-1).win))+
    '<p>下局我方换到 '+colour(next)+'队。地图不变，建筑、箱子、资源和增益重置。</p>'+
    '<div class="ca-line" role="status">'+status+'</div>',
    foot:btn('leave','退出系列赛')+btn('seriesReady',s.voted?'已就绪 · 等待队友':'就绪 · 提前开局','gold',s.voted||m.paused)};
}

export function friendlyHistory(rows){
  if(!rows?.length)return '';
  return '<h3>好友三局两胜 · 不计排名</h3>'+rows.map(s=>overview(s,
    s.size+'V'+s.size+' · '+s.label+(s.forfeit?' · 退赛判定':''))).join('');
}
