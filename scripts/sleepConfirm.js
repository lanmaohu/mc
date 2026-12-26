// Use the same explicit confirmation for local games and server-issued challenges.
// Close and clear held inputs before continuing, so a single tap cannot accept twice.
export function askBeforeDawn(player, {trapped, secondsLeft, valid, finish}) {
  if (player.interactionModalOpen || player.isDead || document.querySelector('dialog[open]')) {
    finish(false);
    return;
  }
  const origin = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.id = 'sleep-confirm';
  dialog.setAttribute('aria-labelledby','sleep-title');
  dialog.innerHTML = '<header>⚑ 守城进行中 <span></span></header>' +
    '<h2 id="sleep-title">睡觉会中止全队守城，本局无法获胜</h2>' +
    '<p>取消后可以继续守城。</p>' +
    (trapped ? '<p class="bed-risk">床上有方块。睡下后会被困住，天亮也无法起身。</p>' : '') +
    '<footer><button autofocus>取消</button><button>仍然睡觉</button></footer>';
  const [cancel, accept] = dialog.querySelectorAll('button');
  for (const kind of ['keydown','keyup','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click']) {
    dialog.addEventListener(kind, e => {
      e.stopPropagation();
      if (kind === 'keydown' && e.repeat) e.preventDefault();
    });
  }
  document.body.append(dialog);
  player.setInteractionModalOpen(true);
  dialog.showModal();
  cancel.focus();
  function close(ok, expired = false) {
    if (!dialog.isConnected) return;
    clearInterval(timer);
    dialog.close();
    dialog.remove();
    player.clearHeldInputs();
    player.setInteractionModalOpen(false);
    origin?.focus?.({preventScroll:true});
    finish(ok, expired);
  }
  const tick = () => {
    const left = secondsLeft();
    if (left <= 0 || !valid()) return close(false,true);
    dialog.querySelector('header span').textContent = '还剩 ' + Math.ceil(left) + ' 秒';
  };
  const timer = setInterval(tick, 150);
  cancel.onclick = () => close(false);
  accept.onclick = () => { tick(); close(true); };
  dialog.oncancel = e => { e.preventDefault(); close(false); };
  tick();
  return () => close(false);
}
