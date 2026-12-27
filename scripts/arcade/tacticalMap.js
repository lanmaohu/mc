import { mapFor } from '../sky/maps.js';
import { islandTiles } from '../sky/mapPreview.js';
import { FLAG_HOLD, FLAG_PRIZE, flagSite, onFlag } from '../sky/beacon.js';
import { PINGS } from '../sky/tactics.js';
import { bearing } from './motion.js';

const sites=['north','center','south'];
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
  const id=other?m.tactics.pingSite:p.ping?.until>m.time?p.ping.item:a.waypoint;
  const pin=id&&Object.hasOwn(PINGS,id)?'<span>'+(other?'队友 · ':m.size===2?'已发 · ':'')+PINGS[id]+' '+
    (id==='help'&&!other?'':bearing(p,target(m,id),yaw))+'</span>':'';
  const b=m.beacon;
  if(!b)return pin;
  const dir=b.wonAt?'':bearing(p,flagSite(m),yaw);
  if(id===b.site&&!b.wonAt)return pin+'<strong>⚑ '+flagText(m)+'</strong>';
  return pin+'<strong>⚑ '+(b.site==='north'?'北':'南')+'旗 '+dir+' '+flagText(m)+'</strong>';
}

// Deliberately render no enemy positions, even if the normal first-person
// snapshot includes them. Only real deck-level tiles count as bridges.
export function liveMap(m,yaw){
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
    '<path fill="#e3e8f6" d="'+bridges+'"/>'+islandTiles(map)+ring+
    '<g fill="#101c32" font-size="3.6" text-anchor="middle" font-weight="bold">'+bases+minerals+
    '<g fill="#c0d8ed" font-size="3.6"><text x="-12" y="-17">北钻</text><text x="-12" y="19">南钻</text></g></g>'+
    marker+pointer+'</svg>';
}

// Updating the map must never replace a button between touch down and up.
export function updateMap(a){
  if(a.page!=='shop'||a.market?.panel!=='pings')return;
  const el=a.el('.ca-atlas');
  if(!el)return;
  const svg=liveMap(a.m,a.yaw);
  if(el.html!==svg){el.innerHTML=svg;el.html=svg;}
  a.el('.ca-route-note').textContent=a.m.beacon?PINGS[a.m.beacon.site]+' · '+flagText(a.m):'';
}

export function mapSheet(a,btn){
  const {m}=a, duo=m.size===2;
  const wait=(m.tactics?.nextPing||0)>m.time;
  const alone=duo&&!m.players.some(p=>p.id!==m.me.id&&p.team===m.me.team&&!p.left);
  const note=!duo?'选择方向，再点一次取消导航':alone?'没有在场队友':wait?'标记冷却中…':'发给队友 · 5 秒后消失';
  const keys=duo?[...sites,'home','attack','help','enemy','diamond']:[...sites,'home','attack'];
  const buttons=keys.map(id=>btn((duo?'market/ping/':'market/pin/')+id,
    !duo&&id==='home'?'回家':!duo&&id==='attack'?'敌方基地':PINGS[id],
    !duo&&a.waypoint===id?'chosen':'',duo&&(alone||wait||!!a.pending))).join('');
  return {title:duo?'战术图 · 队伍标记':'战术图 · 导航',
    body:'<div class="ca-atlas-panel"><div><div class="ca-atlas"></div>'+
      '<small>▲ 自己　'+(duo?'● 队友　':'')+'白线为平桥，数字为矿量</small></div>'+
      '<div><strong class="ca-route-note"></strong><b>'+note+'</b><div class="ca-pin-grid">'+buttons+
      btn('market/list','‹ 商店')+'</div></div></div>'};
}
