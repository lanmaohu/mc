const ROLES = Object.freeze([
  Object.freeze({ id: 'steve', name: '普通角色', weapon: '铁剑' }),
  Object.freeze({ id: 'wukong', name: '孙悟空', weapon: '如意金箍棒' }),
  Object.freeze({ id: 'bajie', name: '猪八戒', weapon: '九齿钉耙' }),
  Object.freeze({ id: 'shaseng', name: '沙僧', weapon: '月牙铲' })
]);

const ROLE_IDS = new Set(ROLES.map(role => role.id));

function normalizeSelected(value) {
  return ROLE_IDS.has(value) ? value : null;
}

function isActivationKey(event, key) {
  if (event.key === key) return true;
  if (key === ' ' && (event.key === 'Spacebar' || event.code === 'Space')) return true;
  return false;
}

function addArtworkClass(node) {
  if (!node || typeof node.getAttribute !== 'function' || typeof node.setAttribute !== 'function') {
    return node;
  }

  const current = node.getAttribute('class') || '';
  const classes = current.split(/\s+/).filter(Boolean);
  if (!classes.includes('role-picker__artwork')) {
    classes.push('role-picker__artwork');
    node.setAttribute('class', classes.join(' '));
  }
  return node;
}

export function createRolePicker(container, options = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('createRolePicker requires a DOM container');
  }

  const documentRef = container.ownerDocument || globalThis.document;
  if (!documentRef || typeof documentRef.createElement !== 'function') {
    throw new TypeError('createRolePicker requires a DOM document');
  }

  const onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
  const portraits = options.portraits && typeof options.portraits === 'object'
    ? options.portraits
    : {};
  let busy = false;
  let selected = normalizeSelected(options.selected);
  let destroyed = false;

  const root = documentRef.createElement('div');
  root.className = 'role-picker';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', '选择角色');
  root.setAttribute('aria-busy', 'false');

  const entries = ROLES.map(role => {
    const button = documentRef.createElement('button');
    button.type = 'button';
    button.setAttribute('data-role-id', role.id);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', `选择${role.name}，武器：${role.weapon}`);

    const portrait = documentRef.createElement('span');
    portrait.className = 'role-picker__portrait';
    portrait.setAttribute('aria-hidden', 'true');

    const sourcePortrait = portraits[role.id];
    if (sourcePortrait && typeof sourcePortrait.cloneNode === 'function') {
      const portraitClone = sourcePortrait.cloneNode(true);
      portrait.appendChild(addArtworkClass(portraitClone));
    }

    const name = documentRef.createElement('span');
    name.className = 'role-picker__name';
    name.textContent = role.name;

    const weapon = documentRef.createElement('span');
    weapon.className = 'role-picker__weapon';
    weapon.textContent = role.weapon;

    button.appendChild(portrait);
    button.appendChild(name);
    button.appendChild(weapon);
    root.appendChild(button);

    const entry = { role, button };
    return entry;
  });
  const buttonsById = new Map(entries.map(entry => [entry.role.id, entry.button]));

  function renderButtonState(button) {
    const id = button.getAttribute('data-role-id');
    const classes = ['role-picker__button'];
    if (selected === id) classes.push('role-picker__button--selected');
    if (busy) classes.push('role-picker__button--busy');
    button.className = classes.join(' ');
    button.setAttribute('aria-pressed', selected === id ? 'true' : 'false');
    button.disabled = busy;
    if (busy) {
      button.setAttribute('aria-disabled', 'true');
    } else {
      button.removeAttribute('aria-disabled');
    }
  }

  function setSelected(value) {
    if (destroyed) return;
    selected = normalizeSelected(value);
    for (const button of buttonsById.values()) renderButtonState(button);
  }

  function activate(id) {
    if (destroyed || busy || !buttonsById.has(id)) return;
    setSelected(id);
    if (onSelect) onSelect(id);
  }

  function setBusy(value) {
    if (destroyed) return;
    busy = Boolean(value);
    root.setAttribute('aria-busy', busy ? 'true' : 'false');
    for (const button of buttonsById.values()) renderButtonState(button);
  }

  for (const entry of entries) {
    const { role, button } = entry;
    const onClick = () => activate(role.id);
    const onKeyDown = event => {
      const enter = isActivationKey(event, 'Enter');
      const space = isActivationKey(event, ' ');
      if (!enter && !space) return;

      event.preventDefault();
      if (event.repeat || space) return;
      activate(role.id);
    };
    const onKeyUp = event => {
      if (!isActivationKey(event, ' ')) return;
      event.preventDefault();
      if (!event.repeat) activate(role.id);
    };

    button.addEventListener('click', onClick);
    button.addEventListener('keydown', onKeyDown);
    button.addEventListener('keyup', onKeyUp);
    entry.listeners = { onClick, onKeyDown, onKeyUp };
  }

  container.appendChild(root);
  setSelected(selected);
  setBusy(false);

  function destroy() {
    if (destroyed) return;
    destroyed = true;

    for (const { button, listeners } of entries) {
      if (!listeners) continue;
      button.removeEventListener('click', listeners.onClick);
      button.removeEventListener('keydown', listeners.onKeyDown);
      button.removeEventListener('keyup', listeners.onKeyUp);
    }

    if (root.parentNode === container) {
      container.removeChild(root);
    } else if (typeof root.remove === 'function') {
      root.remove();
    }
  }

  return { setBusy, setSelected, destroy };
}
