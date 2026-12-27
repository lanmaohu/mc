import { RELICS, progress } from './campaign.js';
import { relicCost, relicLevel, relicText } from './relics.js';

const level=n=>['','一级','二级','三级'][n];
const card=body=>'<div class="ca-chapter">'+body+'</div>';
const row=body=>'<div class="ca-row">'+body+'</div>';
const seconds=(until,t)=>Math.max(0,Math.ceil((until-t)/1000))+' 秒';
const blessing={shield:'开场护盾 15 点，持续 20 秒',energy:'起始能量 20',skip:'已跳过'};

export function relicSheet(a,btn){
  const l=a.lobby,g=l.growth||{},sand=g.sand||0;
  const owned=progress(l.progress).relics;
  const id=owned.includes(a.relicChoice)?a.relicChoice:owned[0];
  const n=relicLevel(l,id),cost=relicCost(n);
  const title='法宝修炼 · 灵砂 '+sand;
  let body=card('<strong>今日有奖次数</strong><div>主线剩 '+(g.mainLeft??6)+' / 6　镜月洞剩 '+(g.mirrorLeft??2)+' / 2</div>'+
    '<div>普通、困难各关每日首次有效通关得 1 灵砂。北京时间零时重置。</div>'+
    '<small>开战前装备，最多两件。'+(g.mirrorTitle?'已获称号「镜月」':'')+'</small>');
  let foot=btn('relicBack','返回地图');
  if(!id)return {title,body:body+'<p>通过五行山可得第一件法宝。</p>',foot};
  const next=cost?' → '+level(n+1):' · 已满级';
  body+='<h3>'+RELICS[id]+'　'+level(n)+next+'</h3>'+card(
    '<strong>'+relicText(id,n)+'</strong>'+(cost?' → '+relicText(id,n+1)+
      '<div>需要 '+cost+' 灵砂'+(cost>sand?' · 还差 '+(cost-sand):'')+'</div>':''));
  if(id==='gold')body+=row(btn('gold',g.hideGold?'显示金箍配饰':'隐藏金箍配饰'));
  body+='<h3>已拥有 '+owned.length+' / 9</h3><div class="ca-relics">'+owned.map(k=>
    btn('relicPick/'+k,RELICS[k]+'<small>'+level(relicLevel(l,k))+'</small>',k===id?'chosen':'')).join('')+'</div>';
  if(cost)foot+=btn('upgrade/'+id,cost>sand?'灵砂不足':'用 '+cost+' 灵砂升级','gold',cost>sand||!l.growth);
  return {title,body,foot};
}

export function resultEvents(m,btn,pending){
  const s=m.journey,p=m.me,g=p.growth,side=s.mirror,captain=p.id===m.leader;
  if(s.phase!=='cleared'||!p.earnedStage)return '';
  let text='';
  if(g){
    const gain=(p.lastSand?.main||0)+(p.lastSand?.mirror||0);
    text+='<p><b>本次灵砂 +'+gain+'</b>　余额 '+g.sand+'　今日主线剩 '+(g.mainLeft??6)+' 次</p>';
  }
  if(s.wander?.until){
    const pick=p.blessing;
    return text+card('<strong>奇遇 · 云游仙人　'+seconds(s.wander.until,s.now)+'</strong>'+
      (pick?'<div>'+blessing[pick]+' · 等待队友选择</div>':
      '<div>下一主线关生效，超时自动跳过。</div>'+row(
        btn('blessing/skip','跳过','',pending)+btn('blessing/shield','护盾 15 · 20 秒','gold',pending)+
        btn('blessing/energy','能量 20','',pending))));
  }
  if(p.blessing&&p.blessing!=='skip')text+='<p>仙人赠礼 · 下一关'+blessing[p.blessing]+'</p>';
  if(!side)return text;
  if(!['available','voting'].includes(side.state)){
    const won=side.state==='won';
    return text+card('<strong>镜月洞 · '+(won?'破阵成功':side.reason==='镜阵超时'?'挑战超时':
      side.state==='skipped'?'已跳过':'挑战结束')+'</strong>　'+
      (won?'灵砂 +'+(p.lastSand?.mirror||0)+(g?.mirrorTitle?' · 称号「镜月」':''):'主线进度已保留'));
  }
  const vote=side.state==='voting',yes=vote&&side.votes.includes(p.id);
  const buttons=vote?(yes?'已同意，等待队友':side.ids.includes(p.id)?
    btn('vote/no','跳过','',pending)+btn('vote/yes','同意进入','gold',pending):'队伍投票中'):
    captain?btn('mirror/no','跳过','',pending)+btn('mirror/yes',m.players.filter(q=>q.online&&!q.left).length>1?'提议进入':'进入镜月洞','gold',pending):'等待队长提议';
  return text+card('<strong>隐藏关 · 镜月洞</strong>'+(vote?'　同意 '+side.votes.length+' / '+side.ids.length+'　'+seconds(side.until,s.now):'')+
    '<div>90 秒内找出有倒影的真身，击破三轮镜阵。误击扣 10 点生命。</div><small>主线已保存 · 今日有奖次数还剩 '+
    (g?.mirrorLeft??2)+' 次</small>'+row(buttons));
}
