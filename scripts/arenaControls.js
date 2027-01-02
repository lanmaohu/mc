// Block shortcuts before the keyboard, touch and pause-menu handlers see them.
// Keep movement, the hotbar, attacks, pause, sound, view and duel exits available.
const shortcuts = new Set([
  'KeyI', 'KeyC', 'KeyN', 'KeyG', 'KeyB', 'KeyP', 'KeyT', 'KeyF', 'KeyH',
  'KeyY', 'KeyO', 'KeyL', 'KeyZ', 'KeyK', 'KeyU', 'KeyR', 'F2', 'F6', 'F10'
]);
const controls = [
  'btn-backpack-open', 'btn-pause-backpack', 'btn-touch-backpack', 'btn-forge-open', 'btn-touch-forge',
  'btn-pause-forge', 'btn-backpack-go-forge',
  'btn-tp-teammate', 'btn-touch-tp', 'btn-pause-tp', 'btn-return-spawn', 'btn-touch-return-spawn',
  'btn-touch-night', 'btn-touch-day', 'btn-touch-spawn', 'btn-touch-animals',
  'btn-feiyu-greet', 'btn-feiyu-shop', 'btn-feiyu-summon', 'btn-touch-feiyu', 'btn-pause-feiyu',
  'btn-feiyu-ai', 'btn-touch-feiyu-ai', 'btn-feiyu-chat',
  'btn-load-now', 'btn-reset-save', 'btn-toggle-debug', 'btn-replay-guide', 'btn-arcade',
  'btn-world-workshop', 'btn-touch-workshop',
  'weather-test-controls', 'btn-quests', 'quest-shortcut', 'notice-quests', 'team-ping', 'line-toggle', 'ca-near'
].map(id => '#' + id).concat(['[data-team-damage]', '.mp-name-bar']).join(',');

export function bindArenaControls({player, mpClient, hud, backpack, forgeUI, quests, uiHandle, feiyuAi}) {
  const warn = () => hud.showToast('竞技场内仅可使用主物品栏，离场后恢复其他操作', 2200);
  function block(event) {
    if (!player.arenaRestricted) return;
    if (event.type === 'keydown') {
      if (event.target?.closest?.('input, textarea, select, [contenteditable]') ||
          (!shortcuts.has(event.code) && event.key !== '!')) return;
      // Keep browser shortcuts and IME defaults, but don't run game commands.
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
        event.stopImmediatePropagation();
        return;
      }
    } else if (!event.target?.closest?.(controls)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat && ['keydown','pointerdown','click'].includes(event.type)) warn();
  }
  for (const type of ['keydown', 'pointerdown', 'touchstart', 'mousedown', 'click']) {
    window.addEventListener(type, block, {capture:true, passive:false});
  }

  let locked = false;
  return function updateArenaControls() {
    if (locked === player.arenaRestricted) return;
    locked = player.arenaRestricted;
    document.body.classList.toggle('in-arena', locked);
    for (const node of document.querySelectorAll(controls)) {
      node.toggleAttribute('data-arena-locked', locked);
      node.inert = locked;
    }
    if (!locked) return;
    feiyuAi?.close?.();
    backpack.close();
    forgeUI.close();
    quests.close();
    mpClient.meeting.clear();
    if (player.teamView?.aim) player.teamView.finish(false);
    if (player.lineBuild?.enabled) player.lineBuild.cancel();
    uiHandle.hideDebug();
    warn();
  };
}
