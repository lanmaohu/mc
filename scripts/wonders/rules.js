import { sweepImpact } from '../rangedCombatRules.js';
import { CARPET_BLOCK_ID, CARPET_HEIGHT } from '../carpetRules.js';
import { isSolidBlockId } from '../voxelTerrain.js';

// Relics live in the expedition book. Award at most one of each type per
// profile, through the same acknowledged save as siege and escort trophies.
export const chapters = ['山野初遇','山海秘境','月夜奇遇'];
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
  turtle: ['千年神龟',2,'沿浅水寻龟，背上的红褐晶块能挖到铁。','玄龟甲片'],
  air: ['神秘空投',2,'白天抬头看降落伞，等箱子落地再靠近。','云邮包'],
  bottle: ['河畔漂流瓶',1,'浅水里找带木塞的小瓶，靠近读信。共有三封。','瓶中信'],
  luck: ['幸运方块',3,'金光碎片下有黄金矿块，挖开试试手气。','好运金币'],
  thunder: ['雷击木',3,'雷雨后找有蓝色电纹的树干，走近后可以采伐。','雷纹印'],
  moon: ['满月之夜',2,'每第三夜月亮变大，在月兔脚边拾月华石。','月华石'],
  deer: ['夜光白鹿',2,'夜间林中靠近发光鹿角，移速提升 20%，持续 15 秒。','鹿角符'],
  egg: ['神秘巨蛋',3,'野地寻找金斑蛋。带回家，在本页安放。','金斑龙蛋'],
  dragon: ['幼龙伙伴',3,'放置 30 秒后孵化，再过 60 秒就能骑乘。','幼龙伙伴']
};

export function clockSeconds({dayCount,timeOfDay:t}) {
  return dayCount*150 + (t<.6?t*200:120+(t-.6)*75);
}
export function available(p, clock, sky) {
  const t=clock.timeOfDay;
  switch(p.kind) {
    case 'air': return t>=.16 && t<.53;
    case 'moon': return t>=.6 && clock.dayCount%3===0;
    case 'deer': return t>=.6;
    case 'aurora': return t>=.6 && clock.dayCount%2===0;
    case 'wings': return t<.6 && (!sky?.phase || sky.phase==='clear');
    case 'meteor': return clock.dayCount%2===1 && t>=.6;
    case 'bow': return !!sky?.rainbow;
    default: return true;
  }
}
export function intact(p, read) {
  const {x,y,z}=p;
  if (p.kind==='luck') return read(x,y,z)===51;
  if (p.kind==='thunder') return read(x,y,z)===52;
  if (read(x,y,z)!==p.base || read(x,y+2,z)) return false;
  const above=read(x,y+1,z);
  if (above && !(p.kind==='turtle' && p.ore && above===5)) return false;
  // Keep the runtime model and the room's receipt on the same edited terrain.
  if (p.kind==='falls') return read(x,y+8,z-2)===3;
  if (p.kind==='fox') {
    for (let i=1;i<=7;i++) if (!isSolidBlockId(read(x-i,y,z)) || read(x-i,y+1,z)) return false;
  }
  return true;
}
export function reachable(p, actor) {
  return Math.hypot(p.x-actor.x,p.z-actor.z)<=2.4 && Math.abs(p.y+2.25-actor.y)<1.6;
}
export function atSpring(sites,actor,read) {
  return sites?.some(p=>p.kind==='oasis' && reachable(p,actor) && Math.abs(p.y+2.25-actor.y)<.2 &&
    intact(p,read) && unobstructed(p,actor,read));
}
export const letters=['水帘后有仙桃，寻青光而入。','最老的树把宝藏藏在年轮上方。','沙海巨骨，数到中间肋骨往东南挖。'];
export function readLetters(finds) {
  // The first release stored a single letter as the trophy itself.
  return letters.filter(v=>typeof finds?.bottle==='string' && finds.bottle.includes(v));
}
export function canFind(p,previous,finds) {
  if(p.kind==='luck') return false; // Only awarded by the mining operation.
  if(p.kind==='bottle') return !readLetters(finds??{bottle:previous}).includes(letters[p.note]);
  return !previous || (p.gold && previous!=='金蝶书签') || (p.prize && previous!=='七彩宝匣');
}

// Use the same integer-centred voxel traversal as projectiles. Only the
// target cell itself may be solid (the turtle's iron or a struck trunk).
export function clearPath(actor,target,read,allowedId) {
  const hit=sweepImpact(actor,target,[],(x,y,z)=>{
    const id=read(x,y,z);
    return id===CARPET_BLOCK_ID ? CARPET_HEIGHT : isSolidBlockId(id);
  });
  return !hit || (allowedId!==undefined && hit.x===target.x && hit.z===target.z &&
    hit.y===Math.round(target.y) && read(hit.x,hit.y,hit.z)===allowedId);
}

export function unobstructed(p,actor,read) {
  const thunder=p.kind==='thunder';
  const target={x:p.x,y:p.y+(thunder?0:1.08),z:p.z};
  return clearPath(actor,target,read,thunder?52:p.kind==='turtle' && p.ore?5:undefined);
}

export function landed(kind,clock) {
  return (kind!=='air' || clock.timeOfDay>=.23) && (kind!=='meteor' || clock.timeOfDay>=.64);
}

export function collect(world,key,msg) {
  const actor=world.actors.get(key);
  const {kind,x,z}=msg;
  if (!actor?.alive || actor.active===false || !Object.hasOwn(book,kind) || kind==='luck' ||
    !Number.isSafeInteger(x)||!Number.isSafeInteger(z)||Math.hypot(x-actor.x,z-actor.z)>2.4) return 'not_ready';
  const finds=world.record(key).finds ?? {};
  const sites=world.sites?.(x,z)??[];
  const p=kind==='thunder' ? (Number.isSafeInteger(msg.y) && msg.y>=1 && msg.y<=30 &&
    world.wasStruck?.(x,msg.y,z) && {kind,x,y:msg.y,z}) :
    sites.find(s=>s.kind===kind && s.x===x && s.z===z);
  const eligible=site=>reachable(site,actor) && intact(site,world.read) && available(site,world.clock,world.sky?.()) &&
    unobstructed(site,actor,world.read);
  if (!p || !landed(kind,world.clock) || !eligible(p)) return 'not_ready';
  const next={...finds};
  let changed=false;
  const grant=site=>{
    const k=site.kind;
    if(!canFind(site,finds[k],finds)) return;
    changed=true;
    next[k]=k==='bottle'?letters[site.note] : k==='wings' && site.gold ? '金蝶书签' :
      k==='bow' && site.prize ? '七彩宝匣' : book[k][3];
    if(k==='bottle') next.bottle=[...readLetters(finds),next[k]].join(' ');
  };
  grant(p);
  // One acknowledgement, even when the player runs through the meadow.
  if(kind==='bloom'||kind==='wings') {
    const other=sites.find(s=>s.x===x && s.z===z && s.kind===(kind==='wings'?'bloom':'wings'));
    if(other && eligible(other)) grant(other);
  }
  return changed?world.edit(key,{finds:next}):'';
}
