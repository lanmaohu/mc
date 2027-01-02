import { createObjectView } from './worldWorkshop/objectView.js';
import { createDropView } from './worldWorkshop/dropView.js';
import { createSoloEncounters } from './worldWorkshop/soloEncounters.js';
import { WorldWorkshop } from './worldWorkshop/controller.js';
import { createWorldPanel } from './worldWorkshop/panel.js';
import { CloudArcade } from './arcade/client.js';
import { wildlandHint } from './wildland.js';
import { struckWood } from './wonders/storm.js';
import { hasWorldEdit } from './offlineWorld.js';
import { WonderField } from './wonders/field.js';
import { NatureEffects } from './natureEffects.js';
import { CommunityView } from './communityView.js';
import { TeamView } from './teamView.js';
import { SupplyView } from './supplyView.js';
import './p4.css';
import { SnowPark } from './snow/park.js';
import { bindArenaControls } from './arenaControls.js';
import { returnToSpawn } from './spawnReturn.js';
import { ArmorController } from './armorController.js';
import { carpetHealing, isStandingOnCarpet } from './carpetRules.js';
import { SalvageController } from './salvageController.js';
import { ThrowController } from './throwController.js';
import { QuestPanel } from './questPanel.js';
import { BowCombatController } from './bowCombatController.js';
import * as THREE from 'three';
import Stats from 'three/examples/jsm/libs/stats.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { World } from './world';
import { Player } from './player';
import { Physics } from './physics';
import { setupUI } from './ui';
import { ModelLoader } from './modelLoader';
import { SoundFX } from './sound';
import { createVoxelSword } from './swordModel';
import { DayNightCycle } from './dayNightCycle';
import { MobManager } from './mobs/mobManager';
import { SurvivalHUD } from './hud';
import { initGameUiPrefs } from './gameUiPrefs.js';
import { TouchControls, isTouchDevice } from './touchControls';
import { MultiplayerClient } from './multiplayer/mpClient';
import { DropManager } from './dropManager';
import { TntController } from './tntController.js';
import { PollutionController } from './pollutionController.js';
import { BedController } from './bedController.js';
import { MonsterBlockController } from './monsterBlockController.js';
import { ToolEffectsManager } from './toolEffects';
import { ForgeUI } from './forgeUI';
import { SaveManager } from './saveManager';
import { WeatherController } from './weatherController.js';
import { WeatherVisuals } from './weatherVisuals.js';
import { FeiyuCompanions } from './feiyuNpc.js';
import { FeiyuShop } from './feiyuShop.js';
import { FeiyuAiController } from './feiyuAi/controller.js';
import { HostGatherRunner } from './feiyuAi/hostGatherRunner.js';
import { HARVEST_RESOURCE_NAMES } from './feiyuAi/harvestRules.js';
import './feiyuAi/panel.css';
import { BackpackUI } from './backpackUI.js';
import { FistBlocks } from './fistBlocks.js';
import { FirstNightGuide } from './firstNightGuide.js';
import { CastleGuidance } from './castleGuidance.js';
import { nightDuskTip } from './nightPacing.js';
import { computeCompassMarkers } from './compassMath.js';

const isTouch = isTouchDevice();
const isCompactMobile = isTouch && Math.min(window.innerWidth, window.innerHeight) <= 768;

// FPS 性能监控面板（默认隐藏，按 U 或菜单按钮开关）
const stats = new Stats();
stats.dom.style.display = 'none';
document.body.appendChild(stats.dom);

// 渲染器初始化（手机小屏进一步限制 DPR 至 1.5 以控制显存占用）
const maxDpr = isCompactMobile ? 1.5 : 2;
const renderer = new THREE.WebGLRenderer();
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x80a0e0);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

// 场景与雾效（移动端配合较近视距收缩雾距）
const scene = new THREE.Scene();
scene.fog = isTouch
  ? new THREE.Fog(0x80a0e0, 36, 62)
  : new THREE.Fog(0x80a0e0, 50, 85);

const world = new World();
if (isTouch) {
  world.drawDistance = 2;
  world.maxChunksPerFrame = 1;
}
world.generate();
scene.add(world);

const player = new Player(scene, world);
const physics = new Physics(scene);

// 调试俯瞰相机
const orbitCamera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
orbitCamera.position.set(24, 24, 24);
orbitCamera.layers.enable(1);

const controls = new OrbitControls(orbitCamera, renderer.domElement);
controls.update();

// 先初始化灯光，再创建昼夜系统
let sun;
let ambient;
function setupLights() {
  sun = new THREE.DirectionalLight();
  sun.intensity = 1.5;
  sun.position.set(50, 50, 50);
  sun.castShadow = true;

  sun.shadow.camera.left = -40;
  sun.shadow.camera.right = 40;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  sun.shadow.camera.near = 0.1;
  sun.shadow.camera.far = 200;
  sun.shadow.bias = -0.0001;
  const shadowSize = isTouch ? 1024 : 2048;
  sun.shadow.mapSize = new THREE.Vector2(shadowSize, shadowSize);
  scene.add(sun);
  scene.add(sun.target);

  ambient = new THREE.AmbientLight();
  ambient.intensity = 0.35;
  scene.add(ambient);
}

setupLights();

// 初始化音效、HUD、昼夜循环、怪物系统与触屏控制
const sound = new SoundFX();
const hud = new SurvivalHUD();
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  hud.showBanner('⚠️ 图形上下文中断', '正在尝试恢复画面，如未恢复请刷新页面', 'warn', 5000);
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  hud.showBanner('✅ 画面已恢复', '可继续游玩', 'good', 2500);
});
const dayNight = new DayNightCycle(scene, renderer, sun, ambient);
const natureEffects = new NatureEffects(scene);
const weather = new WeatherController(world, player);
const weatherVisuals = new WeatherVisuals(scene, world, { isTouch });
let weatherTest = null;
document.addEventListener('visibilitychange', () => {
  weather.resetNotice();
  weatherTest?.controller.resetNotice();
});
const mobManager = new MobManager(scene, world, sound);
const dropManager = new DropManager(scene, world, sound);
dropManager.shouldSkipApplePull = () => player.health >= player.maxHealth;
player.dropManager = dropManager;
const toolEffects = new ToolEffectsManager(scene, world, sound, mobManager, dropManager);
player.toolEffects = toolEffects;

const touchControls = new TouchControls(player, dayNight, hud);
let guideStorage;
try { guideStorage = window.localStorage; } catch { /* private browsing */ }
const uiPrefs = initGameUiPrefs({ storage: guideStorage, document });
const mpClient = new MultiplayerClient(scene, world, player, dayNight, mobManager, hud, weather);
const snowPark = new SnowPark(scene, player, touchControls, mpClient);
touchControls.onTeleportTeammate = () => mpClient.teleportToTeammate();

const hudMenuButton = document.getElementById('btn-hud-menu');
hudMenuButton?.addEventListener('mousedown', event => event.stopPropagation());
hudMenuButton?.addEventListener('click', event => {
  event.stopPropagation();
  if (player.isDead || player.interactionModalOpen) return;
  player.pauseGame();
  uiPrefs.syncPauseSummary();
});

const desktopActions = document.getElementById('hud-desktop-actions');
for (const eventName of ['pointerdown', 'mousedown', 'click']) {
  desktopActions?.addEventListener(eventName, event => event.stopPropagation());
}

const weatherTestControls = document.getElementById('weather-test-controls');
const weatherTestButtons = weatherTestControls?.querySelectorAll('[data-test-weather]') ?? [];

function selectWeatherTest(phase) {
  weatherTest = phase === 'auto' ? null : {
    phase,
    controller: new WeatherController(world, player, { initialPhase: phase })
  };
  for (const button of weatherTestButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.testWeather === phase));
  }
}

if (import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && weatherTestControls) {
  weatherTestControls.hidden = false;
  for (const eventName of ['keydown', 'keyup']) {
    weatherTestControls.addEventListener(eventName, (event) => event.stopPropagation());
  }
  for (const button of weatherTestButtons) {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      selectWeatherTest(button.dataset.testWeather);
      button.blur();
      player.startPlaying();
    });
  }
}

// 「刷动物」按钮和 P 键共用一次生成一只动物的入口。
const handleSpawnAnimals = () => {
  if (!mpClient.canManual('animal', true)) return;
  const result = mpClient.spawnAnimalNow();
  if (result.pending) return;
  if (result.ok) {
    hud.showBanner(`🐾 已刷出一只${result.name}`, '', 'good', 2200);
  } else if (result.reason === 'no_space') {
    hud.showBanner('前方没有可刷动物的位置', '面向同一层的开阔地面再试', 'warn', 2200);
  } else {
    hud.showToast('等联机就绪后再刷动物。', 2200);
  }
};
touchControls.onSpawnAnimals = handleSpawnAnimals;
const forgeUI = new ForgeUI(player, mpClient);
const backpack = new BackpackUI(player);
const backpackButton = document.getElementById('btn-backpack-open');
const pauseBackpackButton = document.getElementById('btn-pause-backpack');

document.getElementById('btn-pause-forge')?.addEventListener('click', event => {
  event.stopPropagation();
  if (player.isDead || player.arenaRestricted || player.interactionModalOpen) return;
  forgeUI.open();
});

document.getElementById('btn-pause-tp')?.addEventListener('click', event => {
  event.stopPropagation();
  if (player.isDead || player.arenaRestricted || player.interactionModalOpen) return;
  player.startPlaying(false);
  mpClient.teleportToTeammate();
});

document.getElementById('btn-pause-feiyu')?.addEventListener('click', event => {
  event.stopPropagation();
  if (player.isDead || player.arenaRestricted || player.interactionModalOpen) return;
  player.startPlaying(false);
  summonFeiyu();
});

function openBackpack() {
  if (mpClient.salvageController?.actionPending) return hud.showToast('正在确认工作台操作', 1500);
  if (player.isDead || player.interactionModalOpen) return;
  backpack.open();
}

forgeUI.onOpenBackpack = openBackpack;
backpack.onOpenForge = () => {
  if (!player.isDead && !player.arenaRestricted && !player.interactionModalOpen) forgeUI.open();
};

touchControls.onOpenBackpack = openBackpack;
backpackButton.addEventListener('mousedown', (event) => event.stopPropagation());
backpackButton.addEventListener('click', openBackpack);
pauseBackpackButton.addEventListener('click', openBackpack);
const firstNightGuide = new FirstNightGuide({ storage: guideStorage });
const replayGuide = document.getElementById('btn-replay-guide');
const castleGuidance = new CastleGuidance();
const duskSeen = new Map();
player.onProgressLoaded = () => firstNightGuide.update({ ready: false });
player.onFullDoorPlaced = () => firstNightGuide.recordDoorPlaced();
for (const id of ['btn-skip-first-night', 'btn-pause-skip-first-night', 'btn-replay-guide']) {
  const button = document.getElementById(id);
  button.addEventListener('mousedown', (event) => event.stopPropagation());
  button.addEventListener('touchstart', (event) => event.stopPropagation(), { passive: true });
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const action = button === replayGuide ? 'replay' : 'skip';
    if (mpClient.accountGame) mpClient.changeGuide(action);
    else firstNightGuide[action]();
  });
}
const saveManager = new SaveManager({ world, player, mpClient, dayNight, mobManager, hud });
const bowCombat = new BowCombatController({ scene, world, player, mobManager, mpClient, saveManager, hud });
player.bowCombat = mpClient.bowCombat = bowCombat;
player.throwController = new ThrowController({ scene, world, player, mobManager, mpClient, saveManager, hud });
const salvage = new SalvageController(player, mpClient, saveManager);
mpClient.salvageController = salvage;
salvage.onChecked = text => {
  if (forgeUI.isOpen()) {
    forgeUI.craftHint.textContent = text;
    forgeUI.count.value = '1';
    forgeUI.refreshModalContent();
  }
};
player.salvageItem = (key, quantity) => salvage.request(key, quantity);
player.armorController = mpClient.armorController = new ArmorController(player, mpClient, saveManager);
const crouchStatus = document.getElementById('crouch-status');
player.onCrouchChanged = (active) => {
  crouchStatus.hidden = !active;
  mpClient.syncPlayerState();
};
let carpetMs = 0;
let wasOnOfflineCarpet = false;
const quests = mpClient.quests = new QuestPanel({ scene,world,player,mpClient,dayNight,forgeUI,hud,saveManager });
quests.wild = new WonderField(quests);
backpack.bindLayouts(quests.personal);
player.onLuckyMined=()=>quests.local?.minedLucky(quests.key,true);
quests.supplies=new SupplyView(backpack,forgeUI,quests);
mpClient.community=new CommunityView({mp:mpClient,scene,player,world,hud,touch:touchControls,forge:forgeUI,saveManager});
mpClient.team=new TeamView(mpClient,scene,saveManager,touchControls);
const arcade=mpClient.arcade=new CloudArcade({mpClient,player,sound,renderer,scene,saveManager,touchControls,hud,world});

const drawObjects = createObjectView(scene, player);
const workshop = mpClient.worldWorkshop = new WorldWorkshop({
  player, dayNight, mpClient, touchControls, createPanel: createWorldPanel,
  drawDrops: createDropView(dropManager), drawObjects,
  encounters: mpClient.solo ? createSoloEncounters({
    mobManager, weather, player, dayNight, mpClient, drawObjects,
    onAura: effects => workshop.setAura(effects),
    onPower: msg => workshop.onPower(msg)
  }) : null
});
for (const id of ['btn-world-workshop', 'btn-touch-workshop']) {
  document.getElementById(id).addEventListener('click', () => workshop.open());
}

const spawnReturn = { player, touchControls, mpClient, saveManager, snowPark };
const spawnStatus = document.getElementById('return-spawn-status');
player.onReturnToSpawn = () => {
  const error = returnToSpawn(spawnReturn);
  if (error) hud.showToast(error, 2200);
};
document.getElementById('btn-return-spawn').addEventListener('click', () => {
  if (document.getElementById('overlay').classList.contains('first-entry')) return;
  spawnStatus.textContent = returnToSpawn(spawnReturn, true);
});

const getTerrainId = world.getTerrainBlockId.bind(world);
const tnt = new TntController({ world, player, mpClient, toolEffects, dropManager, hud, saveManager });
mpClient.tntController = tnt;
const pollution = new PollutionController({ world, player, mpClient, saveManager, hud });
mpClient.pollutionController = pollution;
const monsterBlocks = new MonsterBlockController({ world, player, mobManager, mpClient, saveManager, hud });
mpClient.monsterBlockController = monsterBlocks;
const beds = new BedController({ world, player, mpClient, mobManager, saveManager, hud, dayNight, toolEffects, touchControls });
mpClient.bedController = beds;
mpClient.onNightVanguard = (day) => mobManager.spawnNightVanguard(player, day);
mpClient.onGameplaySnapshot = () => {
  castleGuidance.reset();
  firstNightGuide.update({ ready: false });
};
mpClient.onAssistAward = (points) => hud.queueAssistAward(points);
const feiyu = new FeiyuCompanions(scene, world);
mpClient.feiyu = feiyu;
mpClient.fistBlocks = new FistBlocks(scene, world, mobManager);
mobManager.getCompanionTargets = () => feiyu.battleTargets();
const feiyuShop = new FeiyuShop(player, feiyu, (mode) => mpClient.purchaseFeiyu(mode));
mpClient.onFeiyuResult = (result) => {
  if (result.action === 'purchase') feiyuShop.showResult(result);
};
const feiyuGreetHint = document.getElementById('feiyu-greet-hint');
const feiyuGreetButton = document.getElementById('btn-feiyu-greet');
const feiyuShopButton = document.getElementById('btn-feiyu-shop');
const feiyuChatButton = document.getElementById('btn-feiyu-chat');
const feiyuSummonButton = document.getElementById('btn-feiyu-summon');
const feiyuAiButton = document.getElementById('btn-feiyu-ai');

feiyuAiButton?.addEventListener('mousedown', event => {
  event.stopPropagation();
});

feiyuAiButton?.addEventListener('click', event => {
  event.stopPropagation();
  feiyuAi.open();
});
const hudMuteButton = document.getElementById('btn-hud-mute');
const pauseMuteButton = document.getElementById('btn-sound-mute');
const soundVolumeSlider = document.getElementById('sound-volume-slider');
const soundVolumeLabel = document.getElementById('sound-volume-label');
const toggleDebugButton = document.getElementById('btn-toggle-debug');
const compassForwardVec = new THREE.Vector3();

function syncSoundControls() {
  const muted = sound.muted;
  const pct = Math.round(sound.volume * 100);
  if (hudMuteButton) {
    hudMuteButton.textContent = muted || pct === 0 ? '🔇' : '🔊';
    hudMuteButton.setAttribute('aria-pressed', String(muted));
  }
  if (pauseMuteButton) {
    pauseMuteButton.textContent = muted ? '🔇 已静音' : '🔊 音效开启';
    pauseMuteButton.setAttribute('aria-pressed', String(muted));
  }
  if (soundVolumeSlider) soundVolumeSlider.value = String(pct);
  if (soundVolumeLabel) soundVolumeLabel.textContent = `${pct}%`;
}

syncSoundControls();
hudMuteButton?.addEventListener('mousedown', (event) => event.stopPropagation());
hudMuteButton?.addEventListener('click', (event) => {
  event.stopPropagation();
  sound.toggleMute();
  syncSoundControls();
});
pauseMuteButton?.addEventListener('click', (event) => {
  event.stopPropagation();
  sound.toggleMute();
  syncSoundControls();
});
soundVolumeSlider?.addEventListener('input', (event) => {
  const val = Number(event.target.value) / 100;
  sound.volume = val;
  if (val > 0 && sound.muted) sound.muted = false;
  syncSoundControls();
});

function summonFeiyu() {
  if (!player.isActive || player.interactionModalOpen) return false;
  mpClient.summonFeiyu();
  return true;
}

const feiyuAi = mpClient.feiyuAi = new FeiyuAiController({
  player, world, feiyu, mobManager, mpClient, hud, touchControls
});

const feiyuGatherRunner = mpClient.feiyuGatherRunner = new HostGatherRunner({
  world,
  feiyu,
  mpClient,
  mobManager,
  toolEffects,
  player,
  getOwners: getFeiyuOwners,

  onExhausted({ ownerKey, resource, earned, target }) {
    if (ownerKey !== feiyu.ownerKey) return;

    const name = HARVEST_RESOURCE_NAMES[resource] || resource;
    hud.showToast?.(
      `肥鱼：附近找不到可采集的${name}，已采集 ${earned}/${target}。可跳过此任务。`,
      3500
    );
  }
});

touchControls.onSummonFeiyu = summonFeiyu;
touchControls.onOpenFeiyuAi = () => feiyuAi.open();
touchControls.onOpenFeiyuShop = () => {
  if (!player.isActive || player.interactionModalOpen || forgeUI.isOpen()) return false;
  return feiyuShop.open();
};
player.onFeiyuInteract = () => {
  if (!player.isActive || player.interactionModalOpen || forgeUI.isOpen()) return false;
  if (feiyu.canOpenFrom(player.camera, 5.0)) return feiyuShop.open();
  return false;
};
feiyuSummonButton?.addEventListener('mousedown', (event) => event.stopPropagation());
feiyuSummonButton?.addEventListener('click', summonFeiyu);

function canGreetFeiyu() {
  if (player.arenaRestricted) return false;
  return player.isActive && !player.interactionModalOpen && feiyu.canGreetFrom(player.position);
}

function greetFeiyu() {
  if (!canGreetFeiyu()) return false;
  hud.showToast('肥鱼：嗨！我是肥鱼，欢迎来玩。', 3000);
  return true;
}

touchControls.onGreetFeiyu = greetFeiyu;

// 挂载玩家武器模型和战斗回调
player.setSound(sound);
player.setHud(hud);
player.refreshSkinAndWeapons();
player.setCombatHandler((weaponStats) => {
  if (player.activeSlot === 9 && !forgeUI.isOpen() && feiyu.canOpenFrom(player.camera, weaponStats.reach) && feiyuShop.open()) {
    return { interaction: true };
  }
  if (quests.melee(weaponStats)) return {hit:true};
  const hit = mobManager.tryPlayerAttack(player, weaponStats);
  if (!hit.hit && player.activeSlot === 9) {
    if (mpClient.tryFistClaim(weaponStats.reach)) return { interaction: true };
    bowCombat.melee();
  }
  return hit;
});
player.onSlotChange = (slot) => touchControls.updateActionButtonLabel(slot);
player.addInventoryListener(() => touchControls.updateActionButtonLabel(player.activeSlot));
touchControls.updateActionButtonLabel(player.activeSlot);

world.onSave = () => {
  if (mpClient.accountGame) return;
  try {
    localStorage.setItem('minecraft_player_inventory', JSON.stringify(player.serializeProgress()));
  } catch {
    // 忽略存储配额异常
  }
};
world.onLoad = () => {
  if (mpClient.accountGame) return;
  try {
    const raw = localStorage.getItem('minecraft_player_inventory');
    if (raw) {
      player.restoreProgress(JSON.parse(raw));
    }
  } catch {
    // 忽略损坏存档
  }
};

const modelLoader = new ModelLoader((models) => {
  player.setTool(models.pickaxe);
});

// 昼夜与击杀事件通知
dayNight.onNightStart = (day) => {
  sound.playNightFall();
  hud.showBanner(`🌙 第 ${day} 夜降临！`, nightDuskTip(day), 'danger', 4000);
};

function updatePlayHints() {
  const shared = mpClient.hasSharedWorld;
  const worldKey = shared ? `room:${mpClient.gameplayRoomKey}` : `offline:${window.location.host}`;
  const profileKey = player.playerName.trim().toUpperCase().slice(0, 16);
  const ready = saveManager.profileHydrated && (!shared || mpClient.connected);
  const playing = ready && player.isActive && !player.interactionModalOpen;
  const { guide, notices } = firstNightGuide.update({
    ready, worldKey, profileKey, dayCount: dayNight.dayCount, isNight: dayNight.isNight,
    inventory: player.inventory, weaponTier: player.weaponTier,
    status: mpClient.accountGame ? mpClient.guideStatus ?? 'skipped' : undefined,
    existingProfile: saveManager.existingLocalName === player.playerName
  });
  forgeUI.guideDoor = guide?.step === 2;
  replayGuide.hidden = !ready || !!guide;
  for (const message of notices) hud.queueMaterialHint(message);

  const castle = castleGuidance.update({ castle: mpClient.castleGuidanceState,
    position: player.position, profileKey, ready });
  let aimHint = null;
  if (playing && !canGreetFeiyu()) {
    aimHint = mpClient.fistBlocks.getAimHint(player.camera);
    if (!aimHint && player.activeSlot === 0 && player.selectedCoords) {
      const { x, y, z } = player.selectedCoords;
      aimHint = wildlandHint(world.getBlock(x, y, z));
    }
  }
  hud.renderPlayHints({ guide, castle, aimHint, playing });

  if (!playing || !dayNight.isDuskWarning || dayNight.isNight) return;
  const key = 'mc-dusk:' + JSON.stringify([worldKey, profileKey]);
  if (!duskSeen.has(key)) {
    try {
      duskSeen.set(key, Number(localStorage.getItem(key)) || 0);
    } catch {
      duskSeen.set(key, 0);
    }
  }
  const day = dayNight.dayCount;
  if (day <= duskSeen.get(key)) return;
  duskSeen.set(key, day);
  try {
    localStorage.setItem(key, String(day));
  } catch {
    // The active tab still deduplicates the current warning.
  }
  hud.showDuskWarning(`第 ${day} 天黄昏降临`, nightDuskTip(day));
}

dayNight.onDawnStart = (newDay) => {
  sound.playDawn();
  player.heal(25);
  hud.showBanner(
    `☀️ 第 ${newDay} 天黎明破晓！`,
    '成功熬过黑夜，恢复 25 点生命值，露天怪物正在阳光下燃烧！',
    'good',
    4200
  );
};

mobManager.onMobKilled = (mob, attackerName, fist) => {
  hud.showBanner(
    `击败 ${mob.config.name}`,
    `${attackerName ? `击杀者: ${attackerName} · ` : ''}+${mob.config.scoreValue} 积分 · ${fist ? '拳头方块击杀' : `全队恢复 ${mob.config.healOnKill} 生命值`}`,
    'good',
    1800
  );
};

player.onDeath = (killerName) => {
  feiyuAi.stop();
  feiyuAi.close(false);
  workshop.reset({death:true});
  quests.onDeath();
  snowPark.close();
  snowPark.exit();
  mpClient.arenaController?.onDeath();
  if (world.signs?.dialog.open) world.signs.dialog.close();
  quests.close();
  mpClient.noticeBoard?.close();
  beds.death();
  backpack.close();
  forgeUI.close();
  hud.showDeathScreen(
    {
      killerName,
      dayCount: dayNight.dayCount,
      kills: mobManager.kills,
      score: mobManager.score
    },
    () => { if (!bowCombat.requestRespawn()) player.respawn(mobManager); }
  );
};

// 便捷测试与玩法快捷键（N 入夜 / G 白天 / B 刷怪 / P 刷动物 / M 静音）
const MOB_KEYS = ['patrolZombie', 'boneArcher', 'ironWarden', 'arrowWraith'];
function handleSpawnMob() {
  if (player.interactionModalOpen || !mpClient.canManual('mob', true)) return;
  const pick = MOB_KEYS[Math.floor(Math.random() * MOB_KEYS.length)];
  const spawned = mobManager.spawnSpecificMob(pick, player, 7);
  if (spawned) {
    hud.showBanner(`⚠️ 生成测试怪物：${spawned.config.name}`, '切换到 9 号武器迎战！', 'warn', 2400);
  } else {
    hud.showToast('同层没有可刷怪的位置。', 2200);
  }
}
touchControls.onSpawnMob = handleSpawnMob;

document.addEventListener('keydown', (event) => {
  if (event.repeat || player.isDead || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
      event.target?.closest?.('input, select, textarea, [contenteditable]') ||
      (player.arenaRestricted && event.code !== 'KeyM')) return;
  if (event.code === 'KeyI' || event.key === '!') {
    if (backpack.isOpen()) backpack.close();
    else if (!player.interactionModalOpen) openBackpack();
    else return;
    event.preventDefault();
    return;
  }
  if (player.interactionModalOpen) return;
  switch (event.code) {
    case 'KeyN':
      dayNight.skipToNight(player.position);
      break;
    case 'KeyG':
      if (dayNight.skipToDay(player.position) === false) break;
      hud.showBanner('☀️ 已切换至白天', '阳光会让露天怪物持续着火掉血', 'info', 2200);
      break;
    case 'KeyB': {
      handleSpawnMob();
      break;
    }
    case 'KeyP': {
      handleSpawnAnimals();
      break;
    }
    case 'KeyM': {
      const muted = sound.toggleMute();
      syncSoundControls();
      hud.showBanner(muted ? '🔇 音效已静音' : '🔊 音效已开启', '按 M 键可随时切换', 'info', 1600);
      break;
    }
    case 'KeyT': {
      mpClient.teleportToTeammate();
      break;
    }
    case 'KeyF': {
      if (greetFeiyu()) event.preventDefault();
      break;
    }
    case 'KeyH': {
      if (summonFeiyu()) event.preventDefault();
      break;
    }
    case 'F6': {
      if (
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.target?.isContentEditable ||
        event.target?.closest?.('input, textarea, select, [contenteditable]')
      ) break;

      event.preventDefault();
      feiyuAi.toggle();
      break;
    }
  }
});

// 暴露全局调试对象，便于浏览器控制台测试与新手观察状态
window.__GAME__ = {
  snowPark,
  scene,
  world,
  player,
  physics,
  dayNight,
  weather,
  mobManager,
  feiyu,
  sound,
  hud,
  touchControls,
  mpClient,
  toolEffects,
  bowCombat,
  saveManager
};

// 主循环
let previousTime = performance.now();
let nextPauseSummaryAt = 0;
let initialGrounded = false;
function getFeiyuOwners() {
  const owners = new Map();

  if (feiyu.ownerKey) {
    owners.set(feiyu.ownerKey, {
      id: 'local',
      name: player.playerName,
      position: player.position,
      height: player.height,
      isDead: player.isDead,
      arenaRestricted: player.arenaRestricted,
      snowRide: player.snowRide
    });
  }

  for (const remote of mpClient.remotePlayersMap.values()) {
    if (!remote.name) continue;

    const key = remote.name.trim().toUpperCase().slice(0, 16);

    if (!key || key === feiyu.ownerKey) continue;

    owners.set(key, {
      id: remote.playerId,
      name: remote.name,
      position: remote.targetPosition ?? remote.position,
      height: remote.height,
      isDead: remote.isDead,
      arenaRestricted: Boolean(remote.arenaRestricted || remote.inArena || remote.duel),
      snowRide: Boolean(remote.snowRide)
    });
  }

  return owners;
}

function updateFeiyuCompanions(dt) {
  if (!mpClient.canSimulateFeiyu() || !feiyu.ownerKey) return;

  if (mpClient.connected) {
    feiyuGatherRunner.update(dt);
  }

  const owners = getFeiyuOwners();

  mpClient.submitFeiyuMotion(feiyu.simulate(dt, owners, mobManager, player));
}

function animate() {
  requestAnimationFrame(animate);
  if (!player.isActive) {
    const now = performance.now();
    if (now >= nextPauseSummaryAt) {
      uiPrefs.syncPauseSummary();
      nextPauseSummaryAt = now + 250;
    }
  } else {
    nextPauseSummaryAt = 0;
  }
  if (mpClient.partyPaused) {
    previousTime = performance.now();
    return;
  }
  if (mpClient.accountGame?.paused || arcade.active) {
    workshop.reset();
    feiyuAi.close(false);
  }
  if (mpClient.accountGame?.paused) return;
  if (arcade.frame()) { previousTime = performance.now(); return; }

  const currentTime = performance.now();
  const frameMs = currentTime - previousTime;
  const dt = Math.min(frameMs / 1000, 0.1);

  if (!player.isActive) {
    world.processChunkQueue(player.position);
  }

  // 未点击遮罩开局前，一旦初始区块加载完成即自动贴合地面，避免角色悬停在 Y=32 高空
  if (!initialGrounded && !player.isActive && !saveManager.hasRestoredPosition && player.position.y > 26) {
    const groundY = mobManager.findSafeGroundY(player.position.x, player.position.z);
    if (groundY !== null) {
      player.position.y = groundY + player.height + 0.05;
      player.velocity.y = 0;
      initialGrounded = true;
    }
  } else if (!initialGrounded && saveManager.hasRestoredPosition) {
    saveManager.ensureSafePosition();
    initialGrounded = true;
  } else if (player.isActive) {
    initialGrounded = true;
  }

  const account = mpClient.accountGame;
  if (account?.enterRequested && saveManager.profileHydrated && mpClient.connected &&
      (initialGrounded || player.position.y <= 26 || player.isDead)) {
    saveManager.ensureSafePosition();
    account.showWorld();
    if (!player.isDead && !player.interactionModalOpen) {
      if (touchControls.enabled || account.privateWorld || account.worldId) player.startPlaying(false);
      else {
        const overlay = document.getElementById('overlay');
        overlay.classList.add('first-entry');
        overlay.style.visibility = 'visible';
        const button = document.getElementById('btn-start-game');
        button.textContent = '点击开始';
        button.focus();
      }
    }
  }
  controls.enabled = !player.isActive;

  const playing = player.isActive;
  const advanceSurvival = playing || mpClient.remotePlayersMap.size > 0;

  if (playing) {
    touchControls.update(dt);
    if (snowPark.ride) snowPark.step(dt);
    else if (!player.bedRest) {
      const previousY = player.position.y;
      physics.update(dt, player, world);
      if (snowPark.inside) snowPark.fx.supportWalker(player, previousY);
    }
    player.update(world, dt);
    world.update(player);

    orbitCamera.position.copy(player.position).add(new THREE.Vector3(16, 16, 16));
    controls.target.copy(player.position);
  }

  const activeCamera = playing ? player.getActiveCamera() : orbitCamera;
  snowPark.render(dt, activeCamera);
  const weatherActive = playing && !document.hidden;
  let weatherState = weather.update(dt, weatherActive && !weatherTest);
  workshop.encounters?.tick();
  workshop.update(dt);
  drawObjects.update?.(dt);
  if (weatherTest) {
    const testState = weatherTest.controller.update(dt, weatherActive);
    if (testState.phase === weatherTest.phase) weatherState = testState;
    else selectWeatherTest('auto');
  }
  if (snowPark.inside) weatherState = { phase: 'snow', speedMultiplier: 1, warningSeconds: null };
  player.weatherSpeedMultiplier = weatherState.speedMultiplier;
  const lightningFlash = weatherVisuals.update(dt, activeCamera.position, weatherState);
  dayNight.setWeather(weatherState.phase, lightningFlash);
  dayNight.update(advanceSurvival ? dt : 0, player.position, advanceSurvival);

  const sheltered = weatherState.exposure === 'sheltered';
  const run = snowPark.ride;
  sound.setRain(weatherState.phase, sheltered, weatherActive, run && !run.finished ? run : null);
  if (weatherState.impact) {
    sound.playThunder(sheltered);
    if(mpClient.canUseOfflineTnt() && !weatherTest) {
      const wood=struckWood(weatherState.impact,getTerrainId,(x,y,z)=>
        world.canEditTerrain(x,y,z) && !hasWorldEdit(world,{x,y,z}));
      if(wood) {
        world.addBlock(wood.x,wood.y,wood.z,wood.blockId);
        world.strikes.add([wood.x,wood.y,wood.z].join(','));
        mpClient.saveLocalCastleWorld();
      }
    }
  }

  if (advanceSurvival) {
    mpClient.tryNightVanguard();
    updateFeiyuCompanions(dt);
    mpClient.updateFistBlocks(dt);
    mobManager.update(dt, player, dayNight);
    dropManager.update(dt, player.position, type => player.addResource(type, 1));
    toolEffects.update(dt, player);
  }

  if (!advanceSurvival) mpClient.updateFistBlocks(0);
  mpClient.update(dt);
  updateArenaControls();
  mpClient.community.update();
  const onOfflineCarpet = playing && !player.isDead && !player.bedRest && !document.hidden &&
    player.onGround && mpClient.canUseOfflineTnt() && isStandingOnCarpet(getTerrainId, player.position, player.height);
  const carpet = carpetHealing(carpetMs, wasOnOfflineCarpet ? frameMs : 0, onOfflineCarpet);
  wasOnOfflineCarpet = onOfflineCarpet;
  carpetMs = carpet.remainingMs;
  if (carpet.points) player.heal(carpet.points);
  backpack.updatePotions();
  bowCombat.update(dt);
  player.throwController.update(dt);
  tnt.update(dt);
  pollution.update();
  monsterBlocks.update(dt);
  beds.update(dt);
  feiyu.update(dt);
  feiyuAi.update(dt);
  feiyuShop.update();
  feiyuSummonButton?.toggleAttribute('disabled', !player.isActive);
  feiyuAiButton?.toggleAttribute('disabled', !player.isActive);
  const canGreet = canGreetFeiyu();
  feiyuGreetHint.toggleAttribute('hidden', !canGreet || touchControls.enabled);
  feiyuGreetButton.toggleAttribute('hidden', !canGreet || !touchControls.enabled);
  if (feiyuShopButton) {
    feiyuShopButton.toggleAttribute('hidden', !canGreet || !touchControls.enabled || !feiyu.own?.hp);
  }
  feiyuChatButton?.toggleAttribute(
    'hidden',
    !canGreet || !touchControls.enabled || !feiyu.own?.hp
  );
  updatePlayHints();
  player.camera.getWorldDirection(compassForwardVec);
  const compassYaw = Math.atan2(-compassForwardVec.x, -compassForwardVec.z);
  quests.teamHint=mpClient.team.tick(compassYaw,playing);
  quests.update(dt,compassYaw,playing);
  natureEffects.update(dt, dayNight.timeOfDay, quests.nature.nearby);
  quests.wild.update(dt,playing,weather,activeCamera);
  hud.updateCompass(computeCompassMarkers(player.position, compassYaw, [...mpClient.compassTargets, snowPark.compass]), playing);
  hud.update(player, dayNight, mobManager);
  hud.updateWeather(weatherState);
  touchControls.updateDetails();

  renderer.render(scene, activeCamera);
  stats.update();

  previousTime = currentTime;
}

window.addEventListener('resize', () => {
  orbitCamera.aspect = window.innerWidth / window.innerHeight;
  orbitCamera.updateProjectionMatrix();
  player.camera.aspect = window.innerWidth / window.innerHeight;
  player.camera.updateProjectionMatrix();
  if (player.thirdPersonCamera) {
    player.thirdPersonCamera.aspect = window.innerWidth / window.innerHeight;
    player.thirdPersonCamera.updateProjectionMatrix();
  }

  renderer.setSize(window.innerWidth, window.innerHeight);
});

const uiHandle = setupUI(world, player, physics, scene, dayNight, mobManager, sound, touchControls, (visible) => {
  stats.dom.style.display = visible ? 'block' : 'none';
});
const updateArenaControls = bindArenaControls({player, mpClient, hud, backpack, forgeUI, quests, uiHandle, feiyuAi});
mpClient.onManualChange = uiHandle.setManualEnabled;
uiHandle.setManualEnabled(mpClient.canManual('debug'));
toggleDebugButton?.addEventListener('click', (event) => {
  event.stopPropagation();
  uiHandle.toggleDebug();
});
if (mpClient.solo) saveManager.restoreOfflineProgress();
hud.update(player, dayNight, mobManager);
animate();
