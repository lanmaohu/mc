import { mapFor } from '../sky/maps.js';
import { islandTiles } from '../sky/mapPreview.js';
import { FLAG_HOLD, FLAG_PRIZE, flagSite, onFlag } from '../sky/beacon.js';
import { PINGS } from '../sky/tactics.js';
import { bearing } from './motion.js';
import { bridgeRoute } from './bridgeRoute.js';
import { zone } from '../sky/board.js';

const sites=['north','center','south'];
const materials={cloud:'云块',wood:'云木',stone:'云石'};
const material=a=>Object.hasOwn(materials,a.item)?a.item:'cloud';
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const gap=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
const seconds=ms=>Math.max(0,Math.ceil(ms/1000))+'秒';
const alive=q=>!q.left&&!q.out&&!q.eliminated&&!q.respawnAt&&q.hp>0;
const ally=m=>m.players.find(p=>p.id!==m.me.id&&p.team===m.me.team&&alive(p));

function target(m,id){
  const map=mapFor(m),p=m.me;
  if(id==='help')return ally(m);
  if(id==='home'||id==='enemy')return map.bases[p.team];
  if(id==='attack')return map.bases[p.team==='red'?'blue':'red'];
  if(id==='diamond')return map.mines.filter(t=>t.kind==='diamond').sort((a,b)=>gap(p,a)-gap(p,b))[0];
  if(sites.includes(id))return map.mines.find(t=>t.id===id);
}

function routeInfo(a){
  const {m,waypoint:id}=a;
  if(!id||id==='help')return;
  const dest=target(m,id);
  if(!dest)return;
  let route=bridgeRoute(m,dest);
  if(id==='diamond'&&route.reason){
    const other=bridgeRoute(m,target(m,dest.id==='north'?'south':'north'));
    if(!other.reason)route=other;
  }
  const item=material(a),held=m.me.bag[item]||0;
  const title=id==='diamond'&&!route.reason?PINGS[route.target.id]:
    id==='home'?'我方基地':id==='attack'?'敌方基地':PINGS[id];
  return {route,title,held,label:materials[item],missing:route.reason?null:Math.max(0,route.needed-held)};
}

function reply(m){
  const ack=m.tactics?.orderAck;
  return ack?.until>m.time?'电脑 · '+esc(ack.text):'';
}

export function flagText(m){
  const b=m.beacon;
  if(!b)return '';
  if(b.wonAt){
    const who=b.team!==m.me.team?'对方':m.me.lastFlagAt===b.wonAt?'你':'队友';
    return who+'夺旗 +'+FLAG_PRIZE+'钻';
  }
  if(m.time<b.opens)return seconds(b.opens-m.time)+'后开启';
  if(b.contested)return '争夺中 · '+seconds(b.closes-m.time);
  if(b.team)return (b.team===m.me.team?'我方':'敌方')+'占领 '+Math.floor((m.time-b.since)*100/FLAG_HOLD)+'%';
  if(m.me.veilUntil>m.time&&onFlag(m.me,flagSite(m)))return '隐身不占旗';
  return '独占5秒 · 余'+seconds(b.closes-m.time);
}

export function bedGuide(a){
  const {m,yaw}=a,p=m.me;
  const other=m.tactics?.ping?.until>m.time;
  const sent=p.ping?.until>m.time;
  const id=other?m.tactics.pingSite:sent?p.ping.item:a.waypoint;
  const order=other?'':reply(m);
  let pin='';
  if(order)pin='<span>'+order+'</span>';
  else if(other||sent){
    if(id&&Object.hasOwn(PINGS,id))pin='<span>'+(other?'队友 · ':'已发 · ')+PINGS[id]+' '+
      (id==='help'&&!other?'':bearing(p,target(m,id),yaw))+'</span>';
  }else if(id){
    const info=routeInfo(a);
    if(info){
      const {route,title,label,missing}=info;
      const hint=route.short||bearing(p,route.next,yaw)+(route.needed?
        ' · '+label+' '+route.needed+(missing?' 缺'+missing:''):'');
      pin='<span>'+title+' '+hint+'</span>';
    }
  }
  const b=m.beacon;
  if(!b)return pin;
  const dir=b.wonAt?'':bearing(p,flagSite(m),yaw);
  if(id===b.site&&!b.wonAt)return pin+'<strong>⚑ '+flagText(m)+'</strong>';
  return pin+'<strong>⚑ '+(b.site==='north'?'北':'南')+'旗 '+dir+' '+flagText(m)+'</strong>';
}

// Deliberately render no enemy positions, even if the normal first-person
// snapshot includes them. Only real deck-level tiles count as bridges.
function overlay(m,route){
  const {x,z}=zone(m.time,m);
  const shadow=m.time>720000?'<path fill="#332642aa" fill-rule="evenodd" d="M-36-25h72v50h-72Z M'+
    (-x)+' '+(-z)+'h'+(2*x)+'v'+(2*z)+'h'+(-2*x)+'Z"/>':'';
  if(!route)return shadow;
  const walls=route.walls.map(c=>'M'+(c.x-.5)+' '+(c.z-.5)+'h1v1h-1Z').join('');
  const obstacles=walls?'<path fill="#6c243e" stroke="#ff99a4" stroke-width=".14" d="'+walls+'"/>':'';
  if(route.reason)return shadow+obstacles;
  const points=[route.from,...route.path].map(q=>q.x+','+q.z).join(' ');
  const gaps=route.path.filter(q=>q.fill).map(q=>'M'+(q.x-.42)+' '+(q.z-.42)+'h.84v.84h-.84Z').join('');
  return shadow+obstacles+
    '<polyline points="'+points+'" fill="none" stroke="#0c1b2e" stroke-width="1.22" stroke-linejoin="round"/>'+
    '<polyline points="'+points+'" fill="none" stroke="#58f4d5" stroke-width=".53" stroke-linejoin="round"/>'+
    '<path fill="#ffdc68" stroke="#825516" stroke-width=".11" d="'+gaps+'"/>'+
    '<circle cx="'+route.target.x+'" cy="'+route.target.z+'" r="3.5" fill="none" stroke="#14233c" stroke-width=".52"/>';
}

export function liveMap(m,yaw,route){
  const map=mapFor(m),me=m.me;
  const bridges=Object.keys(m.blocks||{}).map(key=>{
    const [x,y,z]=key.split(',').map(Number);
    return y===0?'M'+(x-.5)+' '+(z-.5)+'h1v1h-1Z':'';
  }).join('');
  const bases=Object.entries(map.bases).map(([team,b])=>
    '<text x="'+b.x+'" y="11" fill="'+(team==='red'?'#ffb6a3':'#a6d6ff')+'">'+
    (team===me.team?'我方':'敌方')+(m.teams[team].bed?' ✓':' ×')+'</text>').join('');
  const minerals=map.mines.filter(t=>!t.team).map(t=>{
    const n=m.mines?.find(q=>q.id===t.id)?.count;
    return '<text x="'+t.x+'" y="'+(t.z+1.3)+'">'+(Number.isInteger(n)?n:'·')+'</text>';
  }).join('');
  const flag=flagSite(m),friend=ally(m);
  const ring=flag?'<circle cx="'+flag.x+'" cy="'+flag.z+'" r="5.6" fill="none" stroke="#ffda59" stroke-width=".9"/>'+
    '<path fill="#ffda59" d="M7 '+(flag.z-3)+'h5l-1 1.5 1 1.5h-4v2H7Z"/>':'';
  const marker=friend?'<circle cx="'+friend.x+'" cy="'+friend.z+'" r="1.75" fill="#ffe453" stroke="#171626" stroke-width=".65"/>':'';
  const pointer='<path d="M0 -3L2 2L0 1.25L-2 2Z" fill="white" stroke="#111932" stroke-width=".58" '+
    'transform="translate('+me.x+' '+me.z+') rotate('+(-yaw*180/Math.PI)+')"/>';
  return '<svg viewBox="-37 -26 74 52" role="img" aria-label="上北下南，白箭头是自己，数字是矿量">'+
    '<defs><pattern id="ca-map-grid" width="5" height="5" patternUnits="userSpaceOnUse">'+
    '<path d="M0 5V0H5" fill="none" stroke="#88bcdb" stroke-width=".14" opacity=".28"/></pattern></defs>'+
    '<rect x="-36" y="-25" width="72" height="50" fill="url(#ca-map-grid)"/>'+
    '<path fill="#e3e8f6" d="'+bridges+'"/>'+islandTiles(map)+overlay(m,route)+ring+
    '<g fill="#101c32" font-size="3.6" text-anchor="middle" font-weight="bold">'+bases+minerals+
    '<g fill="#c0d8ed" font-size="3.6"><text x="-12" y="-17">北钻</text><text x="-12" y="19">南钻</text></g></g>'+
    marker+pointer+'</svg>';
}

function routeDetails(info){
  if(!info)return '<span>选择目的地，查看平桥路线和缺少的材料。</span>';
  const {route,title,label,held,missing}=info;
  if(route.reason)return '<span class="ca-no-route">'+title+' · '+route.reason+'</span>';
  const {needed,gaps,relay}=route;
  const hint=relay?'经'+relay+'侧接力岛':'前往'+title;
  const via=gaps.length>1&&gaps.length<5?' · 分段 '+gaps.join(' + '):'';
  const status=missing?'还差 '+missing+' 块':needed?'材料充足':'已有通路';
  return '<div class="ca-route-summary"><b>'+hint+via+'</b>'+
    '<progress aria-label="已备材料" max="'+(needed||1)+'" value="'+(needed?Math.min(held,needed):1)+'"></progress></div>'+
    '<div>'+label+' · 需 '+needed+' 块 · 有 '+held+' 块 · '+
    '<span class="'+(missing?'ca-no-route':'')+'">'+status+'</span></div>';
}

// Keep changing quantities, bearings and flags out of the sheet HTML: a
// snapshot during a touch mustn't destroy the node under the player's finger.
export function updateMap(a){
  if(a.page!=='shop'||a.market?.panel!=='pings')return;
  const el=a.el('.ca-atlas');
  if(!el)return;
  const info=routeInfo(a);
  const svg=liveMap(a.m,a.yaw,info?.route);
  if(el.html!==svg){el.innerHTML=svg;el.html=svg;}
  const details=a.el('.ca-route-details'),summary=routeDetails(info);
  if(details.html!==summary){details.html=summary;details.innerHTML=summary;}
  const ack=a.el('.ca-map-ack'),text=reply(a.m);
  if(ack.html!==text){ack.innerHTML=text;ack.html=text;}
  if(a.m.size===2){
    const wait=unavailable(a);
    a.el('.ca-ping-info').textContent=wait||'仅预览，发给队友后标记保留 5 秒';
    for(const button of a.el('.ca-map-calls').querySelectorAll('button'))button.disabled=!!wait;
  }
  a.el('.ca-route-note').textContent=a.m.beacon?PINGS[a.m.beacon.site]+' · '+flagText(a.m):'';
}

function unavailable(a){
  const {m}=a;
  if(!m.players.some(p=>p.id!==m.me.id&&p.team===m.me.team&&!p.left))return '没有在场队友';
  if(a.hold||m.paused||m.stage!=='play'||m.countdown)return '等待开战或重连';
  if(a.pending)return '正在等待回执';
  if(m.tactics?.nextPing>m.time)return '标记冷却中…';
  return '';
}

export function routeClick(a,op,id){
  if(op==='pin'){
    if(!Object.hasOwn(PINGS,id))return true;
    a.waypoint=a.waypoint===id?null:id;
  }else if(op==='material'){
    if(!Object.hasOwn(materials,id))return true;
    a.item=id;
    a.undo?.();
  }else if(op==='unpin'){
    a.waypoint=null;
  }else if(op==='ping'){
    if(a.m.size!==2||!Object.hasOwn(PINGS,id)||unavailable(a))return true;
    a.action('ping',{item:id});
    a.close();
    return true;
  }else return false;
  a.paint?.();
  return true;
}

export function mapSheet(a,btn){
  const {m,waypoint}=a, duo=m.size===2;
  const wait=duo?unavailable(a):'';
  const keys=[...sites,'home','attack','diamond'];
  const buttons=keys.map(id=>btn('market/pin/'+id,
    !duo&&id==='home'?'回家':!duo&&id==='attack'?'敌方基地':PINGS[id],
    waypoint===id?'chosen':'')).join('');
  const blocks=Object.entries(materials).map(([id,label])=>
    btn('market/material/'+id,label,material(a)===id?'chosen':'')).join('');
  const quick=duo?'<div class="ca-map-calls"><b>直接呼叫</b>'+
    btn('market/ping/help','求援')+btn('market/ping/enemy','敌人偷家')+'</div>':'';
  const dispatch=duo?btn('market/ping/'+(waypoint||''),'发给队友','gold',!waypoint||!!wait):'';
  return {title:'战术图 · '+mapFor(m).name,
    body:'<div class="ca-atlas-panel ca-plan"><div><div class="ca-map-ack" role="status"></div>'+
      '<div class="ca-atlas"></div><small>▲ 自己　'+(duo?'● 队友　':'')+'数字为矿量 · 白线为平桥</small>'+
      '<small>━ 可走　<span>■ 待铺</span>　<i>▨ 障碍</i></small>'+
      '<div class="ca-route-details" role="status"></div><strong class="ca-route-note"></strong></div>'+
      '<div><b>选择目的地</b> · 再点取消<div class="ca-pin-grid">'+buttons+'</div>'+
      '<div class="ca-pin-grid ca-route-materials">'+blocks+'</div>'+
      '<small class="ca-ping-info">'+(duo?'仅预览，发给队友后标记保留 5 秒':'只为自己导航，按搭桥键确认铺设')+'</small>'+
      quick+'</div></div>',
    foot:btn('market/list','商店')+btn('market/unpin','取消路线','',!waypoint)+
      btn('close',duo?'只看路线':'返回战斗',duo?'':'gold')+dispatch};
}
