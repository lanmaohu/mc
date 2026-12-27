import { layout,limits,moveKey,positionKeys,loadLayout,saveLayout,defaults } from './touchLayout.js';
import { editorSheet } from './panels.js';
import { clamp } from './motion.js';

const blocked='这个位置会遮住其他操作或战斗提示，请换个位置。';

export class ControlEditor{
  constructor(game){
    this.game=game;
    this.layouts=[loadLayout(false),loadLayout(true)];
    this.editor=game.el('.ca-edit');
    this.editor.innerHTML=editorSheet();
    this.refresh();
    window.addEventListener('resize',()=>{
      game.resetInput();
      this.refresh();
      if(game.page==='arrange')game.setPage('settings');
      if(game.page==='settings')game.paint();
    });
  }

  refresh(){
    const g=this.game;
    this.cancelDrag();
    this.w=g.root.clientWidth;
    this.h=g.root.clientHeight;
    const wide=this.w>this.h;
    if(wide!==g.wide){
      g.wide=wide;
      this.settings=this.layouts[+wide];
      g.draft=structuredClone(this.settings);
    }
    this.arranged=layout(this.w,this.h,this.settings);
    this.preview();
    positionKeys(g.ui,this.arranged);
  }

  cancelDrag(){
    if(!this.drag)return;
    this.drag.el.style.transform='';
    this.drag.el.classList.remove('ca-dragging');
    this.drag=null;
  }
  preview(){
    const g=this.game;
    this.editLayout=layout(this.w,this.h,g.draft);
    g.layoutHint=!this.editLayout?'空间不足，请旋转设备后重试。':
      !this.editLayout.restored?'自定义位置在此屏幕会重叠，已临时采用默认位置。':
      this.editLayout.constrained?'屏幕空间有限，按键已限制为 '+this.editLayout.size+' 像素。':'';
    positionKeys(this.editor,this.editLayout);
  }

  click(cmd,v){
    const g=this.game;
    if(cmd==='settings'){
      this.back=g.page;
      g.draft=structuredClone(this.settings);
      this.preview();
      g.setPage('settings');
      return true;
    }
    if(cmd==='apply'||cmd==='cancelSettings'){
      if(cmd==='apply'){
        this.settings=this.layouts[+g.wide]=g.draft;
        this.refresh();
        g.toast(saveLayout(g.wide,g.draft)?'已保存当前方向的操作布局':'本机未允许存储，设置仅在本次生效');
      }
      g.setPage(this.back);
      return true;
    }
    if(cmd==='arrange'){
      if(!this.editLayout){g.toast(g.layoutHint);return true;}
      this.start=structuredClone(g.draft.positions);
      g.setPage('arrange');
      return true;
    }
    if(cmd==='keepLayout'||cmd==='undoLayout'){
      if(cmd==='undoLayout')g.draft.positions=this.start;
      this.preview();
      g.setPage('settings');
      return true;
    }
    if(cmd==='hand')g.draft.left=v==='left';
    else if(cmd==='toggle')g.draft[v]=!g.draft[v];
    else if(cmd==='defaults')g.draft=defaults();
    else if(cmd==='inc'||cmd==='dec'){
      const [min,max,step]=limits[v];
      g.draft[v]=clamp(g.draft[v]+(cmd==='inc'?step:-step),min,max);
    }else return false;
    this.preview();g.paint();
    return true;
  }

  move(id,x,y){
    const g=this.game;
    if(!moveKey(this.w,this.h,g.draft,id,x,y))g.toast(blocked);
    this.preview();
  }

  key(e){
    const id=e.target?.dataset?.slot;
    if(!id||!e.code.startsWith('Arrow'))return;
    const b=this.editLayout.boxes[id],step=8;
    e.preventDefault();
    this.move(id,b.x+step*((e.code==='ArrowRight')-(e.code==='ArrowLeft')),
      b.y+step*((e.code==='ArrowDown')-(e.code==='ArrowUp')));
  }

  pointer(e){
    const el=e.target.closest('[data-slot]');
    if(e.type==='pointerdown'&&el&&!this.drag){
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const b=this.editLayout.boxes[el.dataset.slot];
      this.drag={el,id:e.pointerId,dx:e.clientX-b.x,dy:e.clientY-b.y};
      return;
    }
    const d=this.drag;
    if(!d||d.id!==e.pointerId)return;
    const x=e.clientX-d.dx,y=e.clientY-d.dy;
    if(e.type==='pointermove'){
      d.el.style.transform='translate('+(x-d.el.offsetLeft)+'px,'+(y-d.el.offsetTop)+'px)';
      d.el.classList.add('ca-dragging');return;
    }
    d.el.style.transform='';
    d.el.classList.remove('ca-dragging');
    if(e.type==='pointerup')this.move(d.el.dataset.slot,x,y);
    this.drag=null;
  }
}
