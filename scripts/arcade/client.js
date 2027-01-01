import './bastion.css';
import './thunder.css';
import {blastReady} from './cacheView.js';
import { wrapStrength } from '../sky/defense.js';
import './campaign.css';
import './market.css';
import { marketClick, orderReceipt } from './market.js';
import { wrapPlan, bridgePlan } from '../sky/construction.js';
import './cloud.css';
import './workshop.css';
import './ruleBattle.css';
import { Workshop } from './workshop.js';
import './boons.css';
import './season.css';
import './battleStrip.css';
import { updateStrip } from './battleStrip.js';
import { updateMap } from './tacticalMap.js';
import './guidance.css';
import { ControlEditor } from './controlEditor.js';
import { positionKeys } from './touchLayout.js';
import { touchAim, BattleFeedback } from './hudFeedback.js';
import { blocked } from './journey.js';
import {returnSpot} from './returnSpot.js';
import { SkyView,pavilion } from './view.js';
import { modes,lobbySheet,playSheet,controls,sec,settingsSheet } from './panels.js';
import { solid,place,bridge } from '../sky/board.js';
import { SKILLS } from '../sky/powers.js';
import { clamp,coord,facing,add,look,dist,obstructed } from './motion.js';

const tutorialKey='cloud-arcade.training.v1';
function trainingPreference(hidden){
  try{
    if(hidden!==undefined)localStorage.setItem(tutorialKey,hidden?'1':'0');
    return localStorage.getItem(tutorialKey)==='1';
  }catch{return !!hidden;}
}
const wrap=y=>Math.atan2(Math.sin(y),Math.cos(y));
const initial=()=>({size:1,bestOf:1,mapChoice:'random',variant:'classic',chapter:0,practice:'',difficulty:'normal'});
const empty=()=>({players:[]});
function replace(el,html){
  if(el.html===html)return;
  el.html=html;el.innerHTML=html;return true;
}
export class CloudArcade{
  constructor(context){
    Object.assign(this,context);
    this.root=document.createElement('div');
    this.root.id='cloud-arcade';
    this.root.innerHTML=`
      <button data-k="open" id="ca-near" hidden>☁ 云亭 · 小游戏 E</button>
      <section class="ca-hud" hidden>
        <div class="ca-aim"></div>
        <div class="ca-feedback" aria-live="polite"></div><div class="ca-charge"></div><div class="ca-top"></div>
        <div class="ca-status"></div>
        <div class="ca-brief"><div class="ca-info"></div><div class="ca-guide"></div></div>
        <div class="ca-alert" role="status"></div><div class="ca-gear"></div>
        <div class="ca-actions"></div><div class="ca-joy" data-slot="joy"><i></i></div>
      </section>
      <section class="ca-dim" hidden><article role="dialog" aria-modal="true" aria-labelledby="ca-heading">
        <div class="ca-battle-strip" hidden></div>
        <header><span id="ca-heading"></span><div class="ca-menu"></div></header><div class="ca-note" role="status" hidden></div><div class="ca-body"></div><footer></footer>
      </article></section><section class="ca-edit" role="dialog" aria-label="拖动布局" hidden></section><output hidden></output>`;
    document.body.append(this.root);
    const el=k=>this.root.querySelector(k);
    this.el=el;this.dim=el('.ca-dim');this.near=el('#ca-near');this.ui=el('.ca-hud');
    this.active=false;this.lobby=empty();this.opts=initial();this.selected=[];this.page='';
    this.workshop=new Workshop(this);
    this.editor=new ControlEditor(this);
    this.feedback=new BattleFeedback();
    this.n=0;this.pointers=new Map();this.resetInput();
    document.getElementById('btn-arcade')?.addEventListener('click',()=>this.open());
    this.root.addEventListener('click',e=>{
      const b=e.target.closest('[data-k]');
      if(b&&!b.disabled)this.click(b.dataset.k);
      e.stopPropagation();
    });
    for(const key of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']){
      this.root.addEventListener(key,e=>this.pointer(e));
    }
    for(const ev of ['mousedown','mouseup','mousemove','touchstart','touchmove','touchend','contextmenu']){
      this.root.addEventListener(ev,e=>{e.stopPropagation();if(ev==='contextmenu')e.preventDefault();});
    }
    for(const event of ['keydown','keyup'])window.addEventListener(event,e=>this.keyboard(e),true);
    window.addEventListener('blur',()=>this.resetInput());
    window.addEventListener('pagehide',()=>this.resetInput());
    document.addEventListener('visibilitychange',()=>this.resetInput());
  }
  resetInput(){
    this.repeating=null;
    const held=this.keys?.size||this.pointers.size;
    this.keys=new Set();this.pointers.clear();this.forward=0;this.side=0;
    this.jump=false;this.el('.ca-joy i').style.transform='';
    if(held)this.input();
  }
  send(op,data={}){
    return this.mpClient.sendArcade({op,game:this.m?.id||this.lobby.table?.id,...data});
  }
  toast(t){
    const o=this.el(this.page&&this.page!=='arrange'?'.ca-note':'output');
    this.el('output').hidden=this.el('.ca-note').hidden=true;
    o.textContent=t;o.hidden=false;
    clearTimeout(this.timer);this.timer=setTimeout(()=>o.hidden=true,2300);
  }
  enter(){
    this.player.setInteractionModalOpen(true);
    this.player.fallbackActive=true;
    document.getElementById('overlay').style.visibility='hidden';
  }
  open(){
    if(this.player.arenaRestricted)return;
    if(this.active||this.player.isDead||this.mpClient.accountGame?.paused)return;
    this.enter();this.setPage('lobby');
    if(this.available)this.request('lobby');
  }
  request(op){
    this.requestError=!this.send(op);
    this.waitFor=op;this.deadline=performance.now()+7000;
    this.refresh=performance.now()+2000;
    this.paint();
  }
  joined(msg){
    const account=this.mpClient.accountGame;
    const scope=account&&JSON.stringify([account.room,account.owner]);
    if(scope!==this.workshopScope){
      this.workshop.clear();
      this.workshopScope=scope;
      this.returnWorkshop=null;
    }
    this.workshopAvailable=msg.workshopV1===true;
    this.workshopV2=msg.workshopV2===true;
    this.available=msg.arcadeV1;this.synced=null;
    if(msg.inArcade){
      this.mpClient.accountGame?.showWorld();this.enter();return;
    }
    if(msg.restoredArcade){
      const p=this.player;
      const spot=returnSpot(p.position,p.height,this.world.getTerrainBlockId.bind(this.world),this.world.chunkSize.height);
      if(spot!==p.position){p.position.copy(spot);p.velocity.set(0,0,0);}
    }
    if(this.active||this.page){
      this.active=false;this.view?.dispose();this.view=this.m=null;
      this.lobby=empty();this.pending=null;this.hold=null;
      document.body.classList.remove('ca-playing');this.ui.hidden=true;
      if(this.returnWorkshop && this.workshopAvailable){
        const snapshot=this.returnWorkshop;
        this.returnWorkshop=null;
        this.returnLobby=false;
        this.open();
        if(this.page==='lobby')this.workshop.open(snapshot);
      }else if(this.returnLobby){
        this.returnLobby=false;this.open();
      }else{
        this.close();
        this.hud?.showToast?.('已返回原世界',1900);
      }
    }
  }
  close(){
    if(!this.active){
      if(this.lobby.table)this.send('cancel');
      this.send('hide');this.requestError=false;this.waitFor=null;
      this.player.setInteractionModalOpen(false);
      this.player.startPlaying(false);this.lobby=empty();
    }
    const done=this.active&&!this.m.result&&(this.m.stage==='interval'||this.m.endless?.boonUntil||['cleared','failed'].includes(this.m.journey?.phase));
    this.setPage(done?'chapter':'');
  }
  setPage(page){
    if(['shop','bag'].includes(page)||['shop','bag'].includes(this.page))this.undo();
    this.resetInput();
    this.editor.cancelDrag();
    this.el('output').hidden=this.el('.ca-note').hidden=true;
    this.page=page;
    this.dim.hidden=!page||page==='arrange';
    this.dim.dataset.page=page;
    this.editor.editor.hidden=page!=='arrange';
    this.ui.inert=!!page;
    this.el('.ca-body').scrollTop=0;
    this.paint(true);
  }
  receive(msg){
    if(msg.what==='workshop')return this.workshop.receive(msg);
    if(this.waitFor===msg.what){this.waitFor=null;this.requestError=false;}
    switch(msg.what){
      case 'lobby':
        if(this.active||!this.page&&!msg.table)return;
        this.lobby=msg;
        if(this.page!=='stats')this.requestError=false;
        this.selected=this.selected.filter(id=>msg.players.some(q=>q.id===id));
        if(msg.table){
          this.until=performance.now()+msg.table.deadline;
          if(!this.page)this.enter();
          if(this.page!=='table')this.setPage('table');
        }else if(this.page==='table')this.setPage('lobby');
        break;
      case 'history':this.history=msg;break;
      case 'cancel':this.lobby.table=null;if(this.page)this.setPage('lobby');this.toast(msg.message);break;
      case 'notice':
        if(this.waitFor){this.requestError=true;this.waitFor=null;}
        this.toast(msg.message);break;
      case 'save':
        if(!this.mpClient.accountGame?.save?.({arcadeEntry:msg.game}))this.send('cancel',{game:msg.game});
        return;
      case 'state':{
        const first=msg.data.id&&this.m?.id!==msg.data.id;
        if(!first&&!msg.full&&msg.data.time<this.m?.time)return;
        const usedBlast=!first&&this.bow&&this.m&&blastReady(this.m);
        this.m=Object.assign(msg.full?{}:this.m,msg.data);
        for(const k of msg.removed||[])delete this.m[k];
        const m=this.m;
        this.hold=null;
        if(first){
          this.enter();
          this.view?.dispose();this.view=new SkyView(this.renderer);this.lobby=empty();
          this.active=true;this.near.hidden=true;this.ui.hidden=false;
          this.hold=this.pending=this.preview=null;this.bow=false;
          this.skipTraining=trainingPreference();
          this.waypoint=null;this.boonFocus='';
          this.n=0;this.item='cloud';this.seq=m.me.seq;
          this.yaw=m.me.yaw;this.pitch=m.me.pitch||-.12;
          document.body.classList.add('ca-playing');
          this.setPage('');
        }
        if(this.synced!==m.id){
          this.synced=m.id;this.send('sync');
          if(this.pending)this.send('action',this.pending);
        }
        // A one-off projectile must not roll over into another paid shot
        // or a sword swing while the player is still holding the same press.
        if(usedBlast&&!blastReady(m)){
          this.keys.delete('KeyX');
          for(const pt of this.pointers.values())if(pt.what==='attack'||pt.what==='strike')pt.what='look';
          this.input();
        }
        if(m.mode==='bed'&&this.bow&&!m.me.bow&&!blastReady(m))this.bow=false;
        this.ui.classList.toggle('ca-blind',!!m.blind);
        if(this.preview?.token&&(this.preview.taken!==m.me.stats?.taken||this.preview.epoch!==m.me.buildEpoch)){
          this.undo();this.toast('建造中断，请重新预览');
        }
        if(m.result&&this.page!=='result')this.setPage('result');
        const chapter=m.stage==='interval'||m.stage==='play'&&!!m.endless?.boonUntil||['cleared','failed'].includes(m.journey?.phase);
        if(chapter&&!m.result&&(!m.paused||m.stage==='interval')&&this.page!=='chapter'&&this.page!=='exit')this.setPage('chapter');
        if(!chapter&&this.page==='chapter'){this.bow=false;this.setPage('');}
        if(!!this.inMirror!==(m.journey?.phase==='mirror'))this.feedback.labels.clear();
        if(m.journey?.phase==='mirror'&&!this.inMirror){
          this.yaw=m.me.yaw;this.pitch=m.me.pitch;this.undo();this.bow=false;
        }
        this.inMirror=m.journey?.phase==='mirror';
        if(m.journey&&this.attempt!==m.id+'-'+m.journey.attempt){
          this.attempt=m.id+'-'+m.journey.attempt;
          this.yaw=m.me.yaw;this.pitch=m.me.pitch;this.undo();this.bow=false;
        }
        const w=m.journey?.warnings[0];
        if(w&&!m.paused&&this.lastWarning!==w.at){
          this.lastWarning=w.at;
          this.sound?.playFuseTick((m.journey.stage-1)/7);
        }
        if(!m.result&&m.stage!=='interval'&&(!chapter&&m.me.hp<=0||m.paused||m.me.respawnAt)){
          this.undo();this.resetInput();this.bow=false;
          if(this.page&&this.page!=='exit')this.setPage('');
        }
        this.feedback.update(m,this.yaw,performance.now());
        if(m.me.training?.done&&!this.skipTraining&&this.lessonCompleted!==m.id){
          this.lessonCompleted=m.id;
          this.skipTraining=trainingPreference(true);
          this.toast('搭桥成功，留意对岸动静');
        }
        this.view.yaw=this.yaw;
        this.view.sync(m);
        break;
      }
      case 'hold':this.resetInput();this.hold=msg.message;break;
      case 'ack':
        if(this.pending?.seq===msg.seq){
          const building=this.pending.action==='bridge',buying=this.pending.action==='buy';
          const inGuide=this.pending.action==='ping'||this.pending.action==='endlessNext';
          if(buying)orderReceipt(this,msg.ok);
          this.pending=null;
          if(building&&(!msg.ok||!this.repeating))this.undo();
          if(buying)this.toast(msg.ok?'购买成功':msg.message||'购买未成功，请重试');
          else if(msg.message&&(!msg.ok||!building&&!inGuide&&msg.message!=='已完成'))this.toast(msg.message);
        }
        break;
      case 'return':this.resetInput();this.hold='正在返回原世界…';break;
      default:return;
    }
    this.paint();
  }
  paint(focus=false){
    updateStrip(this);
    if(this.active){
      this.ui.classList.toggle('ca-thunder',!!this.m?.secret);
      const state=controls(this);
      let changed=focus;
      for(const [k,s] of Object.entries(state)){
        if(replace(this.el('.ca-'+k),s)&&(k==='gear'||k==='actions'))changed=true;
      }
      if(changed)positionKeys(this.ui,this.editor.arranged);
    }
    if(!this.page)return;
    if(this.page==='arrange'){
      if(focus)this.editor.editor.querySelector('button')?.focus();
      return;
    }
    const sheet=this.page==='settings'?settingsSheet(this):this.active?playSheet(this):lobbySheet(this);
    if(!sheet)return;
    const focused=this.root.contains(document.activeElement)?document.activeElement.dataset.k:null;
    this.el('#ca-heading').textContent=sheet.title;
    replace(this.el('.ca-menu'),sheet.menu||'');
    replace(this.el('.ca-body'),sheet.body);
    updateMap(this);
    replace(this.el('footer'),sheet.foot||'');
    if(focus||focused&&!this.root.contains(document.activeElement)){
      const buttons=[...this.dim.querySelectorAll('button:enabled')];
      (buttons.find(b=>!focus&&b.dataset.k===focused)||buttons[0])?.focus({preventScroll:true});
    }
  }
  action(action,data={}){
    if(this.pending||this.m?.stage!=='play'||this.hold||this.m.paused){
      return;
    }
    this.pending={action,seq:++this.seq,...data};
    this.retry=performance.now()+1200;
    this.send('action',this.pending);
    this.paint();
  }
  undo(){
    this.repeating=null;
    if(this.preview){this.preview=null;this.view.preview=null;}
  }
  plan(type,item=this.item){
    this.undo();
    const p={...this.m.me,yaw:this.yaw,pitch:this.pitch};
    const wall=type==='wrap';
    const plan=wall?wrapPlan(this.m,p,item):bridgePlan(this.m,p,item,this.n);
    const n=plan.cells.length;
    const mat={cloud:'云块',wood:'云木',stone:'云石'}[item];
    if(!plan.ok){
      this.toast((wall&&n?'缺 '+n+' 格 · ':'')+plan.reason);
    }else{
      const strength=wall&&wrapStrength(this.m,p,item);
      const text=wall?'补 '+n+' 格 · '+n+' '+mat+' · 基础 '+strength.bedMs/1000+' 秒/格':'预览 '+n+' 格 · 长按搭桥';
      this.preview={...plan,type,item,text,yaw:p.yaw,taken:p.stats?.taken,epoch:p.buildEpoch};
      this.view.preview=plan.cells;
    }
    this.paint();
  }
  startBridge(){
    const b=this.preview;
    if(!b||this.pending||this.m.paused||this.m.stage!=='play')return;
    if(b.type==='wrap'){
      this.undo();this.action('wrap',{item:b.item,token:b.token});return;
    }
    this.repeating={yaw:b.yaw,at:0};
    this.layBridge();
  }
  layBridge(){
    const m=this.m,r=this.repeating,b=this.preview;
    if(!r||!b||this.pending)return;
    const p={...m.me,yaw:this.yaw,pitch:this.pitch};
    if(Math.abs(wrap(this.yaw-r.yaw))>Math.PI/6||p.stats?.taken!==b.taken||m.paused||this.page){
      this.undo();this.paint();return;
    }
    if(m.time<r.at||p.bridgeAt+750>m.time)return;
    const q=bridgePlan(m,p,b.item,this.n);
    if(!q.ok||(!r.next?b.token!==q.token:coord(r.next)!==q.origin)){
      this.toast(q.reason||'落点变化，请重新预览');this.undo();this.paint();return;
    }
    const end=q.cells.at(-1);
    r.next={x:end.x+q.dir.x,y:end.y,z:end.z+q.dir.z};
    r.at=m.time+750;
    this.view.preview=[];
    this.input();
    this.action('bridge',{item:b.item,n:this.n,origin:q.origin,token:q.token});
  }
  stopBridge(){
    if(this.repeating){this.undo();this.paint();}
  }
  aim(type){
    const m=this.m,p={...m.me,yaw:this.yaw,pitch:this.pitch};
    if(this.preview?.type===type){
      if(this.preview.yaw!==undefined&&(Math.abs(wrap(this.yaw-this.preview.yaw))>.05||dist(p,this.preview.pos)>.12)){
        this.toast('方向或位置已变化，请重新确认');
        this.undo();return this.aim(type);
      }
      const {origin,target}=this.preview;
      this.undo();this.input();
      this.action('skill',{item:this.item,origin,target});this.paint();
      return;
    }
    this.undo();
    let text=SKILLS[p.role].description,cells=[],target;
    const block=(x,y,z)=>solid(m,{x,y,z});
    if(m.mode==='bed'&&p.role==='steve'){
      const n=6;
      const {start,dir}=facing(p,block,n);
      cells=bridge(start,dir,n);
      const test=place(m,p,cells,'cloud',{skill:true,preview:true});
      if(!test.ok){this.toast(test.reason||'此处无法搭桥');this.undo();this.paint();return;}
      text='预览 '+n+' 格 · 再点确认';
    }else if(p.role==='steve'&&m.journey){
      const gap=m.journey.gaps.find(g=>!g.bridged&&Math.hypot(p.x-g.x,p.z-g.z)<=3);
      if(!gap){this.toast('请靠近标记的断口');this.undo();this.paint();return;}
      target=gap.id;
      cells=m.journey.gaps.filter(g=>g.x===gap.x).map(g=>({...g,y:0}));
      text='将填补断口 · 再点确认';
    }else if(p.role==='wukong'){
      let q=p;
      const steps=m.mode==='bed'?40:80;
      for(let i=1;i<=steps;i++){
        const c=add(p,look(this.yaw),8*i/steps);
        if(m.mode==='bed'?(obstructed(block,c.x,c.y,c.z)||Math.abs(c.x)>34||Math.abs(c.z)>24||m.players.some(r=>r.id!==p.id&&r.hp>0&&dist(r,c)<.68)):Math.max(Math.abs(c.x),Math.abs(c.z))>14||blocked(m,c.x,c.z)||m.players.some(r=>r.id!==p.id&&r.hp>0&&r.online&&Math.hypot(r.x-c.x,r.z-c.z)<.75))break;
        q=c;
      }
      cells=[{...q,y:q.y-.5}];text='突进 '+dist(q,p).toFixed(1)+' 格 · 再点确认';
    }
    this.preview={type,text,target,origin:cells.length?coord(cells[0]):undefined};
    if(p.role==='wukong'){
      this.preview.yaw=this.yaw;
      this.preview.pos={x:p.x,y:p.y,z:p.z};
    }
    this.view.preview=cells;this.paint();
  }
  click(k){
    if(k==='workshop'&&!this.active&&this.workshopAvailable)return this.workshop.open();
    if(k.startsWith('ws/'))return this.workshop.click(k);
    if(this.active&&this.m.mode==='bed'&&marketClick(this,k))return;
    const [cmd,v]=k.split('/');
    if(this.editor.click(cmd,v))return;
    if(cmd==='open')return this.open();
    if(cmd==='login')return location.reload();
    if(cmd==='refresh')return this.request('lobby');
    if(cmd==='close')return this.close();
    if(!this.active){
      if(cmd==='cape'&&this.lobby.honor)return this.send('cape',{worn:v==='on'});
      if(cmd==='hall'&&this.mode==='journey'){
        this.opts={...initial(),secret:true,chapter:7};
        this.el('.ca-body').scrollTop=0;
        return this.paint();
      }
      if(['chapter','difficulty','endlessStart','challenge'].includes(cmd))delete this.opts.secret;
      if(cmd==='dojo'&&!this.opts.secret&&this.mode==='journey'&&!this.selected.length&&!this.opts.endlessStart){
        return this.send('create',{mode:'journey',chapter:this.opts.chapter,difficulty:this.opts.difficulty,dojo:v,others:[]});
      }
      if(cmd==='relics')return this.setPage('relics');
      if(cmd==='relicBack')return this.setPage('mode');
      if(cmd==='relicPick'){this.relicChoice=v;return this.paint();}
      if(cmd==='upgrade'||cmd==='gold'){
        const {version,hideGold}=this.lobby.growth||{};
        return this.send(cmd,cmd==='gold'?{version,hideGold:!hideGold}:{version,relic:v});
      }
      if(cmd==='train'){
        this.mode='bed';this.opts={...initial(),practice:'solo'};this.selected=[];return this.setPage('mode');
      }
      if(cmd==='mode'){
        this.mode=v;this.opts=initial();this.selected=[];return this.setPage('mode');
      }
      if(cmd==='back'){this.waitFor=null;this.requestError=false;return this.setPage('lobby');}
      if(cmd==='season'&&this.page==='stats'){this.seasonTab=v;return this.paint();}
      if(cmd==='stats'){this.seasonTab='board';this.history=null;this.setPage('stats');return this.request('history');}
      if(cmd==='pick'){
        const max=this.opts.practice?(this.opts.practice==='duo'?2:1):this.mode==='bed'?2*this.opts.size:modes[this.mode][3];
        this.opts.chapter=this.opts.secret?7:0;
        if(this.selected.includes(v))this.selected=this.selected.filter(i=>i!==v);
        else if(this.selected.length<max-1)this.selected.push(v);
        else this.toast('本局名额已满');
      }else if(cmd==='challenge'){
        this.opts.strategy=v==='strategy';this.opts.endlessStart=1;
      }else if(cmd==='endlessStart'){
        this.opts.endlessStart=Number(v);this.opts.chapter=0;this.opts.difficulty='normal';
      }else if(Object.hasOwn(this.opts,cmd)){
        this.opts[cmd]=['variant','practice','difficulty','mapChoice'].includes(cmd)?v:Number(v);
        if(cmd==='practice'){this.opts.size=v==='solo'?1:2;this.selected=[];}
        if(cmd==='difficulty'){this.opts.chapter=0;delete this.opts.endlessStart;delete this.opts.strategy;}
        if(cmd==='size')this.selected=[];
      }else if(cmd==='create')this.send(cmd,{mode:this.mode,...this.opts,others:this.selected});
      else this.send(cmd,{target:v,role:v});
      this.paint();return;
    }
    if(cmd==='perspective'&&(this.m?.journey || this.m?.workshop?.format===2)){
      this.view.togglePerspective();
      if(this.page==='help'&&this.m.workshop)return this.close();
      this.paint();return;
    }
    if(cmd==='lesson'){
      this.skipTraining=trainingPreference(!this.skipTraining);
      if(!this.skipTraining&&this.m.me.training?.done){
        this.toast('采 4 铁 → 买 16 云块 → 长按搭桥，下局继续提示');
      }
      return this.close();
    }
    if(cmd==='dojo'||cmd==='dojoReturn')return this.send(cmd,{move:v});
    if(cmd==='seriesReady')return this.send('seriesReady');
    if(cmd==='retryPractice')return this.send('retryPractice');
    if(cmd==='finish')return this.send('finish');
    if(['mirror','vote','blessing'].includes(cmd))return this.action(cmd,{target:v});
    if(cmd==='boonFocus'){this.boonFocus=v;this.paint();return;}
    if(cmd==='endlessBoon')return this.action(cmd,{target:v});
    if(cmd==='endlessPick')return this.action(cmd,{target:v});
    if(cmd==='handover')return this.action('handover',{target:v});
    if(cmd==='ultimate'&&this.m.me.role==='tangseng')return this.setPage('rescue');
    if(cmd==='revive'){this.action('ultimate',{target:v});return this.close();}
    if(cmd==='leave')return this.setPage('exit');
    if(cmd==='returnWorkshop'&&this.m.workshop?.mine){
      this.returnWorkshop=this.m.workshop;
      return this.send('exit');
    }
    if(cmd==='returnLobby'){this.returnLobby=true;return this.send('exit',{lobby:true});}
    if(cmd==='again'||cmd==='exit'){this.returnLobby=false;return this.send(cmd);}
    if(cmd==='gear')return this.setPage(this.m.mode==='bed'?'shop':'gear');
    if(['shop','bag','help'].includes(cmd))return this.setPage(cmd);
    if(cmd==='select'){this.item=v;this.undo();this.close();return;}
    if(cmd==='switch'){if(this.m.mode==='bed'&&!this.m.me.bow&&!blastReady(this.m))return;this.bow=!this.bow;this.paint();return;}
    if(cmd==='wrap'){this.close();return this.plan('wrap',v);}
    if(cmd==='bridge')return this.preview?.type==='wrap'?this.startBridge():this.plan('bridge');
    if(cmd==='skill')return this.aim(cmd);
    if(cmd==='length'){
      this.n=(this.n+1)%5;
      return this.preview?.type==='bridge'?this.plan('bridge'):this.paint();
    }
    if(cmd==='undo'){this.undo();this.paint();return;}
    if(cmd==='place'){this.input();this.action('place',{item:this.item,n:1});return;}
    if(cmd==='do'||cmd==='equip')this.action(cmd==='do'?v:cmd,{target:cmd==='equip'?v:undefined});
    else this.action(cmd,{item:v});
    if(cmd==='use')this.close();
  }
  keyboard(e){
    if(this.mpClient.accountGame?.paused||document.body.inert)return;
    const down=e.type==='keydown',key=e.code;
    if(!this.active&&!this.page){
      if(!this.player.interactionModalOpen&&this.player.isActive&&!this.player.bedRest&&!e.repeat&&down&&
        !e.altKey&&!e.ctrlKey&&!e.metaKey&&(key==='KeyO'||key==='KeyE'&&!this.near.hidden&&!this.player.snowRide)&&!e.target.closest('input,textarea,[contenteditable]')){
        e.preventDefault();e.stopImmediatePropagation();this.open();
      }
      return;
    }
    e.stopImmediatePropagation();
    if(this.page==='workshop')return this.workshop.keyboard(e);
    if(this.page){
      if(key==='Escape'&&down&&!e.repeat){
        e.preventDefault();
        if(this.m?.result)this.send('exit');
        else if(this.page==='arrange')this.click('undoLayout');
        else if(this.page==='settings')this.click('cancelSettings');
        else if(this.page==='relics')this.click('relicBack');
        else if(this.page==='mode'||this.page==='stats')this.click('back');
        else this.close();
      }
      if(this.page==='arrange'&&down)this.editor.key(e);
      if(key==='Tab'&&down){
        e.preventDefault();
        const parent=this.page==='arrange'?this.editor.editor:this.dim;
        const buttons=[...parent.querySelectorAll('button:enabled')];
        buttons[(buttons.indexOf(document.activeElement)+(e.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();
      }
      return;
    }
    e.preventDefault();
    if(down&&e.repeat)return;
    if(key==='KeyB'&&this.m.mode==='bed'){
      if(!down)return this.stopBridge();
      if(this.preview?.type==='bridge')return this.startBridge();
    }
    if(down){
      const cmd={KeyM:'market/pings',KeyC:'perspective',KeyE:'gear',Escape:this.preview?'undo':'leave',KeyV:'skill',KeyB:'bridge',KeyQ:'switch'}[key];
      if(cmd&&(key==='KeyE'||key==='Escape'||(key==='KeyC'&&this.m.workshop?.format===2)||this.ui.querySelector('[data-k="'+cmd+'"]:enabled')))return this.click(cmd);
      if(key==='Space')this.jump=true;
      this.keys.add(key);
    }else this.keys.delete(key);
    this.input();
  }
  pointer(e){
    if(this.page==='arrange')return this.editor.pointer(e);
    if(!this.active||this.page)return;
    const id=e.pointerId;
    if(e.type==='pointerdown'){
      if(e.target.closest('[data-k]'))return;
      let what=e.target.closest('[data-hold]')?.dataset.hold;
      if(!what)what=e.target.closest('.ca-joy')?'joy':'look';
      if(what==='look'&&e.pointerType==='mouse'){
        if(e.button===2){if(this.m.mode==='bed')this.click('place');return;}
        what='strike';
      }
      e.preventDefault();
      this.root.setPointerCapture(id);
      if(what==='joy'&&[...this.pointers.values()].some(p=>p.what==='joy'))return;
      this.pointers.set(id,{what,touch:e.pointerType==='touch',x:e.clientX,y:e.clientY});
      if(what==='jump')this.jump=true;
      if(what==='bridge')this.startBridge();
      this.input();return;
    }
    const pt=this.pointers.get(id);
    if(!pt)return;
    if(e.type==='pointermove'){
      let dx=e.clientX-pt.x,dy=e.clientY-pt.y;
      if(pt.what==='joy'){
        const n=Math.max(3300/this.editor.settings.stick,Math.hypot(dx,dy));
        this.side=dx/n;this.forward=-dy/n;
        this.el('.ca-joy i').style.transform='translate('+this.side*26+'px,'+(-this.forward*26)+'px)';
      }else if(pt.what==='look'||pt.what==='strike'){
        const rate=this.editor.settings.look*.00006;
        this.yaw=wrap(this.yaw-dx*rate);this.pitch=clamp(this.pitch-dy*rate,-1.5,1.5);
        pt.x=e.clientX;pt.y=e.clientY;
      }
      return;
    }
    this.pointers.delete(id);
    if(pt.what==='bridge')this.stopBridge();
    if(pt.what==='joy'){this.forward=this.side=0;this.el('.ca-joy i').style.transform='';}
    this.input();
  }
  input(){
    const m=this.m;
    if(!this.active||this.hold||m.stage!=='play'||m.paused||['failed','cleared'].includes(m.journey?.phase))return;
    const held=(key,...names)=>this.keys.has(key)||[...this.pointers.values()].some(v=>names.includes(v.what));
    if(this.editor.settings.assist&&[...this.pointers.values()].some(v=>v.touch&&v.what==='attack')){
      const aim=touchAim(m,this.yaw,this.pitch);
      if(aim){this.yaw=aim.yaw;this.pitch=aim.pitch;}
    }
    const forward=this.forward+Number(held('KeyW'))-Number(held('KeyS'));
    const side=this.side+Number(held('KeyD'))-Number(held('KeyA'));
    this.send('input',{yaw:this.yaw,pitch:this.pitch,forward,side,jump:this.jump,
      crouch:held('ShiftLeft','crouch')||held('ShiftRight'),attack:held('KeyX','strike','attack'),
      bow:this.bow,dig:held('KeyF','dig')});
    this.sent=performance.now();this.jump=false;
  }
  frame(){
    const now=performance.now();
    if(!this.active){
      if(this.page&&this.waitFor&&now>=this.deadline){this.waitFor=null;this.requestError=true;this.paint();}
      if(this.page&&this.available&&!(this.refresh>now)){
        this.send('lobby');this.refresh=now+2000;
      }
      const p=this.player.position;
      if(!this.marker&&!(this.check>now)){
        this.check=now+1500;
        const floor=this.saveManager.mobManager.findSafeGroundY(35,28);
        if(Number.isFinite(floor)){
          this.marker=pavilion();
          let y=Math.floor(floor)+4;
          for(let j=y;j<this.world.chunkSize.height;j++)
            for(let i=33;i<=37;i++)for(let k=26;k<=30;k++)if(this.world.getTerrainBlockId(i,j,k)>0)y=j+1;
          this.marker.position.set(35,y,28);this.scene.add(this.marker);
        }
      }
      this.near.hidden=!!this.page||!this.marker||!this.player.isActive||this.player.interactionModalOpen||
        Math.hypot(p.x-35,p.z-28)>6||Math.abs(p.y-this.marker.position.y)>10;
      if(this.page&&this.player.isDead)this.close();
      const timer=this.el('[data-time]');
      if(timer)timer.textContent=sec(this.until-now);
      return false;
    }
    if(this.pending&&now>this.retry){
      this.send('action',this.pending);this.retry=now+1200;
    }
    const dt=Math.min(.1,(now-(this.last||now))/1000);
    this.last=now;
    if(!this.page){
      const k=this.keys;
      this.yaw=wrap(this.yaw+dt*2.3*(k.has('ArrowLeft')-k.has('ArrowRight')));
      this.pitch=clamp(this.pitch+dt*1.8*(k.has('ArrowUp')-k.has('ArrowDown')),-1.5,1.5);
    }
    if(!(this.sent>now-50))this.input();
    if(this.repeating)this.layBridge();
    this.feedback.draw(this.el('.ca-feedback'),now,this.editor.settings.quiet);
    this.view.draw(this.m,this.yaw,this.pitch,dt);
    return true;
  }
}
