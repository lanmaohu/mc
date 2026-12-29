import './community.css';
import { landContains, LAND_ITEMS, LAND_COST, canTransfer, canClaim } from './landRules.js';
import { CHAT_EMOTES, normalizeChat, chatLength } from './chatRules.js';
import { reconcileSalvageInventory } from './salvageLedger.js';
import { moveToLanding } from './spawnReturn.js';
import { CommunityScene } from './communityScene.js';

const materials = {tree:'原木',stone:'石头',dirt:'泥土',sand:'沙子',coal:'煤炭',iron:'铁矿石'};
const offline = '连接已断开，重连后再发';
function el(tag,style='',text='') {
  const node=document.createElement(tag);
  node.className=style;
  node.textContent=text;
  return node;
}
function button(text,action,style='',disabled=false) {
  const node=el('button',style,text);
  node.type='button';
  node.disabled=disabled;
  node.onclick=action;
  return node;
}
function row(...nodes) {
  const group=el('div','cm-row');
  group.append(...nodes);
  return group;
}

export class CommunityView {
  // A physical key can still be repeating after the dialog has cleared movement.
  down=new Set();
  waitForRelease=new Set();
  predictions=new Map();
  log=[];
  muted=new Map();
  invites=new Map();
  title='我的家';
  key='tree';
  constructor(options) {
    Object.assign(this,options);
    this.visual=new CommunityScene(this);
    const menu=()=>this.open('home');
    this.home=button('⚑ 家园',menu,'save-btn');
    this.mobile=button('⚑ 家园',menu,'touch-pill');
    this.mobile.id='btn-touch-home';
    this.core=button('⚑ 领地核心　·　21 × 21 格',()=>{
      this.forge.close();
      this.open(this.mine?'home':'claim');
    },'cm-core');
    document.querySelector('#btn-return-spawn').after(this.home);
    document.querySelector('#btn-touch-return-spawn').after(this.mobile);
    document.querySelector('.forge-res-bar').after(this.core);
    this.feed=el('div','cm-feed');
    this.talk=button('聊天　/',()=>this.open('chat'),'cm-talk');
    this.dialog=el('dialog','cm');
    this.dialog.oncancel=e=>{e.preventDefault();this.close();};
    this.dialog.addEventListener('pointerdown',e=>e.stopPropagation());
    this.dialog.addEventListener('mousedown',e=>e.stopPropagation());
    this.dialog.addEventListener('contextmenu',e=>e.preventDefault());
    this.preview=button('查看选址　C',()=>this.open(this.walking),'cm-preview');
    this.inviteButton=button('共建邀请　Y',menu,'cm-invite');
    this.banner=el('div','cm-banner');
    document.body.append(this.dialog,this.feed,this.talk,this.preview,this.inviteButton,this.banner);
    this.entries=[this.mobile,this.home,this.core,this.feed,this.talk,this.preview,this.inviteButton,this.banner];
    for(const n of this.entries) {
      n.hidden=true;
      n.addEventListener('mousedown',event=>event.stopPropagation());
      n.addEventListener('touchstart',event=>event.stopPropagation(),{passive:true});
    }
    this.world.holdHomeEdit=(cell,effect)=>{
      if(!this.at(cell.x,cell.z)) return false;
      this.predictions.set([cell.x,cell.y,cell.z].join(),effect);
      return true;
    };
    this.world.homeCanEdit=(x,z,pos)=>{
      const plot=this.at(x,z);
      if(!plot || (plot.build && this.mp.connected)) return true;
      if(pos && !(this.warnUntil>Date.now())) {
        this.warnUntil=Date.now()+1800;
        this.toast(!this.mp.connected?'请重连后再建造':'这是'+plot.host+'的领地，请让领主邀请你共建');
      }
      return false;
    };
    window.addEventListener('keydown',e=>this.keyboard(e),true);
    window.addEventListener('keyup',e=>{
      this.down.delete(e.code);
      this.waitForRelease.delete(e.code);
      if(e.code==='KeyX') this.sneak=false;
      if(this.page) e.stopImmediatePropagation();
    },true);
    window.addEventListener('blur',()=>{this.sneak=false;this.down.clear();});
    const resize=()=>{
      const v=window.visualViewport;
      this.dialog.style.setProperty('--cm-height',(v?.height??innerHeight)+'px');
      this.dialog.style.setProperty('--cm-top',(v?.offsetTop??0)+'px');
    };
    window.visualViewport?.addEventListener('resize',resize);
    window.visualViewport?.addEventListener('scroll',resize);
    resize();
  }

  // Keep predicted loot out of the bag until the server has saved the edit.
  bindBatch(batch) {
    if(!this.predictions.size || batch.homeEffects) return;
    batch.homeEffects=batch.edits.map(c=>{
      const key=[c.x,c.y,c.z].join();
      const effect=this.predictions.get(key);
      this.predictions.delete(key);
      return effect;
    });
  }
  settleBatch(batch,ack) {
    batch?.homeEffects?.forEach((effect,i)=>{
      if(!effect) return;
      const cell=batch.edits[i];
      const rejected=ack.denied?.includes(i) || ack.edits?.some(c=>
        c.x===cell.x && c.y===cell.y && c.z===cell.z && c.blockId!==cell.blockId);
      if(rejected) {
        const k=effect.placed;
        if(k) this.player.applyInventoryChange({[k]:(this.player.inventory[k]??0)+1});
        this.toast('领地或方块已变化，操作已取消');
      } else {
        for(const k of effect.drops??[]) this.player.dropManager?.spawnDrop(cell,k);
      }
    });
  }

  get mine() {return this.data?.plots.find(h=>h.own);}
  at(x,z) {return this.data?.plots.find(h=>landContains(h,{x:Math.round(x),z:Math.round(z)}));}
  toast(message) {this.hud.showToast(message,2000);}
  info(message) {
    if(this.page) this.status.textContent=message;
    else this.toast(message);
  }
  clear() {
    this.close(false);
    this.log=[];
    this.predictions.clear();
    this.feed.replaceChildren();
    this.draft='';
    this.allMuted=false;
    this.muted.clear();
    this.invites.clear();
    this.data=this.room=this.walking=this.inside=null;
    this.visual.clear();
    this.title='我的家';
    for(const n of this.entries) n.hidden=true;
  }
  init(data,room) {
    if(this.room!==room || !data) this.clear();
    if(!data) return;
    this.room=room;
    this.refresh(data);
    if(this.page==='chat') this.info('');
  }
  refresh(data) {
    this.data=data;
    this.visual.homes(data.plots);
    if(this.page==='home') this.panel();
    this.showBoundary=this.showBoundary && this.mine;
    if(!this.mine && ['box','move','dissolve'].includes(this.page)) this.open('home');
  }
  disconnect() {
    clearTimeout(this.retry);
    this.pending=this.sending=null;
    this.invites.clear();
    this.visual.clearBubbles();
    this.walking=null;
    if(this.page==='chat') this.info(offline);
    else this.close(false);
  }
  keyboard(e) {
    if(!e.repeat) {
      this.down.add(e.code);
      this.waitForRelease.delete(e.code);
    }
    if(!this.page && e.repeat && this.waitForRelease.has(e.code)) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if(this.page) {
      e.stopImmediatePropagation();
      if(e.isComposing || this.composing || e.keyCode===229) return;
      if(e.key==='Escape') {e.preventDefault();this.close();}
      if(e.key==='Enter' && e.target===this.input) {
        e.preventDefault();
        if(!e.repeat && this.page==='chat' && performance.now()>=this.composedUntil) this.say();
      }
      return;
    }
    if(!this.data || !this.player.isActive || this.player.interactionModalOpen || this.mp.arcade?.active ||
       this.mp.arcade?.page || e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey ||
       e.altKey || e.target.closest?.('input,textarea,select,[contenteditable],dialog') || document.querySelector('dialog[open]')) return;
    const page=e.key==='/' || e.code==='Slash'?'chat':e.code==='KeyC' && this.walking ||
      e.code==='KeyY' && this.invites.size && 'home';
    if(page) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.open(page);
    }
  }
  open(page) {
    const p=this.player;
    if(page!=='chat' && p.arenaRestricted) return this.toast('竞技场内无法使用家园');
    if(!page || !this.data || p.isDead || (!this.page && p.interactionModalOpen)) return;
    if(this.pending) return this.info('正在核对家园操作，请稍候');
    if(!this.page) {
      this.sneak=page==='chat' && p.isCrouching;
      this.touch.cancelInput();
      p.startPlaying(false);
      p.setInteractionModalOpen(true);
    }
    this.walking=null;
    this.showBoundary=null;
    this.page=page;
    this.composing=false;
    this.composedUntil=0;
    this.dialog.dataset.page=page;
    this.panel();
    if(!this.dialog.open) this.dialog.showModal();
    if(page==='chat') {
      this.input.focus();
      this.scroll.scrollTop=this.scroll.scrollHeight;
    }
  }
  close(resume=true) {
    if(!this.page) return;
    const p=this.player;
    this.waitForRelease=new Set(this.down);
    const chat=this.page==='chat';
    this.page=this.input=this.box=null;
    if(chat) this.messages();
    this.dialog.close();
    this.dialog.replaceChildren();
    p.setInteractionModalOpen(false);
    if(resume && !p.isDead) p.startPlaying(!p.isTouchMode);
    if(this.sneak && resume && !p.isTouchMode) p.setCrouching(true);
    this.sneak=false;
    this.visual.outline(null);
  }

  panel() {
    const page=this.page;
    const heading={home:this.mine?.name??'家园',claim:'安家选址',move:'搬迁核心',box:'私人箱',chat:'房间聊天',dissolve:'解散领地'};
    this.input=null;
    this.status=el('div','cm-status');
    this.status.role='status';
    this.body=el('section','cm-body');
    this.dialog.replaceChildren(row(el('strong','',heading[page]),button('关闭',()=>this.close(),'cm-close')),this.body,this.status);
    if(page==='chat') this.chatPanel();
    else if(page==='claim' || page==='move') this.sitePanel();
    else if(page==='box') this.storage();
    else if(page==='dissolve') {
      this.body.append(el('p','cm-warn','确认解散「'+this.mine.name+'」？原建筑留在原地并失去保护，材料不退。'),
        row(button('取消',()=>this.open('home')),button('确认解散',()=>this.act('dissolve'),'cm-danger')));
    } else this.manage();
  }
  field(value,limit,update) {
    const input=this.input=el('input');
    input.value=value;
    input.maxLength=2048;
    input.setAttribute('aria-label',limit===12?'家名':'房间消息');
    const count=el('small');
    input.oninput=()=>{
      update(input.value);
      const n=chatLength(input.value);
      count.textContent=n+' / '+limit;
      count.className=n>limit?'cm-warn':'';
    };
    input.addEventListener('compositionstart',()=>{this.composing=true;});
    input.addEventListener('compositionend',()=>{
      this.composing=false;
      this.composedUntil=performance.now()+60;
    });
    input.oninput();
    return row(input,count);
  }
  sitePanel() {
    const move=this.page==='move';
    const map=this.map=el('canvas','cm-map');
    map.width=map.height=126;
    this.location=el('div','cm-location','核对选址中…');
    this.body.append(row(map,this.location));
    if(move) this.body.append(el('p','cm-warn','只移动核心，原建筑留在原地并失去保护。保留成员、私人箱与陈列。'));
    else {
      const cost=row();
      for(const [k,n] of Object.entries(LAND_COST)) {
        const have=this.player.inventory[k]??0;
        cost.append(el('div',have<n?'cm-warn':'cm-ok',materials[k]+' '+have+' / '+n+(have<n?'　缺 '+(n-have):'')));
      }
      this.body.append(this.field(this.title,12,s=>this.title=s),cost);
    }
    this.confirm=button(move?'确认搬迁':'⚑ 确认安家',()=>this.act(this.page,{...this.pos,title:this.title}),'cm-primary',true);
    this.body.append(el('small','','21 × 21 格 · 地下至天空 · '+(move?'搬迁免费':'确认后扣料')),
      row(this.confirm,button('调整位置',()=>{this.walking=this.page;this.close();}),button('取消',()=>this.close())));
    this.nextPreview=0;
    this.checked=null;
    this.checkSite();
  }
  checkSite() {
    const p=this.player.position;
    const cell=[Math.round(p.x),Math.round(p.y*10),Math.round(p.z),this.data.revision].join();
    const time=performance.now();
    if(time<this.nextPreview || (this.checked===cell && time<this.refreshAt)) return;
    this.nextPreview=time+250;
    this.refreshAt=time+2200;
    this.checked=cell;
    this.previewId=crypto.randomUUID();
    this.mp.flushPendingBlockEdits();
    if(!this.mp.sendTeam({type:'home_action',action:'preview',id:this.previewId},true)) this.info(offline);
  }
  siteResult({id,error,pos}) {
    if(id!==this.previewId || !(this.walking || ['claim','move'].includes(this.page))) return;
    this.visual.outline(pos,!!error);
    this.pos=pos;
    this.preview.textContent=(error || '✓ 可以安家')+' · 查看选址 C';
    if(this.walking) return;
    this.visual.map(this.map,pos,!!error);
    this.location.classList.toggle('cm-bad',!!error);
    this.location.textContent=error || '✓ 可以安家　四周各 10 格';
    this.confirm.disabled=!!error || (this.page==='claim' && !canClaim(this.player.inventory));
  }
  manage() {
    const h=this.mine, b=this.body;
    for(const v of this.invites.values()) {
      const reply=action=>this.act(action,{token:v.token});
      v.timer=el('small');
      b.append(row(el('b','',v.author+' 邀你共建「'+v.name+'」'),v.timer),
        el('small','','可以建造、改牌和操作门床，不能使用私人箱。'),
        row(button('接受',()=>reply('accept'),'cm-primary'),button('拒绝',()=>reply('decline'))));
    }
    if(h) {
      b.append(row(button('回家',()=>this.act('return'),'cm-primary'),button('私人箱 · 4 格内',()=>this.act('box'))),
        row(this.field(h.name,12,()=>{}),button('改名',()=>this.act('rename',{title:this.input.value}))),
        el('b','','陈列样式'),row(...['wood','flower','off'].map((style,i)=>
          button(['木架','花盆','收起'][i],()=>this.act('style',{style}),style===h.style?'cm-selected':''))),
        el('b','','共建名单　'+h.members.length+' / 4'));
      for(const m of h.members) b.append(row(el('span','',m.name),button('移除',()=>this.act('remove',{member:m.id}),'cm-danger')));
      const friends=el('select');
      friends.setAttribute('aria-label','同房好友');
      for(const [id,peer] of this.mp.remotePlayersMap) friends.add(new Option(peer.displayName||peer.name,id));
      if(friends.length) b.append(row(friends,button('邀请共建',()=>this.act('invite',{target:friends.value}),'',h.members.length>=4)));
      else b.append(el('small','','有好友进入房间后可邀请共建'));
      b.append(row(button('查看边界',()=>{this.close();this.showBoundary=h;this.boundaryUntil=Date.now()+12000;}),
        button('搬迁核心',()=>this.open('move')),button('解散',()=>this.open('dissolve'),'cm-danger')),
        el('small','','搬迁或解散后，旧建筑留在原地，失去保护。'));
    } else b.append(button('⚑ 领地核心 · 选择空地',()=>this.open('claim'),'cm-primary'));
    for(const plot of this.data.plots.filter(v=>!v.own && v.build)) {
      b.append(row(el('span','',plot.name+' · 共建者'),button('退出共建',()=>this.act('leave',{plot:plot.id}))));
    }
  }
  storage() {
    const grid=el('div','cm-grid'), k=this.key, inv=this.player.inventory;
    for(const item of LAND_ITEMS) grid.append(button(materials[item]+'　'+(this.box[item]??0)+'/99',
      ()=>{this.key=item;this.panel();},item===k?'cm-selected':''));
    const trade=n=>button((n>0?'存 ':'取 ')+Math.abs(n)+' 个',()=>this.act('transfer',{key:k,amount:n}),
      n>0?'cm-primary':'',!canTransfer(inv,this.box,k,n));
    this.body.append(grid,el('small','',materials[k]+' · 背包 '+(inv[k]??0)+' 个'),row(trade(1),trade(-1)),
      row(trade(10),trade(-10)),button('返回家园',()=>this.open('home')));
  }

  act(action,args={}) {
    const {mp,player:p}=this;
    if(!mp.connected) return this.info(offline);
    if(!this.saveManager.profileHydrated || mp.isBlockInventoryActionPending() || mp.isWeaponUpgradePending() ||
       mp.isDoorActionPending() || mp.meeting?.pending || mp.accountGame?.paused || mp.accountGame?.transferring ||
       mp.isProfileSaveBlocked(p.playerName)) return this.info('请等上次操作保存完成');
    if(action==='return' && (p.bedRest || p.snowRide || p.teamView?.inRound())) return this.info('当前状态无法回家');
    const id=crypto.randomUUID();
    const req={type:'home_action',id,action,revision:this.data.revision,...args};
    mp.flushPendingBlockEdits();
    if(action==='claim' || action==='transfer') {
      const snapshot=mp.prepareProfileSave({...p.serializeProgress(),name:p.playerName,updatedAt:Date.now()});
      if(!snapshot.saveSession || !mp.sendTeam({...snapshot,type:'save_progress'})) return this.info('请等待背包同步');
      Object.assign(req,mp.prepareProfileSave({name:p.playerName}));
    }
    if(!mp.sendTeam(req,true)) return this.info(offline);
    this.pending=req;
    this.info('正在确认…');
    this.retry=setTimeout(()=>mp.sendTeam({type:'home_action',action:'query',id}),3500);
  }
  receive(m) {
    if(!this.data || this.mp.accountGame?.ended) return;
    switch(m.type) {
      case 'room_chat': {
        m.time=Date.now();
        this.log.push(m);
        if(this.log.length>30) this.log.shift();
        this.messages();
        if(!this.allMuted && !this.muted.has(m.tag)) this.visual.add(m);
        return;
      }
      case 'chat_result':
        if(m.id!==this.sending?.id) return;
        if(!m.error && this.sending.text===this.draft) {
          this.draft='';
          if(this.page==='chat') {this.input.value='';this.input.oninput();}
        }
        this.sending=null;
        if(m.error || this.page==='chat') this.info(m.error);
        return;
      case 'home_invite':
        this.invites.set(m.token,{...m,end:Date.now()+30000});
        if(this.page==='home') this.panel();
        else this.toast(m.author+' 邀请你共建「'+m.name+'」');
        return;
      case 'home_state':return this.refresh(m.homes);
      case 'home_note':return this.info(m.note);
    }
    if(m.action==='preview') return this.siteResult(m);
    if(!this.pending || m.id!==this.pending.id) return;
    clearTimeout(this.retry);
    const {action,token}=this.pending;
    this.pending=null;
    if(token) this.invites.delete(token);
    if(m.ledger) {
      const p=this.player;
      const patch=reconcileSalvageInventory(p.inventory,p.salvageLedger,m.ledger);
      p.salvageLedger=m.ledger;
      p.applyInventoryChange(patch);
    }
    if(m.homes) this.refresh(m.homes);
    if(m.error) {
      this.checked=null;
      return this.info(m.error);
    }
    if(m.spot && !this.player.arenaRestricted && !this.player.isDead && !this.player.bedRest && !this.player.snowRide && !this.player.teamView?.inRound()) {
      this.close();
      moveToLanding(this.player,this.touch,m.spot,{x:m.spot.x,z:m.spot.z-1});
      this.mp.syncPlayerState();
      return this.toast('已回到家附近');
    }
    if(m.box && ['box','home'].includes(this.page)) {
      this.box=m.box;
      this.open('box');
    }
    if(['claim','move','dissolve'].includes(action)) this.close();
    if(m.note) this.info(m.note);
  }

  chatPanel() {
    this.scroll=el('div','cm-log');
    const footer=el('div','cm-type');
    const field=this.field(this.draft??'',60,s=>this.draft=s);
    this.input.placeholder='和同房玩家说点什么…';
    this.input.enterKeyHint='send';
    this.mute=button('',()=>{
      this.allMuted=!this.allMuted;
      this.visual.clearBubbles();
      this.messages();
    });
    footer.append(field,button('发送',()=>this.say(),'cm-primary'),button('关闭',()=>this.close()));
    this.body.append(this.scroll,row(...Object.entries(CHAT_EMOTES).map(([k,icon],i)=>
      button(icon+' '+['挥手','点赞','爱心','集合'][i],()=>this.say(k)))),footer);
    this.dialog.firstChild.insertBefore(this.mute,this.dialog.firstChild.lastChild);
    this.messages();
    if(!this.mp.connected) this.info(offline);
  }
  say(emote) {
    if(!this.mp.connected) return this.info(offline);
    if(this.composing || this.sending) return;
    if(!emote && !normalizeChat(this.draft)) return this.info('请输入 1–60 字的单行消息');
    const req={id:crypto.randomUUID(),type:'chat_send',...(emote?{emote}:{text:this.draft})};
    if(this.mp.sendTeam(req,true)) this.sending=req;
    else this.info(offline);
    this.input.focus();
  }
  messages() {
    const chat=this.page==='chat';
    const visible=this.allMuted?[]:this.log.filter(m=>!this.muted.has(m.tag));
    this.feed.replaceChildren();
    if(chat) {
      this.mute.textContent=this.allMuted?'开启聊天':'全部静音';
      this.scroll.replaceChildren();
      for(const [tag,name] of this.muted) this.scroll.append(row(el('span','',name+'（已静音）'),
        button('恢复',()=>{this.muted.delete(tag);this.messages();})));
      if(!visible.length) this.scroll.append(el('small','',this.allMuted?'聊天显示已关闭':'暂无消息 · 离开房间后清空'));
    }
    for(const m of chat?visible:visible.slice(-3)) {
      const line=el('div','cm-msg');
      const mute=()=>{
        this.muted.set(m.tag,m.author);
        this.visual.drop(m.from);
        this.messages();
      };
      line.append(chat?button(m.author,mute):el('b','',m.author),el('span','',m.text));
      if(chat) this.scroll.append(line);
      else if(m.time+6000>Date.now()) {
        line.style.animationDelay=(m.time-Date.now())+'ms';
        this.feed.append(line);
      }
    }
    if(chat) this.scroll.scrollTop=this.scroll.scrollHeight;
  }
  update() {
    if(!this.data) return;
    const {mp,player:p}=this;
    if(mp.accountGame?.ended || mp.solo) return this.clear();
    const enabled=!mp.arcade?.active && !mp.arcade?.page && !p.isDead;
    const homeEnabled=enabled && !p.arenaRestricted;
    if(this.page && (!enabled || (!homeEnabled && this.page!=='chat'))) this.close(false);
    if(!homeEnabled) this.walking=this.showBoundary=null;
    for(const n of [this.home,this.mobile,this.core]) n.hidden=!homeEnabled;
    const play=enabled && p.isActive && !p.interactionModalOpen;
    this.feed.hidden=this.talk.hidden=!play;
    if(!enabled) this.visual.clearBubbles();
    const now=Date.now();
    for(const [k,v] of this.invites) {
      if(v.timer) v.timer.textContent=Math.ceil((v.end-now)/1000)+' 秒';
      if(now>=v.end) {
        this.invites.delete(k);
        if(this.page==='home') this.panel();
      }
    }
    this.inviteButton.hidden=!homeEnabled || !play || !this.invites.size;
    this.preview.hidden=!play || !this.walking;
    if(this.walking || ['claim','move'].includes(this.page)) this.checkSite();
    else if(this.showBoundary && now<this.boundaryUntil) this.visual.outline(this.showBoundary);
    else this.visual.outline(null);
    const here=this.at(p.position.x,p.position.z);
    const label=here?here.name+' · '+(here.own?'领主':here.build?'共建者':'访客'):'';
    if(label!==this.inside) {
      this.banner.textContent=this.inside=label;
      this.bannerUntil=now+2600;
    }
    this.banner.hidden=!play || !label || now>this.bannerUntil;
    this.visual.tick(enabled);
  }
}
