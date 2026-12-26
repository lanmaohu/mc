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
    r.startResult = r.session.send('start',{id:r.ticket,group:r.group});
  }

  cross(r) {
    if (r.recorded || r.progress!==1 || r.mode==='slide') return;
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
    this.show(r,receipt);
  }

  async save(r) {
    if (!r || r.saving || !r.ticket || r.session.panel.pageKey!==r.sessionKey) return;
    r.saving = true;
    ui('record').textContent = '正在保存个人纪录…';
    ui('retry').hidden = true;
    const ticket = r.ticket;
    const start = await r.startResult;
    if (r.ticket!==ticket || r.session.panel.pageKey!==r.sessionKey) return;
    const response = start?.error ? start : await r.session.send('finish',{id:r.ticket,group:r.group,result:r.result});
    r.saving = false;
    if (r.ticket===ticket && this.park.ride===r && r.session.panel.pageKey===r.sessionKey) this.show(r,response);
  }

  show(r,{error,value}) {
    ui('retry').hidden = !error || error==='stale';
    ui('record').textContent = error ? (error==='stale'?'本轮已失效，未写入纪录':'个人纪录未保存，请重试') :
      improvement(value)+'\n个人最佳 · '+summary(r.group,value.best);
  }
}
