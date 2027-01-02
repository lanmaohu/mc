import { isSolidBlockId } from './voxelTerrain.js';
import { CARPET_BLOCK_ID, CARPET_TOP } from './carpetRules.js';

const height = 1.65;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// A camera is the only moving object. Terrain is sampled locally, without
// Player, Physics, interactions, portal triggers or saved player positions.
export function createViewerWalk() {
  const pose = { x: 32, z: 32, y: null, yaw: 0, pitch: -0.14 };
  let velocity = 0, grounded = false, jump = false;
  const held = new Set();

  function step(seconds, blockAt) {
    const dt = clamp(seconds, 0, 0.07);
    const active = (...keys) => Number(keys.some(key => held.has(key)));
    pose.yaw += (active('ArrowLeft') - active('ArrowRight')) * dt * 2;
    look(0, (active('PageDown') - active('PageUp')) * dt * 1.5);
    const forward = active('KeyW', 'ArrowUp') - active('KeyS', 'ArrowDown');
    const side = active('KeyD') - active('KeyA');
    const speed = 5 * dt / Math.max(1, Math.hypot(forward, side));
    const sin = Math.sin(pose.yaw), cos = Math.cos(pose.yaw);

    // Walk over one-block steps, but do not jump through walls or ceilings.
    function clearance(x, z, feet) {
      let floor = 4.4, ceiling = Infinity;
      for (let i = Math.round(x - .2); i <= Math.round(x + .2); i++) {
        for (let j = Math.round(z - .2); j <= Math.round(z + .2); j++) {
          for (let y = 31; y >= 4; y--) {
            const id = blockAt(i, y, j);
            if (id == null) return null;
            if (!isSolidBlockId(id)) continue;
            const top = y + (id === CARPET_BLOCK_ID ? CARPET_TOP : .5);
            if (top <= feet + (grounded ? 1 : 0)) {
              floor = Math.max(floor, top);
              break;
            }
            ceiling = Math.min(ceiling, y - .5);
          }
        }
      }
      return Math.max(feet, floor) + height <= ceiling ? { floor, ceiling } : null;
    }
    if (pose.y === null || !clearance(pose.x, pose.z, pose.y)) {
      // Spawn or recover from a newly built solid around the camera.
      const start = clearance(pose.x, pose.z, 32);
      if (!start) return;
      pose.y = start.floor;
      velocity = 0;
      grounded = true;
    }
    const x = clamp(pose.x + (side * cos - forward * sin) * speed, -32767, 32767);
    const z = clamp(pose.z - (forward * cos + side * sin) * speed, -32767, 32767);
    if (x !== pose.x && clearance(x, pose.z, pose.y)) pose.x = x;
    if (z !== pose.z && clearance(pose.x, z, pose.y)) pose.z = z;
    const { floor, ceiling } = clearance(pose.x, pose.z, pose.y);
    if (jump && grounded) velocity = 8;
    jump = false;
    velocity -= 21 * dt;
    pose.y = clamp(pose.y + velocity * dt, floor, ceiling - height);
    grounded = pose.y === floor;
    if (grounded || pose.y >= ceiling - height) velocity = 0;
  }

  function look(dx, dy) {
    pose.yaw -= dx;
    pose.pitch = clamp(pose.pitch - dy, -1.35, 1.35);
  }

  return {
    pose, held, look, step,
    jump() { jump = true; },
    reset() { held.clear(); jump = false; }
  };
}

const directions = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown']);

export function bindViewerControls(root, canvas, walk, explain, signal) {
  const on = (target, name, handler) => target.addEventListener(name, handler, { signal });
  on(root, 'keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.code;
    if (directions.has(key)) {
      walk.held.add(key);
      if (!event.repeat) canvas.focus({ preventScroll: true });
    } else if (key === 'Space' && !event.target.closest('button')) {
      if (!event.repeat) walk.jump();
    } else if (['KeyE', 'KeyF', 'KeyQ', 'KeyT', 'KeyB', 'KeyR'].includes(key)) explain();
    else return;
    event.preventDefault();
  });
  on(root, 'keyup', event => walk.held.delete(event.code));

  let drag;
  on(canvas, 'pointerdown', event => {
    if (drag) return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  });
  on(canvas, 'pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    walk.look(dx * .006, dy * .006);
    drag = { id: drag.id, x: event.clientX, y: event.clientY, moved: true };
  });
  on(canvas, 'pointerup', event => {
    if (event.pointerId !== drag?.id) return;
    if (!drag.moved) explain();
    drag = null;
  });
  on(canvas, 'lostpointercapture', event => { if (event.pointerId === drag?.id) drag = null; });
  on(canvas, 'contextmenu', event => event.preventDefault());
  for (const button of root.querySelectorAll('[data-move]')) {
    const code = button.dataset.move;
    on(button, 'pointerdown', event => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      walk.held.add(code);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
      on(button, type, () => walk.held.delete(code));
    }
    on(button, 'click', event => {
      if (event.detail) return;
      walk.held.add(code);
      setTimeout(() => walk.held.delete(code), 180);
    });
  }
  on(root.querySelector('[data-jump]'), 'click', () => walk.jump());
  on(window, 'blur', () => { walk.reset(); drag = null; });
}
