import { pages } from './wonders/view.js';
import { scenery, scenicDistance } from './natureJournal.js';
import { heightHint } from './placeView.js';
import { targetGuide } from './rallyView.js';

const scenes = {
  peach: ['#fcb8a7','#aa526b','#ff779b','#ffe1d3','#718c64'],
  pond: ['#293769','#136063','#3ccba9','#fff58a','#276987'],
  pine: ['#76b9e0','#144e53','#2c8077','#e7faff','#b1d3ec'],
  vein: ['#627098','#155c68','#2abeb4','#b3fff3','#425065']
};

function landscape(id) {
  const [sky, dark, mid, light, floor] = scenes[id];
  const rect = (x, y, w, h, color) =>
    '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+color+'"/>';
  let art = rect(0,0,128,32,sky) + rect(0,9,128,10,mid);
  const disk = id === 'pond' ? '#fcf1af' : '#fff2d8';
  art += rect(92,3,6,10,disk)+rect(90,5,10,6,disk);
  if (id === 'pond' || id === 'vein') {
    for (let i=0; i<16; i++) art += rect((i*37+2)%128, 1+i*3%8, 1, 1, '#f4fbe6');
  } else {
    for (const x of [11,60,111]) art += rect(x,6,12,1,light)+rect(x+3,5,5,1,light);
  }
  // Staggered ridgelines, with low ground between the silhouettes.
  for (let x=0; x<128; x+=4) {
    const ridge = Math.round(14 + Math.sin(x*.19+1) * 3);
    const h = Math.round(19 + 2 * Math.sin(x * .2));
    art += rect(x,9,4,ridge-9,sky)+rect(x,h,4,32-h,dark);
    if (id === 'pine') art += rect(x,ridge,4,2,light);
  }
  art += rect(0,22,128,10,floor);
  if (id === 'pond') {
    for (const x of [4,8,11,19,106,114,118,121]) art += rect(x,13+x%5,2,10,mid)+rect(x,11+x%5,2,3,'#a58257');
    for (const x of [18,40,64,97]) art += rect(x,25+x%3,10,2,mid)+rect(x+2,23+x%3,5,2,'#ffa3bd');
    for (const x of [6,15,21,29,34,44,52,60,71,76,84,99,109,121]) art += rect(x,11+x*7%12,1,1,light);
    for (const x of [9,36,70,92,112]) art += rect(x,24+x%7,6,1,sky);
  } else if (id === 'vein') {
    for (const [x,y,w] of [[5,17,7],[16,8,9],[28,13,6],[40,19,5],[64,14,6],[72,6,12],[86,17,7],[100,18,4],[109,15,7]]) {
      art += rect(x-2,25,w+5,3,dark)+rect(x,y,w,26-y,mid)+rect(x,y,w/3,26-y,dark);
      art += rect(x+1,y-2,w-2,3,light)+rect(x+w-2,y+1,1,7,light);
    }
  } else {
    for (const [x,y] of [[10,11],[28,4],[47,9],[73,11],[88,14],[111,5]]) {
      art += rect(x-1,y+6,3,19-y,'#5e4642')+rect(x-6,24,12,1,dark);
      if (id === 'peach') {
        art += rect(x-9,y+3,19,8,dark)+rect(x-9,y+2,19,7,mid)+rect(x-6,y,13,4,mid);
        art += rect(x-4,y,7,2,light)+rect(x+3,y+5,4,2,light)+rect(x-7,y+4,3,1,light);
      } else {
        for (let i=0; i<3; i++) art += rect(x-i*2-2,y+i*4,5+i*4,5,mid)+rect(x-i*2-2,y+i*4,5+i*4,2,light);
      }
    }
    for (let i=0; i<16; i++) art += rect(i*7+8,26+i*7%5,2,1,id==='peach'?light:sky);
  }
  return '<svg viewBox="0 0 128 32" preserveAspectRatio="none" aria-hidden="true">'+art+'</svg>';
}

const illustrations = Object.fromEntries(Object.keys(scenery).map(id => [id, landscape(id)]));

export function natureView(panel, button) {
  const { nature, selected, target, player } = panel;
  const cards = Object.entries(scenery).map(([id, entry]) => {
    const tracked = target === 'nature' && selected?.id === id;
    const site = nature.nearest.get(id);
    const visit = nature.visits.get(id);
    const route = (point, revisit = false) => {
      const guide = targetGuide(player.position, 0, point);
      const distance = !guide ? '附近未发现' : guide.arrived ? '就在身边'
        : guide.direction+' · '+scenicDistance(player.position,point)+' 格'+heightHint(point.y-player.position.y);
      const action = revisit ? 'revisit-' + id : 'nature-' + id;
      return '<footer><b>'+(revisit ? '上次到访 · ' : '')+distance+'</b>'+
        button(tracked ? 'clear' : action, tracked ? '取消指路' : revisit ? '回访' : '指路',
          tracked ? 'q-on' : '', !tracked && (!point || guide.arrived))+'</footer>';
    };
    const same = visit && site && visit.x===site.x && visit.y===site.y && visit.z===site.z;
    const routes = tracked ? route(selected) :
      (visit ? route(visit,true) : '') + (!visit || site && !same ? route(site) : '');
    const found = nature.seen.has(id);
    const clue = id === 'pine' && !site && panel.world.params.seed === 0
      ? '从出生点往西北走，到雪坡寻找覆雪松枝。' : entry.clue;
    return '<section class="nature-card">'+illustrations[id]+
      '<h3>'+entry.name+'</h3><span>'+(found ? '✓ 已到访' : '待探索')+'</span><p>'+clue+'</p>'+
      routes+'</section>';
  });
  return pages(panel,button,'<section class="q-actions"><h3>寻景手记　'+nature.seen.size+' / 4</h3><span>'+
    (nature.temporary ? '本次位置未保存' : panel.mpClient?.connected ? ([...nature.seen].every(id=>panel.state?.scenery?.includes(id))?'发现进度已同步':'等待同步') :
      '本机记录')+'</span>走进 3 格内记录景观，回访位置仅保存在本机。</section>'+
    '<div class="nature-grid">'+cards.join('')+'</div>');
}
