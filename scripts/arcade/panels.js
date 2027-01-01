import {ruleStatus,ruleAlert,ruleHelp} from './ruleBattle.js';
import {workshopSummary} from './workshopView.js';
import {hallResult,hallRules} from './secretPanel.js';
import {thunderStatus} from './thunderView.js';
import {shieldStatus} from './bastionView.js';
import {cacheBuff,blastReady,cacheGuide} from './cacheView.js';
import {boonSummary} from './boonPanel.js';
import {eliteHint,blastHint,elitePreview} from './eliteView.js';
import { endlessGear, endlessStatus, endlessTip, floorPanel, lampHint } from './endlessPanel.js';
import { seasonPanel, seasonResult } from './seasonPanel.js';
import { MAP_IDS, MAPS } from '../sky/maps.js';
import { mapPreview } from '../sky/mapPreview.js';
import { DUTIES, wrapStrength, rushHint } from '../sky/defense.js';
import { challengeHint, challengeGoal, retryHint } from './challenges.js';
import { trainingHint } from '../sky/training.js';
import { warningHint } from './journeySafety.js';
import { threatened } from './bosses.js';
import { relicLevel, relicText } from './relics.js';
import { relicSheet, resultEvents } from './relicPanel.js';
import { campaignMap, mapState } from './campaignPanel.js';
import { ROLES } from '../roles.js';
import { seriesRules, seriesPanel, seriesHud, friendlyHistory } from './seriesPanel.js';
import { reportReason } from './battleStrip.js';
import { marketSheet } from './market.js';
import { bedGuide } from './tacticalMap.js';
import { bearing } from './motion.js';
import { dojoEntry, dojoPanel, dojoStatus, dojoAlert } from './dojoPanel.js';
import { dojoName } from './dojo.js';
import { comboHint, comboRule } from './combo.js';
import { inZone } from '../sky/board.js';
import { catalog } from '../sky/economy.js';
import { SKILLS } from '../sky/powers.js';
import { STAGES,RELICS } from './journey.js';
import { limits } from './touchLayout.js';

const art={bed:new URL('./art/sky.svg',import.meta.url).href,journey:new URL('./art/temple.svg',import.meta.url).href};

export const modes={
  bed:['天空守床大战','1V1 / 2V2',2,4,'守住自己的床，搭桥进攻。长按挖掘 2.5 秒破床，再淘汰对方全队。10 分钟床消失，15 分钟决胜。'],
  journey:['西游副本','1–4 人',1,4,'挑战七位首领，每关有两次复活。首通解锁印记与称号，法宝只在副本生效。']
};
const team=t=>t==='red'?'☀ 红日':'☾ 蓝月';
const avatar={steve:'▦',wukong:'☀',bajie:'♨',shaseng:'☾',tangseng:'✦'};
const currency={iron:'铁',gold:'金',diamond:'钻石',emerald:'绿宝石'};
const build={cloud:'云块',wood:'云木',stone:'云石'};
const goods={heal:'恢复',pearl:'回云珠',veil:'短隐',double:'二段跳',fireball:'火焰弹',tnt:'TNT'};
export const sec=t=>Math.ceil(Math.max(0,t)/1000)+' 秒';
const clock=t=>Math.floor(t/60000)+':'+String(Math.floor(t/1000)%60).padStart(2,'0');
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export const btn=(key,label,style='',disabled=false)=>'<button type="button" data-k="'+esc(key)+'" class="'+style+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
const row=s=>'<div class="ca-row">'+s+'</div>';
const line=s=>'<div class="ca-line">'+s+'</div>';
const pills=(list,cmd,val)=>row(list.map(([id,label])=>btn(cmd+'/'+id,label,id===val?'chosen':'')).join(''));
const note=s=>'<p>'+s+'</p>';
const role=id=>ROLES.find(v=>v.id===id)?.name||'普通角色';
function who(p){
  return '<b class="ca-face">'+(avatar[p.role]||'▦')+'</b> '+esc(p.name)+' · '+role(p.role);
}
const title=(mode,opts)=>modes[mode][0]+(mode==='bed'?' · '+opts.size+'V'+opts.size+(opts.variant==='magic'?' 神通':' 经典'):'');
const practiceModes={solo:'单挑电脑',ally:'电脑做队友',duo:'好友组队'};
const levels={easy:'简单',normal:'普通',hard:'困难'};
const training=o=>practiceModes[o.practice]+' · '+levels[o.difficulty];
function rules(mode,o){
  if(o.workshop)return workshopSummary(o.workshop)+note('长按挖掘 '+o.workshop.rules.digMs/1000+' 秒拆床，淘汰对方全队获胜。');
  if(o.secret)return line('听雷殿 · 隐藏挑战　1–4 人')+note('全员同意后出发。180 秒内降伏鸣雷大王，每人 2 次复活。失败保留主线进度。');
  if(o.dojo)return line('练习 · '+dojoName(o.dojo)+' · 30 秒')+note('这次只练一招，不扣正式复活次数，不改变进度或奖励。');
  if(o.endlessStart)return note((o.strategy?'奇策无尽 · ':'无尽挑战 · ')+(o.endlessStart===1?'正式计榜':'练习不计榜')+' · 从第 '+o.endlessStart+' 层出发。每人有 2 次基础复活，任一队员退出即全队结算。');
  return (o.practice?line('练习 · '+training(o)+'　'+(o.practice==='ally'?'一人一电脑':o.practice==='duo'?'两位好友':'一人')+' 对 '+o.size+' 台电脑。胜场单独计算。'):'')+note(modes[mode][4]+(mode==='bed'?(o.variant==='magic'?' 启用角色神通、特殊道具和团队强化。':' 角色只换外观。')+(o.size===2?' 双人同队共享一张床和强化。':''):''))
    +(mode==='bed'&&o.variant==='magic'?note('云旗争夺 · 45 秒首开，随后每 90 秒南北钻岛轮换。独占旗圈 5 秒，离旗心最近的队员得到 2 钻石。'):'')
    +line('◆ '+modes[mode][1]+'　开局前保存原世界，比赛物品和积分独立');
}
function boardName(key){
  const [m,k,n]=key.split('-');
  if(m==='practice')return '练习 · '+training({practice:k,difficulty:n})+(key.endsWith('magic')?' · 神通':' · 经典');
  if(m==='bed')return title(m,{size:k,variant:n});
  return modes[m][0]+(key.endsWith('-hard')?' · 困难':' · 普通')+(k?' · '+k+' 人':'');
}
const dutyNote={
  builder:'建筑师 · 首次出发多 4 云块',
  raider:'突击手 · 挖普通桥块用时减少 10%',
  guard:'守卫 · 自家有床时，基地内受到的近战和箭伤再减 10%'
};
const sheet=(title,body,foot='')=>({title,body,foot});
export function lobbySheet(a){
  const {lobby:l,page,opts:o,selected,mode}=a;
  const close=btn('close','返回世界'),back=btn('back','‹ 大厅');
  if(l.table){
    const t=l.table, mine=t.players.find(p=>p.id===l.id);
    const invite=t.phase==='invite',ready=t.phase==='ready';
    let h=(!t.secret&&!t.endlessStart&&t.mode==='journey'&&t.chapter?line((t.difficulty==='hard'?'困难':'普通')+' · '+STAGES[t.chapter-1].name):'')+(t.mode==='bed'&&t.mapId?'':rules(t.mode,t));
    if(t.workshop)h=rules(t.mode,t);
    if(t.mode==='bed'&&t.mapId){
      h+=line((t.intro?'首次简单练习 · ':t.mapChoice==='random'?'随机抽中 · ':'指定地图 · ')+MAPS[t.mapId].name+(t.practice?' · '+training(t):''));
      if(t.bestOf===3)h+=line('好友三局两胜 · 逐局换边')+note(seriesRules);
      if(ready)h+='<h3>选择分工 · 可与队友相同</h3>'+
        pills([['','不选'],...Object.entries(DUTIES)],'duty',mine.duty||'')+
        note(dutyNote[mine.duty]||'建筑师多带云块，突击手拆桥更快，守卫在家减伤。');
    }
    if(ready)h+=note('已准备 '+t.players.filter(p=>p.ready).length+' / '+t.players.length);
    h+=t.players.map(p=>line(who(p)+(t.mode==='bed'?'　'+team(p.team)+(DUTIES[p.duty]?' · '+DUTIES[p.duty]:''):'')+'　'+(p.ready?'✓ 已准备':!p.accepted?'等待接受':'已加入')+
      (ready&&t.mode==='bed'&&t.size===2&&p.team!==mine.team?btn('swap/'+p.id,'换边'):'')
    )).join('');
    if(ready&&(t.variant==='magic'||t.mode==='journey')){
      h+=pills(ROLES.map(r=>[r.id,r.name]),'role',mine.role);
      h+=note(SKILLS[mine.role].name+' · '+SKILLS[mine.role].description);
      if(t.mode==='journey')h+=line(talent[mine.role]);
    }
    if(t.mode==='bed'&&t.mapId)h+=mapPreview(t.mapId)+(t.workshop?'':rules(t.mode,t));
    const action=invite?mine.accepted?'等待好友…':btn('accept','接受邀请','gold'):ready?btn('ready',mine.ready?'取消准备':'准备','gold'):'正在保存原世界…';
    return sheet(title(t.mode,t),h,btn('cancel',invite&&!mine.accepted?'拒绝':'取消')+'<strong data-time></strong>'+action);
  }
  if(page==='workshop')return a.workshop.sheet();
  if(page==='stats'){
    const data=a.history;
    if(a.requestError)return sheet('战绩榜',line('读取失败，请检查网络后再试。'),back+btn('stats','重试','gold'));
    if(!data)return sheet('战绩榜','正在读取战报…',back);
    const h=Object.entries(data.boards).filter(([key])=>/^(bed|practice|journey)-/.test(key)).map(([key,items])=>
      '<h3>'+boardName(key)+'</h3>'+items.map(q=>line((q.self?'★ ':'')+'第 '+q.pos+' 名　'+esc(q.name)+'　'+
        (!key.startsWith('journey')?q.score+' 胜 · 拆床 '+q.extra:q.score+' 关'))).join('')).join('');
    const recent=data.recent.filter(r=>Object.hasOwn(modes,r.mode)).slice(0,10);
    const floorsFor=(all,name)=>Object.entries(all||{}).map(([size,rows])=>'<h3>'+name+' · '+size+' 人</h3>'+
      rows.map(q=>line((q.self?'★ ':'')+'第 '+q.pos+' 名　'+esc(q.name)+'　通过 '+q.floor+' 层 · '+clock(q.elapsed))).join('')).join('');
    return sheet('同房战绩 · 前十与我',seasonPanel(data.season,a.seasonTab,btn)+friendlyHistory(data.friendly)+
      (data.thunder?.length?'<h3>听雷殿 · 个人战报</h3>'+data.thunder.map(r=>'<h4>'+resultLabel(r)+'</h4>'+report(r)).join(''):'')+
      floorsFor(data.endless,'无尽挑战')+floorsFor(data.strategy,'奇策无尽')+
      (data.season?'<h3>历史战绩</h3>':'')+(h||note('还没有上榜成绩'))+
      '<h3>最近战报</h3>'+(recent.map(r=>'<h4>'+(r.group?.startsWith('practice-')?boardName(r.group):modes[r.mode][0])+' · '+resultLabel(r)+'</h4>'+report(r)).join('')||note('尚无战报')),back);
  }
  if(page==='relics')return relicSheet(a,btn);
  if(page==='mode'){
    const max=o.practice?(o.practice==='duo'?2:1):mode==='bed'?2*o.size:modes[mode][3], min=mode==='bed'?max:modes[mode][2];
    let body='';
    if(mode==='bed'){
      if(o.practice){
        body+=pills(Object.entries(practiceModes),'practice',o.practice)+pills(Object.entries(levels),'difficulty',o.difficulty);
        body+=note({easy:'采矿购块，搭桥慢攻。适合练习建造。',normal:'包床抢矿，遇袭回防。留意两侧钻石岛。',hard:'绕路、射箭、拆桥与爆破。提前备好材料。'}[o.difficulty]);
      }else{
        body+=pills([[1,'1V1'],[2,'2V2']],'size',o.size)+
          pills([[1,'单局'],[3,'三局两胜']],'bestOf',o.bestOf||1);
        if(o.bestOf===3)body+=note(seriesRules);
      }
      body+=pills([['classic','经典'],['magic','神通']],'variant',o.variant);
      const intro=o.practice&&o.difficulty==='easy'&&l.firstEasy;
      const map=intro?'palace':o.mapChoice||'random';
      body+=intro?line('首次简单练习 · 固定云海天宫'):pills([['random','随机'],...MAP_IDS.map(id=>[id,MAPS[id].name])],'mapChoice',map);
      body+=mapPreview(map);
      if(!intro&&o.practice==='duo'&&o.difficulty==='easy')body+=note('若队友首次简单练习，本局固定为云海天宫。');
    }
    const locked=mode==='journey'&&!!mapState(a).reason;
    if(mode==='journey')body+=campaignMap(a,btn)+row(btn('relics','法宝修炼 · 灵砂 '+(l.growth?.sand||0)));
    body+=rules(mode,o);
    if(max>1)body+='<h3>同房好友　'+(selected.length+1)+' / '+max+'</h3>';
    if(max>1)body+=row(l.players.map(p=>btn('pick/'+p.id,who(p)+(o.secret?(p.hallOpen?' · 已解锁':' · 未解锁'):''),selected.includes(p.id)?'chosen':'')).join('')||
      (min>1?'等一位好友进入同一房间':'可以直接单人开始'));
    const need=min-1-selected.length;
    if(max>1&&selected.length>=max-1)body+=note('本局名额已满，取消选择后可以换人。');
    if(a.requestError)body+=line('未能更新房间，请刷新后重新邀请。')+btn('refresh','刷新房间');
    return sheet(modes[mode][0],body,back+btn('create',need>0?'缺 '+need+' 人':selected.length?'邀请好友':o.secret?'挑战听雷殿':o.practice?'开始练习':'单人开始','gold',need>0||!l.id||a.requestError||locked));
  }
  const offline=!a.mpClient.accountGame;
  const pending=!l.id||!!a.requestError;
  const n=l.players.length;
  const info=offline?'请先登录并进入联机房间。单机世界的进度不会带入比赛。':
    !a.available?'本房暂未开放小游戏。':a.requestError?'无法获取房间信息，请检查连接后重试。':
    !l.id?'正在读取好友与进度…':
    '同房有 '+(l.activeGames||0)+' 场对局　·　'+(n?'可邀请 '+n+' 位好友，本局最多邀 '+Math.min(n,3)+' 人':'暂无可邀请的好友，可人机练习或单人闯关')+
    '。入场前自动保存主世界。大厅内仍会受到伤害。';
  const stats=btn('stats','战绩榜','',pending);
  const cards=Object.entries(modes).map(([id,[name,count]])=>{
    const bed=id==='bed',action=bed?'邀请好友':l.progress?.cleared?.length?'继续冒险':'开始冒险';
    const invite=btn('mode/'+id,action,bed&&!n?'':'gold',pending);
    const train=bed?btn('train','人机练习',n?'':'gold',pending):'';
    const next=STAGES[(l.progress?.unlocked||1)-1]||STAGES[0];
    const progress=pending?'':bed?'真人 '+(l.wins||0)+' 胜':'普通 '+(l.progress?.cleared?.length||0)+' / 7';
    const text=bed?'采矿换装备，横跨云桥。先拆掉敌人的床，再击败全队。':
      l.progress?.cleared?.length===7?'普通七关已通。挑战困难、补星，或从无尽第一层冲榜。':
      '下一站 · '+next.name+'。'+next.tip+'。';
    return '<div class="ca-card '+id+'"><div class="ca-art"><img alt="" src="'+art[id]+'">'+
      '<b>'+(bed?'对战':'合作')+'　·　'+count+'</b></div><div class="ca-copy"><div class="ca-row"><b>'+name+'</b>'+
      '<strong>'+progress+'</strong></div>'+note(text)+'<div class="ca-choose">'+(n?invite+train:train+invite)+
      '</div>'+(bed&&a.workshopAvailable?btn('workshop','AI 创造工坊','',pending):'')+'</div></div>';
  });
  return {title:'云阙游乐场',menu:stats+btn('settings','操作设置')+close,
    body:line(info+(offline?btn('login','返回登录'):a.requestError?btn('refresh','重试','gold'):''))+
    '<div class="ca-grid">'+cards.join('')+'</div>'};
}

function resultLabel(r){
  return esc(r.label)+(r.mode==='bed'&&r.reason?' · '+esc(reportReason(r)):'');
}

function report(r,short=false){
  const items=r.mode==='bed'?
    [['击杀',r.kills],['死亡',r.deaths],['拆床',r.beds],['伤害',r.damage],['资源',r.resources]]:
    [['伤害',r.damage],['治疗',r.healing],['承伤',r.taken],['救援',r.rescues],['复活',r.revives]];
  const tally=[['用时',clock(r.ms)],...items].map(([name,value])=>
    '<span><b>'+esc(value??'—')+'</b>'+name+'</span>').join('');
  const reward=r.secret?(r.rewards?.length?line('首胜 · 踏雷行者 · 流云雷纹'):''):r.mode==='journey'?line('首通奖励　'+(r.rewards?.map(g=>[g.title,RELICS[g.relic],g.skin].filter(Boolean).map(esc).join(' · ')).join('，')||'本局未新增')):'';
  const level=!short&&r.chapter?line((r.difficulty==='hard'?'困难':'普通')+' · '+STAGES[r.chapter-1].name+'　'+'★'.repeat(r.stars||0)):'';
  return level+'<div class="ca-tally">'+tally+'</div>'+(r.flags?line('夺旗 '+r.flags+' 次 · 获得 '+2*r.flags+' 钻石'):'')+
    (r.combos?line('近远合击 '+r.combos+' 次'):'')+reward+
    (r.mode==='bed'?'':note(esc(r.reason)))+(r.season?seasonResult(r):r.ignore?note('未计入排行，'+esc(r.ignore)):'');
}

export function settingsSheet(a){
  const s=a.draft;
  const change=(name,label)=>{
    const [min,max]=limits[name];
    return '<div class="ca-setting"><b>'+label+'</b>'+
      btn('dec/'+name,'−<span class="ca-sr">减少'+label+'</span>','',s[name]<=min)+
      '<strong>'+s[name]+'%</strong>'+btn('inc/'+name,'＋<span class="ca-sr">增加'+label+'</span>','',s[name]>=max)+'</div>';
  };
  return sheet('操作设置 · '+(a.wide?'横屏':'竖屏'),row('操作习惯　'+btn('hand/left','左手',s.left?'chosen':'')+btn('hand/right','右手',!s.left?'chosen':''))+
    change('size','按钮大小')+change('stick','摇杆灵敏度')+change('look','转向灵敏度')+
    row(btn('toggle/quiet',s.quiet?'低动效 · 已关闭闪烁':'完整动效',s.quiet?'chosen':'')+
      btn('toggle/assist','西游触屏辅助瞄准 · '+(s.assist?'开':'关'),s.assist?'chosen':''))+
    line(a.layoutHint||'横屏和竖屏分别记忆。辅助瞄准在守床和首领分身时自动停用。')+
    row(btn('arrange','拖动布局')+btn('defaults','恢复默认')),btn('cancelSettings','取消')+btn('apply','保存布局','gold'));
}

export function editorSheet(){
  const labels={attack:'攻击',jump:'跳跃',crouch:'下蹲',dig:'挖掘',place:'放置',shop:'商店法宝',
    bag:'背包',bridge:'搭桥',skill:'技能',switch:'切换',length:'长度',undo:'取消',joy:'摇杆'};
  return '<div class="ca-edit-head">'+btn('undoLayout','取消')+'<b>拖动布局</b>'+btn('keepLayout','完成','gold')+'</div>'+
    '<div class="ca-edit-tip">拖动或用方向键移动。放到另一按键上可交换位置。</div><div class="ca-aim"></div>'+
    Object.entries(labels).map(([id,t])=>'<button class="ca-slot" data-slot="'+id+'">'+t+'</button>').join('');
}

const funds=p=>Object.entries(currency).map(([k,v])=>'<span class="ca-resource">'+v+' '+p.bag[k]+'</span>').join(' ');
const owned=(bag,items,cmd,chosen)=>row(Object.keys(items).filter(k=>bag[k]).map(k=>btn(cmd+'/'+k,items[k]+' ×'+bag[k],k===chosen?'chosen':'')).join('')||'暂无物品');
const talent={
  steve:'每关 12 块材料，搭六格桥耗 4 块。大招放置 15 秒箭塔。',
  bajie:'生命上限 130。大招嘲讽周围小怪并减伤 50%，持续 8 秒。',
  shaseng:'常驻减伤 10%。大招为全队提供 40 点护盾，持续 12 秒。',
  wukong:'近战伤害 +15%。大招召唤两个分身助战 10 秒。',
  tangseng:'治疗量 +20%。大招半血复活一名队友。单人耗尽复活后可满能自救一次。'
};
function teamOptions(m,p){
  const friends=m.players.filter(q=>!q.left&&q.id!==p.id);
  return friends.length?'<h3>队伍</h3>'+friends.map(q=>line(esc(q.name)+'　'+(q.online?'♥ '+q.hp:'重连 '+sec(q.remaining))+
    (q.id===m.leader?' · 队长':m.leader===p.id&&q.online?btn('handover/'+q.id,'移交队长'):''))).join(''):'';
}
const atSlot=(slot,k,label,style='',disabled=false)=>btn(k,label,style,disabled).replace('<button','<button data-slot="'+slot+'"');
function starRows(m){
  const s=m.journey;
  return [m.me,...m.players.filter(q=>q.id!==m.me.id)].map(q=>{
    const r=q.starResult;
    if(!r)return '';
    const mine=q.id===m.me.id;
    const check=(ok,label)=>'<div>'+(ok?'✓ ':'◇ ')+esc(label)+'</div>';
    return '<div class="ca-chapter"><strong>'+esc(mine?'本人':q.name)+'　'+
      '★'.repeat(r.stars)+'☆'.repeat(3-r.stars)+'</strong>'+
      (mine?'　历史最佳 '+r.best+' 星':'')+
      check(r.clear,'击败'+s.boss.name)+check(r.clean,'本人没有倒地')+
      check(r.challenge,r.progress)+(r.reason?'<small>'+esc(r.reason)+
        (mine&&!r.challenge?'。'+retryHint(s.stage):'')+'</small>':'')+'</div>';
  }).join('');
}

export function playSheet(a){
  const m=a.m,p=m.me,close=btn('close','继续游戏');
  if(a.page==='exit')return sheet('离开这场比赛？',note(m.series?'退出将判我方整场系列赛负，不能重新加入。':m.endless?'退出将为所有队员结算。未完成的层不计入成绩。':'离开后不能再加入本局，原世界进度会保留。'),close+(m.workshop?.mine?btn('returnWorkshop','退出并回工坊'):'')+btn('exit','退出并返回世界','danger'));
  if(m.series&&(m.result||m.stage==='interval'))return seriesPanel(m,btn);
  if(m.dojo)return dojoPanel(a,btn);
  if(m.result&&m.endless){
    const e=m.endless;
    return sheet((e.strategy?'奇策无尽 · ':'无尽挑战 · ')+(e.practice?'练习结束':'本次战绩'),
      line(esc(m.result.reason))+line((e.practice?'起点 '+e.start+' 层 · 完成 '+(e.completed-e.start+1)+' 层':'最高通过 '+e.completed+' 层')+
        ' · 战斗 '+clock(e.elapsed))+note((e.practice?'练习不计榜。':'同房按人数分别排行，成绩以完整层为准。')+sec(m.wait)+' 后自动返回。'),
      btn('exit','返回世界')+btn('returnLobby','回大厅','gold'));
  }
  if(m.result){
    const r=m.report;
    const retry=m.mode==='bed'&&m.practice&&m.canRetryPractice!==false&&!m.result.abort;
    const info=retry?line(training(m)+' · '+(m.variant==='magic'?'神通':'经典')+' '+m.size+'V'+m.size+
      ' · 同配置重试还剩 '+sec(m.wait)+(m.practice==='duo'?'，需好友重新同意':'')):'';
    const custom=m.workshop;
    const heading=custom?custom.name+(custom.version?' v'+custom.version:'')+' · 自定义 · 不计榜':m.secret?'听雷殿':modes[m.mode][0];
    return sheet(heading+' · '+resultLabel(r),info+report(r)+note('原世界进度已保留。'+sec(m.wait)+' 后自动返回。'),
      btn('exit','返回世界')+(custom?.mine?btn('returnWorkshop','回工坊改下一局'):btn('returnLobby','回大厅'))+(retry?btn('retryPractice',m.votes?.includes(p.id)?'已同意 · 等待好友':'同难度再来','gold',!(m.wait>0)||m.votes?.includes(p.id)):
        m.rematch?btn('again','换边再战 '+m.votes.length+'/'+m.players.length,'gold',m.votes.includes(p.id)):''));
  }
  if(a.page==='help')return sheet(title(m.mode,m),rules(m.mode,m)+ruleHelp(m)+note('WASD 或摇杆移动，拖动画面转向。空格跳跃，Shift 蹲行。按 E 打开功能栏，Esc 返回。')+
    note('长按攻击可连续挥击，切弓后蓄力一秒。V 预览技能，再次点击施放。')+
    (m.journey?note('C 切换第一或第三人称。备战时点就绪，全队就绪后 2 秒开战。'):'' )+
    (m.secret?note(hallRules):m.journey&&!m.endless?note(comboRule):'')+
    (trainingHint(m)?note('走近矿机采 4 铁 → 商人购买 16 云块 → 到桥头预览并长按搭桥。')+
      btn('lesson',a.skipTraining?'重看引导':'跳过引导'):'')+
    (m.mode==='bed'?note('按 M 或点地图、标记查看实时桥路。选目的地查看省料路线，双人点发给队友才下令。求援、敌人偷家可直接呼叫。神通夺旗或夺宝时站在地面圈内，双方争夺会清空进度，隐身不参与。'+(m.workshop?'中岛宝箱按本局时间表出现':'中岛宝箱在 1 分 40 秒、4 分 40 秒、7 分 40 秒出现')+'，站稳 3 秒取宝。爆破箭切到远程蓄力即可使用。')+
      note('基地一侧是铁金矿，另一侧找肥鱼商人。左键攻击、F 挖掘、右键放置、B 预览搭桥，再按住 B 或搭桥键连续建造。背包可包床、开防坠、存取资源。'):''),
    close+(m.workshop?.format===2?btn('perspective',a.view?.thirdPerson?'切到第一人称':'切到第三人称'):'')+btn('settings','操作设置'));
  if(m.mode==='bed'){
    if(a.page==='shop')return marketSheet(a,btn);
    return sheet('本局背包',line((MAPS[m.mapId]?.name||'云海天宫')+' · '+(dutyNote[p.duty]||'未选分工'))+line(funds(p))+'<h3>建造材料</h3>'+owned(p.bag,build,'select',a.item)+
      row(btn('edge','防坠 · '+(p.safeEdge?'开':'关'),p.safeEdge?'chosen':'')+btn('market/box','箱子')+btn('market/pings',m.size===2?'队友标记':'战术图'))+
      '<h3>包床 · 靠近自家床逐层预览</h3>'+row(Object.entries(build).map(([k,v],i)=>{
        const b=wrapStrength(m,p,k);
        return btn('wrap/'+k,(i+1)+' 层 '+v+'<small>补 '+b.needed+' 块 · '+b.bedMs/1000+' 秒/格</small>');
      }).join(''))+note('护床显示基础挖掘时长，镐和急迫可加快。每 90 秒中岛追加 2 颗绿宝石，满矿不再增加。')+
      '<h3>消耗品</h3>'+owned(p.bag,goods,'use')+note((p.sword?'强化近战':'基础近战')+' · '+(p.pick?'铁镐':'基础镐')+' · '+['无护甲','铁甲','钻石甲'][p.armor||0])+
      line('团队强化　'+(catalog(m).filter(it=>m.teams[p.team].upgrades[it.id]).map(it=>it.name).join(' · ')||'无')),btn('shop','商店'));
  }
  if(m.journey){
    const s=m.journey;
    if(a.page==='chapter'&&m.endless){
      const panel=floorPanel(a,btn);
      if(m.endless.boonUntil)panel.body+=elitePreview(m,m.endless.floor+Number(s.phase==='cleared'));
      return panel;
    }
    if(a.page==='chapter'&&m.secret)return hallResult(m,btn,report,a.pending);
    const heading=m.secret?'听雷殿 · 鸣雷大王':m.endless?'无尽 · 第 '+m.endless.floor+' 层':(s.hard?'困难':'普通')+' · 第 '+s.stage+' 关 '+STAGES[s.stage-1].name;
    if(s.phase==='mirror')return sheet('镜月洞 · 第 '+s.mirror.round+' 轮',
      line('击破脚下有倒影的真身。误击扣 10 点生命，并重新混排本轮。')+
      note('靠近挥剑，或切换弓箭，瞄准后蓄力 1 秒。此处仅可普攻。主线进度与仙人赠礼已保留。'),
      close+(m.leader===p.id?btn('do/leaveMirror','放弃挑战','danger'):''));
    if(a.page==='chapter'){
      const cleared=s.phase==='cleared', captain=p.id===m.leader;
      const why=!captain?'等待队长选择，可自行退出':(!m.retry?.ok?m.retry?.message:
        cleared&&s.stage<7&&!m.next?.ok?m.next?.message:'');
      const choosing=s.wander?.until||s.mirror?.state==='voting';
      const foot=btn('leave','退出')+(captain&&!choosing?btn('do/retry','重打本关','',!m.retry?.ok)+
        (cleared&&s.stage<7?btn('do/next','下一关','gold',!m.next?.ok):btn('finish','结算','gold',!m.retry?.ok)):'');
      return sheet(heading,line((cleared?'通关　'+'★'.repeat(p.starResult?.stars??s.stars??0):esc(s.reason))+
        (cleared&&!p.earnedStage?'　错过通关，可重打补关':''))+
        (!cleared&&m.players.length===1?dojoEntry(s.stage,btn,!!a.pending):'')+
        resultEvents(m,btn,!!a.pending)+(why?note(esc(why)):'')+starRows(m)+(m.report?report(m.report,true):'')+teamOptions(m,p),foot);
    }
    if(a.page==='rescue'){
      const fallen=m.players.filter(q=>q.online&&!q.left&&q.id!==p.id&&q.hp<=0&&(q.out||q.reviveAt));
      return sheet('选择复活的队友',row(fallen.map(q=>btn('revive/'+q.id,esc(q.name)+' · 半血复活','gold')).join('')||'没有可复活的队友'),close);
    }
    const items=p.loadout||[];
    return sheet(heading,(m.secret?note(hallRules):m.endless?endlessGear(m)+elitePreview(m,m.endless.floor):line('★ 击败首领　★ 本人未倒地　★ '+challengeGoal(s.stage))+note(STAGES[s.stage-1].tip))+line(role(p.role)+' · '+talent[p.role])+
      note(SKILLS[p.role].name+' · '+SKILLS[p.role].description)+
      (s.stage===4&&(!m.endless||m.endless.boss)&&['wukong','steve'].includes(p.role)?
        note('亲自命中有影子的真身后，分身和箭塔也能在 2 秒显形期内攻击它。'):'')+
      '<h3>法宝 '+items.length+' / 2'+(s.phase==='prepare'&&s.until-m.time>2000?'　点选装备或卸下':'　开战后锁定')+'</h3>'+
      '<div class="ca-relics">'+Object.entries(RELICS).map(([id,name])=>btn('equip/'+id,
        (items.includes(id)?'✓ ':'')+name+'<small>'+(m.secret&&id==='pill'?'固定 2 次复活 · 仅保留升级护盾':relicText(id,relicLevel(p,id)))+(p.progress.relics.includes(id)?'':' · 未解锁')+'</small>',
        items.includes(id)?'chosen':'',s.phase!=='prepare'||s.until-m.time<=2000||!p.progress.relics.includes(id)||!!a.pending)).join('')+'</div>'+
      note([p.progress.seals+' 枚印记',...p.progress.titles.map(esc),...(p.progress.skin?[esc(p.progress.skin)]:[])].join(' · '))+
      (p.honor?line('称号 · 踏雷行者　流云雷纹'+(p.wearCape?'已佩戴':'已收起')):'')+
      (!m.endless&&!m.secret?line(comboRule+(s.teamCombo?.readyAt>m.time?'　剩余 '+sec(s.teamCombo.readyAt-m.time):'')):'')+teamOptions(m,p),close);
  }
}
const clampPercent=n=>Math.min(100,Math.max(0,n));
const hold=(id,text)=>'<button data-hold="'+id+'">'+text+'</button>';
function journeyGuide(a){
  if(a.m.dojo)return '';
  const {m,yaw}=a,s=m.journey,p=m.me;
  if(m.secret){
    const {guide}=thunderStatus(m,yaw);
    return guide?'<strong>'+esc(guide)+'</strong>':'';
  }
  if(s.phase==='prepare'&&m.endless?.strategy)return '<span>强化 · '+boonSummary(p)+'</span>';
  if(s.phase==='prepare'&&m.endless?.lamps)return '<span>'+lampHint(m)+'</span>';
  if(s.phase==='prepare'&&!m.endless)return '<span>近远合击 · '+(s.count===1?'换武器':'两人接招')+' 4秒内</span>';
  if(s.phase!=='fight')return '';
  const friends=m.players.filter(q=>q.id!==p.id&&!q.left&&q.online);
  const fallen=friends.some(q=>q.hp<=0&&(q.reviveAt||q.out));
  const team=friends.filter(q=>q.hp>0);
  const web=team.find(q=>s.webs.some(w=>w.player===q.id&&w.hp>0));
  const cage=team.find(q=>s.mobs.some(e=>e.kind==='cage'&&e.player===q.id&&e.hp>0));
  const weak=team.filter(q=>q.hp<=q.maxHp*.35).sort((a,b)=>a.hp-b.hp)[0];
  const buddy=web||cage||weak;
  const assist=fallen&&p.role==='tangseng'&&p.energy>=100?'大招可救队友':
    buddy?(web?'帮忙破网':cage?'帮拆骨牢':'队友 ♥'+Math.ceil(weak.hp))+' '+bearing(p,buddy,yaw):'';
  const call=m.endless?(eliteHint(m)||lampHint(m,yaw)):comboHint(m);
  return (assist?'<span>'+assist+'</span>':'')+(call?'<strong>'+call+'</strong>':'');
}
export function controls(a){
  const m=a.m,p=m.me,j=m.journey,t=m.time;
  let top=btn('help','?')+btn('leave','退出'),actions='',gear='',info='',alert=m.news||'';
  const health=q=>'♥ '+Math.max(0,Math.ceil(q.hp))+(m.workshop?.format===2?'/'+(q.maxHp??100):'');
  const hp=health(p);
  let status=clock(t);
  const others=m.players.filter(q=>q.id!==p.id&&!q.left&&q.team===p.team);
  if(m.mode==='bed'){
    const bed=k=>team(k)+(m.teams[k].bed?' ✓':' ✕');
    status=m.series?seriesHud(m,status):status+'　'+bed('red')+'　'+bed('blue');
    if(m.workshop)status+='<span class="ca-custom"> · 自定义 · 不计榜 · '+esc(m.workshop.name)+(m.workshop.version?' v'+m.workshop.version:'')+'</span>';
    const shields=shieldStatus(m).trim(),perk=cacheBuff(m).trim();
    info=(m.practice?levels[m.difficulty]+'练习 ':'')+team(p.team)+' '+hp+'　'+funds(p)+(perk?'　<span class="ca-resource">'+perk+'</span>':'')+
      (shields?'　<span class="ca-resource">'+shields+'</span>':'');
    if(others.length)info+='<br>队友 '+others.map(q=>'<span class="ca-friend-name">'+esc(q.name)+'</span> '+(q.respawnAt?sec(q.respawnAt-t):q.out?'淘汰':health(q)+' '+['无甲','铁甲','钻甲'][q.armor||0]+(q.sword?' 强剑':' 剑')+(q.bow?' 弓':''))).join(' · ');
    const lesson=!a.skipTraining&&trainingHint(m,p,a.yaw);
    if(lesson&&!alert&&!a.preview){
      alert=[lesson.arrow,lesson.text,lesson.distance?lesson.distance+'格':'',lesson.seconds?lesson.seconds+'秒':''].filter(Boolean).join(' ');
    }
    const building=a.preview?.type;
    gear+=btn('shop','商店')+btn('bag','背包')+
      (building==='bridge'?hold('bridge','长按搭桥'):building==='wrap'?btn('bridge','确认包床'):btn('bridge','搭桥'));
    gear+=btn('length',a.n?'×'+a.n:'自动');
    if(!building)gear+=atSlot('undo','market/pings',m.size===2?'标记':'地图');
    if(p.loot&&t-p.loot.at<2400)alert='击杀缴获 · '+p.loot.iron+' 铁 '+p.loot.gold+' 金';
    const rush=rushHint(m);
    if(rush)alert=rush;
    if(m.tactics?.trigger&&!rush)alert=m.tactics.trigger;
    const debuff=p.slowUntil>t?['冰冻',p.slowUntil]:p.weakUntil>t?['虚弱',p.weakUntil]:m.blind?['失明',p.blindUntil]:null;
    info+=ruleStatus(m);
    if(debuff)info+='　'+debuff[0]+' '+sec(debuff[1]-t);
    actions+=hold('dig','挖掘')+btn('place',build[a.item]+' '+p.bag[a.item]);
    if(!m.teams[p.team].bed)alert='最后一命';
    if(t>720000&&!inZone(p,t,m))alert='圈外扣血！快回天宫';
    if(p.channel)alert=goods[p.channel.id]+' · '+sec(p.channel.start+(p.channel.id==='pearl'?1500:3000)-t);
    if(p.shieldHold&&!(m.bastion?.[p.shieldHold]?.shieldUntil>t))alert='床盾已消失 · 松开后再挖';
    if(p.dig||p.mining){
      const k=p.dig||p.mining;
      alert=(p.dig?'拆床':'挖掘')+' '+Math.floor((t-k.start)*100/(k.duration||2500))+'%';
    }
  }
  if(j){
    if(m.secret)status='鸣雷大王 '+j.boss.hp+' / '+j.boss.maxHp+'<meter min="0" max="'+j.boss.maxHp+'" value="'+j.boss.hp+'"></meter>';
    else if(m.dojo)status=dojoStatus(m);
    else if(m.endless)status=endlessStatus(m);
    else status+='　'+STAGES[j.stage-1].name+' · '+esc(j.boss.name)+' '+j.boss.hp+'<meter min="0" max="'+j.boss.maxHp+'" value="'+j.boss.hp+'"></meter>';
    info=hp+(m.dojo?'':'　复活 ×'+p.revives)+'　'+sec(j.until-t)+(j.stage===3?'　氧气 '+sec(p.oxygen):'');
    gear+=atSlot('length','perspective',a.view?.thirdPerson?'第一人称':'第三人称');
    if(j.phase==='prepare'){
      alert=m.secret?thunderStatus(m,a.yaw).status:m.endless?(j.mobs.some(e=>e.elite&&e.hp>0&&!e.guarded)?'':endlessTip(m)):challengeHint(j,p)||STAGES[j.stage-1].tip;
      const group=m.players.filter(q=>!q.left);
      const ready=group.filter(q=>j.readyIds?.includes(q.id)).length;
      const mine=j.readyIds?.includes(p.id);
      const locked=j.until-t<=2000;
      gear+=atSlot('bag','prepareNow',locked?'即将开战':mine?'已就绪':'就绪','gold',!!(locked||mine||a.pending||m.countdown));
      if(group.length>1)info+='　就绪 '+ready+'/'+group.length;
    }

    if(p.webUntil>t)alert='被困，近战两击破网！';
    if(j.phase==='mirror'){
      status='镜月洞 · 第 '+j.mirror.round+' / 3 轮';
      info=hp+'　'+sec(j.until-t);
      alert=p.mistakeUntil>t?'误击 −10 · 镜阵变换':j.mirror.ready>t?'破阵成功 · 镜阵变换':'找倒影 · 靠近攻击或切弓蓄力';
      gear+=btn('gear','镜阵');
    }else gear+=btn('gear',m.dojo?'练习':'法宝');
    if(j.phase==='fight'){
      const hint=m.secret?'':m.dojo?dojoAlert(m):m.endless?
        (j.mobs.some(e=>e.elite&&e.hp>0&&!e.guarded)?'':endlessTip(m)):challengeHint(j,p);
      if(hint)alert=hint;
      if(j.stage===6&&p.webUntil>t)info+='　破网 '+(2-(j.webs.find(w=>w.player===p.id)?.hp||2))+'/2';
      const solo=p.role==='tangseng'&&j.count===1;
      if(!m.dojo)gear+=atSlot('bag','ultimate',solo?(p.selfSaved?'已自救':'自救'):'大招',p.energy>=100?'gold':'',solo||p.energy<100);
      if(j.stage===6&&!(p.webUntil>t)&&p.webImmuneUntil>t)info+='　脱困保护 '+sec(p.webImmuneUntil-t);
      if(p.loadout?.includes('fan'))gear+=atSlot('bridge','fan',p.fanAt>t?sec(p.fanAt-t):'扇风','',p.fanAt>t);
      if(p.barriers?.length)info+='　盾 '+p.barriers.reduce((n,b)=>n+b.hp,0);
      if(p.tauntUntil>t)info+='　嘲讽 '+sec(p.tauntUntil-t);
      if(p.mistakeUntil>t)alert='击中分身！找有影子的真身';
      if(j.boss.enraged)status+=' 狂暴';
      if(j.boss.armorUntil>t&&!(j.boss.stunUntil>t))alert='击败小石人，破除硬甲';
      if(j.mobs?.some(e=>e.kind==='cage'&&e.player===p.id))alert='攻击骨牢脱困';
    }
    if(!m.dojo&&j.phase!=='mirror'&&Number.isFinite(p.energy))info+='　能量 '+Math.floor(p.energy)+'/100';
  }
  if((j&&j.phase!=='mirror')||m.variant==='magic'){
    const skill=SKILLS[p.role];
    gear+=btn('skill',a.preview?.type==='skill'?'确认施放':p.skillAt>t?sec(p.skillAt-t):skill.name,'',p.skillAt>t);
  }
  if(blastReady(m))gear+=btn('switch',a.bow?'爆破箭':'切爆破箭','gold');
  else if(p.bow||j)gear+=btn('switch',a.bow?'弓 '+(p.bag?.arrow??''):'近战');
  actions+=hold('attack',a.bow?'蓄力':'攻击');
  actions+=hold('crouch','蹲')+hold('jump','跳');
  if(a.preview){
    gear+=btn('undo','取消');
    alert=a.preview.text;
  }
  if(!m.secret&&j?.warnings[0]){
    const w=j.warnings[0];
    const seconds=Number.isFinite(w.at)?' '+(Math.max(0,w.at-t)/1000).toFixed(1)+'s':'';
    const danger=w.kind&&w.kind!=='transition'&&j.warnings.some(mark=>threatened(j,mark,p));
    alert=(danger?'快躲 · ':'⚠ ')+w.text+seconds;
  }
  if(j?.phase==='fight')alert=m.secret?thunderStatus(m,a.yaw).status:blastHint(m,a.yaw)||warningHint(j,p,a.yaw,t)||alert;
  if(m.threat)alert='⚠ 有人在拆你的床！';
  alert=ruleAlert(m)||alert;
  const dead=p.out||p.eliminated;
  if(dead)alert=m.follow?'已淘汰 · 跟随队友观战':'已淘汰 · 等待结算';
  if(p.respawnAt||p.reviveAt)alert='即将复活 '+sec((p.respawnAt||p.reviveAt)-t);
  else if(p.hp<=0&&!dead)alert='等待复活';
  if(m.mode==='bed'&&(p.respawnAt||p.hp<=0)){
    if(!m.teams[p.team].bed)alert='床已被摧毁 · '+alert;
    else if(m.threat)alert='⚠ 有人在拆床！ · '+alert;
  }
  if(m.countdown>0)alert=(m.mapId?MAPS[m.mapId].name+(DUTIES[p.duty]?' · '+DUTIES[p.duty]:''):'准备出发')+'　'+sec(m.countdown);
  if(m.paused)alert=m.recovery?'等待重连 '+sec(m.recovery):m.players.some(q=>!q.online&&!q.left&&(m.series||!q.out&&!q.eliminated))?
    '比赛暂停 · 等待重连 '+sec(Math.min(...m.players.filter(q=>!q.online&&!q.left&&(m.series||!q.out&&!q.eliminated)).map(q=>q.remaining))):'继续比赛 '+sec(m.resume);
  if(j&&!m.secret&&!m.dojo&&!m.endless&&['failed','cleared'].includes(j.phase)&&!m.paused){
    gear=btn('do/retry','重打本关','gold',m.retry?.ok===false);
    if(j.phase==='cleared'&&j.stage<7)gear+=atSlot('bag','do/next','下一关','gold',m.next?.ok===false);
    const reward=j.awards.find(r=>r.id===p.id);
    alert=reward?'首通 · '+reward.title+(reward.relic?' · '+RELICS[reward.relic]:''):j.reason;
    actions='';
  }
  if(a.page==='chapter'||a.page==='result'){gear=top=actions=alert='';}
  const charging=clampPercent((p.chargeMs||0)/10);
  const charge=a.bow?'<span style="width:'+charging+'%"></span><b>蓄力 '+(charging/100).toFixed(1)+' / 1 秒</b>':'';
  const guide=dead||p.hp<=0||p.respawnAt||m.paused||m.result||m.countdown?'':j?journeyGuide(a):bedGuide(a)+cacheGuide(m);
  return {status,info,guide,alert:esc(a.hold||alert),top,actions:dead?'':actions,gear:dead&&!j?'':gear,charge};
}
