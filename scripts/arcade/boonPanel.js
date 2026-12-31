import { BOONS } from './boons.js';

// Match the elemental pixel badges in the approved selection screen.
const cards={
  flame:['近战点燃 3 秒','每秒伤害 2 点',
    '#e35335','M10 1h3v4h3v4h2V7h2v5h2v6h-3v3h-3v2H8v-2H5v-3H2v-7h2V8h2v3h2V6h2z',
    '#ffa42c','M12 5h1v4h2v4h2v-2h2v7h-3v3H8v-3H5v-5h3v2h2v-5h2z',
    '#ffec89','M11 13h2v4h2v4H9v-4h2z'],
  thunder:['4 格内再中 2 怪','伤害 50% / 25%',
    '#6588e7','M12 1h9l-7 9h6L6 24l3-11H4z',
    '#b1f3ff','M12 1h7l-7 9h5L7 21l4-10H6z',
    '#fff','M12 1h3L9 9H8z'],
  spring:['击杀回血 5 点','分裂体除外',
    '#329f7c','M1 6h7v2h3v3h2V6h3V4h6v9h-2v3h-5v2h-2v5h-3v-6H5v-2H3v-3H1z',
    '#77e69c','M2 7h5v2h3v4H7v-2H4v-1H2zm12 0h3V5h4v4h-3v2h-2v2h-2z',
    '#d1fb99','M20 1h2v2h-2zM4 1h2v3H4zM1 2h7v1H1z'],
  heart:['每层护盾 10 点','先于补给消耗',
    '#73baf8','M10 1h4v2h5v1h3v11h-2v3h-3v2h-3v2h-4v-2H7v-2H4v-3H2V4h3V3h5z',
    '#27588f','M10 4h4v1h4v1h2v8h-2v3h-3v1h-2v2h-2v-2H9v-1H6v-3H4V6h2V5h4z',
    '#e0fbff','M11 7h2v3h3v2h-3v3h-2v-3H8v-2h3z'],
  focus:['命中回能 3 点','间隔 2 秒',
    '#9570de','M5 4h4V2h7v2h3v3h2v3h-5V7h-3V6H9v2H6v6h2v3h3v3h-1v2H7v-2H4v-3H2V8h1V6h2zm13 9h5v4h-2v3h-3v2h-5v-4h3v-2h2z',
    '#cfb4ff','M11 8h3v2h2v4h-2v2h-4v-2H8v-4h3z',
    '#f5eeff','M11 10h2v3h-2zM3 1h2v4H3zM2 2h4v2H2z'],
  breaker:['直击精英 +15%','首领除外',
    '#dc7935','M16 2h6v6l-10 9-5-5zM3 12l9 9-2 2-3-3-3 3-3-3 3-3-3-3z',
    '#ffcb62','M16 3h5v3l-11 9-2-3zM4 11l9 9-2 2-9-9z',
    '#fff2b5','M17 3h4L10 14l-1-1zM5 2h2v6H5zM3 4h6v2H3z']
};

export const boonSummary=p=>p.boons?.length?p.boons.map(k=>BOONS[k]).join(' · '):'尚未获得强化';

export function boonReceipt(p){
  const pick=p.boonPick;
  if(!pick?.choice||pick.choice==='skip')return '';
  const text=pick.choice==='keep'?'保留原组合':pick.removed?
    '用'+BOONS[pick.choice]+'替换'+BOONS[pick.removed]:'获得'+BOONS[pick.choice];
  return '✓ '+(pick.automatic?'超时自动':'已')+text;
}

function card(k,floor,focused,busy){
  const [first,second,c1,d1,c2,d2,c3,d3]=cards[k];
  return '<button type="button" class="ca-boon ca-boon-'+k+'" data-k="boonFocus/'+floor+'-'+k+
    '" aria-pressed="'+(k===focused)+'"'+(busy?' disabled':'')+'>'+
    '<svg aria-hidden="true" viewBox="0 0 24 24" shape-rendering="crispEdges">'+
    '<path fill="'+c1+'" d="'+d1+'"/><path fill="'+c2+'" d="'+d2+'"/><path fill="'+c3+'" d="'+d3+'"/></svg>'+
    '<b>'+BOONS[k]+'</b><small>'+first+'<br>'+second+'</small></button>';
}

export function boonPanel(a,btn){
  const {m}=a,r=m.endless,p=m.me,pick=p.boonPick;
  const left=Math.max(0,Math.ceil((r.boonUntil-m.time)/1000));
  const title='奇策 · 选择强化　'+left+' 秒';
  const leave=btn('leave','退出并结算');
  const start=m.journey.phase==='prepare';
  const heading=start?'第 '+r.start+' 层练习 · 补选 '+pick.floor/5+' / '+(r.start-1)/5:
    '第 '+r.floor+' 层已过 · 补给已完成';
  const held='已带 '+p.boons.length+' / 3 项'+(p.boons.length?'　'+boonSummary(p):'');
  if(pick.choice)return {
    title,foot:leave,
    body:'<div class="ca-chapter"><strong>'+heading+'</strong><div>'+
      (boonReceipt(p)||'本局已出局，无需选择强化')+'</div><small>'+held+'</small></div>'+
      '<p role="status">还有 '+r.boonWaiting+' 位队友正在选择。</p>'
  };
  const full=p.boons.length===3,busy=!!(m.paused||a.pending);
  const focused=pick.options.find(k=>a.boonFocus===pick.floor+'-'+k)||pick.options[0];
  const cmd='endlessBoon/'+pick.floor+'-';
  const cardsHtml=pick.options.map(k=>card(k,pick.floor,focused,busy)).join('');
  const swap=full?'<div class="ca-boon-swap">'+p.boons.map(k=>btn(cmd+focused+'-'+k,'替换<br>'+BOONS[k],'',busy)).join('')+'</div>':'';
  return {
    title,
    body:'<div class="ca-boon-head"><b>'+heading+'</b><small>'+held+'</small></div>'+
      '<div class="ca-boon-grid">'+cardsHtml+'</div>'+
      '<div class="ca-boon-info" aria-live="polite">'+(full?'带上<strong>'+BOONS[focused]+
        '</strong>，选择要换下的一项。超时保留原组合。':'点卡片预览，确认后获得。超时自动选第一项<strong>'+BOONS[pick.options[0]]+'</strong>。')+'</div>'+swap,
    foot:leave+btn(cmd+(full?'keep':focused),full?'保留原组合':'选择'+BOONS[focused],'gold',busy)
  };
}
