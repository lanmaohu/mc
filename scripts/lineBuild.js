import * as THREE from 'three';
import { lineItem, dragLine, checkLine } from './buildLine.js';
import { lineReason } from './lineValidation.js';
import { reconcileSalvageInventory } from './salvageLedger.js';
import { RESOURCE_NAMES, blocks } from './blocks.js';

export const freeKey=e=>!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey &&
  !e.target.closest?.('input,select,textarea,[contenteditable],dialog');
export function isolate(el) {
  for(const type of ['pointerdown','pointerup','touchstart','touchend','mousedown','mouseup','click','keydown','keyup'])
    el.addEventListener(type,e=>e.stopPropagation());
}

export class LineBuild {
  constructor(mp,scene,saves,touch) {
    const p=mp.player;
    Object.assign(this,{mp,p,saves});
    p.lineBuild=this;
    const geometry=new THREE.EdgesGeometry(new THREE.BoxGeometry(1.012,1.012,1.012));
    this.frames=Array.from({length:8},()=>{
      const frame=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({depthTest:false,transparent:true}));
      frame.renderOrder=15;
      frame.visible=false;
      scene.add(frame);
      return frame;
    });
    const dlg=this.dialog=document.createElement('dialog');
    dlg.className='p4-panel';dlg.id='line-confirm';
    dlg.innerHTML='<strong>确认连续建造</strong><p></p><button autofocus>取消</button><button>确认建造</button>';
    document.body.append(dlg);isolate(dlg);
    dlg.oncancel=e=>{e.preventDefault();this.cancel();};
    dlg.querySelector('button').onclick=()=>this.cancel();
    dlg.lastChild.onclick=()=>this.commit();
    const btn=this.button=document.getElementById('line-toggle');
    btn.addEventListener('touchstart',e=>{e.preventDefault();this.toggle();},{passive:false});
    btn.onclick=()=>this.toggle();
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape' && this.enabled) {e.stopImmediatePropagation();e.preventDefault();this.cancel();return;}
      if (freeKey(e) && e.code==='KeyL' && this.available()) this.toggle();
    },true);
    document.addEventListener('mousedown',e=>{
      if (this.enabled && e.button===2 && !e.target.closest?.('button,dialog') && this.available()) {
        e.stopImmediatePropagation();e.preventDefault();this.begin();
      }
    },true);
    document.addEventListener('mouseup',e=>{if (e.button===2 && this.dragging) this.release();},true);
    document.addEventListener('mousemove',e=>{
      if (!this.dragging || this.touchId!=null) return;
      e.stopImmediatePropagation();
      this.move(this.dx+e.movementX,this.dy+e.movementY);
    },true);
    const place=touch.btnPlace;
    for (const type of ['touchstart','touchmove','touchend','touchcancel']) {
      place.addEventListener(type,e=>{
        if (!this.enabled) return;
        e.preventDefault();e.stopImmediatePropagation();
        if (type==='touchstart' && !this.dragging) {
          const t=e.changedTouches[0];
          this.touchId=t.identifier; this.sx=t.clientX;this.sy=t.clientY;
          this.begin();return;
        }
        const t=[...e.changedTouches].find(t=>t.identifier===this.touchId);
        if (!t) return;
        if (type==='touchmove') this.move(t.clientX-this.sx,t.clientY-this.sy);
        if (type==='touchend') this.release();
        if (type==='touchcancel') this.cancel();
      },{capture:true,passive:false});
    }
    window.addEventListener('blur',()=>this.cancel());
  }

  available() {
    const p=this.p;
    return p.isActive && !p.arenaRestricted && !p.teamView?.frozen() && !p.interactionModalOpen && !p.isDead && !p.bedRest && !p.snowRide && !this.pending;
  }

  toast(text) {this.mp.hud.showToast(text,2400);}
  toggle() {
    if (this.enabled) return this.cancel();
    if (!this.available()) return;
    const key=lineItem(this.p.getHeldPlacementKey());
    if (!key) return this.toast('选中有库存的泥土、草、原木、石头、沙子、树叶或雪块');
    if (!this.mp.solo && !this.mp.p4) return this.toast('当前房间不支持连续建造');
    this.enabled=key;
    this.button.textContent='结束连建';
  }

  begin() {
    const p=this.p;
    if (this.dragging || !this.available()) return;
    if (!p.selectedCoords || !p.hitCell) return this.toast('请先瞄准可放置的方块面');
    this.request={id:crypto.randomUUID(),key:this.enabled,start:p.selectedCoords.clone(),anchor:p.hitCell.clone(),
      arenaRound:p.world.arenaRound??0};
    this.origin=p.position.clone();
    this.axis=null;
    this.dragging=true;
    this.p.selectionHelper.visible=false;
    this.move(0,0);
    if (!this.mp.solo && !this.mp.sendTeam({type:'line_begin',...this.request},true)) this.cancel();
  }

  move(dx,dy) {
    this.dx=dx;this.dy=dy;
    const forward=this.p.camera.getWorldDirection(new THREE.Vector3());
    const horizontal=Math.hypot(forward.x,forward.z)||1;
    const unit=this.p.isTouchMode?20:35;
    const delta=this.p.position.clone().sub(this.origin);
    // Drag sideways along the screen plane, vertically for columns, diagonally for depth.
    const depth=Math.abs(dx)>Math.abs(dy)*.32 && Math.abs(dx)<Math.abs(dy)*1.6;
    delta.x+=(depth?-dy*forward.x:-dx*forward.z)/horizontal/unit;
    delta.z+=(depth?-dy*forward.z:dx*forward.x)/horizontal/unit;
    if (!depth) delta.y-=dy/unit;
    this.row=dragLine(this.request.start,delta,this.axis);
    this.axis=this.row.axis;
    this.preview();
  }

  preview() {
    const {p,mp,row}=this, w=p.world;
    p.selectionHelper.visible=false;
    const players=[p.position,...[...mp.remotePlayersMap.values()].filter(r=>r.isActive&&!r.isDead).map(r=>r.targetPosition)];
    const stock=p.inventory[this.enabled];
    const result=checkLine(row.cells,stock,c=>lineReason(c,p.position,(x,y,z)=>w.getBlock(x,y,z)?.id,
      v=>w.canEditTerrain(v.x,v.y,v.z,p.position),players));
    const changed=this.request.arenaRound!==(w.arenaRound??0);
    const reason=changed?'回合已更新':result.errors.find(Boolean);
    this.frames.forEach((frame,i)=>{
      frame.visible=i<row.cells.length;
      if (!frame.visible) return;
      frame.position.copy(row.cells[i]);
      frame.material.color.setHex(result.errors[i]||changed?0xff504d:0x61ffad);
    });
    const marks=result.errors.map(v=>v||changed?'✕':'✓').join(' ');
    this.label=namesForLine(this.enabled,row.length,stock)+'　'+marks+(reason?' · '+(reason.includes('stock')?'库存不足':reason):'');
    this.dialog.querySelector('p').textContent=this.label;
    this.dialog.querySelector('p').style.color=reason?'#ff9f99':'';
    this.dialog.lastChild.disabled=!result.ok || changed;
    return result.ok && !changed;
  }

  release() {
    if (!this.dragging) return;
    this.dragging=false;
    this.touchId=null;
    this.preview();
    this.p.setInteractionModalOpen(true);
    this.dialog.showModal();
    this.dialog.querySelector('button').focus();
  }

  cancel() {
    if (this.dialog.open) {
      this.dialog.close();
      this.p.setInteractionModalOpen(false);
    }
    this.enabled=this.dragging=false;
    this.touchId=this.row=this.request=null;
    for(const frame of this.frames) frame.visible=false;
    this.button.textContent='连续建造';
  }

  tick() {
    if (this.pending) return '正在核实建造…';
    if (!this.enabled) return '';
    if (this.p.isDead || this.p.getHeldPlacementKey()!==this.enabled || this.p.snowRide ||
        (!this.dialog.open&&!this.available())) {this.cancel();return '';}
    if (this.dragging) this.move(this.dx,this.dy);
    else if (this.dialog.open) this.preview();
    if (this.dialog.open) return '';
    return this.row?this.label:'连建 · 拖动放置，松开预览';
  }

  commit() {
    if (!this.dialog.open || this.pending || !this.preview()) return;
    const {p,mp,row,request}=this;
    if (mp.isBlockInventoryActionPending()) return this.toast('请等待上一项操作完成');
    this.cancel();
    if (mp.solo) {
      const edits=row.cells.map(c=>({...c,blockId:blocks[request.key].id}));
      let ok=false;
      try {ok=this.saves.commitOfflineLine(edits,request.key);} catch {ok=false;}
      return this.toast(ok?'建造完成':'保存失败，未扣材料');
    }
    const snapshot=mp.prepareProfileSave({...p.serializeProgress(),name:p.playerName,updatedAt:Date.now()});
    if (!snapshot.saveSession || !mp.connected) return this.toast('请等待背包同步');
    this.pending=request;
    if (!mp.sendTeam({...snapshot,...request,type:'line_commit',axis:row.axis||'x',sign:row.sign||1,length:row.length},true)) {
      this.pending=null;return this.toast('未能发送，未扣材料');
    }
    this.retry=setInterval(()=>mp.sendTeam({type:'line_query',id:request.id,key:request.key}),1800);
  }

  receive(msg) {
    if (msg.begun) return;
    if (msg.id===this.pending?.id) {
      clearInterval(this.retry);
      this.pending=null;
      if (msg.ok) {
        const patch=reconcileSalvageInventory(this.p.inventory,this.p.salvageLedger,msg.ledger);
        this.p.salvageLedger=msg.ledger;
        this.p.applyInventoryChange(patch);
      }
    } else if (msg.id===this.request?.id) this.cancel();
    else return;
    this.toast(msg.ok?'建造完成':msg.error);
  }
}

function namesForLine(key,n,stock) {
  return RESOURCE_NAMES[key]+' ×'+n+'　'+stock+' → '+Math.max(0,stock-n);
}
