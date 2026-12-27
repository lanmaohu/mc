import { MAPS, MAP_IDS } from './maps.js';

const fills = {red:'#ff846a',blue:'#69baff',center:'#48d7b2',north:'#c2fbff',south:'#c2fbff',
  dawn:'#ffe284',dusk:'#cdb1ff',ring:'#9ca5ff',spoke:'#fdd678',spur:'#b7f2ff'};

export function islandTiles(map) {
  return map.islands.map(({x,z,id,r,rx=r,rz=r})=>
    '<rect x="'+(x-rx-.5)+'" y="'+(z-rz-.5)+'" width="'+(rx*2+1)+'" height="'+(rz*2+1)+
      '" fill="'+fills[id]+'" rx=".65"/>').join('');
}

function diagram(map) {
  const routes=map.lanes.map(z=>'<path d="M-20 '+z+'H20" />').join('');
  return '<svg role="img" aria-label="'+map.name+' · '+map.tip+'" viewBox="-36 -24 72 48" '+
    'style="display:block;width:100%;height:auto;max-height:124px;background:#122239;border-radius:9px">'+
    '<g stroke="#bbd7f6" stroke-width=".7" stroke-dasharray="1 1.5">'+routes+'</g>'+islandTiles(map)+
    '<g font-size="4.5" text-anchor="middle" fill="#142039" font-weight="bold">'+
    '<text x="-26" y="1.6">红</text><text x="26" y="1.6">蓝</text>'+
    '<text x="0" y="1.5">矿</text><text y="-16.5">钻</text><text y="19.5">钻</text></g></svg>';
}

export function mapPreview(id) {
  if (id==='random') {
    return '<div style="display:flex;gap:6px;text-align:center">'+MAP_IDS.map(k=>
      '<div style="flex:1;min-width:0">'+diagram(MAPS[k])+'<small>'+MAPS[k].name+'</small></div>').join('')+
      '</div><small>三张地图等概率抽取，确定对局后锁定。</small>';
  }
  const map=MAP_IDS.includes(id)?MAPS[id]:MAPS.palace;
  return diagram(map)+'<small>'+map.name+' · '+map.tip+'</small>';
}
