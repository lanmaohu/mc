import { ROLES } from '../roles.js';
import { BASES,inZone } from '../sky/board.js';
import { catalog,quote } from '../sky/economy.js';
import { SKILLS } from '../sky/powers.js';
import { STAGES,RELICS } from './journey.js';
import { ISLAND } from './island.js';
import { COURSES } from './races.js';

export const modes={
  bed:['天空守床大战','1V1 / 2V2',2,4,'守住自己的床，搭桥进攻。长按挖掘 2.5 秒破床，再淘汰对方全队。10 分钟床消失，15 分钟决胜。'],
  siege:['怪兽围城','1–8 人',1,8,'守住中央核心。用金币造塔、布陷阱、修墙，每 5 波挑战牛魔王。清完一波可投票收队。'],
  island:['空岛生存','1–8 人',1,8,'从一棵树开始，用水和熔岩集石，搭桥去侧岛取种子。岛主离开会结束共建。岛屿和各自的背包独立保存。'],
  floors:['TNT 地板大战','2–8 人',2,8,'踩过的地板 0.8 秒后消失。三层地板，全局仅可补跳 3 次。撑到最后一人获胜。'],
  race:['方块跑酷','1–8 人',1,8,'按顺序经过每道金旗，6 分钟内冲线。掉落回到上一旗，计时继续。断线后转为练习。'],
  journey:['西游副本','1–4 人',1,4,'挑战七位首领，每关有两次复活。首通解锁印记与称号，法宝只在副本生效。']
};
const team=t=>t==='red'?'☀ 红日':'☾ 蓝月';
const avatar={steve:'▦',wukong:'☀',bajie:'♨',shaseng:'☾',tangseng:'✦'};
const material={wood:'原木',plank:'木板',bridge:'桥块',sapling:'树苗',grass:'草方块',stone:'石头',water:'水源',lava:'熔岩',seed:'种子',crop:'作物'};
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
function islandProgress(s){
  return s?'采石 '+s.mined+' · 搭桥 '+s.bridges+' · 种植 '+s.planted+(s.blueprint?' · 已解锁云顶树屋':''):'新岛 · 一棵树和起步箱';
}
const title=(mode,opts)=>modes[mode][0]+(mode==='bed'?' · '+opts.size+'V'+opts.size+(opts.variant==='magic'?' 神通':' 经典'):mode==='race'?' · '+COURSES[opts.course].name:'');
function rules(mode,o){
  return note(modes[mode][4]+(mode==='bed'?(o.variant==='magic'?' 启用角色神通、特殊道具和团队强化。':' 角色只换外观。')+(o.size===2?' 双人同队共享一张床和强化。':''):''))
    +line('◆ '+modes[mode][1]+'　开局前保存原世界，比赛物品和积分独立');
}
function boardName(key){
  const [m,k,n]=key.split('-');
  if(m==='bed')return title(m,{size:k,variant:n});
  if(m==='race')return COURSES[k].name+' · '+n+' 人';
  return modes[m][0]+(k?' · '+k+' 人':'');
}
const sheet=(title,body,foot='')=>({title,body,foot});
export function lobbySheet(a){
  const {lobby:l,page,opts:o,selected,mode}=a;
  const close=btn('close','返回世界'),back=btn('back','‹ 大厅');
  const busy=l.roomBusy;
  if(l.table){
    const t=l.table, mine=t.players.find(p=>p.id===l.id);
    const invite=t.phase==='invite',ready=t.phase==='ready',owner=t.players[0];
    let h=rules(t.mode,t);
    if(t.mode==='island')h+=line('岛主 '+esc(owner.name)+' · '+islandProgress(t.island));
    h+=t.players.map(p=>line(who(p)+(t.mode==='bed'?'　'+team(p.team):'')+'　'+(p.ready?'✓ 已准备':!p.accepted?'等待接受':'已加入')+
      (ready&&t.mode==='bed'&&t.size===2&&p.team!==mine.team?btn('swap/'+p.id,'换边'):'')
    )).join('');
    if(ready&&(t.variant==='magic'||t.mode==='journey')){
      h+=pills(ROLES.map(r=>[r.id,r.name]),'role',mine.role);
      h+=note(SKILLS[mine.role].name+' · '+SKILLS[mine.role].description);
    }
    const action=invite?mine.accepted?'等待好友…':btn('accept','接受邀请','gold'):ready?btn('ready',mine.ready?'取消准备':'准备','gold'):'正在保存原世界…';
    return sheet(title(t.mode,t),h,btn('cancel',invite&&!mine.accepted?'拒绝':'取消')+'<strong data-time></strong>'+action);
  }
  if(page==='stats'){
    const data=a.history;
    if(!data)return sheet('战绩榜','正在读取战报…',back);
    const h=Object.entries(data.boards).map(([key,items])=>'<h3>'+boardName(key)+'</h3>'+items.map(q=>
      line((q.self?'★ ':'')+'第 '+q.pos+' 名　'+esc(q.name)+'　'+(key.startsWith('race')?(q.score/100).toFixed(2)+' 秒':key.startsWith('bed')?q.score+' 胜 · 拆床 '+q.extra:key==='floors'?q.score+' 胜 · '+clock(q.extra):q.score+(key.startsWith('siege')?' 波':' 关')))).join('')).join('');
    return sheet('同房战绩 · 前十与我',(h||note('还没有上榜成绩'))+'<h3>我的空岛</h3>'+line(islandProgress(l.island))+
      '<h3>最近战报</h3>'+(data.recent.map(r=>line(modes[r.mode][0]+' · '+esc(r.label)+' · '+clock(r.ms)+'　'+esc(r.reason)+(r.ignore?' · 未计榜，'+esc(r.ignore):''))).join('')||note('尚无战报')),back);
  }
  if(page==='mode'){
    const max=mode==='bed'?2*o.size:modes[mode][3], min=mode==='bed'?max:modes[mode][2];
    let body='';
    if(mode==='bed'){
      body+=pills([[1,'1V1'],[2,'2V2']],'size',o.size)+pills([['classic','经典'],['magic','神通']],'variant',o.variant);
    }
    if(mode==='race')body+=pills(COURSES.map((v,i)=>[i,v.name+' · '+v.flags.length+' 旗']),'course',o.course);
    if(mode==='journey'){
      const p=l.progress;
      body+=pills([[0,'最高共同关'],...STAGES.slice(0,p?.unlocked||1).map((s,i)=>[i+1,s.name])],'chapter',o.chapter);
      if(p?.seals)body+=line(p.seals+' 枚印记 · '+p.titles.join(' · ')+' '+esc(p.skin));
    }
    if(mode==='island')body+=line('我的岛 · '+islandProgress(l.island));
    body+=rules(mode,o)+'<h3>同房好友　'+(selected.length+1)+' / '+max+'</h3>';
    body+=row(l.players.map(p=>btn('pick/'+p.id,who(p),selected.includes(p.id)?'chosen':'')).join('')||
      (min>1?'等一位好友进入同一房间':'可以直接单人开始'));
    const need=min-1-selected.length;
    return sheet(modes[mode][0],body,back+btn('create',busy?'本房进行中':need>0?'缺 '+need+' 人':selected.length?'邀请好友':'单人开始','gold',busy||need>0||!l.id));
  }
  const info=!a.mpClient.accountGame?'请登录联机后再进入小游戏':!a.available?'本房暂未开放小游戏':!l.id?'正在连接大厅…':busy?'本房进行中 · 其他玩家可继续在原世界游玩':'✓ 入场前保存原世界　·　房间继续运行';
  return sheet('☁ 云阙游乐场',line(info)+'<div class="ca-grid">'+
    Object.entries(modes).map(([k,[name,count,min]])=>btn('mode/'+k,
      '<span aria-hidden="true">'+({bed:'⚑',siege:'♜',island:'♣',floors:'▦',race:'➜',journey:'✦'})[k]+'</span><b>'+name+'</b><small>'+count+'　'+
      (busy?'进行中':k==='island'&&l.island||k==='journey'&&l.progress?.seals?'继续上次':min===1?'可单人':l.players.length?'可约战':'缺 1 人')+'</small>','ca-game '+k)).join('')+'</div>',close+btn('stats','战绩榜 · 最近战报','gold',!l.id));
}

const funds=p=>Object.entries(currency).map(([k,v])=>v+' '+p.bag[k]).join('　');
const owned=(bag,items,cmd,chosen)=>row(Object.keys(items).filter(k=>bag[k]).map(k=>btn(cmd+'/'+k,items[k]+' ×'+bag[k],k===chosen?'chosen':'')).join('')||'暂无物品');
export function playSheet(a){
  const m=a.m,p=m.me,close=btn('close','继续游戏');
  if(a.page==='exit')return sheet('离开这场比赛？',note(m.island?'将保留岛屿和岛内背包。岛主离开会结束共建。':'离开后不能再加入本局，原世界进度会保留。'),close+btn('exit','退出本局并返回','danger'));
  if(m.result){
    const r=m.report;
    return sheet(modes[m.mode][0]+' · '+esc(r.label),'<h3>'+esc(r.reason)+'</h3>'+line('用时 '+clock(r.ms)+'　击杀 '+r.kills+'　拆床 '+r.beds)+
      note((r.ignore?'未计入排行，'+esc(r.ignore)+'。':'')+'原世界进度已保留。')+note(sec(m.wait)+' 后返回'),
      btn('exit','返回世界')+(m.rematch?btn('again','换边再战 '+m.votes.length+'/'+m.players.length,'gold',m.votes.includes(p.id)):''));
  }
  if(a.page==='help')return sheet(title(m.mode,m),rules(m.mode,m)+note('WASD 或左摇杆移动，拖动画面转向。空格跳跃，Shift 蹲行。按 E 打开功能栏，Esc 关闭或退出。')+
    note(m.mode==='bed'?'基地一侧是铁金矿，另一侧找肥鱼商人。左键攻击、F 挖掘、右键放置、B 搭桥、V 神通。':m.island?'F 采集，右键放置，E 合成。':m.race?'蓝台往复，紫台亮两秒后消失一秒。':'长按攻击可连续挥击，切弓后蓄力一秒。'),close);
  if(m.mode==='bed'){
    if(a.page==='shop'){
      return sheet('肥鱼商店',line(funds(p))+'<div class="ca-stock">'+catalog(m).map(it=>{
        const q=quote(m,p,it.id,BASES[p.team].shop);
        return btn('buy/'+it.id,'<b>'+(it.team?'共享 · ':'')+it.name+(it.qty>1?' ×'+it.qty:'')+'</b>　'+it.price+' '+currency[it.currency]+
          '<small>'+it.description+' · '+(it.keep?'阵亡保留':'阵亡清空')+'</small><strong>'+esc(q.reason||'点击购买')+'</strong>','',!q.ok||!!a.pending);
      }).join('')+'</div>',close);
    }
    return sheet('本局背包',line(funds(p))+'<h3>建造材料</h3>'+owned(p.bag,build,'select',a.item)+
      '<h3>消耗品</h3>'+owned(p.bag,goods,'use')+note((p.sword?'强化近战':'基础近战')+' · '+(p.pick?'铁镐':'基础镐')+' · '+['无护甲','铁甲','钻石甲'][p.armor||0])+
      line('团队强化　'+(catalog(m).filter(it=>m.teams[p.team].upgrades[it.id]).map(it=>it.name).join(' · ')||'无')),close+btn('shop','商店'));
  }
  if(m.island){
    const s=m.island;
    return sheet('空岛工坊',line(islandProgress(s.progress))+(s.progress.blueprint?note(ISLAND.blueprint):'')+
      note('从起步箱取水源和熔岩，放进集石槽两端。每 4 秒生成石头。采 16 块石，向东搭桥 32 格去侧岛。')+
      '<h3>选择放置</h3>'+owned(p.bag,material,'select',a.item)+'<h3>合成</h3>'+
      row(btn('craft/plank','1 原木 → 4 木板')+btn('craft/bridge','2 木板 → 4 桥块')+btn('craft/sapling','1 木板 → 1 树苗'))+
      '<h3>起步箱 · 取出</h3>'+owned(s.chest,material,'take')+'<h3>存进箱子</h3>'+owned(p.bag,material,'store')+
      row(btn('do/seeds','领取种子')+btn('do/upgrade','16 石升级岛心')+btn('do/recover','找回起步物资')),close);
  }
  if(m.defense){
    return sheet('守城工事 · '+p.coins+' 金币',line('下一波　'+m.defense.entry.name+' · '+m.defense.preview.join('、'))+
      note('靠近蓝色塔基、道路上的棕色陷阱位或受损城墙。城墙建在面前两格。')+
      row(Object.entries({sword:'强化剑 20',bow:'强化弓 15',wall:'筑墙 5',repair:'修墙 3',core:'修核心 10',tower:'建箭塔 30',upgrade:'升塔 25',spikes:'尖刺 12',frost:'冰霜 15'}).map(([id,label])=>btn('do/'+id,label)).join(''))+
      line('击杀 '+p.kills+' · 修复 '+p.repairs+' · 救援 '+p.rescues)+
      (m.defense.phase==='rest'?row(btn('do/start','同意开波')+btn('do/stop','同意收队')):''),close);
  }
  if(m.journey){
    const s=m.journey;
    return sheet('第 '+s.stage+' 关 · '+STAGES[s.stage-1].name,note(STAGES[s.stage-1].tip)+line(p.progress.seals+' 枚印记 · '+p.progress.titles.join(' · '))+
      note(SKILLS[p.role].name+' · '+SKILLS[p.role].description)+
      '<h3>备战时佩戴一件法宝</h3>'+pills([['','卸下'],...p.progress.relics.map(k=>[k,RELICS[k]])],'equip',p.relic),close);
  }
}
const hold=(id,text)=>'<button data-hold="'+id+'">'+text+'</button>';
export function controls(a){
  const m=a.m,p=m.me,d=m.defense,j=m.journey,t=m.time;
  const rest=d?.phase==='rest';
  let top=btn('help','?')+btn('leave','退出'),actions='',gear='',info='',alert=m.news||'';
  const hp='♥ '+Math.max(0,Math.ceil(p.hp));
  let status=m.race?(t/1000).toFixed(2)+' 秒':clock(t);
  const others=m.players.filter(q=>q.id!==p.id&&!q.left&&q.team===p.team);
  if(m.mode==='bed'){
    const bed=k=>team(k)+(m.teams[k].bed?' ✓':' ✕');
    status+='　'+bed('red')+'　'+bed('blue');
    info=team(p.team)+' '+hp+'　'+funds(p);
    if(others.length)info+='<br>队友 '+others.map(q=>esc(q.name)+' '+(q.respawnAt?sec(q.respawnAt-t):q.out?'淘汰':'♥ '+q.hp)).join(' · ');
    gear+=btn('shop','商店')+btn('bag','背包')+btn('bridge',a.preview?.type==='bridge'?'确认搭桥':'搭桥');
    if(a.preview?.type==='bridge')gear+=btn('length','×'+a.n);
    actions+=hold('dig','挖掘')+btn('place',build[a.item]+' '+p.bag[a.item]);
    if(!m.teams[p.team].bed)alert='最后一命';
    if(t>720000&&!inZone(p,t))alert='圈外扣血！快回天宫';
    if(p.channel)alert=goods[p.channel.id]+' · '+sec(p.channel.start+(p.channel.id==='pearl'?1500:3000)-t);
    if(p.dig||p.mining){
      const k=p.dig||p.mining;
      alert=(p.dig?'拆床':'挖掘')+' '+Math.floor((t-k.start)*100/(k.duration||2500))+'%';
    }
    if(m.threat)alert='⚠ 有人在拆你的床！';
  }
  if(m.race){
    const r=p.race;
    status+='　'+COURSES[m.course].name+' ⚑ '+r.flag+'/'+COURSES[m.course].flags.length;
    info=(r.practice?'练习 · ':'')+(r.done?'已完赛':r.flag?'分段 '+(r.splits.at(-1)/100).toFixed(2)+' 秒'+(r.delta===null?'':(r.delta>0?' +':' ')+(r.delta/100).toFixed(2)):'朝金旗前进');
    gear+=btn('do/reset','回检查点');
  }
  if(m.floors){
    status+='　剩余 '+m.players.filter(q=>!q.eliminated&&!q.left).length+' 人';
    info='补跳 ×'+p.jumps+'　'+(t>=118000?'外圈收缩':'踩过 0.8 秒后坍塌');
  }
  if(m.island){
    status+='　空岛生存';
    info=islandProgress(m.island.progress);
    gear+=btn('gear','工坊');
    actions+=btn('do/mine','采集')+btn('place',material[a.item]+' '+(p.bag[a.item]||0));
  }
  if(d){
    status+='　第 '+d.wave+' 波 · '+d.entry.name+'　核心 '+d.core.hp;
    info=hp+'　'+p.coins+' 金　箭 '+p.arrows+'　'+(d.phase==='wave'?'在场 '+d.enemies.length:(rest?'休整':'备战')+' '+sec(d.until-t));
    gear+=btn('gear','工事')+hold('rescue','救援');
    if(rest)gear+=btn('do/start','开波')+btn('do/stop','收队');
    if(p.rescue)alert='救援中 '+sec(p.rescue.at-t);
  }
  if(j){
    status+='　'+STAGES[j.stage-1].name+'　'+j.boss.name+' '+j.boss.hp;
    info=hp+'　复活 ×'+p.revives+'　'+sec(j.until-t)+(j.stage===3?'　氧气 '+sec(p.oxygen):'');
    if(j.phase==='prepare')alert=STAGES[j.stage-1].tip;

    if(p.webUntil>t)alert='被困，近战两击破网！';
    gear+=btn('gear','法宝');
  }
  if(j||m.variant==='magic'){
    const skill=SKILLS[p.role];
    gear+=btn('skill',a.preview?.type==='skill'?'确认施放':p.skillAt>t?sec(p.skillAt-t):skill.name,'',p.skillAt>t);
  }
  if(p.bow||j)gear+=btn('switch',a.bow?'弓 '+(p.bag?.arrow??''):'近战');
  if(d||j||m.mode==='bed')actions+=hold('attack',a.bow?'蓄力':'攻击');
  actions+=hold('crouch','蹲')+hold('jump','跳'+(m.floors?' ×'+p.jumps:''));
  if(a.preview){
    gear+=btn('undo','取消');
    alert=a.preview.text;
  }
  if(d?.warnings[0]||j?.warnings[0])alert=(d||j).warnings[0].text;
  const dead=p.out||p.eliminated||p.race?.done;
  if(dead&&!j)alert=p.race?.finish?'冲线 '+(p.race.finish/100).toFixed(2)+' 秒':'已淘汰 · 等待结算';
  if(p.respawnAt||p.reviveAt)alert='即将复活 '+sec((p.respawnAt||p.reviveAt)-t);
  else if(p.hp<=0&&!dead)alert='等待救援或下一波';
  if(m.countdown>0)alert='准备出发　'+sec(m.countdown);
  if(m.paused)alert=m.recovery?'等待重连 '+sec(m.recovery):m.players.some(q=>!q.online&&!q.left&&!q.out&&!q.eliminated)?
    '比赛暂停 · 等待重连 '+sec(Math.min(...m.players.filter(q=>!q.online&&!q.left&&!q.out&&!q.eliminated).map(q=>q.remaining))):'继续比赛 '+sec(m.resume);
  if(j&&['failed','cleared'].includes(j.phase)){
    gear=j.phase==='failed'?btn('do/retry','重试本关','gold'):btn('do/next','下一关','gold');
    const reward=j.awards.find(r=>r.id===p.id);
    alert=reward?'首通 · '+reward.title+(reward.relic?' · '+RELICS[reward.relic]:''):j.reason;
    actions='';
  }
  return {status,info,alert:esc(a.hold||alert),top,actions:dead?'':actions,gear:dead&&!j?'':gear};
}
