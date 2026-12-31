import {HALL_STARS,hallAccess,THUNDER_CAPE,THUNDER_TITLE} from './secret.js';

const emblem='<svg aria-hidden="true" viewBox="0 0 36 36" width="42" height="42">'+
  '<path fill="#b9a5ff" d="M9 3h18v4h4v11h2v12h-8v3H11v-3H3V18h2V7h4z"/>'+
  '<path fill="#5743bb" d="M10 6h16v4h2v10h2v7h-8v3h-8v-3H6v-7h2V10h2z"/>'+
  '<path fill="#a9fcff" d="M6 23h4v-3h4v4h-3v3H6zm24 0h-4v-3h-4v4h3v3h5z"/>'+
  '<path fill="#ffe06c" d="M19 1h7l-6 11h6L13 28l4-12h-6z"/></svg>';

export const hallRules='引雷到亮柱，2 秒锁定后立即离开红圈。雷击破甲后有 6 秒全力进攻。雷浪来时站上亮台，半血后记得换台。';
export function hallTile(a,btn){
  const access=hallAccess(a.lobby.progress);
  const hint=access.ok?'✓ 已解锁':access.need?'差 '+access.need+' 星':'需过末关';
  return btn('hall','<span>'+hint+'</span><b>听雷殿</b><strong>⚡ 隐藏</strong>',
    'ca-hall-tile '+(a.opts.secret?'chosen':access.ok?'ca-cleared':''));
}
export function hallLock(a){
  const access=hallAccess(a.lobby.progress);
  if(!access.ok)return [!access.cleared?'先通关普通雷音寺':'',access.need?'还差 '+access.need+' 星':''].filter(Boolean).join('，');
  const missing=a.selected?.some(id=>!a.lobby.players.find(p=>p.id===id)?.hallOpen);
  return missing?'部分队友尚未解锁听雷殿，请重新选队或先补星':'';
}

export function capeBadge(btn,honor){
  return '<div class="ca-honor">'+emblem+'<div><b>'+(honor?'已获称号':'首胜')+' · '+THUNDER_TITLE+
    '</b><small>'+THUNDER_CAPE+'披风 · 仅改变西游外观</small></div>'+
    (honor&&btn?btn('cape/'+(honor.worn?'off':'on'),honor.worn?'收起披风':'佩戴披风'):'')+'</div>';
}

export function hallMap(a,btn){
  const access=hallAccess(a.lobby.progress),reason=hallLock(a);
  const hp=1200+800*(a.selected?.length||0);
  return '<section class="ca-hall">'+
    '<div><b>听雷殿 · 鸣雷大王</b>　'+hp+' 生命　180 秒</div>'+
    '<div class="'+(access.ok?'open':'locked')+'">'+
    (access.ok?'✓ 已解锁':'◇ 待解锁')+'　普通 '+access.total+' / '+HALL_STARS+' 星　'+
    (access.cleared?'已通雷音寺':'需通雷音寺')+'</div>'+
    (reason?'<div>'+reason+'</div>':'')+
    (!access.ok&&access.chapter?btn('chapter/'+access.chapter,(access.cleared?'去补星':'去闯关')+' · 第 '+access.chapter+' 关','gold'):'')+
    '<p>'+hallRules+'</p>'+capeBadge(btn,a.lobby.honor)+'</section>';
}

export function hallResult(m,btn,report,busy){
  const s=m.journey,party=m.players.filter(q=>!q.left);
  const count=party.filter(q=>s.retryIds?.includes(q.id)).length;
  const agreed=s.retryIds?.includes(m.me.id);
  const mine=s.awards.some(a=>a.id===m.me.id);
  const win=m.report?.winner;
  const title=win?'听雷殿 · 降伏鸣雷大王':'听雷殿 · 再接再厉';
  const tip=win?(mine?'披风已自动穿上，可在取经地图切换。':'称号和披风已拥有，本次战报已保存。'):
    '普通关卡的星级和奖励不受影响。'+hallRules;
  const label=agreed?'等待队友':win?'再次挑战':'重试';
  return {title,body:(win?capeBadge(null,m.me.honor):'')+'<p>'+tip+'</p>'+
    (m.report?report(m.report,true):'')+
    (party.length>1?'<p>全队同意后再战 · '+count+' / '+party.length+'</p>':''),
    foot:btn('returnLobby','回大厅')+btn('do/retry',label,'gold',!!(agreed||busy||m.paused))+
    (m.leader===m.me.id?btn('finish','结算','',!!busy):'')};
}
