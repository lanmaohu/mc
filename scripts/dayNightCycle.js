import * as THREE from 'three';
import { blocks } from './blocks';

const DAY_SKY = new THREE.Color(0x80a0e0);
const DAY_ZENITH = new THREE.Color(0x4b7bd6);
const DUSK_SKY = new THREE.Color(0xd97d4f);
const DUSK_ZENITH = new THREE.Color(0x4c4076);
const NIGHT_SKY = new THREE.Color(0x0b1326);
const NIGHT_ZENITH = new THREE.Color(0x050814);

const SUN_COLOR = new THREE.Color(0xfff6e0);
const DUSK_LIGHT = new THREE.Color(0xff9f68);
const MOON_LIGHT = new THREE.Color(0x7496ff);
const OVERCAST_DAY = new THREE.Color(0x7d8b9a);
const OVERCAST_NIGHT = new THREE.Color(0x162134);
const OVERCAST_LIGHT = new THREE.Color(0xb7c9de);
const DAY_GROUND_BOUNCE = new THREE.Color(0x6e6248);
const DUSK_GROUND_BOUNCE = new THREE.Color(0x5c3e32);
const NIGHT_GROUND_BOUNCE = new THREE.Color(0x161d2e);
const DAY_CLOUD = new THREE.Color(0xf4f6fb);
const DUSK_CLOUD = new THREE.Color(0xf2b18d);
const NIGHT_CLOUD = new THREE.Color(0x26344d);

const WEATHER_LIGHT = {
  clear: { tint: 0, fog: 1, sun: 1, ambient: 1 },
  rain: { tint: 0.55, fog: 0.8, sun: 0.76, ambient: 0.92 },
  storm: { tint: 0.82, fog: 0.65, sun: 0.52, ambient: 0.83 }
};

/**
 * 昼夜循环与天空视觉系统
 * - 控制太阳、月亮、星空、天空背景色、雾效和主平行光变化
 * - 当进入夜晚或黎明时触发回调，驱动怪物刷怪和守夜提示
 */
export class DayNightCycle {
  // 白天与黑夜的真实时长（单位：秒），默认白天 2 分钟 (120 秒)、夜晚 30 秒
  dayDuration = 120;
  nightDuration = 30;

  // 当前处于第几天
  dayCount = 1;

  // 是否暂停时间流逝
  paused = false;

  // 归一化时间 [0, 1)：0.00 日出开始(满2:00)，0.52 黄昏预警，0.60 入夜(满0:30)
  timeOfDay = 0.0;

  isNight = false;
  isDuskWarning = false;

  // 外部事件回调
  onDuskStart = null;
  onNightStart = null;
  onDawnStart = null;

  #skyColor = new THREE.Color().copy(DAY_SKY);
  #zenithColor = new THREE.Color().copy(DAY_ZENITH);
  #lightColor = new THREE.Color().copy(SUN_COLOR);
  #groundBounce = new THREE.Color().copy(DAY_GROUND_BOUNCE);
  #cloudColor = new THREE.Color().copy(DAY_CLOUD);
  #overcastColor = new THREE.Color();
  #weather = WEATHER_LIGHT.clear;
  #weatherFlash = 0;
  #orbitRadius = 82;

  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.DirectionalLight} sun
   * @param {THREE.AmbientLight} ambient
   * @param {THREE.HemisphereLight | null} hemiLight
   */
  constructor(scene, renderer, sun, ambient, hemiLight = null) {
    this.scene = scene;
    this.renderer = renderer;
    this.sun = sun;
    this.ambient = ambient;
    this.hemiLight = hemiLight;
    this.baseFog = scene.fog ? { near: scene.fog.near, far: scene.fog.far } : null;

    this.#createSkyObjects();
    this.#syncPhaseFlags();
  }

  #createSkyObjects() {
    this.skyGroup = new THREE.Group();

    // 平滑地平线渐变天空球
    this.skyDomeUniforms = {
      uHorizonColor: { value: new THREE.Color().copy(DAY_SKY) },
      uZenithColor: { value: new THREE.Color().copy(DAY_ZENITH) }
    };
    const skyDomeMat = new THREE.ShaderMaterial({
      uniforms: this.skyDomeUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vWorldPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uHorizonColor;
        uniform vec3 uZenithColor;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
          float factor = pow(h, 0.6);
          gl_FragColor = vec4(mix(uHorizonColor, uZenithColor, factor), 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(140, 24, 16), skyDomeMat);
    this.skyDome.renderOrder = -10;
    this.skyGroup.add(this.skyDome);

    // 太阳方块（关闭 fog，确保在远空依然清晰可见）
    this.sunMesh = new THREE.Mesh(
      new THREE.BoxGeometry(7, 7, 7),
      new THREE.MeshBasicMaterial({ color: 0xfff3a0, fog: false })
    );
    this.skyGroup.add(this.sunMesh);

    // 月亮方块
    this.moonMesh = new THREE.Mesh(
      new THREE.BoxGeometry(5.5, 5.5, 5.5),
      new THREE.MeshBasicMaterial({ color: 0xdbe8ff, fog: false })
    );
    this.skyGroup.add(this.moonMesh);

    // 夜晚星空（上半球随机分布约 350 颗星星）
    const starCount = 350;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.15 + Math.random() * 0.85);
      const r = 95;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 1.4,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false
    });
    this.stars = new THREE.Points(starGeo, this.starMaterial);
    this.skyGroup.add(this.stars);

    this.scene.add(this.skyGroup);
  }

  #syncPhaseFlags() {
    this.isNight = this.timeOfDay >= 0.60;
    this.isDuskWarning = this.timeOfDay >= 0.52 && this.timeOfDay < 0.60;
  }

  setWeather(phase, flash = 0) {
    this.#weather = Object.hasOwn(WEATHER_LIGHT, phase) ? WEATHER_LIGHT[phase] : WEATHER_LIGHT.clear;
    this.#weatherFlash = flash;
  }

  /**
   * 每帧更新昼夜进度与光照
   * @param {number} dt
   * @param {THREE.Vector3} playerPosition
   * @param {boolean} advanceTime
   */
  update(dt, playerPosition, advanceTime = true) {
    const prevNight = this.isNight;
    const prevDusk = this.isDuskWarning;

    if (advanceTime && !this.paused && dt > 0) {
      // 白天区间占 0.60（0.00..0.60），黑夜区间占 0.40（0.60..1.00）
      const rate = this.isNight
        ? 0.40 / Math.max(10, this.nightDuration)
        : 0.60 / Math.max(10, this.dayDuration);

      this.timeOfDay += dt * rate;
      if (this.timeOfDay >= 1) {
        this.timeOfDay -= 1;
      }
    }

    this.#syncPhaseFlags();

    if (!prevDusk && this.isDuskWarning && !this.isNight) {
      this.onDuskStart?.(this.dayCount);
    }
    if (!prevNight && this.isNight) {
      this.onNightStart?.(this.dayCount);
    }
    if (prevNight && !this.isNight) {
      this.dayCount += 1;
      this.onDawnStart?.(this.dayCount);
    }

    this.#applyVisuals(playerPosition);
  }

  #applyVisuals(playerPosition) {
    const t = this.timeOfDay;
    let sunAngle;
    if (t < 0.60) {
      sunAngle = (0.12 + (t / 0.60) * 0.88) * Math.PI;
    } else {
      sunAngle = Math.PI + ((t - 0.60) / 0.40) * Math.PI;
    }

    const sx = Math.cos(sunAngle) * this.#orbitRadius;
    const sy = Math.sin(sunAngle) * this.#orbitRadius;
    const sz = -24;

    this.skyGroup.position.copy(playerPosition);
    this.sunMesh.position.set(sx, sy, sz);
    this.sunMesh.visible = sy > -12;

    this.moonMesh.position.set(-sx, -sy, 24);
    this.moonMesh.visible = -sy > -12;

    this.stars.rotation.y = t * Math.PI * 0.5;

    // 依据太阳高度平滑插值天空颜色、天顶色、反光与云色
    let hemiIntensity = 0.52;
    if (t < 0.05) {
      // 黎明恢复
      const k = t / 0.05;
      this.#skyColor.copy(DUSK_SKY).lerp(DAY_SKY, k);
      this.#zenithColor.copy(DUSK_ZENITH).lerp(DAY_ZENITH, k);
      this.#lightColor.copy(DUSK_LIGHT).lerp(SUN_COLOR, k);
      this.#groundBounce.copy(DUSK_GROUND_BOUNCE).lerp(DAY_GROUND_BOUNCE, k);
      this.#cloudColor.copy(DUSK_CLOUD).lerp(DAY_CLOUD, k);
      this.sun.intensity = 0.8 + 0.7 * k;
      this.ambient.intensity = 0.28 + 0.08 * k;
      hemiIntensity = 0.36 + 0.16 * k;
      this.starMaterial.opacity = 0;
    } else if (t < 0.52) {
      // 明亮白天
      this.#skyColor.copy(DAY_SKY);
      this.#zenithColor.copy(DAY_ZENITH);
      this.#lightColor.copy(SUN_COLOR);
      this.#groundBounce.copy(DAY_GROUND_BOUNCE);
      this.#cloudColor.copy(DAY_CLOUD);
      this.sun.intensity = 1.5;
      this.ambient.intensity = 0.36;
      hemiIntensity = 0.52;
      this.starMaterial.opacity = 0;
    } else if (t < 0.60) {
      // 黄昏日落
      const k = (t - 0.52) / 0.08;
      this.#skyColor.copy(DAY_SKY).lerp(DUSK_SKY, k);
      this.#zenithColor.copy(DAY_ZENITH).lerp(DUSK_ZENITH, k);
      this.#lightColor.copy(SUN_COLOR).lerp(DUSK_LIGHT, k);
      this.#groundBounce.copy(DAY_GROUND_BOUNCE).lerp(DUSK_GROUND_BOUNCE, k);
      this.#cloudColor.copy(DAY_CLOUD).lerp(DUSK_CLOUD, k);
      this.sun.intensity = 1.5 - 0.85 * k;
      this.ambient.intensity = 0.36 - 0.1 * k;
      hemiIntensity = 0.52 - 0.18 * k;
      this.starMaterial.opacity = k * 0.35;
    } else if (t < 0.66) {
      // 入夜过渡
      const k = (t - 0.60) / 0.06;
      this.#skyColor.copy(DUSK_SKY).lerp(NIGHT_SKY, k);
      this.#zenithColor.copy(DUSK_ZENITH).lerp(NIGHT_ZENITH, k);
      this.#lightColor.copy(DUSK_LIGHT).lerp(MOON_LIGHT, k);
      this.#groundBounce.copy(DUSK_GROUND_BOUNCE).lerp(NIGHT_GROUND_BOUNCE, k);
      this.#cloudColor.copy(DUSK_CLOUD).lerp(NIGHT_CLOUD, k);
      this.sun.intensity = 0.65 - 0.15 * k;
      this.ambient.intensity = 0.26 - 0.02 * k;
      hemiIntensity = 0.34 - 0.14 * k;
      this.starMaterial.opacity = 0.35 + 0.55 * k;
    } else if (t < 0.93) {
      // 深夜月光（保持可见度以便建筑和战斗）
      this.#skyColor.copy(NIGHT_SKY);
      this.#zenithColor.copy(NIGHT_ZENITH);
      this.#lightColor.copy(MOON_LIGHT);
      this.#groundBounce.copy(NIGHT_GROUND_BOUNCE);
      this.#cloudColor.copy(NIGHT_CLOUD);
      this.sun.intensity = 0.5;
      this.ambient.intensity = 0.24;
      hemiIntensity = 0.2;
      this.starMaterial.opacity = 0.9;
    } else {
      // 破晓前微光
      const k = (t - 0.93) / 0.07;
      this.#skyColor.copy(NIGHT_SKY).lerp(DUSK_SKY, k * 0.6);
      this.#zenithColor.copy(NIGHT_ZENITH).lerp(DUSK_ZENITH, k * 0.6);
      this.#lightColor.copy(MOON_LIGHT).lerp(DUSK_LIGHT, k * 0.6);
      this.#groundBounce.copy(NIGHT_GROUND_BOUNCE).lerp(DUSK_GROUND_BOUNCE, k * 0.6);
      this.#cloudColor.copy(NIGHT_CLOUD).lerp(DUSK_CLOUD, k * 0.6);
      this.sun.intensity = 0.5 + 0.3 * k;
      this.ambient.intensity = 0.24 + 0.04 * k;
      hemiIntensity = 0.2 + 0.16 * k;
      this.starMaterial.opacity = 0.9 * (1 - k);
    }

    const weather = this.#weather;
    if (weather.tint > 0) {
      this.#overcastColor.copy(OVERCAST_NIGHT).lerp(OVERCAST_DAY, Math.max(0, (this.sun.intensity - 0.5) / 1.0));
      this.#skyColor.lerp(this.#overcastColor, weather.tint);
      this.#zenithColor.lerp(this.#overcastColor, weather.tint * 0.85);
      this.#lightColor.lerp(OVERCAST_LIGHT, weather.tint * 0.55);
      this.#cloudColor.lerp(this.#overcastColor, weather.tint * 0.7);
      this.sun.intensity *= weather.sun;
      this.ambient.intensity *= weather.ambient;
      hemiIntensity *= weather.ambient;
      this.sunMesh.visible = false;
      this.moonMesh.visible = false;
      this.starMaterial.opacity *= 1 - weather.tint;
    }
    this.#skyColor.lerp(OVERCAST_LIGHT, this.#weatherFlash * 0.1);
    this.#zenithColor.lerp(OVERCAST_LIGHT, this.#weatherFlash * 0.12);
    this.ambient.intensity += this.#weatherFlash * 0.08;

    this.skyDomeUniforms?.uHorizonColor.value.copy(this.#skyColor);
    this.skyDomeUniforms?.uZenithColor.value.copy(this.#zenithColor);
    if (this.hemiLight) {
      this.hemiLight.color.copy(this.#skyColor);
      this.hemiLight.groundColor.copy(this.#groundBounce);
      this.hemiLight.intensity = hemiIntensity + this.#weatherFlash * 0.1;
    }
    if (blocks.cloud?.material?.color) {
      blocks.cloud.material.color.copy(this.#cloudColor);
    }

    this.renderer.setClearColor(this.#skyColor);
    if (this.scene.fog && this.baseFog) {
      this.scene.fog.color.copy(this.#skyColor);
      this.scene.fog.near = this.baseFog.near * weather.fog;
      this.scene.fog.far = this.baseFog.far * weather.fog;
    }

    // 平行光随当前主导天体（太阳或月亮）移动，并对阴影纹素网格对齐防边缘抖动
    const lightDir = this.isNight
      ? new THREE.Vector3(-sx, Math.max(24, -sy), 24).normalize()
      : new THREE.Vector3(sx, Math.max(22, sy), sz).normalize();

    const mapSize = this.sun.shadow?.mapSize?.x || 2048;
    const shadowSpan = (this.sun.shadow?.camera?.right ?? 40) - (this.sun.shadow?.camera?.left ?? -40);
    const texel = shadowSpan / Math.max(1, mapSize);
    const snapX = Math.round(playerPosition.x / texel) * texel;
    const snapZ = Math.round(playerPosition.z / texel) * texel;

    this.sun.color.copy(this.#lightColor);
    this.sun.target.position.set(snapX, playerPosition.y, snapZ);
    this.sun.position.copy(this.sun.target.position).addScaledVector(lightDir, 65);
  }

  /**
   * 立即切换至夜晚（触发入夜刷怪）
   * @param {THREE.Vector3} playerPosition
   */
  skipToNight(playerPosition) {
    if (!this.isNight) {
      this.timeOfDay = 0.60;
      this.update(0, playerPosition, false);
    }
  }

  /**
   * 立即切换至白天清晨（重置为 2:00 满白天）
   * @param {THREE.Vector3} playerPosition
   */
  skipToDay(playerPosition) {
    this.timeOfDay = 0.0;
    this.#syncPhaseFlags();
    this.#applyVisuals(playerPosition);
  }

  /**
   * 返回用于界面显示的阶段信息与倒计时
   */
  getPhaseInfo() {
    const t = this.timeOfDay;
    let phaseName = '白天 · 挖矿建掩体';
    let secondsRemaining = 0;

    if (this.isNight) {
      phaseName = '黑夜 · 守夜迎战';
      secondsRemaining = ((1.0 - t) / 0.40) * this.nightDuration;
    } else {
      if (this.isDuskWarning) {
        phaseName = '黄昏 · 即将入夜';
      }
      secondsRemaining = ((0.60 - t) / 0.60) * this.dayDuration;
    }

    return {
      dayCount: this.dayCount,
      isNight: this.isNight,
      isDusk: this.isDuskWarning,
      phaseName,
      secondsRemaining: Math.max(0, Math.ceil(secondsRemaining))
    };
  }
}
