import { personalAction } from './personalData.js';

export const messages = {
  place_full:'已满 5 处，请先删除旧地点。', place_missing:'地点已更新，请重新选择。',
  place_name:'请输入 1–12 个可见字符，不含换行或控制符。',place_duplicate:'地点重名，换一个名称吧。',
  place_invalid:'当前位置不可用。',confirm_layout:'请先确认覆盖。',layout_invalid:'该方案尚未保存。',
  stale:'状态已更新，请重新操作。', save_failed:'保存失败，请重试。',not_ready:'请等角色同步后重试。'
};

// Requests share the ordered quest transport but never steal an activity's
// pending button, focus or notification. State is delivered before its receipt.
export class PersonalClient {
  pending = new Map();
  generation = 0;
  constructor(panel,saveManager) {
    this.panel = panel;
    this.saves = saveManager;
  }

  get data() { return this.panel.state?.personal; }

  reset() {
    this.generation++;
    for (const request of this.pending.keys()) this.receive({request,error:'stale'});
  }

  receive({request,error,value}) {
    const entry = this.pending.get(request);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(request);
    entry.resolve({error,value});
    return true;
  }

  async send(op,fields={}) {
    const q = this.panel, p = q.player;
    if ((op === 'apply' && p.arenaRestricted) || !q.state || p.isDead || q.mpClient.isProfileSaveBlocked(p.playerName)) return {error:'not_ready'};
    const request = crypto.randomUUID?.() ?? Date.now()+'-'+Math.random();
    const msg = {...fields,op,action:'personal',version:this.data?.version ?? 0,request};
    if (q.local) {
      // The player may open a panel between two simulation ticks.
      const actor = q.local.actors.get(q.key);
      if (actor) Object.assign(actor,{...p.position});
      const response = personalAction(q.local,q.key,q.local,msg,slots=>
        this.saves.commitOfflineInventory({},{hotbar:slots,arrowCraftCount:p.arrowCraftCount}) ? '' : 'save_failed');
      q.receive({type:'quest_state',state:q.local.snapshot(q.key)});
      return response;
    }
    return new Promise(resolve=>{
      const timer = setTimeout(()=>this.receive({request,error:'save_failed'}),6000);
      this.pending.set(request,{timer,resolve});
      if (!q.mpClient.sendQuest(msg)) this.receive({request,error:'not_ready'});
    });
  }
}
