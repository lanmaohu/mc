import * as THREE from 'three';
import { LineBuild,freeKey,isolate } from './lineBuild.js';
import { targetGuide } from './rallyView.js';
import { nearGate } from './teamGates.js';
import { arenaContains } from './arenaRules.js';

const labels={danger:'▲ 危险',meet:'⚑ 集合',help:'✚ 支援',resource:'◆ 资源'};
const phases={invite:'约战邀请',ready:'等待准备',countdown:'即将开战',fight:'对决中',pause:'等待选手回来',result:'约战结束'};
const terms=scored=>scored?'计分 · 击杀转移对手 10% 积分':'练习 · 不计分';
const tag=(name,id,html)=>{
  const el=document.createElement(name);
  el.id=id;el.innerHTML=html;el.hidden=true;document.body.append(el);
  return el;
};

export class TeamView {
  constructor(mp,scene,saves,touch) {
    this.mp=mp;this.p=mp.player;this.state={};
    this.p.teamView=this;
    this.p.world.teamCanEdit=(x,y,z)=>{
      if (!this.state.busy) return true;
      const inside=arenaContains(this.p.world.arenaSite,x,y,z);
      return this.state.duel ? inside && this.state.duel.phase==='fight' : !inside;
    };
    this.line=new LineBuild(mp,scene,saves,touch);
    const wheel=this.wheel=tag('div','team-wheel',Object.entries(labels).map(([key,label])=>
      '<span data-ping="'+key+'">'+label+'</span>').join('')+'<b></b>');
    const ping=document.getElementById('team-ping');
    ping.addEventListener('touchstart',e=>{
      e.preventDefault();e.stopPropagation();
      const t=e.changedTouches[0];
      this.begin(t);
    },{passive:false});
    for(const type of ['touchmove','touchend','touchcancel']) window.addEventListener(type,e=>{
      const a=this.aim;
      if (!a || !a.touch) return;
      const t=[...e.changedTouches].find(t=>t.identifier===a.touch.identifier);
      if (!t) return;
      e.preventDefault();e.stopImmediatePropagation();
      this.direction(t.clientX-a.touch.clientX,t.clientY-a.touch.clientY);
      if (type!=='touchmove') this.finish(type==='touchend' && performance.now()-a.time>=220);
    },{capture:true,passive:false});
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape' && this.aim) {
        e.preventDefault();e.stopImmediatePropagation();this.finish(false);return;
      }
      if (!freeKey(e)) return;
      if (e.code==='KeyZ') this.begin();
      if (e.code==='KeyJ' && !this.openButton.hidden && !this.p.snowRide) this.open();
    },true);
    document.addEventListener('mousemove',e=>{
      if (!this.aim || this.aim.touch) return;
      e.stopImmediatePropagation();this.direction(this.aim.x+e.movementX,this.aim.y+e.movementY);
    },true);
    document.addEventListener('keyup',e=>{if (e.code==='KeyZ') this.finish(true);},true);
    window.addEventListener('blur',()=>this.finish(false));
    this.openButton=tag('button','duel-open','约战');
    this.openButton.className='p4-button';
    isolate(this.openButton);this.openButton.onclick=()=>this.open();
    this.dialog=tag('dialog','duel-dialog','');
    const d=this.dialog;
    d.hidden=false;d.className='p4-panel';
    isolate(d);
    d.oncancel=e=>{e.preventDefault();this.close();};
    d.onclick=e=>{
      const op=e.target.dataset.op;
      if (!op) return;
      if (op==='close') return this.close();
      if (op==='clear-prompt') {
        const round=this.mp.arenaController.round;
        d.innerHTML='<strong>确认清场？</strong><p>移除本局临时搭建，恢复掩体。材料不会返还。场内有人或 TNT 待爆时无法清理。</p>'+
          '<button data-op="close">取消</button><button data-op="clear">确认清场</button>';
        d.dataset.round=String(round);
        d.querySelector('button').focus();
        return;
      }
      if (op==='clear') {
        this.close();
        this.mp.sendTeam({type:'duel_action',op,round:Number(d.dataset.round)},true);
        return;
      }
      const duel=this.state.duel;
      const action=duel?{id:duel.id,round:duel.round}:{target:d.querySelector('select').value,
        scored:d.querySelector('#duel-score').checked,best:Number(d.querySelector('#duel-best').value)};
      this.close();
      this.mp.sendTeam({type:'duel_action',op,...action},true);
    };
  }

  joined(msg) {
    this.state={};
    if (this.line.pending) {
      const done=msg.lineReceipt?.id===this.line.pending.id;
      this.line.pending=null;
      this.line.toast(done?'建造已保存，已同步背包':'建造未完成，请核对背包');
    }
  }

  reset() {
    this.finish(false);this.line.cancel();clearInterval(this.line.retry);
    this.close();this.state={};this.mp.p4=false;this.offset=undefined;
    this.openButton.hidden=true;
  }

  begin(touch) {
    if (!this.line.available() || this.line.enabled || this.aim) return;
    if (!this.mp.p4 || !this.mp.connected) return this.line.toast('标记仅同房联机可用');
    const p=this.p;
    if (p.isCrouching || p.isInvisible) return this.line.toast('隐藏时无法标记');
    const ray=new THREE.Raycaster(undefined,undefined,0,3);
    ray.setFromCamera(new THREE.Vector2(),p.camera);
    const hit=ray.intersectObject(p.world,true)[0];
    const cell=hit?.point.clone().addScaledVector(hit.face?.normal??new THREE.Vector3(),-.03).round();
    this.aim={cell,touch,time:performance.now(),x:0,y:0};
    this.wheel.hidden=false;
    this.direction(0,0);
  }

  direction(x,y) {
    const kind=Math.hypot(x,y)<22?null:Math.abs(x)>Math.abs(y)?(x>0?'meet':'resource'):(y>0?'help':'danger');
    Object.assign(this.aim,{kind,x,y});
    for(const span of this.wheel.querySelectorAll('span')) span.classList.toggle('chosen',kind===span.dataset.ping);
    this.wheel.lastChild.textContent=(this.aim.cell?'准星地块':'标在脚下')+' · '+(labels[kind]??'中心取消');
  }

  finish(send) {
    const a=this.aim;this.aim=null;this.wheel.hidden=true;
    if (send && a?.kind && this.line.available()) this.mp.sendTeam({type:'team_ping',kind:a.kind,cell:a.cell,foot:!a.cell},true);
  }

  frozen() {return ['countdown','pause'].includes(this.state.duel?.phase);}
  inRound() {return ['countdown','fight','pause'].includes(this.state.duel?.phase);}

  receive(m) {
    if (m.type==='line_result') return this.line.receive(m);
    if (m.type==='team_error') return this.line.toast(m.text);
    if (m.type==='team_place') {
      this.line.cancel();this.close();
      this.mp.arenaController.moveTo(m.position);
      this.p.bowCombat.receiveState({...m,enabled:this.p.bowCombat.teamDamage,dead:false},true);
      this.pose=m.position;
      return;
    }
    if (this.state.at>m.at) return;
    const was=this.state.duel;
    this.state=m;
    // A delayed update may shorten a lifetime, never extend one already observed.
    const clock=performance.now();
    this.received=Math.min(clock,m.at+(this.offset??Infinity));
    this.offset=this.received-m.at;
    if (m.duel?.phase==='pause' && was?.phase==='fight') this.pose=this.p.position.clone();
    if (was?.phase!==m.duel?.phase || was?.id!==m.duel?.id || was?.round!==m.duel?.round) this.close();
    if (m.duel?.phase==='invite' && m.duel.side===1 && !was) this.line.toast('收到约战邀请 · 点「约战邀请」查看');
    if (!m.duel && was) this.line.toast('约战结束，已返回自由模式');
  }

  open() {
    if (this.p.interactionModalOpen || this.p.isDead) return;
    const d=this.dialog, s=this.state.duel;
    const btn=(op,label)=>'<button data-op="'+op+'">'+label+'</button>';
    let content=btn('close','返回');
    if (!s) {
      content='<strong>双人约战</strong><p>双方在东西入口外就位。空闲场地可发邀请。</p>'+
        '<label>对手 <select id="duel-rival"></select></label>'+
        '<label>赛制 <select id="duel-best"><option value="1">单局</option><option value="3">三局两胜</option></select></label>'+
        '<label><input id="duel-score" type="checkbox"> 计分 · 击杀转移 10% 积分</label><p>默认练习 · 不计分</p>'+content+
        btn('clear-prompt','清理场地')+(this.state.rivals?.length?btn('invite','发出邀请'):'请等队友到入口');
    } else {
      const ready=s.ready[s.side], phase=s.phase;
      let options='';
      if (phase==='invite') options=btn('decline',s.side?'拒绝':'撤回邀请')+(s.side?btn('accept','同意约战'):'');
      else if (phase==='result') options=btn('decline','结束')+(s.rematch[s.side]?'等待对手':btn('rematch','再来一局'));
      else options=btn('leave','认负离场')+(phase==='ready'&&!ready?btn('ready','准备'):'');
      content='<strong></strong><p class="opponent"></p><p>'+(s.best===1?'单局':'三局两胜')+' · '+terms(s.scored)+'</p>'+content+options;
    }
    d.innerHTML=content;
    if (!s) {
      for(const o of this.state.rivals??[]) d.querySelector('select').add(new Option(o.name,o.id));
    } else {
      d.querySelector('strong').textContent=this.openButton.textContent;
      d.querySelector('.opponent').textContent=s.names[0]+' '+s.wins.join(' ∶ ')+' '+s.names[1];
    }
    this.line.cancel();
    this.p.setInteractionModalOpen(true);
    d.showModal();d.querySelector('button').focus();
  }

  close() {
    if (!this.dialog.open) return;
    this.dialog.close();this.p.setInteractionModalOpen(false);
    this.openButton.focus({preventScroll:true});
  }

  tick(yaw,playing) {
    const build=this.line.tick();
    const {p,mp,state:s}=this,duel=s.duel;
    if (p.isDead) {this.close();this.finish(false);}
    if (this.aim && (!playing || p.isCrouching || p.interactionModalOpen)) this.finish(false);
    const at=(s.at??0)+performance.now()-(this.received??0);
    const button=this.openButton;
    button.hidden=!mp.connected||!mp.p4||!playing||p.isDead||p.snowRide||
      (!duel && (s.busy || nearGate(p.world.arenaSite,p.position)<0 || arenaContains(p.world.arenaSite,p.position.x,p.position.y,p.position.z)));
    if (!button.hidden) {
      let label='约战';
      if (duel) {
        const phase=duel.phase;
        const status=phase==='ready'?(duel.west?'西门':'东门')+(duel.ready[duel.side]?'已准备':'准备'):
          phase==='result'?(duel.winner==null?'平局':duel.winner===duel.side?'胜利':'落败')+' '+duel.wins.join('∶'):
          phase==='fight'?duel.wins.join('∶'):phases[phase];
        label=status+' · '+Math.max(0,Math.ceil((duel.until-at)/1000))+'s';
        if (this.dialog.open) this.dialog.querySelector('strong').textContent=label;
        if (['countdown','pause'].includes(phase)&&this.pose) mp.arenaController.moveTo(this.pose);
      }
      if (button.textContent!==label) button.textContent=label;
    }
    if (build) return build;
    const mark=s.pings?.find(m=>m.at+30000>at);
    if (!mark || p.isDead || p.snowRide) return '';
    const g=targetGuide(p.position,yaw,mark);
    if (!g) return '';
    return labels[mark.kind]+' '+Array.from(mark.name).slice(0,6).join('')+' · '+(g.turn||g.direction)+' '+g.distance+'格 '+Math.ceil((mark.at+30000-at)/1000)+'s';
  }
}
