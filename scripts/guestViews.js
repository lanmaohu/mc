import house from './accountArt/guestHome.svg?raw';
import { clock } from './guestSession.js';

// Only local copy and artwork enter these templates. Save times, player names,
// server messages and link values are assigned through DOM properties.
export const action = (key, label, kind = '', type = 'button') =>
  '<button type="' + type + '" class="g-btn ' + kind + '" data-' + key + '>' + label + '</button>';
export const panel = (html, extra = '') => '<article class="guest-view g-panel ' + extra + '">' + html + '</article>';
const startArrow = '<svg width="18" height="18" viewBox="0 0 12 12" aria-hidden="true"><path fill="currentColor" d="M2 0h2v2h2v2h3v1h2v2H9v1H6v2H4v2H2z"/></svg>';
const login = action('login', '老玩家登录');
const note = '清除浏览器数据、换浏览器或长期不来，可能找不回进度。换设备前请先绑定。';

export function firstVisit(connected) {
  return '<section class="guest-view g-hero" aria-label="虫子的世界启动页">' +
    '<div class="g-art">' + house + '<div class="g-caption"><span>和朋友一起盖房子</span><span>私人世界　·　持链接可加入</span></div></div>' +
    '<div class="g-entry"><div><strong class="g-online"><span class="g-dot"></span>' +
    (connected ? '在线私人世界' : '暂时连不上游戏服务器') + '</strong>' +
    '<h1>虫子的世界</h1>' + (connected ? '<p class="g-sub">一个人先盖间小屋，再叫朋友来搭桥。</p>' : '') + '</div>' +
    '<div class="g-stack">' + (connected ?
      action('start', startArrow + '开始游戏', 'primary') + action('login', '登录') :
      action('retry', '重新连接', 'primary') + '<p>请检查网络后重试，你的云端进度不会丢失。</p>') +
    '</div></div></section>';
}

export function returning({ user, bindEnabled, guestAvailable }) {
  const original = user.hasOriginal;
  const guest = user.guest;
  return panel('<div class="g-row spread"><div><h2 data-greeting></h2><p>' +
    (guest ? '游客　·　在线私人世界' : original ? '老玩家　·　已登录' : '已登录　·　在线私人世界') +
    '</p></div>' + (clock(user.savedAt) ? '<span class="g-tag mint" data-last></span>' : '') + '</div>' +
    (original ? '<div class="g-note good">原来的房子和背包都在。两个世界分开保存。</div>' +
      '<div class="g-card featured"><div class="g-row spread"><strong>伙伴们的老世界</strong><span class="g-tag">原存档</span></div>' +
      '<p>仅限原来的成员。进入前可以选角色、修改昵称。</p>' + action('original', '继续原来的世界', 'primary') + '</div>' : '') +
    '<div class="g-card ' + (original ? '' : 'featured') + '"><div class="g-row spread"><strong data-world></strong>' +
    '<span class="g-tag">' + (original ? '独立存档' : '自动保存') + '</span></div><p>' +
    (original ? (user.hasHome ? '和好友一起建造，原服进度留在原服。' : '新建独立的在线世界，不搬走原来的进度。') :
      !user.hasHome ? '在朋友家的背包会单独保留。第一次回家会创建自己的世界。' :
      guest ? '同一个浏览器打开，就能接着盖房子。' : '换设备也可以登录这个账号继续玩。') +
    '</p>' + action('start', original ? (user.hasHome ? '我的私人世界' : '创建我的私人世界') :
      (user.hasHome ? '继续我的世界' : '创建我的世界'), original ? '' : 'primary') + '</div>' +
    (guest ? '<div class="g-card"><strong>想换手机接着玩？</strong><p>' + note + '</p>' +
      '<div class="g-row">' + (bindEnabled ? action('bind', '绑定账号', 'primary') : '') + login + '</div></div>' +
      '<p class="g-small">公共设备会保留游客身份。微信与系统浏览器的进度可能不同。</p>' :
      guestAvailable ? '<p>游客进度在这台设备上单独保留，退出账号后可继续。</p>' : '') +
    '<div class="g-row spread">' + (guest ? action('forget', '忘记此设备的游客身份', 'quiet') :
      action('exit', guestAvailable ? '退出账号，继续游客进度' : '退出账号', 'quiet')) + '</div>');
}

export function invitationCard(status) {
  if (status === 'ok') return panel(
    '<div class="g-row spread"><span class="g-tag sky" data-seats></span><small data-expiry></small></div>' +
    '<h2 data-inviter></h2><div class="g-scene">' + house.replace('0 0 320 185', '0 30 320 140') + '</div>' +
    '<div class="g-card"><p>不用注册，点「加入一起玩」再进去。</p><p>在这里有单独的背包。<br>回家后，原来的装备还在。</p></div>' +
    '<p class="g-small">微信与系统浏览器可能各有进度，换浏览器前请先绑定。</p>' +
    action('join', '加入一起玩', 'primary') + action('back', '先不加入'), 'g-preview');
  const [tag, title, copy] = {
    full: ['人数已满', '位置满了，稍后再试', '等有空位后再试，也可以先回自己的世界。'],
    offline: ['房主暂时离线', '房主还没回来', '等房主上线后再试。重试只会查看邀请。'],
    lost: ['请重新打开', '请重新打开原邀请链接', '为保护朋友的世界，邀请链接不会保留在这里。'],
    disabled: ['暂时关闭', '现在不能接受邀请', '可以先回首页，稍后再打开原链接。'],
    network: ['连接失败', '暂时无法查看邀请', '请检查网络后重试。'],
    invalid: ['链接已失效', '这张邀请已失效，请朋友发个新的', '旧链接已过期，或房主更换、停止了邀请。']
  }[status] || ['链接已失效', '这张邀请已失效，请朋友发个新的', '请重新打开原邀请链接。'];
  return panel('<div class="g-row"><span class="g-tag warn" data-seats>' + tag + '</span></div>' +
    '<h2>' + title + '</h2><p>' + copy + '</p><div class="g-row">' +
    (['full','offline','network'].includes(status) ? action('retry', '重试', 'primary') : '') +
    action('back', '回首页') + '</div>');
}

export function confirmView(label, cancel = '取消', danger = false) {
  return panel('<h2></h2><p data-description></p><div class="g-row">' +
    action('confirm', label, danger ? 'danger' : 'primary') + action('back', cancel) + '</div>');
}

export function authTabs(active, showRegister = true) {
  const register = showRegister && active === 'register';
  return '<div class="g-auth-tabs" role="tablist" aria-label="账号操作">' +
    '<button type="button" class="g-btn" role="tab" data-login data-tab-login aria-selected="' + !register + '">登录</button>' +
    (showRegister ? '<button type="button" class="g-btn" role="tab" data-tab-register aria-selected="' + register + '">注册保留进度</button>' : '') +
    '</div>';
}

export function bindingView(fields, worldsEnabled = false, inWorld = true) {
  const tabs = inWorld ? '' : authTabs('register');
  if (worldsEnabled) return panel((tabs || '<h2>注册保留进度</h2>') +
    '<p>不用邀请码。换设备登录后，创建和加入的世界、角色与背包都能找回来。</p>' +
    '<form class="g-stack">' + fields + action('create', '注册保留进度', 'primary', 'submit') +
    action('back', '暂不注册') + '</form>' +
    '<div class="w-account"><p>已有账号？想保留本次游客进度，请先注册。登录其他账号不会合并进度或转移编辑权。</p>' +
    (inWorld ? action('login', '已有账号登录') : '') + '</div>', 'w-dialog');
  return panel(tabs + '<div class="g-row spread"><h2>绑定账号</h2><span class="g-tag sky">自愿开启 · 可随时跳过</span></div>' +
    '<p>不用邀请码。保留你的私人世界、角色和在朋友家的背包。再去朋友家仍需要邀请。</p>' +
    '<form class="g-stack">' + fields +
    action('create', '创建账号并保留进度', 'primary', 'submit') + action('back', '暂不绑定') + '</form>' +
    '<div class="g-card"><strong>已有账号？</strong><p>登录原账号，两份进度分开保留，不会合并进度。退出账号后，还能在这个浏览器继续游客进度。</p>' +
    (inWorld ? action('login', '使用已有账号登录') : '') + '</div>');
}

export function boundView(playing, worldsEnabled = false) {
  if (worldsEnabled) return panel('<h2>进度已保留</h2>' +
    '<div class="g-note good">你的世界和邀请都保留了。换设备后登录这个账号就能继续。</div>' +
    action('back', playing ? '继续玩' : '返回首页', 'primary'), 'w-dialog');
  return panel('<div class="g-note good"><h2>绑定成功 · 换机也能续玩</h2>' +
    '<p>换设备后点「老玩家登录」，用新账号继续玩。</p></div>' + action('back', playing ? '继续建造' : '返回首页', 'mint'));
}
