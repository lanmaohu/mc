import { recoveryAction, recoveryStatus, sameRun } from '../rideRecovery.js';
const ui = id=>document.getElementById('snow-'+id);
const sled = group=>group==='solo' || group==='duo';

function summary(group,best) {
  if (!best) return '暂无个人纪录';
  const detail = sled(group)?'加速带 '+best.pads:'穿旗 '+best.gates+' · 飞跃 '+best.jumps;
  return (best.cs/100).toFixed(2)+' 秒 · '+best.speed+' km/h · '+detail;
}

function improvement({first,delta:d}) {
  if (first) return '首次完赛';
  return [d.cs && '快了 '+(d.cs/100).toFixed(2)+' 秒',d.speed && '极速 +'+d.speed+' km/h',
    d.gates && '穿旗 +'+d.gates,d.jumps && '飞跃 +'+d.jumps,d.pads && '加速带 +'+d.pads]
    .filter(Boolean).join(' · ') || '已完赛 · 保持原纪录';
}

export class RecordsView {
  constructor(park,mp) {
    this.park = park;
    this.mp = mp;
    ui('retry').onclick = ()=>this.save(this.park.ride);
  }

  menu() {
    const bests = this.mp.quests.personal.data?.bests;
    for (const group of ['bunny','slalom','jump','solo','duo']) {
      const button = group==='duo'?ui('front'):ui('menu').querySelector('[data-ride="'+(group==='solo'?'sled':group)+'"]');
      const line = button.querySelector('small') || button.appendChild(document.createElement('small'));
      const text = summary(group,bests?.[group]);
      if (line.textContent!==text) line.textContent = text;
    }
  }

  start(r) {
    ui('record').textContent = '';
    for (const name of ['retry','swap','vote','cancel','boost']) ui(name).hidden = true;
    r.ticket = r.startResult = null;
    if (r.seat || r.mode==='slide') return;
    r.group = r.mode==='sled'?'solo':r.id;
    r.ticket = crypto.randomUUID?.() ?? Date.now()+'-'+Math.random();
    r.session = this.mp.quests.personal;
    r.sessionKey = r.session.panel.pageKey;
    r.generation = r.session.generation;
    r.startResult = r.session.send('start',{id:r.ticket,group:r.group});
  }

  cross(r) {
    if (r.recorded || r.seat || r.progress!==1 || r.mode==='slide') return;
    r.recorded = true;
    r.result = {time:r.time,speed:r.bestSpeed*3.6,gates:r.gates,jumps:r.jumps,
      pads:r.mode==='sled'?r.count:0,finished:true};
    this.save(r);
  }

  tandem(r,receipt) {
    if (!receipt || r.ticket===receipt.id) return;
    r.ticket = receipt.id;
    r.group = 'duo';
    r.session = this.mp.quests.personal;
    r.sessionKey = r.session.panel.pageKey;
    r.generation = r.session.generation;
    this.show(r,receipt);
  }

  async save(r) {
    if (!r || r.saving || !r.ticket || r!==this.park.ride || (!r.seat && !r.recorded)) return;
    const {ticket,sessionKey,session,generation} = r;
    const current = ()=>this.park.ride===r && sameRun(r,ticket,sessionKey) && session.generation===generation;
    if (!current()) return this.show(r,{error:'stale'});
    r.saving = true;
    ui('record').textContent = '正在保存个人纪录…';
    ui('retry').disabled = ui('retry').hidden = true;
    try {
      const start = await r.startResult;
      if (!current() || recoveryAction(start?.error)==='expired') {
        if (this.park.ride===r) this.show(r,{error:'stale'});
        return;
      }
      // A lost start receipt is inconclusive. Only the room may confirm this ticket.
      if (start?.error) ui('record').textContent = '正在核实本局…';
      const response = await session.send('finish',{id:ticket,group:r.group,result:r.result,verify:!!start?.error});
      if (this.park.ride===r) this.show(r,current()?response:{error:'stale'});
    } finally {
      r.saving = false;
    }
  }

  show(r,{error,value}) {
    const status = recoveryStatus(error);
    ui('retry').disabled = ui('retry').hidden = !status.retry;
    ui('record').textContent = error ? status.text :
      improvement(value)+'\n个人最佳 · '+summary(r.group,value.best);
  }
}
