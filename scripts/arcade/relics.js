// Server and preview read the same absolute values (never compound upgrades).
const effects = {
  gold: ['金环','云纹','流光'], shard:[3,4,5], water:[16,18,20], gourd:[5,6,7],
  fire:[3,2,1], fan:[30,27,24], needle:[60,65,70], pill:[0,10,20], lotus:[15,18,20]
};
export function relicLevel(p,id){
  const n=p?.growth?.levels?.[id];
  return n===2||n===3?n:1;
}
export const relicCost=level=>level===1?2:level===2?4:0;
export const relicEffect=(p,id)=>effects[id][relicLevel(p,id)-1];
export const goldStyle=p=>p.loadout?.includes('gold')&&!p.growth?.hideGold?relicLevel(p,'gold'):0;

export function relicText(id,level){
  const n=effects[id][level-1];
  switch(id){
    case 'gold':return n+' · 仅外观';
    case 'shard':return '近战伤害 +'+n;
    case 'water':return '氧气 '+n+' 秒';
    case 'gourd':return '每 10 秒回复 '+n;
    case 'fire':return '熔岩每秒扣 '+n;
    case 'fan':return '吹退小怪 · 冷却 '+n+' 秒';
    case 'needle':return '击退减免 '+n+'%';
    case 'pill':return '额外复活一次'+(n?'，附 '+n+' 点盾 5 秒':'，无护盾');
    case 'lotus':return '神通冷却 −'+n+'%';
  }
}
