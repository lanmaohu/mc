import { placesView } from './placeView.js';
import { natureView } from './natureView.js';
import { progressCard } from './questInterface.js';
import { road, emblems } from './questIllustrations.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { targetGuide } from './rallyView.js';

export const labels = {gate:'南门集合',bed:'我的床',death:'上次阵亡处'};
export const tabs = {siege:'守城',escort:'护送',home:'导航',nature:'寻景',arena:'竞技场',case:'收藏'};
const prizes = {cup:'守城奖杯',flag:'护送纪念旗'};
const number = n => Math.round(n*100)/100;

export function journey(panel,button,escape,time) {
  const {page,state:s,player,preview} = panel;
  if (page==='nature') return natureView(panel,button);
  if (page==='home') {
    const points = panel.points();
    const hints = {gate:'城堡尚未生成',bed:'还没有绑定床，用武器敲一下空床认主。',death:'还没有阵亡记录'};
    return '<section class="q-actions"><h2>'+emblems.gate+' 回家导航</h2><span>只指路，不传送</span>'+
      button('clear','清除目标','',!panel.target)+'</section>'+
      placesView(panel,button,escape)+
      Object.entries(labels).map(([key,label])=>{
        const guide = targetGuide(player.position,0,points[key]);
        const selected = key===panel.target;
        const status = guide ? guide.arrived ? '已到达' : guide.direction+' · '+guide.distance+' 格' : hints[key];
        return '<section class="q-actions"><b>'+label+'</b><span>'+status+'</span>'+
          button(key,selected?'正在导航':guide?'设为目标':'不可用',selected?'q-on':'',!guide || selected)+'</section>';
      }).join('')+'<p>床和阵亡处只有你能看见。水平 3 格内且高差不超过 2 格时，指引自动收起。</p>';
  }
  if (page==='arena') {
    const d = s.duel;
    const format = n=>n>0?'+'+n:n<0?'−'+Math.abs(n):'0';
    return '<section><h2>竞技场 · 上一局</h2>'+(d?'<p>'+escape(d.reason)+'</p><div class="q-stats">'+
      Object.entries({'造成伤害':number(d.dealt),'受到伤害':number(d.taken),'击杀':d.kills,'积分变化':format(d.net)})
        .map(([k,v])=>'<div>'+k+'<strong>'+v+'</strong></div>').join('')+'</div></section>'+
      '<section><h3>我造成的直伤</h3><div class="q-names">'+
      Object.entries({melee:'近战',arrow:'弓箭',throw:'投掷',counter:'反击'}).map(([k,v])=>
        '<span>'+v+' '+number(d.sources[k])+'</span>').join('')+'</div>'+
      '<p>只统计双方都在场内时直接命中的实际扣血。持续伤害、怪物和 TNT 不计入直伤。击杀与积分按场内结算。</p>':
      '<h3>还没有完成对局</h3><p>联机对局结束后，回来查看个人战报。</p>')+'</section>';
  }
  if (page==='escort') {
    const e = s.escort, last = s.trip;
    const phase = panel.dayNight.getPhaseInfo();
    const left = (0.6-panel.dayNight.timeOfDay)*panel.dayNight.dayDuration/0.6;
    const gate = panel.points().gate;
    const error = !s.won ? '尚未完成首次守城胜利' : phase.isNight || left<75 ?
      '等下一个清晨' : s.cooldown ? s.cooldown+' 秒后可重试' :
      !gate || player.position.distanceTo(gate)>5 ? '请先到南门 5 格内' : '';
    const trip = e ? '<div class="q-actions"><h3>肥鱼护送中</h3><span>'+e.count+'/4 人</span><b>'+e.hp+'/3 心 · '+time(e.seconds)+'</b></div>'+
      '<div class="q-track"><i style="left:'+e.percent+'%">◆</i></div><div class="q-stops"><b>南门</b><b>伏击 ①</b><b>伏击 ②</b><b>终点旗</b></div>'+
      '<p class="q-warn">'+(e.warn?'堵路 5 秒，请清障':e.wait?'靠近肥鱼才会继续，请回到 8 格内。':'已走 '+e.percent+'% · 第 '+e.wave+' 波')+'</p>'+
      (e.joined ? button('escortExit','退出护送','q-warn') : button('escortJoin',e.count>=4?'队伍已满':'加入护送','q-primary',e.count>=4)) :
      '<h3>把肥鱼送到林间的旗子旁</h3><div class="q-names"><span>限时 60 秒</span><span>1–4 人</span><span>'+
      (phase.isNight?'夜晚':'白天剩 '+time(Math.max(0,Math.floor(left))))+'</span></div>'+
      '<p>白天剩余至少 75 秒可出发。没守过城也可以加入队友的护送。</p>'+
      button('escortStart',error || '发起护送','q-primary',!!error || s.failed);
    return progressCard(s,'escort') + '<section><h2>'+emblems.escort+' 护送肥鱼</h2>'+road(e?.percent ?? 0)+trip+'</section>'+
      (last?'<section data-report tabindex="-1"><h3>队伍 · '+escape(last.reason)+'</h3><p>个人 · '+(last.credit?'护送成功 · 已解锁护送纪念旗':last.outcome==='win'?'未获纪念旗 · '+escape(last.miss || '本次未达到参与条件'):'本次护送已结束')+'</p></section>':'')+
      '<section><h3>一路同行</h3><p>全程 36–48 格，两次伏击各有两只怪。每漏过一只就会少一颗心。跟紧肥鱼，至少保住一颗心到达终点。</p>'+
      '<p>在 8 格内陪伴至少 5 秒或击败一只伏击怪，并陪肥鱼抵达。离队时倒计时继续，全部掉线可在 15 秒内重连。路线堵塞 12 秒会中止。</p></section>';
  }
  const u = s.unlocks || {};
  return '<section><h2>成就与收藏</h2><p>只改变外观。每款可以在这个世界陈列一件。</p></section>'+
    Object.entries(prizes).map(([item,name])=>{
      const placed = s.display?.[item], selected = preview?.item===item;
      return '<section><div class="q-actions"><b>'+emblems[item]+' '+name+'</b><span>'+(placed?'已陈列':u[item]?'已解锁':item==='cup'?'首次守城胜利后解锁':'首次护送成功后解锁')+'</span>'+
        (placed ? button('recall-'+item,'远程收回') : button('preview-'+item,'预览陈列','',!u[item]))+'</div>'+
        (selected ? '<div class="q-preview"><span>'+emblems[item]+'</span><b>↑ 你</b></div><p>落点在面前约 2 格 · '+
          [preview.point.x,preview.point.y,preview.point.z].join(' / ')+'。需要有支撑的空地，避开通路和保护区。</p><div class="q-actions">'+
          button('place','确认摆放','q-on')+button('cancel','取消')+'</div>':'')+'</section>';
    }).join('')+
    '<section class="q-actions"><b>'+emblems.title+' 南门守护者</b><span>'+(u.title?s.title?'佩戴中 · 下蹲和隐身时隐藏':'称号已解锁':'守城与护送各成功一次')+'</span>'+
    button(s.title?'removeTitle':'wear',s.title?'卸下':'佩戴','',!u.title)+'</section>';
}

function prop(item) {
  const root = new THREE.Group();
  const block = (x,y,w,h,d,color)=>{
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshLambertMaterial({color}));
    mesh.position.set(x,y,0); root.add(mesh);
  };
  block(0,0.07,0.64,0.14,0.46,0x533b29);
  if (item==='cup') {
    block(0,0.22,0.14,0.26,0.14,0xc68521);
    block(0,0.39,0.41,0.14,0.36,0xffb936);
    block(0,0.57,0.56,0.27,0.45,0xffdb59);
    block(0,0.73,0.63,0.06,0.5,0xffef95);
    for (const x of [-0.34,0.34]) block(x,0.56,0.14,0.14,0.1,0xfb9a30);
  } else {
    block(-0.25,0.5,0.07,1,0.07,0xd1ad5d);
    block(0.07,0.74,0.58,0.4,0.05,0x1d968a);
    block(0.06,0.74,0.17,0.17,0.08,0xffdb59);
  }
  return root;
}

export class JourneyModels {
  objects = new Map();
  constructor(scene) { this.scene = scene; }

  draw(exhibits=[],e) {
    const required = new Set();
    for (const p of exhibits) {
      const id = [p.item,p.x,p.y,p.z].join('/');
      required.add(id);
      if (this.objects.has(id)) continue;
      const mesh = prop(p.item);
      mesh.position.set(p.x,p.y-0.5,p.z);
      this.objects.set(id,mesh);
      this.scene.add(mesh);
    }
    for (const [id,mesh] of this.objects) if (!required.has(id)) {
      this.scene.remove(mesh);
      mesh.traverse(child=>{child.geometry?.dispose();child.material?.dispose();});
      this.objects.delete(id);
    }
    if (e && !this.fish) {
      this.fish = new THREE.Group();
      this.scene.add(this.fish);
      const marker = prop('flag');
      marker.children[0].visible = false;
      marker.scale.setScalar(0.65);
      marker.position.y = 1.38;
      this.fish.add(marker);
      new GLTFLoader().load(import.meta.env.BASE_URL+'models/feiyu.glb',({scene})=>{
        const box = new THREE.Box3().setFromObject(scene);
        const scale = 1.45/(box.max.y-box.min.y);
        const c = box.getCenter(new THREE.Vector3());
        scene.scale.setScalar(scale);
        scene.position.set(-c.x*scale,-box.min.y*scale,-c.z*scale);
        this.fish.add(scene);
      });
    }
    if (this.fish) this.fish.visible = !!e;
    if (e) {
      this.fish.position.copy(e.flag);
      this.fish.rotation.y = Math.atan2(e.goal.x-e.flag.x,e.goal.z-e.flag.z);
    }
  }
}
