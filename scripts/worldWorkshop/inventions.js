export const inventionExamples = [
  { name:'水晶塔', text:'创造方块「水晶塔」，放置石头，蓝色水晶，5 秒后激活，靠近 2 格获得夜视 10 秒。' },
  { name:'流星', text:'制作药水「流星」，蓝色圆瓶，喝下回复 10 点生命并加速 25% 持续 8 秒，冷却 8 秒。' },
  { name:'逐风', text:'设计玩法「逐风」，每喝 2 瓶工坊药水，跳高 30% 持续 8 秒并获得夜视 12 秒。' },
];

export const baseNames = {stone:'石头',sand:'沙子',tree:'原木',dirt:'泥土'};
export const formNames = {wolf:'狼',rabbit:'兔子',cat:'猫'};
export const formBenefits = {wolf:'加速 30%',rabbit:'跳高 50%',cat:'夜视'};
export const shapeNames = {
  cube:'方块', crystal:'水晶', plant:'植物', pillar:'石柱', ring:'圆环',
  round:'圆瓶', flask:'锥瓶', tall:'长瓶',
};

export function describeEffects(effects) {
  return effects.map(e => {
    if (e.kind === 'teleport') return '向前传送最多 '+e.distance+' 格（不穿墙 · 安全落地）';
    if (e.kind === 'transform') return '变身为'+formNames[e.form]+' '+e.duration+' 秒（'+formBenefits[e.form]+'）';
    if (e.kind === 'rewind') return '时间倒流 '+e.seconds+' 秒（仅自身位置与生命 · 不能复活）';
    if (e.kind === 'heal') return '回复 '+e.amount+' 点生命';
    if (e.kind === 'damage') return '扣 '+e.amount+' 点生命';
    if (e.kind === 'vision') return '获得夜视 '+e.duration+' 秒';
    return (e.kind === 'speed' ? '加速 ' : '跳高 ')+e.percent+'% 持续 '+e.duration+' 秒';
  }).join('并');
}

export function describeInvention({trigger,condition,effect:e}, triggerLabel) {
  const action = describeEffects(e.effects);
  if (e.kind === 'block') {
    const cycle = e.duration ? '激活 '+e.duration+' 秒，休眠 '+e.rest+' 秒' : '常开';
    return '方块「'+e.name+'」，放置'+baseNames[trigger.target]+'，'+e.color+' '+shapeNames[e.shape]+
      '，'+e.delay+' 秒后激活，'+cycle+'，靠近 '+e.radius+' 格'+action+'。';
  }
  if (e.kind === 'potion')
    return '药水「'+e.name+'」，'+e.color+' '+shapeNames[e.shape]+'，喝下'+action+'，冷却 '+e.cooldown+' 秒。';
  const when = trigger.kind === 'drink' ? '每喝 '+trigger.count+' 瓶工坊药水' : triggerLabel;
  const gate = {any:'',half:'若生命不高于一半，',night:'仅在夜间，',day:'仅在白天，'}[condition];
  return '玩法「'+e.name+'」，'+when+'，'+gate+action+'。';
}
