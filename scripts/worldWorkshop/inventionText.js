import { baseNames, shapeNames } from './inventions.js';

// Parse the free, editable examples locally. A name is data, never a lookup
// key for behaviours. Recognize only whole phrases, including their units.
const types = {方块:'block',药水:'potion',玩法:'combo',规则:'combo'};
const reverse = names => Object.fromEntries(Object.entries(names).map(([id,name])=>[name,id]));
const bases = {...reverse(baseNames),沙块:'sand',石块:'stone',木头:'tree',土块:'dirt'};
const shapes = {...reverse(shapeNames),立方体:'cube',方形:'cube',水晶形:'crystal',柱子:'pillar',
  柱形:'pillar',环形:'ring',花草:'plant',烧瓶:'flask',细长瓶:'tall'};
const colors = {蓝色:'#278CFF',深蓝色:'#2356C6',绿色:'#3DC876',红色:'#F45156',黄色:'#FFDA45',
  金色:'#F8B829',紫色:'#A05BF2',橙色:'#FF8E35',青色:'#2BDAC9',粉色:'#FF79B3',白色:'#F1FBFF',黑色:'#23273D'};
const colorPattern = /^(#[a-fA-F0-9]{6}|深蓝色|[蓝绿红黄金紫橙青粉白黑]色)/;
const digits = '零一二三四五六七八九';

function numbers(text) {
  return text.replace(/百分之([零一二两三四五六七八九十]+)/g,'$1%')
    .replace(/[零一二两三四五六七八九十百]+(?=秒|格|瓶|块|只|点|滴|血|%)/g, word => {
      const parts = word.replaceAll('两','二').match(/^(?:([一二])百零?)?(?:([一二三四五六七八九]?)十)?([零一二三四五六七八九])?$/);
      if (!parts) return word;
      return digits.indexOf(parts[1] || '零') * 100 +
        (parts[2]===undefined ? 0 : digits.indexOf(parts[2] || '一') * 10) + digits.indexOf(parts[3] || '零');
    });
}

function definition(first) {
  const header = first.replace(/^我?(?:现在)?在(?:AI的?)?(?:创造)?工坊(?:里面?)?，?/i,'')
    .replace(/^(?:我想要?|请帮我|请|帮我|可以|能够)?(?:创造|创建|发明|制作|设计|新增|增加|添加|做|造|加|喝下)?(?:一?[个种瓶块款])?/,'');
  const material = header.match(/^每?放(?:置|下)?(?:[一1]块)?(石头|原木|沙子|泥土)后?(?:长出|出现|生成|种下)(.+?)(?:方块)?$/);
  if (material) return {kind:'block',name:material[2],base:bases[material[1]]};
  if (/^每(?:喝|饮用)/.test(header)) return {kind:'combo',name:'饮药连击',trigger:header};
  // Never reinterpret a failed trigger or condition as the name of an object.
  if (/^(?:每|放置|仅在|如果|当|若|半血|下雨|入夜|天亮|受伤|删除|修改|替换)/.test(header)) return null;
  const prefix = header.match(/^新?(方块|药水|玩法|规则)(?:名为|名叫|叫做?|取名)?(.+)$/);
  if (prefix) return {kind:types[prefix[1]],name:prefix[2]};
  const suffix = header.match(/^(?:叫做?|名为|名叫)?(.+?)(?:的新?)?(方块|药水|玩法|规则)$/);
  if (suffix) {
    const kind=types[suffix[2]];
    if (kind==='combo') return {kind,name:suffix[1]};
    const [name,appearance,extra]=suffix[1].split(/的(?=#|深蓝色|[蓝绿红黄金紫橙青粉白黑]色)/);
    const color=(appearance??name).match(colorPattern)?.[0];
    if (extra || (appearance && appearance!==color)) return null;
    return {kind,name:color && !appearance ? name.slice(color.length).replace(/^的/,'') : name,color};
  }
}

function action(phrase) {
  const text=phrase.replace(/^(?:就会|就|可|会|则)?(?:获得|开启|让人|使人)?/,'')
    .replace(/^(\d+)秒的?(夜视|加速|跳高)(\d+%)?$/,'$2$3持续$1秒');
  let m=text.match(/^(?:回复|恢复|回|回血)(\d+)(?:点|滴)?(?:生命值?|血量|血)?$/);
  if (m) return {kind:'heal',amount:+m[1]};
  if (/^(?:回血|恢复生命|回复生命)$/.test(text)) return {kind:'heal',amount:10};
  m=text.match(/^(?:扣|掉|扣除|损失|减少|造成|受到)(\d+)(?:点|滴)?(?:生命值?|血量|血|伤害)$/)
    ?? text.match(/^(?:扣血|掉血|伤害)(\d+)点?$/);
  if (m) return {kind:'damage',amount:+m[1]};
  m=text.match(/^夜视(?:效果)?(?:(?:持续|维持)?(\d+)秒)?$/);
  if (m) return {kind:'vision',duration:+(m[1]??10)};
  m=text.match(/^(加速|提速|移速|移动速度|跑得更?快|跳得更?高|跳高|跳跃高度|跳跃)(?:提升|增加|提高)?(?:\+?(\d+)%)?(?:(?:持续|维持)?(\d+)秒)?$/);
  if (m) {
    const jump=m[1].startsWith('跳');
    return {kind:jump?'jump':'speed',percent:+(m[2]??(jump?30:20)),duration:+(m[3]??8)};
  }
}

function readCombo(text, readTrigger, halfHealth) {
  let condition='any';
  function gate() {
    const match=text.match(halfHealth) ?? text.match(/^(?:仅在|只在|如果是|若在|在)?(夜间|夜晚|夜里|晚上|白天)(?:时)?，?/);
    if (!match) return;
    condition=!match[1]?'half':match[1]==='白天'?'day':'night';
    text=text.slice(match[0].length);
  }
  gate();
  const drink=text.match(/^每(?:喝下?|饮用)(\d+)瓶(?:工坊|自创)?药水(?:后|时)?/);
  const [trigger,length]=drink ? [{kind:'drink',count:+drink[1]},drink[0].length] : readTrigger(text);
  if (!trigger) return null;
  text=text.slice(length).replace(/^[时后]?，?/,'');
  if (condition==='any') gate();
  return {trigger,condition,text};
}

function readBlock(text, name, options) {
  const material=text.match(/^每?放(?:下|置)?在?(?:1块)?(沙子|沙块|石头|石块|原木|木头|泥土|土块)(?:后|时|上)?$/)
    ?? text.match(/^用?(沙子|沙块|石头|石块|原木|木头|泥土|土块)(?:为|作|做|当)?底座$/);
  if (material) return {base:bases[material[1]]};
  if (text==='常开' || text==='一直激活') return {duration:0,rest:0};
  let m=text.match(/^(?:等待)?(\d+)秒后?(?:激活|生效)$/);
  if (m) return {delay:+m[1]};
  m=text.match(/^休眠(\d+)秒(?:后再生)?$/);
  if (m) return {rest:+m[1]};
  m=text.match(/^(?:激活|持续)(\d+)秒$/);
  if (m) return {duration:+m[1]};
  // Growth language implies a plant, unless a different shape was chosen.
  const body=text.endsWith(name) ? text.slice(0,-name.length) : text;
  m=body.match(/^(?:它会?)?(?:过|等)?(?:(\d+)秒|一段时间)后?(?:就会|会)?(?:长成|长出|成熟)$/);
  if (m) return {delay:+(m[1]??10),grows:true};
  m=body.match(/^(?:成熟|过)?(?:(\d+)秒|一段时间)后?它?(?:就会|会)?(?:凋谢|枯萎|休眠)$/);
  if (m) return {duration:+(m[1]??15),wilts:true};
  m=body.match(/^(?:凋谢后|但?(?:再过|过)?(?:(\d+)秒|一段时间)后?它?)(?:也会|就会|会)?(?:再生|再长[出成]?|重新长[出成]?|重新激活)$/);
  if (m) return {rest:+(m[1]??options.delay??10)};
}

export function readInvention(raw, readTrigger, halfHealth) {
  const quote=raw.match(/[「“《"]([^」”》"]+)[」”》"]/);
  if (raw.includes('§')) return null;
  const text=(quote ? raw.replace(quote[0],'§') : raw).replace(/\s+/g,'').replace(/[,、:：]/g,'，')
    .replace(/[０-９％＋]/g,ch=>String.fromCharCode(ch.charCodeAt(0)-0xfee0))
    .replace(/(再过(?:一段时间|\d+秒))，(?=它)/g,'$1')
    .replace(/，(?=并|同时|以及|且|和)/g,'')
    .replace(/(%|夜视|加速|跳高)，(?=持续\d+秒)/g,'$1')
    .replace(/(方块|药水|玩法|规则)，(?=叫|名为|名叫|取名)/,'$1')
    .replace(/(沙子|原木|泥土|石头)后?，(?=种下|长出|生成|出现)/,'$1')
    .replace(/(在(?:AI的?)?(?:创造)?工坊(?:里面?)?)，/i,'$1');
  const [first,...parts]=text.split('，');
  const def=definition(first);
  if (!def || (quote && def.name!=='§')) return null;
  const {kind}=def, name=quote?.[1]??def.name;
  let body=numbers([def.trigger,...parts].filter(Boolean).join('，'));
  let trigger, condition='any';
  if (kind==='combo') {
    const combo=readCombo(body,readTrigger,halfHealth);
    if (!combo) return null;
    ({trigger,condition,text:body}=combo);
  }
  const opts={}, effects=[];
  if (def.base) opts.base=def.base;
  if (def.color) opts.color=colors[def.color]??def.color;
  const put = fields => {
    if (Object.keys(fields).some(key=>Object.hasOwn(opts,key))) return false;
    Object.assign(opts,fields);
    return true;
  };
  let prick=false;
  for (let phrase of body.split(/，|并且|并|同时|以及|且|和/)) {
    if (!phrase) return null;
    if (kind!=='combo') {
      phrase=phrase.replace(/^(?:颜色|造型|形状)(?:为|是)/,'');
      const tint=phrase.match(colorPattern)?.[0];
      if (tint) {
        if (!put({color:colors[tint]??tint})) return null;
        phrase=phrase.slice(tint.length).replace(/^的/,'');
        if (!phrase) continue;
      }
      if (Object.hasOwn(shapes,phrase)) {
        if (!put({shape:shapes[phrase]})) return null;
        continue;
      }
    }
    if (kind==='block') {
      const fields=readBlock(phrase,name,opts);
      if (fields) {
        if (!put(fields)) return null;
        continue;
      }
      const near=phrase.match(/^(?:你|玩家)?(?:(?:靠近|离它|进入|半径)(\d+)格(?:范围)?内?时?(?:或者?挨着它?)?|挨着它?|靠近时?)/)
        ?? phrase.match(/^(\d+)格内(?:的玩家)?/);
      if (near) {
        if (!put({radius:+(near[1]??1)})) return null;
        phrase=phrase.slice(near[0].length);
        if (!phrase) continue;
      }
      const thorn=phrase.match(/^(?:就会|会)?被?扎一下/);
      if (thorn) {
        if (prick) return null;
        prick=true;
        phrase=phrase.slice(thorn[0].length);
        if (!phrase) continue;
      }
    }
    if (kind==='potion') {
      const timer=phrase.match(/^冷却(?:时间)?(\d+)秒$/);
      if (timer) {
        if (!put({cooldown:+timer[1]})) return null;
        continue;
      }
      phrase=phrase.replace(/^(?:喝下|饮用|服用|喝)(?:后|时)?/,'');
      if (!phrase) continue;
    }
    const result=action(phrase);
    if (!result) return null;
    effects.push(result);
  }
  if (prick && !effects.some(e=>e.kind==='damage')) effects.push({kind:'damage',amount:5});
  const effect={kind,name,effects};
  if (kind==='block') {
    trigger={kind:'build',target:opts.base??'sand',count:1};
    const shape=opts.shape??(opts.grows||opts.wilts?'plant':'cube');
    Object.assign(effect,{shape,color:opts.color??(shape==='plant'?'#3DC876':'#278CFF'),
      delay:opts.delay??0,duration:opts.duration??(opts.rest?15:0),
      rest:opts.rest??(opts.duration?10:0),radius:opts.radius??1});
  } else if (kind==='potion') {
    trigger={kind:'use'};
    Object.assign(effect,{shape:opts.shape??'round',color:opts.color??'#278CFF',cooldown:opts.cooldown??8});
  }
  return {format:2,trigger,condition,effect};
}
