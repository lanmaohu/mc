import { layoutPreview } from './personalLayouts.js';
import { messages } from './personalClient.js';
import { RESOURCE_NAMES } from './blocks.js';

const names = {build:'建造',combat:'战斗',explore:'探险'};

export class LayoutView {
  slot = 'build';
  constructor(personal,createIcon,onApplied) {
    this.personal = personal;
    this.createIcon = createIcon;
    this.onApplied = onApplied;
    this.player = personal.panel.player;
    const box = this.box = document.createElement('section');
    box.id = 'layouts';
    box.innerHTML = '<nav aria-label="快捷栏方案">'+Object.entries(names).map(([k,v])=>
      '<button data-layout="'+k+'">'+v+'<small></small></button>').join('')+
      '</nav><p>方案预览 · 仅切换 1–8 格，缺货时保留位置</p><div class="layout-grid"></div>'+
      '<div class="layout-controls"><button data-layout="apply">应用</button><button data-layout="save">保存当前</button></div>'+
      '<div class="layout-controls" hidden><b></b><button data-layout="cancel">取消</button><button data-layout="overwrite">确认覆盖</button></div>'+
      '<output role="status"></output>';
    document.getElementById('backpack-hotbar').after(box);
    this.button = action=>box.querySelector('[data-layout="'+action+'"]');
    this.output = box.querySelector('output');
    box.onclick = event=>{
      const button=event.target.closest('button');
      if (button?.dataset.supply) return this.supply?.select(button);
      this.action(button?.dataset.layout);
    };
    personal.onChange = ()=>this.render();
  }

  open() {
    this.confirm = false;
    this.output.textContent = '';
    this.render();
  }

  async action(action) {
    if (!action || this.busy) return;
    if (Object.hasOwn(names,action)) {
      if (this.supply) this.supply.source.hidden=true;
      this.slot = action;
      return this.open();
    }
    const {slot,personal,player:p} = this;
    const saved = personal.data?.layouts[slot];
    if (action==='cancel') {
      this.open();
      return this.button('save').focus();
    }
    if (action==='save' && saved) {
      this.confirm = true;
      this.render();
      return this.button('cancel').focus();
    }
    if (personal.panel.mpClient.salvageController?.actionPending) {
      this.output.textContent = '正在确认制作，请稍后再试。';
      return;
    }
    const apply = action==='apply';
    const before = p.hotbar;
    const local = !!personal.panel.local;
    const identity = personal.panel.pageKey;
    if (apply && !saved) return;
    if (apply && saved.every((v,i)=>v===before[i])) {
      this.output.textContent = '当前已是「'+names[slot]+'」。';
      return;
    }
    this.busy = true;
    this.output.textContent = '正在保存…';
    this.render();
    const {error} = await personal.send(apply?'apply':'save',{slot,slots:[...before],overwrite:action==='overwrite'});
    this.busy = this.confirm = false;
    if (identity!==personal.panel.pageKey) return this.open();
    if (error) this.output.textContent = messages[error] || messages.stale;
    else if (apply && !local && p.hotbar!==before) {
      this.output.textContent = '已保留刚才的手动调整。';
    } else {
      if (apply) {
        p.bowCombat?.release();
        if (!local) {
          p.hotbar = [...saved];
          p.selectSlot(p.activeSlot);
          p.applyInventoryChange({});
        }
        this.onApplied();
      }
      this.output.textContent = (apply?'已应用':'已保存')+'「'+names[slot]+'」。';
    }
    this.render();
    if (this.box.closest('dialog').open && !this.box.contains(document.activeElement) &&
        !document.activeElement?.closest('#backpack-dialog')) this.button(apply?'apply':'save').focus();
  }

  render() {
    const layouts = this.personal.data?.layouts ?? {};
    const loading = !this.personal.panel.state;
    for (const key of Object.keys(names)) {
      const button = this.button(key);
      button.setAttribute('aria-pressed',String(this.slot===key));
      button.querySelector('small').textContent = loading?'同步中':layouts[key]?'已保存':'未保存';
    }
    for (const btn of this.box.querySelectorAll('button')) btn.disabled = loading || !!this.busy;
    const slots = layouts[this.slot];
    this.button('apply').disabled = !!this.busy || !slots;
    this.button('apply').textContent = '应用「'+names[this.slot]+'」';
    this.button('apply').parentElement.hidden = this.confirm;
    this.button('cancel').parentElement.hidden = !this.confirm;
    this.box.querySelector('b').textContent = '覆盖「'+names[this.slot]+'」？';
    const grid = this.box.querySelector('.layout-grid');
    grid.replaceChildren();
    if (!slots) return;
    for (const {item,count} of layoutPreview(slots,this.player.inventory)) {
      const cell = document.createElement(item && !count?'button':'span');
      if (item && !count) { cell.type='button';cell.dataset.supply=item;cell.disabled=!!this.busy||this.confirm; }
      cell.dataset.index = String(grid.childElementCount+1);
      cell.className = !item?'blank':count?'':'missing';
      cell.title = item ? RESOURCE_NAMES[item]+' × '+count : '空位';
      cell.setAttribute('aria-label',cell.title+(cell.dataset.supply?' · 查看来源':''));
      if (item) cell.append(this.createIcon(item,'backpack-icon') ?? RESOURCE_NAMES[item]);
      cell.append(item ? String(count) : '空');
      grid.append(cell);
    }
  }
}
