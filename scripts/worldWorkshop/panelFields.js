export const mobs = { patrolZombie:'亡灵巡逻兵', boneArcher:'暗影骨弓手', ironWarden:'铁甲重盾亡灵' };
export const targets = {
  kill: { any:'任意普通敌怪', ...mobs },
  mine: { any:'任意天然矿', coalOre:'天然煤矿', ironOre:'天然铁矿', diamondOre:'天然钻石矿' },
  build: { any:'任意基础建材', stone:'石头', tree:'原木', dirt:'泥土', sand:'沙子' },
};
export const triggers = { every:'每隔一段时间', night:'入夜', dawn:'天亮', hurt:'受伤', kill:'击杀敌怪', mine:'挖天然矿', build:'放置建材' };

export const ranges = (lo, hi, step, suffix) => Object.fromEntries(
  Array.from({ length:(hi-lo)/step + 1 }, (_, i) => [lo+i*step, (lo+i*step) + suffix]));
const options = values => Object.entries(values).map(([key,text]) => '<option value="' + key + '">' + text + '</option>').join('');
export const select = (name,title,values) => '<label>' + title + '<select name="' + name + '">' + options(values) + '</select></label>';

// A changed trigger can have a different set of valid targets.
export function setChoices(field, group, values) {
  if (field.dataset.group === group) return;
  field.dataset.group = group;
  field.innerHTML = options(values);
}
