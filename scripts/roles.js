// 单机昵称和旧存档首次认领共用匹配规则。登录后以账号明确选定的角色为准。
export const ROLES = Object.freeze([
  { id: 'steve', name: '普通角色', weapon: '铁剑' },
  { id: 'wukong', name: '孙悟空', weapon: '如意金箍棒', code: 'HYF', alias: /悟空|WUKONG/ },
  { id: 'bajie', name: '猪八戒', weapon: '九齿钉耙', code: 'HB', alias: /八戒|BAJIE/ },
  { id: 'shaseng', name: '沙僧', weapon: '月牙铲', code: 'ST', alias: /沙僧|沙悟净|SHASENG/ },
  { id: 'tangseng', name: '唐僧', weapon: '九环锡杖', code: 'TS', alias: /唐僧|唐三藏|玄奘|TANGSENG|TANGSANZANG|XUANZANG/ }
].map(Object.freeze));

export function getSkinType(name) {
  const clean = typeof name === 'string' ? name.trim().toUpperCase() : '';
  return ROLES.find(role => role.code === clean || role.alias?.test(clean))?.id ?? 'steve';
}
