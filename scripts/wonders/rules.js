// Relics live in the expedition book. Award at most one of each type per
// profile, through the same acknowledged save as siege and escort trophies.
export const chapters = ['山野初遇'];
export const book = {
  falls: ['山泉飞瀑',1,'找南面冒出白雾的石崖，走进水潭。','水雾珠'],
  grotto: ['水帘洞',3,'有的瀑布后面透着青光，穿过水帘再走几步。','石座仙印'],
  geode: ['紫晶洞',2,'看到紫色碎晶？从旁边向下挖约六格。','紫晶簇'],
  bloom: ['锦绣花海',1,'向日葵迎着天光，郁金香和薰衣草铺满草坡。','百花笺'],
  meteor: ['流星雨',2,'单数日入夜，追着星尾靠近落地的蓝色陨石。','星陨石'],
  bow: ['雨后彩虹',2,'放晴时寻找七色光桥，靠近金光闪烁的一端。','彩虹石'],
  fox: ['寻宝小狐狸',2,'跟随白尾尖的小狐狸，留意它回头等你的地方。','狐狸宝匣'],
  beetle: ['黄金小虫子',3,'金色翅鞘在野外闪烁，走近就能收藏。','金甲徽章']
};

export function clockSeconds({dayCount,timeOfDay:t}) {
  return dayCount*150 + (t<.6?t*200:120+(t-.6)*75);
}
export function available(p, clock, sky) {
  const t=clock.timeOfDay;
  switch(p.kind) {
    case 'meteor': return clock.dayCount%2===1 && t>=.6;
    case 'bow': return !!sky?.rainbow;
    default: return true;
  }
}
export function intact(p, read) {
  const {x,y,z}=p;
  return read(x,y,z)===p.base && !read(x,y+1,z) && !read(x,y+2,z);
}
export function reachable(p, actor) {
  return Math.hypot(p.x-actor.x,p.z-actor.z)<=2.4 && Math.abs(p.y+2.25-actor.y)<1.6;
}
export function collect(world,key,msg) {
  const actor=world.actors.get(key);
  const {kind,x,z}=msg;
  if (!actor?.alive || actor.active===false || !Object.hasOwn(book,kind) ||
    !Number.isSafeInteger(x)||!Number.isSafeInteger(z)||Math.hypot(x-actor.x,z-actor.z)>2.4) return 'not_ready';
  const finds=world.record(key).finds ?? {};
  if (finds[kind]) return '';
  const p=world.sites?.(x,z)?.find(s=>s.kind===kind && s.x===x && s.z===z);
  if (!p || !reachable(p,actor) || !intact(p,world.read) || !available(p,world.clock,world.sky?.()) ||
    (kind==='meteor' && world.clock.timeOfDay<.64)) return 'not_ready';
  const prize=kind==='bow' && p.prize ? '七彩宝匣' : book[kind][3];
  return world.edit(key,{finds:{...finds,[kind]:prize}});
}
