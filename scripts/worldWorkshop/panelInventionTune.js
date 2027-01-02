import { baseNames, formNames, shapeNames } from './inventions.js';
import { ranges, select, setChoices, targets, triggers } from './panelFields.js';

const shapes = {
  block: ['cube','crystal','plant','pillar','ring'],
  potion: ['round','flask','tall'],
};
const powers = {
  teleport:'传送', transform:'变身', rewind:'时间倒流',
  speed:'加速',jump:'跳高',vision:'夜视',heal:'回血',damage:'扣血',
};
const conflicts = {
  teleport:['rewind'], rewind:['teleport','heal','damage'],
  heal:['damage','rewind'], damage:['heal','rewind'],
};
const slots = [1,2,3];
const number = (name,title,min,max) => '<label>' + title +
  '<input type="number" inputmode="numeric" name="' + name + '" min="' + min + '" max="' + max + '"></label>';

export const inventionFields = `
  <fieldset data-invention hidden>
    <legend>1. 设计你的作品</legend>
    <div class="design-fields">
      <label class="name-field">名字（1–16 字）<input name="creationName" type="text" autocomplete="off" placeholder="给它起个名字"></label>
      ${select('base','用哪种方块生成它',baseNames)}
      ${select('radius','触发范围',ranges(1,4,1,' 格'))}
      ${select('shape','造型',{})}
      <label>颜色<input name="color" type="color"></label>
      ${number('delay','等待几秒',0,60)}
      ${select('cycle','生效方式',{always:'常开',loop:'循环生效'})}
      ${number('active','生效几秒',1,120)}
      ${number('rest','休息几秒',1,60)}
      ${number('cooldown','冷却几秒',5,60)}
      ${select('event','什么时候',{...triggers,drink:'喝工坊药水'})}
      ${select('subject','指定目标',{})}
      ${select('every','每隔多久',ranges(5,120,5,' 秒'))}
      ${select('times','每满多少次',ranges(1,50,1,' 次'))}
      ${select('drinks','每喝几瓶',ranges(1,5,1,' 瓶'))}
      ${select('gate','额外条件',{any:'不限',half:'半血或以下',day:'仅白天',night:'仅夜间'})}
    </div>
    <p id="ww-invention-tip"></p>
  </fieldset>
  <fieldset data-invention hidden>
    <legend>2. 同时触发哪些效果？</legend>
    ${slots.map(i=>'<div class="power-fields">' +
      select('power'+i,'效果 '+i,{'':'无',...powers}) +
      select('distance'+i,'向前传送',ranges(1,12,1,' 格')) +
      select('form'+i,'变成什么',formNames) +
      select('rewind'+i,'回到几秒前',ranges(1,10,1,' 秒')) +
      select('boost'+i,'提升幅度',ranges(10,50,5,'%')) +
      select('seconds'+i,'持续时间',ranges(1,30,1,' 秒')) +
      select('restore'+i,'回复生命',ranges(5,20,5,' 点')) +
      select('hurt'+i,'扣除生命',ranges(1,20,1,' 点')) +
      '</div>').join('')}
    <p>选 1–3 种不同效果。倒流不能搭配传送、回血或扣血。只有方块能扣血，不能同时回血和扣血。</p>
    <p id="ww-power-tip" class="result"></p>
  </fieldset>`;

function setOptions(f, category, when) {
  if (shapes[category]) {
    setChoices(f.shape,category,Object.fromEntries(shapes[category].map(key=>[key,shapeNames[key]])));
  }
  if (targets[when]) setChoices(f.subject,when,targets[when]);
}

export function fillInvention(form, rule) {
  const {trigger:t,condition,effect:e} = rule;
  const values = {
    creationName:e.name ?? '', color:e.color ?? '#278cff', base:e.kind === 'block' ? t.target : 'stone',
    radius:e.radius ?? 2, delay:e.delay ?? 0, cycle:e.duration ? 'loop' : 'always',
    active:e.duration || 15, rest:e.rest || 10, cooldown:e.cooldown ?? 8,
    event:e.kind === 'combo' ? t.kind : 'every', subject:t.target ?? 'any', every:t.interval ?? 10,
    times:t.count ?? 1, drinks:t.kind === 'drink' ? t.count : 1, gate:condition,
  };
  if (e.shape) values.shape = e.shape;
  for (const i of slots) {
    const part = e.effects[i-1];
    values['power'+i] = part?.kind ?? '';
    values['distance'+i] = part?.distance ?? 6;
    values['form'+i] = part?.form ?? 'wolf';
    values['rewind'+i] = part?.seconds ?? 3;
    values['boost'+i] = part?.percent ?? 25;
    values['seconds'+i] = part?.duration ?? 8;
    values['restore'+i] = part?.kind === 'heal' ? part.amount : 10;
    values['hurt'+i] = part?.kind === 'damage' ? part.amount : 5;
  }
  setOptions(form.elements,e.kind,t.kind);
  for (const [key,value] of Object.entries(values)) form.elements.namedItem(key).value = value;
}

export function readInvention(form) {
  const f = form.elements;
  const kind = f.category.value;
  const when = f.event.value;
  setOptions(f,kind,when);
  const visible = ['creationName'];
  const numberAt = name => f[name].value === '' ? NaN : Number(f[name].value);
  const effect = {kind,name:f.creationName.value,effects:[]};
  const card = {format:2, condition:'any', effect};
  const tip = form.querySelector('#ww-invention-tip');
  if (kind !== 'combo') {
    visible.push('shape','color');
    effect.shape = f.shape.value;
    effect.color = f.color.value.toUpperCase();
  }
  if (kind === 'block') {
    card.trigger = {kind:'build',target:f.base.value,count:1};
    visible.push('base','delay','cycle','radius');
    const cycle = f.cycle.value === 'loop';
    if (cycle) visible.push('active','rest');
    Object.assign(effect,{delay:numberAt('delay'),radius:numberAt('radius'),
      duration:cycle ? numberAt('active') : 0,rest:cycle ? numberAt('rest') : 0});
    tip.textContent = '放下所选方块，上方留空一格。进入范围的人都会触发效果。';
  } else if (kind === 'potion') {
    card.trigger = {kind:'use'};
    visible.push('cooldown');
    effect.cooldown = numberAt('cooldown');
    tip.textContent = '开始后点药瓶饮用，或按 F7。第二瓶按 Shift + F7。';
  } else {
    visible.push('event','gate');
    card.condition = f.gate.value;
    card.trigger = {kind:when};
    if (targets[when]) {
      visible.push('subject','times');
      Object.assign(card.trigger,{target:f.subject.value,count:numberAt('times')});
    } else if (when === 'every') {
      visible.push('every');
      card.trigger.interval = numberAt('every');
    } else if (when === 'drink') {
      visible.push('drinks');
      card.trigger.count = numberAt('drinks');
    }
    tip.textContent = when === 'drink' ? '请在同一件作品里搭配一瓶工坊药水。' : '满足条件时，所有选中的效果一起触发。';
  }

  for (const i of slots) {
    const field = f['power'+i];
    const other = slots.filter(j=>j!==i).map(j=>f['power'+j].value);
    for (const opt of field.options) {
      opt.disabled = !!opt.value && (other.includes(opt.value) ||
        opt.value === 'damage' && kind !== 'block' ||
        other.some(value=>conflicts[opt.value]?.includes(value)));
    }
    visible.push(field.name);
    const power = field.value;
    if (!power) continue;
    const part = {kind:power};
    if (power === 'teleport') {
      visible.push('distance'+i);
      part.distance = numberAt('distance'+i);
    } else if (power === 'rewind') {
      visible.push('rewind'+i);
      part.seconds = numberAt('rewind'+i);
    } else if (power === 'heal' || power === 'damage') {
      const name = (power === 'heal' ? 'restore' : 'hurt') + i;
      visible.push(name);
      part.amount = numberAt(name);
    } else {
      visible.push('seconds'+i);
      part.duration = numberAt('seconds'+i);
      if (power === 'transform') {
        visible.push('form'+i);
        part.form = f['form'+i].value;
      } else if (power !== 'vision') {
        visible.push('boost'+i);
        part.percent = numberAt('boost'+i);
      }
    }
    effect.effects.push(part);
  }
  form.querySelector('#ww-power-tip').textContent = effect.effects.some(p=>p.kind === 'transform')
    ? '狼加速 30%，兔子跳高 50%，猫能夜视。新形态替换旧形态，切到第三人称查看。' : '';
  for (const el of form.querySelectorAll('[data-invention] label > *')) el.parentElement.hidden = !visible.includes(el.name);
  return card;
}
