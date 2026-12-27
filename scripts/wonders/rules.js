// Relics live in the expedition book. Award at most one of each type per
// profile, through the same acknowledged save as siege and escort trophies.
export const chapters = ['山野初遇','山海秘境'];
export const book = {
  falls: ['山泉飞瀑',1,'找南面冒出白雾的石崖，走进水潭。','水雾珠'],
  grotto: ['水帘洞',3,'有的瀑布后面透着青光，穿过水帘再走几步。','石座仙印'],
  geode: ['紫晶洞',2,'看到紫色碎晶？从旁边向下挖约六格。','紫晶簇'],
  bloom: ['锦绣花海',1,'向日葵迎着天光，郁金香和薰衣草铺满草坡。','百花笺'],
  meteor: ['流星雨',2,'单数日入夜，追着星尾靠近落地的蓝色陨石。','星陨石'],
  bow: ['雨后彩虹',2,'放晴时寻找七色光桥，靠近金光闪烁的一端。','彩虹石'],
  fox: ['寻宝小狐狸',2,'跟随白尾尖的小狐狸，留意它回头等你的地方。','狐狸宝匣'],
  beetle: ['黄金小虫子',3,'金色翅鞘在野外闪烁，走近就能收藏。','金甲徽章'],
  aurora: ['极光雪原',2,'每逢偶数夜，登上雪坡，朝北望。','极光纱'],
  oasis: ['绿洲甘泉',2,'沙漠里找到椰子树，站在泉眼每秒回复 3 点生命。','甘泉瓶'],
  cap: ['巨伞蘑菇林',2,'夜里找发光的红伞，最大菌柄南面有梯子。','夜光孢子'],
  elder: ['千年神树',3,'从南面树洞进入，沿木阶盘旋登顶。','年轮宝匣'],
  fossil: ['巨兽遗骸',3,'寻沙海白骨，在中间肋骨东南一格下挖三格。','琥珀化石'],
  isle: ['云间浮岛',3,'仰望云际的倒锥形山石，搭路上去。','云上宝匣'],
  wings: ['七彩蝴蝶',1,'晴日花海里观察蝶群，偶尔能遇到金蝶。','蝶翼书签'],
  turtle: ['千年神龟',2,'沿浅水寻龟，背上的红褐晶块能挖到铁。','玄龟甲片']
};

export function clockSeconds({dayCount,timeOfDay:t}) {
  return dayCount*150 + (t<.6?t*200:120+(t-.6)*75);
}
export function available(p, clock, sky) {
  const t=clock.timeOfDay;
  switch(p.kind) {
    case 'aurora': return t>=.6 && clock.dayCount%2===0;
    case 'wings': return t<.6 && (!sky?.phase || sky.phase==='clear');
    case 'meteor': return clock.dayCount%2===1 && t>=.6;
    case 'bow': return !!sky?.rainbow;
    default: return true;
  }
}
export function intact(p, read) {
  const {x,y,z}=p;
  const above=read(x,y+1,z);
  return read(x,y,z)===p.base && (!above || p.kind==='turtle'&&p.ore&&above===5) && !read(x,y+2,z);
}
export function reachable(p, actor) {
  return Math.hypot(p.x-actor.x,p.z-actor.z)<=2.4 && Math.abs(p.y+2.25-actor.y)<1.6;
}
export function atSpring(sites,actor,read) {
  return sites?.some(p=>p.kind==='oasis' && reachable(p,actor) && Math.abs(p.y+2.25-actor.y)<.2 && intact(p,read));
}
export function canFind(p,previous) {
  return !previous || (p.gold && previous!=='金蝶书签') || (p.prize && previous!=='七彩宝匣');
}
export function collect(world,key,msg) {
  const actor=world.actors.get(key);
  const {kind,x,z}=msg;
  if (!actor?.alive || actor.active===false || !Object.hasOwn(book,kind) ||
    !Number.isSafeInteger(x)||!Number.isSafeInteger(z)||Math.hypot(x-actor.x,z-actor.z)>2.4) return 'not_ready';
  const finds=world.record(key).finds ?? {};
  const p=world.sites?.(x,z)?.find(s=>s.kind===kind && s.x===x && s.z===z);
  if (!p || !reachable(p,actor) || !intact(p,world.read) || !available(p,world.clock,world.sky?.()) ||
    (kind==='meteor' && world.clock.timeOfDay<.64)) return 'not_ready';
  if(!canFind(p,finds[kind])) return '';
  const prize=kind==='wings' && p.gold ? '金蝶书签' : kind==='bow' && p.prize ? '七彩宝匣' : book[kind][3];
  return world.edit(key,{finds:{...finds,[kind]:prize}});
}
