import { CRAFTING_RECIPES } from './craftingRules.js';
import { RESOURCE_NAMES as names } from './blocks.js';
import { supplyGoal } from './supplyGoal.js';

const sources={tree:'挖树干取得原木',leaves:'挖树冠采集树叶',stone:'挖掘地表下方的石层',
  peachLeaves:'采集粉色桃树的树冠，带果的还会掉仙桃',glowstone:'挖开青色晶簇下方的一层土，再采集萤石',
  sand:'在沙地挖沙子',grass:'在草地表面挖草方块',dirt:'挖开草地下面的泥土',
  snow:'在雪地挖雪块',monsterBlock:'用铁锹挖城堡地带的怪兽方块'};

export class SupplyView {
  constructor(bag,forge,quests) {
    const layout=bag.layouts;
    Object.assign(this,{bag,layout,forge,quests});
    layout.supply=this;
    forge.trackLabel=(key,n)=>this.label(key,n);
    forge.onTrack=(r,n)=>this.start(r.key,r,n);
    const box=this.box=document.createElement('div');
    box.id='supply-goal';
    box.innerHTML='<span role="status"></span><button type="button">取消追踪</button>';
    box.hidden=true;
    box.lastChild.onclick=()=>{this.goal=null;box.hidden=true;layout.button(layout.slot).focus();};
    layout.box.append(box);
    this.source=document.createElement('div');
    this.source.id='supply-source';
    this.source.hidden=true;
    this.source.innerHTML='<span></span><button type="button"></button><button type="button">返回</button>';
    layout.box.querySelector('.layout-grid').after(this.source);
    bag.dialog.addEventListener('close',()=>{this.source.hidden=true;});
    bag.dialog.addEventListener('cancel',event=>{
      if (this.source.hidden) return;
      event.preventDefault();
      this.source.lastChild.click();
    });
  }

  select(button) {
    const key=button.dataset.supply;
    const recipe=CRAFTING_RECIPES.find(r=>r.key===key);
    const {bag,layout,source,forge}=this;
    const focus=()=>{
      const cell=layout.box.querySelector('.layout-grid button[data-index="'+button.dataset.index+'"]');
      (cell??layout.button(layout.slot)).focus({preventScroll:true});
    };
    const state=this.quests.pageKey;
    if (recipe) {
      const scroll=[bag.dialog,...bag.dialog.querySelectorAll('*')].filter(el=>el.scrollTop).map(el=>[el,el.scrollTop]);
      bag.dialog.addEventListener('close',()=>{
        if (state!==this.quests.pageKey || bag.player.isDead) return;
        forge.previewSupply(key,()=>{
          if (state!==this.quests.pageKey || !bag.open()) return;
          for(const [el,pos] of scroll) el.scrollTop=pos;
          focus();
        });
      },{once:true});
      bag.close();
      return;
    }
    source.hidden=false;
    source.firstChild.textContent=names[key]+' · '+sources[key];
    const track=source.querySelector('button');
    track.textContent=this.label(key,1);
    source.lastChild.onclick=()=>{source.hidden=true;focus();};
    track.onclick=()=>{this.start(key,null,1);source.lastChild.click();};
    track.focus();
  }

  label(key,n) {
    return this.goal && (this.goal.key!==key||this.goal.batches!==n)?'替换追踪 · '+names[key]:'追踪材料';
  }

  start(key,recipe,batches) {
    this.goal={key,recipe,batches,session:this.quests.pageKey};
    this.update();
    return '正在追踪 · '+this.message;
  }

  update() {
    const g=this.goal;
    if (!g) return '';
    if (g.session!==this.quests.pageKey) {
      this.goal=null;this.box.hidden=true;return '';
    }
    const inv=this.bag.player.inventory;
    const result=supplyGoal(g.key,g.recipe,g.batches,inv);
    const status=inv[g.key]>=result.output?'已补货':result.ready?'可以制作':
      '缺 '+Object.entries(result.missing).map(([k,n])=>names[k]+'×'+n).join(' ');
    const text=names[g.key]+'×'+result.output+' · '+status;
    if (text!==this.message || this.box.hidden) {
      this.box.firstChild.textContent=this.message=text;
      this.box.hidden=false;
    }
    return text;
  }
}
