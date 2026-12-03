import * as THREE from 'three';
import { LIGHTNING_RADIUS } from './weatherSchedule.js';
import { getWeatherSurfaceY } from './weatherTerrain.js';

const RAIN_RADIUS = 12;
const RAIN_TOP = 11;
const RAIN_BOTTOM = 6;
const SURFACE_REFRESH = 0.2;
const WARNING_DRAW_RADIUS = 48;
const FLASH_DURATION = 0.17;
const BOLT_POINTS = 11;

function positions(size) {
  return new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage);
}

function createWarningTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot((x + 0.5) / size - 0.5, (y + 0.5) / size - 0.5);
      const index = 4 * (x + size * y);
      data.fill(255, index, index + 3);
      data[index + 3] = distance > 0.5 ? 0 : distance > 0.465 ? 240 : 86;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export class WeatherVisuals {
  #drops = [];
  #surfaces = new Map();
  #surfaceRefreshIn = 0;
  #warningId = null;
  #flashRemaining = 0;
  #reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(scene, world, { isTouch } = {}) {
    this.world = world;
    const rainCount = isTouch ? 96 : 256;
    const rainGeometry = new THREE.BufferGeometry();
    rainGeometry.setAttribute('position', positions(rainCount * 2));
    this.rain = new THREE.LineSegments(rainGeometry, new THREE.LineBasicMaterial({
      color: 0xa8caff, transparent: true, opacity: 0.45, depthWrite: false
    }));

    const tileWidth = LIGHTNING_RADIUS * 2 + 1;
    const warningGeometry = new THREE.BufferGeometry();
    warningGeometry.setAttribute('position', positions(tileWidth ** 2 * 6));
    warningGeometry.setAttribute('uv', new THREE.BufferAttribute(
      new Float32Array(tileWidth ** 2 * 12), 2
    ).setUsage(THREE.DynamicDrawUsage));
    this.warning = new THREE.Mesh(warningGeometry, new THREE.MeshBasicMaterial({
      color: 0xffbf49, map: createWarningTexture(), transparent: true,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, toneMapped: false
    }));

    const boltGeometry = new THREE.BufferGeometry();
    boltGeometry.setAttribute('position', positions(BOLT_POINTS));
    this.bolt = new THREE.Line(boltGeometry, new THREE.LineBasicMaterial({
      color: 0xcae1ff, transparent: true, depthWrite: false, fog: false, toneMapped: false
    }));

    for (const mesh of [this.rain, this.warning, this.bolt]) {
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
    }
    this.warning.renderOrder = 1;

    for (let i = 0; i < rainCount; i++) {
      this.#drops.push({ x: 0, y: 0, z: 0, speed: 16 + Math.random() * 6 });
    }
    world.addBlockChangeListener((x, _y, z) => {
      this.#surfaces.delete(`${x},${z}`);
      this.#warningId = null;
    });
  }

  #surfaceY(x, z) {
    const key = `${x},${z}`;
    if (!this.#surfaces.has(key)) this.#surfaces.set(key, getWeatherSurfaceY(this.world, x, z));
    return this.#surfaces.get(key);
  }

  #updateRain(dt, cameraPosition, phase) {
    const storm = phase === 'storm';
    const initialize = !this.rain.visible;
    const attribute = this.rain.geometry.attributes.position;
    const { x, y, z } = cameraPosition;
    let index = 0;
    this.rain.visible = true;
    this.rain.material.opacity = storm ? 0.63 : 0.45;

    for (const drop of this.#drops) {
      drop.y -= dt * drop.speed * (storm ? 1.25 : 1);
      if (initialize || drop.y < y - RAIN_BOTTOM || drop.y > y + RAIN_TOP + 1 ||
          Math.abs(drop.x - x) > RAIN_RADIUS || Math.abs(drop.z - z) > RAIN_RADIUS) {
        drop.x = x + (Math.random() * 2 - 1) * RAIN_RADIUS;
        drop.z = z + (Math.random() * 2 - 1) * RAIN_RADIUS;
        drop.y = initialize
          ? y - RAIN_BOTTOM + Math.random() * (RAIN_TOP + RAIN_BOTTOM)
          : y + RAIN_TOP;
      }

      const surface = this.#surfaceY(Math.round(drop.x), Math.round(drop.z));
      const length = storm ? 0.87 : 0.58;
      if (surface === undefined || (surface !== null && drop.y + length <= surface)) continue;
      attribute.setXYZ(index++, drop.x, Math.max(drop.y, surface ?? -Infinity), drop.z);
      attribute.setXYZ(index++, drop.x - (storm ? 0.2 : 0.09), drop.y + length, drop.z + 0.04);
    }

    this.rain.geometry.setDrawRange(0, index);
    attribute.needsUpdate = true;
  }

  #drawWarning(warning) {
    const geometry = this.warning.geometry;
    const { position, uv } = geometry.attributes;
    const corners = [[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [-0.5, -0.5], [0.5, 0.5], [0.5, -0.5]];
    let count = 0;
    for (let x = -LIGHTNING_RADIUS; x <= LIGHTNING_RADIUS; x++) {
      for (let z = -LIGHTNING_RADIUS; z <= LIGHTNING_RADIUS; z++) {
        const surface = this.#surfaceY(warning.x + x, warning.z + z);
        if (surface == null) continue;
        for (const [offsetX, offsetZ] of corners) {
          const localX = THREE.MathUtils.clamp(x + offsetX, -LIGHTNING_RADIUS, LIGHTNING_RADIUS);
          const localZ = THREE.MathUtils.clamp(z + offsetZ, -LIGHTNING_RADIUS, LIGHTNING_RADIUS);
          position.setXYZ(count, localX, surface + 0.025, localZ);
          uv.setXY(count, 0.5 + localX / (2 * LIGHTNING_RADIUS), 0.5 + localZ / (2 * LIGHTNING_RADIUS));
          count++;
        }
      }
    }
    geometry.setDrawRange(0, count);
    position.needsUpdate = true;
    uv.needsUpdate = true;
    this.warning.position.set(warning.x, 0, warning.z);
  }

  #showBolt(strike, cameraPosition) {
    const distance = Math.hypot(strike.x - cameraPosition.x, strike.z - cameraPosition.z);
    if (distance > WARNING_DRAW_RADIUS) return;
    const surface = getWeatherSurfaceY(this.world, strike.x, strike.z);
    if (surface == null) return;

    const attribute = this.bolt.geometry.attributes.position;
    attribute.setXYZ(0, strike.x, surface, strike.z);
    for (let i = 1; i < BOLT_POINTS; i++) {
      attribute.setXYZ(i, strike.x + (Math.random() - 0.5) * 4, surface + i * 3.4,
        strike.z + (Math.random() - 0.5) * 4);
    }
    attribute.needsUpdate = true;
    this.#flashRemaining = FLASH_DURATION;
  }

  update(dt, cameraPosition, { phase, warning, impact }) {
    this.#surfaceRefreshIn -= dt;
    const refreshSurfaces = this.#surfaceRefreshIn <= 0;
    if (refreshSurfaces) {
      this.#surfaces.clear();
      this.#surfaceRefreshIn = SURFACE_REFRESH;
    }

    if (phase === 'rain' || phase === 'storm') this.#updateRain(dt, cameraPosition, phase);
    else this.rain.visible = false;

    this.warning.visible = Boolean(warning &&
      Math.hypot(warning.x - cameraPosition.x, warning.z - cameraPosition.z) <= WARNING_DRAW_RADIUS);
    if (this.warning.visible && (warning.id !== this.#warningId || refreshSurfaces ||
        this.warning.position.x !== warning.x || this.warning.position.z !== warning.z)) {
      this.#drawWarning(warning);
      this.#warningId = warning.id;
    }
    if (!this.warning.visible) this.#warningId = null;

    const reduceMotion = this.#reduceMotion.matches;
    this.#flashRemaining = reduceMotion ? 0 : Math.max(0, this.#flashRemaining - dt);
    if (impact && !reduceMotion) this.#showBolt(impact, cameraPosition);

    const flash = this.#flashRemaining / FLASH_DURATION;
    this.bolt.visible = flash > 0;
    this.bolt.material.opacity = flash * 0.85;
    return flash;
  }
}
