// Season cosmetics exist only inside these two sheets. The arena has no
// trail geometry, nameplate badge or marker derived from ranking data.
const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const format = kind => {
  const [,size,variant] = kind.split('-');
  return (variant==='magic'?'神通':'经典')+' '+size+'V'+size;
};
const trail = unlocked => unlocked ? '<span class="ca-trail">青云尾迹</span>' : '';
const badge = s => '<b class="ca-rank">◆ '+s.best+'</b>';
const row = (a,b) => '<div class="ca-season-row">'+a+b+'</div>';
const card = content => '<section class="ca-season">'+content+'</section>';

function progress(s) {
  const meter = s.next ? '<progress value="'+(s.score-s.floor)+'" max="'+(s.goal-s.floor)+
    '" aria-label="段位进度"></progress>距'+s.next+' '+s.goal+' 分还差 '+(s.goal-s.score)+' 分' : '已到最高段位';
  return '<small>'+meter+' · '+s.streak+' 连胜</small>';
}

export function seasonResult(r) {
  const s = r.season;
  if (!s) return '';
  const heading = '第 '+s.number+' 赛季';
  if (s.reason) return '<div class="ca-line">'+heading+' · 未计分，'+esc(s.reason)+'</div>';
  const delta = (s.delta>0?'+':'')+s.delta+' 分';
  return card(row('<b>'+heading+' · '+format(r.group)+'</b>','<strong>'+delta+'</strong>')+
    row('<span>◆ '+s.tier+'　'+s.score+' 分</span>',trail(s.trail))+progress(s)+
    (s.promoted?'<strong>点亮'+s.best+'徽章</strong>':'')+
    (s.newTrail?'<strong>三连胜解锁尾迹「青云」</strong>':'')+
    '<small>'+(s.delta===24?'胜利 +20　连胜 +4 · ':'')+'今日同组计分 '+s.count+' / 3 场</small>');
}

function leaderboard(boards) {
  return Object.entries(boards).map(([kind,entries])=>{
    const mine = entries.find(q=>q.self);
    const summary = mine ? row('<span>'+mine.tier+'　'+mine.score+' 分</span>',
      '<span>最高 '+badge(mine)+' '+trail(mine.trail)+'</span>')+progress(mine) : '';
    const rows = entries.map(q=>'<div class="ca-place'+(q.self?' ca-self':'')+'">'+
      '<span>'+(q.self?'★ ':'')+'第 '+q.pos+' 名　'+esc(q.name)+'</span><span>'+
      q.tier+' '+q.score+' 分 · '+q.wins+' 胜 · 拆床 '+q.beds+'</span></div>').join('');
    return '<h3>'+format(kind)+'</h3>'+summary+rows;
  }).join('') || '<p>本季暂无排位。邀请好友打一场真人守床，赢下首胜可得 20 分。</p>';
}

export function seasonPanel(s, tab, btn) {
  if (!s) return '';
  const past = tab==='past';
  const content = past ? s.past.map(r=>row('<span>第 '+r.number+' 季 · '+format(r.kind)+' · '+r.score+' 分</span>',
    '<span>'+badge(r)+' '+trail(r.trail)+'</span>')).join('') || '<p>还没有往季徽章。赛季结束后会在这里保留你的最高段位。</p>' :
    leaderboard(s.boards);
  const tabs = '<div class="ca-row">'+btn('season/board','同房赛季榜',past?'':'chosen')+
    btn('season/past','往季徽章',past?'chosen':'')+'</div>';
  return card(row('<strong>第 '+s.number+' 赛季 · 真人守床</strong>','<span>本季还剩 '+s.daysLeft+' 天</span>')+
    tabs+content+'<small>每季 30 天 · 同组每天最多计 3 场，北京时间零点刷新。人机练习单独排行。</small>'+
    '<small>胜 +20，负 −10，平局不变。三连胜起每胜额外 +4 并解锁青云尾迹，仅在大厅和结算展示。</small>');
}
