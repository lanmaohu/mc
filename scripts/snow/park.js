import { PARK, inPark, sledCenter, clamp } from './layout.js';
import { RIDES, advanceRide, rideOrigin, sledSeat, startRide } from './rides.js';
import { RecordsView } from './recordsView.js';
import { SharedSled } from './sharedSled.js';
import { makeGear, resetPose, ridingPose } from './rider.js';
import { SnowFX } from './scenery.js';
import { SPAWN_EXIT, PARK_EXIT, SPAWN_GATE, findSnowLanding, nearSnowGate } from './portal.js';
import './park.css';

const modes = { slide: '滑梯', ski: '滑雪', sled: '爬犁' };
const keys = Object.keys(RIDES);
const byId = id => document.getElementById('snow-' + id);
const kmh = speed => Math.round(speed * 3.6);
const instructions = {
  slide: '自动滑行',
  ski: '左右转向 · 前推加速 · 后拉刹车 · 跳跃',
  sled: '左右转向 · 前推加速 · 后拉刹车 · 按住漂移'
};

function mountUI() {
  const back = '<button class="snow-return"><kbd>K</kbd> 返回出生点</button>';
  const buttons = keys.map((key, i) =>
    `<button data-ride="${key}" style="--course:${RIDES[key].color}"><kbd>${i + 1}</kbd>${RIDES[key].name}</button>`);
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="snow-menu" aria-labelledby="snow-title">
      <header><h2 id="snow-title">❄ 冰雪大世界</h2><button id="snow-close" aria-label="关闭">✕</button></header>
      <section>
        <p>城堡滑梯 · 坐稳，自动出发</p>${buttons.slice(0, 4).join('')}
        <p>雪山滑雪 · 自由转向，穿旗或飞跃跳台</p>${buttons.slice(4, 7).join('')}
        <p>冰槽爬犁 · 单人直接出发，双人由前座驾驶</p>${buttons[7]}
        <button id="snow-front"><kbd>9</kbd>双人 · 坐前座</button>
        <div id="snow-seats"></div>
        ${back}
      </section>
    </dialog>
    <div id="snow-ui" hidden>
      <div id="snow-entry">
        <button id="snow-go" hidden>❄ <kbd>K</kbd> 直达冰雪大世界</button>
        <button id="snow-open">❄ 冰雪大世界　<kbd>J</kbd> 选项目</button>
        <button id="snow-board" hidden></button>
        ${back}
      </div>
      <div id="snow-meter">
        <div><span id="snow-route"></span><b><span id="snow-speed"></span> <small>km/h</small></b><small id="snow-time"></small></div>
        <i><em id="snow-distance"></em></i>
      </div>
      <div id="snow-flash"></div><div id="snow-hint"></div>
      <button id="snow-leave"><kbd>E</kbd> 退出</button>
      <button id="snow-boost" hidden><kbd>空格</kbd> 助推</button>
      <div id="snow-finish">
        <strong id="snow-result"></strong>
        <div id="snow-record" role="status"></div>
        <div id="snow-vote" hidden></div>
        <button id="snow-retry" hidden><kbd>T</kbd> 重试保存</button>
        <button id="snow-swap" hidden><kbd>F</kbd> 换座再来</button>
        <button id="snow-again"><kbd>R</kbd> 再来一次</button>
        <button id="snow-cancel" hidden><kbd>C</kbd> 取消选择</button>
        <button id="snow-switch"><kbd>J</kbd> 换项目</button>
        <button id="snow-walk"><kbd>E</kbd> 下车</button>
        ${back}
      </div>
    </div>`);
}

export class SnowPark {
  constructor(scene, player, touch, mp) {
    this.scene = scene;
    this.player = player;
    this.touch = touch;
    this.jumpLabel = touch.btnJump.innerHTML;
    this.fx = new SnowFX(scene, touch.enabled, player.world);
    this.gear = {};
    this.camera = player.thirdPersonCamera;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    mountUI();
    this.menu = byId('menu');
    this.ui = byId('ui');
    this.records = new RecordsView(this,mp);
    this.shared = mp.sharedSled = new SharedSled(this, mp);
    this.returnButton = byId('entry').querySelector('.snow-return');
    this.portalReadyAt = 0;
    for (const element of [this.menu, this.ui]) {
      for (const type of ['mousedown', 'touchstart']) element.addEventListener(type, e => e.stopPropagation());
      for (const button of element.querySelectorAll('.snow-return')) button.onclick = () => this.travel(SPAWN_EXIT);
    }
    byId('go').onclick = () => this.travel(PARK_EXIT);
    byId('board').onclick = () => this.start(this.nearest);
    byId('open').onclick = byId('switch').onclick = () => this.open();
    byId('leave').onclick = byId('walk').onclick = () => this.exit();
    byId('again').onclick = () => this.again();
    byId('close').onclick = () => this.close();
    this.menu.oncancel = e => { e.preventDefault(); this.close(); };
    this.menu.querySelectorAll('[data-ride]').forEach(button => {
      button.onclick = () => this.start(button.dataset.ride);
    });
    window.addEventListener('keydown', e => this.key(e), true);
  }

  get inside() {
    const { x, z } = this.player.position;
    return inPark(x, z);
  }

  get nearest() {
    const { x, y, z } = this.player.position;
    return keys.find(key => {
      const point = rideOrigin(key);
      return Math.hypot(x - PARK.x - point.x, z - PARK.z - point.z, y - this.player.height - point.y) < 3;
    });
  }

  get compass() {
    return this.inside ? { id: 'home', x: 32, z: 32, label: '出生点 ', kind: 'snow' }
      : { id: 'snow', x: PARK.x, z: PARK.z + 70, label: '❄雪场 ', kind: 'snow' };
  }

  get atSpawnGate() {
    // A build can displace the decorative arch. Keep the spawn usable too.
    return nearSnowGate(this.player, SPAWN_EXIT, 2.5) || nearSnowGate(this.player, this.fx.spawnGate.spot);
  }

  get destination() {
    const p = this.player;
    if (!p.isActive || p.bedRest || (p.interactionModalOpen && !this.menu.open) ||
        (this.ride && !this.ride.finished)) return null;
    if (this.inside) return SPAWN_EXIT;
    return this.atSpawnGate ? PARK_EXIT : null;
  }

  travel(destination) {
    if (!destination || destination !== this.destination || performance.now() < this.portalReadyAt) return;
    const p = this.player;
    const homeward = destination === SPAWN_EXIT;
    const spot = findSnowLanding(p.world, destination);
    this.close();
    if (!spot) {
      const warning = '目的地附近没有安全落点，暂时无法传送';
      if (this.ride) byId('result').textContent = warning;
      else p.hud?.showToast(warning, 2400);
      return;
    }
    this.exit();
    this.touch.cancelInput();
    p.clearHeldInputs();
    p.velocity.set(0, 0, 0);
    p.knockbackVelocity.set(0, 0, 0);
    p.onLadder = false;
    p.onGround = true;
    p.position.set(spot.x, spot.y + p.height, spot.z);
    const target = homeward ? SPAWN_GATE : PARK;
    p.lookAtPosition(target.x, p.position.y, target.z);
    p.world.update(p);
    // Both arrivals lie on chunk boundaries. The frame budget may have
    // loaded the equally close neighbouring chunk first.
    const { chunk } = p.world.worldToChunkCoords(spot.x, spot.y, spot.z);
    const ground = p.world.getChunk(chunk.x, chunk.z);
    if (!ground.loaded) ground.generate();
    this.portalReadyAt = performance.now() + 850;
    p.sound.playUiClick();
    p.hud?.showToast(homeward ? '已返回出生点' : '已到达冰雪大世界', 1600);
  }

  key(e) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
    if (e.code === 'KeyK' && this.destination) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) this.travel(this.destination);
      return;
    }
    if (this.menu.open) {
      if (e.code === 'Digit9' || e.code === 'Digit0') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) (e.code === 'Digit9' ? byId('front') : byId('seats').querySelector('button'))?.click();
        return;
      }
      const id = keys[Number(e.key) - 1];
      if (id || e.code === 'KeyJ') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) id ? this.start(id) : this.close();
      }
      return;
    }
    const player = this.player;
    if (!player.isActive || player.interactionModalOpen || player.bedRest || !this.inside) return;
    if (e.code === 'KeyJ' && (!this.ride || this.ride.finished)) {
      if (!e.repeat) this.open();
    } else if (!this.ride && e.code === 'KeyE' && this.nearest) {
      if (!e.repeat) this.start(this.nearest);
    } else if (this.ride) {
      if (e.code==='Space' && this.ride.seat==='rear') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.shared.boost();
        return;
      }
      if (this.ride.finished && !e.repeat) {
        if (e.code==='KeyF') this.shared.replay('swap');
        if (e.code==='KeyC') this.shared.replay('cancel');
        if (e.code==='KeyT' && !byId('retry').hidden) this.records.save(this.ride);
      }
      if (['KeyW','KeyA','KeyS','KeyD','Space','Escape','KeyM'].includes(e.code)) return;
      if (!e.repeat && e.code === 'KeyE') this.exit();
      if (!e.repeat && e.code === 'KeyR' && this.ride?.finished) this.again();
    } else return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }

  open() {
    const p = this.player;
    if (!this.inside || p.bedRest || p.interactionModalOpen || !p.isActive) return;
    this.touch.cancelInput();
    p.setInteractionModalOpen(true);
    this.shared.refresh();
    this.records.menu();
    this.menu.showModal();
  }

  close() {
    if (!this.menu.open) return;
    this.menu.close();
    this.player.setInteractionModalOpen(false);
    if (!this.player.isDead) this.player.startPlaying(!this.touch.enabled);
  }

  again() {
    if (!this.ride?.finished) return;
    if (this.shared.frame) this.shared.replay();
    else this.start(this.ride.id);
  }

  start(id, seat = null) {
    const p = this.player;
    if (!this.inside || !p.isActive || p.bedRest || !Object.hasOwn(RIDES, id)) return;
    this.close();
    if (this.ride) this.exit();
    this.touch.cancelInput();
    this.ride = startRide(id);
    const r = this.ride;
    r.seat = seat;
    r.gear = seat ? 'tandem' : r.mode;
    p.snowRide = r.mode;
    p.snowJumpPressed = false;
    p.velocity.set(0, 0, 0);
    p.knockbackVelocity.set(0, 0, 0);
    p.onGround = p.onLadder = false;
    p.tool.container.visible = false;
    this.ready = 0.95;
    this.viewYaw = 0;
    this.lastFlash = 0;
    if (!this.gear[r.gear]) {
      this.gear[r.gear] = makeGear(r.gear);
      this.scene.add(this.gear[r.gear]);
    }
    this.gear[r.gear].visible = true;
    byId('again').innerHTML = '<kbd>R</kbd> 再来一次';
    document.body.classList.add('snow-riding');
    document.body.classList.toggle('snow-coasting', r.mode === 'slide');
    this.touch.btnJump.textContent = r.mode === 'sled' ? '漂移' : '跳跃';
    byId('meter').style.setProperty('--course', RIDES[id].color);
    byId('route').textContent = r.mode === 'sled' ? RIDES[id].name : modes[r.mode] + ' · ' + RIDES[id].name;
    byId('hint').textContent = this.touch.enabled ? instructions[r.mode] : r.mode === 'slide'
      ? '自动滑行' : 'A / D 转向　W 加速　S 刹车　空格 ' + (r.mode === 'ski' ? '跳跃' : '按住漂移');
    this.place();
    this.records.start(r);
  }

  place() {
    const p = this.player, r = this.ride;
    const point = r.seat ? sledSeat(r, r.seat) : r;
    p.position.set(PARK.x + point.x, point.y + p.height, PARK.z + point.z);
    p.camera.rotation.set(-r.pitch, r.yaw + Math.PI, 0, 'YXZ');
  }

  exit() {
    const p = this.player, r = this.ride;
    if (!r) return;
    if (r.seat) this.shared.leave();
    this.ride = null;
    p.snowRide = null;
    this.touch.cancelInput();
    this.gear[r.gear].visible = false;
    resetPose(p.avatarGroup, p.avatarJoints);
    p.avatarGroup.visible = p.viewMode === 'third_person_back';
    p.tool.container.visible = !p.avatarGroup.visible && p.tool.container.children.length > 0;
    p.velocity.set(0, 0, 0);
    p.knockbackVelocity.set(0, 0, 0);
    this.camera.fov = 70;
    this.camera.updateProjectionMatrix();
    this.touch.btnJump.innerHTML = this.jumpLabel;
    document.body.classList.remove('snow-riding', 'snow-coasting');
    byId('leave').innerHTML = '<kbd>E</kbd> 退出';
  }

  step(dt) {
    const r = this.ride, p = this.player;
    if (!r) return;
    // A load, respawn or external teleport wins over a pending run.
    const point = r.seat ? sledSeat(r, r.seat) : r;
    if (p.isDead || p.bedRest || Math.hypot(p.position.x - PARK.x - point.x,
      p.position.z - PARK.z - point.z, p.position.y - point.y - p.height) > 0.5) {
      this.exit();
      return;
    }
    if (p.interactionModalOpen && !r.seat) return;
    const wasFinished = r.finished;
    if (r.seat && this.shared.frame) {
      this.shared.step(r, dt);
    } else if (this.ready > 0) {
      // The local ski lift may cross several streamed chunks.
      if (p.world.getBlock(Math.round(p.position.x), 0, Math.round(p.position.z))) this.ready -= dt;
    } else if (!r.finished) {
      advanceRide(r, {
        turn: p.input.x / p.maxSpeed,
        push: p.input.z / p.maxSpeed,
        jump: p.holdingJump || p.snowJumpPressed
      }, dt);
      p.snowJumpPressed = false;
      if (r.progress===1 && !r.recorded) {
        this.place();
        this.records.cross(r);
      }
    }
    if (!wasFinished) {
      if (r.flash > this.lastFlash) {
        if (r.event === '落地' || r.event === '撞树减速') p.sound.playLand();
        else if (r.event === '穿旗  +1' || r.event === '加速！') p.sound.playUiClick();
      }
      this.lastFlash = r.flash;
      if (r.finished) {
        p.sound.playLand();
        document.body.classList.add('snow-coasting');
        const score = r.mode==='sled'?' · 加速带 '+r.count:r.mode==='ski'?' · 穿旗 '+r.gates+' · 飞跃 '+r.jumps:'';
        byId('result').textContent = '到达终点 · '+(Math.round(r.time*100)/100).toFixed(2)+' 秒 · 最高 '+kmh(r.bestSpeed)+' km/h'+score;
      }
    }
    this.place();
    this.follow(dt);
  }

  follow(dt) {
    const r = this.ride, p = this.player;
    const camera = this.camera;
    const body = p.avatarGroup;
    const gear = this.gear[r.gear];
    gear.position.set(PARK.x + r.x, r.y, PARK.z + r.z);
    gear.rotation.set(r.pitch, r.yaw, r.lean * 0.09, 'YXZ');
    body.visible = true;
    body.position.set(p.position.x, p.position.y - p.height, p.position.z);
    body.position.y += ridingPose(p.avatarJoints, r.mode, r.lean);
    body.rotation.set(r.pitch + (r.mode === 'ski' ? 0.16 : -0.1), r.yaw, r.lean * 0.23, 'YXZ');

    const route = RIDES[r.id];
    const reduced = this.reduceMotion.matches;
    let yaw = 0;
    if (route.path) {
      const ahead = route.path.getTangentAt(Math.min(1, r.progress + 1.5 / route.length));
      yaw = Math.atan2(ahead.x, ahead.z);
    } else if (r.mode === 'sled') {
      yaw = Math.atan2(sledCenter(r.z + 7) - sledCenter(r.z), 7) * 0.7;
    } else yaw = r.yaw * 0.38;
    const diff = yaw - this.viewYaw;
    this.viewYaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * (this.ready > 0 ? 1 : 1 - Math.exp(-12 * dt));
    const dx = Math.sin(this.viewYaw), dz = Math.cos(this.viewYaw);
    const dist = r.seat ? 5.2 : r.mode === 'slide' ? 3.45 : 4.3;
    // Follow the actual curve behind the rider so the camera stays inside
    // the tunnel and doesn't cross the walls on banked bends.
    const trailing = route.path?.getPointAt(Math.max(0, r.progress - dist / route.length));
    const rideHeight = trailing ? Math.max(r.y, trailing.y) + 2.22 : r.y + 3.35;
    const follow = trailing && r.distance >= dist && r.progress < 1;
    const side = r.seat ? (r.seat === 'front' ? 1.25 : 2.25) : 0;
    camera.position.set(follow ? PARK.x + trailing.x : gear.position.x - dx * dist + dz * side,
      rideHeight + (r.seat ? 0.55 : 0),
      follow ? PARK.z + trailing.z : gear.position.z - dz * dist - dx * side);
    camera.lookAt(gear.position.x + dx * 3.2, r.y + 0.48 - r.pitch * 1.75, gear.position.z + dz * 3.2);
    if (!reduced) camera.rotateZ(-r.lean * 0.045);
    const fov = 68 + (reduced ? 0 : clamp(r.speed * 0.67, 0, 14));
    if (Math.abs(fov - camera.fov) > 0.1) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  render(dt, camera) {
    const p = this.player, r = this.ride;
    if (this.menu.open) { this.shared.refresh(); this.records.menu(); }
    this.fx.update(dt, camera.position, inPark(p.position.x, p.position.z, 88),
      inPark(p.position.x, p.position.z, 13), p.isActive ? r : null);
    const inside = this.inside;
    this.ui.hidden = !p.isActive || p.interactionModalOpen || !!p.bedRest || (!inside && !this.atSpawnGate);
    if (this.ui.hidden) return;
    byId('entry').hidden = !!r;
    this.shared.renderBoost(r);
    if (!r) {
      const ready = performance.now() >= this.portalReadyAt;
      byId('go').hidden = inside || !ready;
      byId('open').hidden = !inside;
      this.returnButton.hidden = !inside || !ready || !nearSnowGate(p, this.fx.parkGate.spot);
      const id = inside && this.nearest;
      byId('board').hidden = !id;
      if (id) byId('board').textContent = (this.touch.enabled ? '' : 'E ') + '出发 · ' + RIDES[id].name;
    }
    byId('finish').hidden = !r?.finished;
    for (const id of ['meter', 'hint', 'leave']) byId(id).hidden = !r || r.finished;
    byId('flash').hidden = !r || r.finished || (this.ready <= 0 && !r.flash && !r.drift);
    if (!r || r.finished) return;
    byId('speed').textContent = kmh(r.speed);
    byId('time').textContent = r.time.toFixed(1) + ' 秒';
    byId('distance').style.transform = `scaleX(${r.progress})`;
    byId('flash').textContent = this.ready > 0 ? (r.seat ? this.shared.countdown : '准备出发') : r.flash ? r.event : '漂移';
  }
}
