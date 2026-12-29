import { visibleTeammate } from '../teleportSafety.js';

const errors={arena:'竞技场内无法传送',hidden:'暂无可汇合的队友',unsafe:'没有安全落点，已留在原地',expired:'落点或风险发生变化，请重新汇合',
  busy:'约战期间无法传送',timeout:'汇合未确认，请重新尝试'};

export class Meeting {
  constructor(mp,send,move) {
    Object.assign(this,{mp,send,move});
    window.addEventListener('blur',()=>this.clear());
  }

  start(target) {
    const {mp}=this,p=mp.player;
    if (p.arenaRestricted || this.pending || p.isDead || p.bedRest || p.interactionModalOpen || p.snowRide) return false;
    const id=target ?? [...mp.remotePlayersMap].find(([,other])=>visibleTeammate(other))?.[0];
    if (!mp.connected || !visibleTeammate(mp.remotePlayersMap.get(id))) return this.clear('hidden');
    this.pending={target:id,request:crypto.randomUUID?.() ?? 'r'+Date.now()};
    return this.submit(false);
  }

  submit(confirm) {
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.clear('timeout'),6000);
    if (!this.send({type:'rally_request',...this.pending,confirm})) return this.clear('timeout');
    return true;
  }

  clear(error) {
    this.pending=null;
    clearInterval(this.ticker);
    clearTimeout(this.timer);
    this.close();
    if (error) this.mp.hud.showBanner(errors[error] || errors.expired,'','warn',2200);
    return false;
  }

  close() {
    if (!this.dialog) return;
    this.dialog.close();
    this.dialog.remove();
    this.dialog=null;
    this.mp.player.setInteractionModalOpen(false);
    this.focus?.focus?.({preventScroll:true});
  }

  receive(m) {
    if (this.mp.player.arenaRestricted) return this.clear();
    if (!this.pending || this.pending.request!==m.request) return;
    const {mp}=this,p=mp.player,other=mp.remotePlayersMap.get(this.pending.target);
    if (m.error) return this.clear(m.error);
    if (!visibleTeammate(other) || p.isDead || p.bedRest || p.snowRide || p.interactionModalOpen) return this.clear('hidden');
    if (m.position) {
      this.clear();
      this.move(m.position,other);
      return;
    }
    if (!m.warn) return this.clear('expired');
    clearTimeout(this.timer);
    this.focus=document.activeElement;
    const d=this.dialog=document.createElement('dialog');
    d.id='rally-warning';
    d.setAttribute('aria-label','汇合风险确认');
    d.innerHTML='<b>汇合风险确认</b><span role="timer"></span>'+
      (m.arena?'<p>⚔ 竞技场 · 进入后将开启互相伤害</p>':'')+
      (m.tnt?'<p>⚠ TNT · 落点在爆炸范围内</p>':'')+
      '<button autofocus>取消</button><button>仍要传送</button>';
    for (const type of ['pointerdown','pointerup','mouseup','mousedown','touchstart','touchend','touchcancel','keydown','keyup','click'])
      d.addEventListener(type,e=>e.stopPropagation());
    d.oncancel=e=>{e.preventDefault();this.clear();};
    d.querySelector('button').onclick=()=>this.clear();
    d.lastElementChild.onclick=()=>{
      if (!this.pending) return;
      clearInterval(this.ticker);
      this.close();
      this.submit(true);
    };
    document.body.append(d);
    p.setInteractionModalOpen(true);
    d.showModal();
    d.querySelector('button').focus();
    const end=performance.now()+8000;
    const tick=()=>{
      if (!this.pending || !visibleTeammate(mp.remotePlayersMap.get(this.pending.target)) || p.isDead) return this.clear('hidden');
      const seconds=Math.ceil((end-performance.now())/1000);
      if (seconds<=0) return this.clear();
      d.querySelector('span').textContent=seconds+' 秒后取消';
    };
    this.ticker=setInterval(tick,150);
    tick();
  }
}
