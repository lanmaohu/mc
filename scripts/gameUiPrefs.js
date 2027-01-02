export const HUD_HINTS_STORAGE_KEY = 'bugworld_hud_hints_hidden';
export const HUD_COORDS_STORAGE_KEY = 'bugworld_show_coords';

// Storage access itself can throw in private browsing or sandboxed frames.
function safely(read) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function browserStorage() {
  return safely(() => globalThis.localStorage);
}

function browserDocument() {
  return safely(() => globalThis.document);
}

export function readHudPrefs(storage = browserStorage()) {
  return {
    hintsHidden: safely(() => storage?.getItem?.(HUD_HINTS_STORAGE_KEY)) === '1',
    showCoords: safely(() => storage?.getItem?.(HUD_COORDS_STORAGE_KEY)) === '1'
  };
}

export function writeHudPrefs(storage = browserStorage(), prefs = {}) {
  const entries = [
    [HUD_HINTS_STORAGE_KEY, prefs?.hintsHidden],
    [HUD_COORDS_STORAGE_KEY, prefs?.showCoords]
  ];

  for (const [key, enabled] of entries) {
    if (typeof enabled !== 'boolean') continue;
    safely(() => storage?.setItem?.(key, enabled ? '1' : '0'));
  }
}

export function initGameUiPrefs({
  storage = browserStorage(),
  document = browserDocument(),
  onStartHintsChange
} = {}) {
  const prefs = readHudPrefs(storage);
  const byId = id => safely(() =>
    document?.getElementById?.(id) ?? document?.querySelector?.(`#${id}`)
  );

  const hints = byId('hud-key-hints');
  const dismiss = byId('btn-dismiss-hints');
  const hintsSwitch = byId('toggle-hud-hints');
  const coordsSwitch = byId('toggle-hud-coords');
  const summary = byId('pause-summary-meta');
  const overlay = byId('overlay');

  const summaryFields = [
    [byId('score-kills'), ''],
    [byId('score-points'), ''],
    [byId('feiyu-personal-score'), ''],
    [byId('res-coal'), '煤炭: '],
    [byId('res-iron'), '铁矿: '],
    [byId('info-player-position'), '']
  ];

  function syncPauseSummary() {
    if (!summary) return;
    const parts = [];
    for (const [source, prefix] of summaryFields) {
      const value = String(safely(() => source?.textContent) ?? '').trim();
      if (value) parts.push(prefix + value);
    }
    const next = parts.join(' · ');
    if (summary.textContent !== next) summary.textContent = next;
  }

  function syncSwitch(control, checked) {
    if (!control) return;
    if (control.type === 'checkbox') {
      control.checked = checked;
    } else {
      control.setAttribute?.('aria-checked', String(checked));
    }
  }

  function refresh() {
    if (hints) hints.hidden = prefs.hintsHidden;
    safely(() => document?.body?.classList?.toggle?.('show-coords', prefs.showCoords));
    syncSwitch(hintsSwitch, !prefs.hintsHidden);
    syncSwitch(coordsSwitch, prefs.showCoords);
    syncPauseSummary();
  }

  function setHintsHidden(hidden) {
    if (prefs.hintsHidden === hidden) return;
    prefs.hintsHidden = hidden;
    writeHudPrefs(storage, { hintsHidden: hidden });
    refresh();
    if (typeof onStartHintsChange === 'function') onStartHintsChange(!hidden);
  }

  function setShowCoords(visible) {
    if (prefs.showCoords === visible) return;
    prefs.showCoords = visible;
    writeHudPrefs(storage, { showCoords: visible });
    refresh();
  }

  const listeners = [];

  function listen(node, type, handler, options) {
    if (!node?.addEventListener) return;
    node.addEventListener(type, handler, options);
    listeners.push(() => node.removeEventListener?.(type, handler, options));
  }

  const stop = event => event?.stopPropagation?.();

  for (const control of [dismiss, hintsSwitch, coordsSwitch]) {
    listen(control, 'pointerdown', stop);
    listen(control, 'mousedown', stop);
    listen(control, 'touchstart', stop, { passive: true });
  }

  listen(dismiss, 'click', event => {
    stop(event);
    setHintsHidden(true);
  });

  function bindSwitch(control, getValue, setValue) {
    if (!control) return;
    if (control.type === 'checkbox') {
      listen(control, 'click', stop);
      listen(control, 'change', event => {
        stop(event);
        setValue(Boolean(control.checked));
      });
      return;
    }
    listen(control, 'click', event => {
      stop(event);
      setValue(!getValue());
    });
  }

  bindSwitch(hintsSwitch, () => !prefs.hintsHidden, visible => setHintsHidden(!visible));
  bindSwitch(coordsSwitch, () => prefs.showCoords, setShowCoords);

  const Observer = safely(() => document?.defaultView?.MutationObserver)
    ?? safely(() => globalThis.MutationObserver);
  let overlayObserver;

  if (overlay && typeof Observer === 'function') {
    overlayObserver = safely(() => {
      const observer = new Observer(() => syncPauseSummary());
      observer.observe(overlay, {
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden']
      });
      return observer;
    });
  }

  refresh();

  return {
    refresh,
    syncPauseSummary,
    getPrefs: () => ({ ...prefs }),
    destroy() {
      overlayObserver?.disconnect?.();
      for (const remove of listeners.splice(0)) remove();
    }
  };
}
