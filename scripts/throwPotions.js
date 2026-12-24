export const THROW_POTIONS = [
  {
    key: 'harmPotion', name: '瞬间伤害药水', icon: '💥', color: 0xff385b, damage: 50,
    cost: { coal: 1, leaves: 1 }, effect: '立即扣除 50 点生命'
  },
  {
    key: 'poisonPotion', name: '中毒药水', icon: '☠️', color: 0x80ee38, damage: 30,
    cost: { cactus: 1, leaves: 1 }, effect: '先扣 30 点，随后每秒扣 3 点，持续 10 秒'
  }
];
export const THROW_KEYS = THROW_POTIONS.map(item => item.key);
export const throwPotion = key => THROW_POTIONS.find(item => item.key === key);
export const THROW_HINT = '放入快捷栏，按住瞄准，松手投掷，范围 2 格';
export const POISON_TICKS = 10;
export const POISON_DAMAGE = 3;
