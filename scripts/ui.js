import { GUI } from 'three/addons/libs/lil-gui.module.min.js';
import { resources } from './blocks';

/**
 * 初始化右上角调试与玩法控制面板（按 U 键可显示/隐藏）
 */
export function setupUI(world, player, physics, scene, dayNight, mobManager, sound, touchControls, onToggleDebug = null) {
  if (!import.meta.env.DEV || !['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
    document.getElementById('btn-toggle-debug')?.remove();
    return { toggleDebug: () => false, hideDebug() {}, setManualEnabled() {} };
  }
  const gui = new GUI({ title: '调试面板 (按 U 隐藏)' });
  gui.close();
  gui.hide();

  const survivalFolder = gui.addFolder('生存与怪物 (Survival & Mobs)');
  let manual = false;
  const actions = {
    toNight: () => dayNight.skipToNight(player.position),
    toDay: () => dayNight.skipToDay(player.position),
    spawnZombie: () => manual && mobManager.spawnSpecificMob('patrolZombie', player),
    spawnArcher: () => manual && mobManager.spawnSpecificMob('boneArcher', player),
    spawnWarden: () => manual && mobManager.spawnSpecificMob('ironWarden', player),
    spawnWraith: () => manual && mobManager.spawnSpecificMob('arrowWraith', player),
    clearMobs: () => manual && mobManager.clearAllMobs(),
    fullHeal: () => player.heal(player.maxHealth)
  };
  survivalFolder.add(actions, 'toNight').name('🌙 立即入夜 (N)');
  survivalFolder.add(actions, 'toDay').name('☀️ 回到白天 (G)');
  survivalFolder.add(actions, 'spawnZombie').name('🧟 生成：亡灵巡逻兵');
  survivalFolder.add(actions, 'spawnArcher').name('🏹 生成：暗影骨弓手');
  survivalFolder.add(actions, 'spawnWarden').name('🛡️ 生成：铁甲重盾亡灵');
  survivalFolder.add(actions, 'spawnWraith').name('🏹 生成：悬箭亡灵');
  survivalFolder.add(actions, 'clearMobs').name('🧹 清空所有怪物');
  survivalFolder.add(actions, 'fullHeal').name('❤️ 回满生命值');
  survivalFolder.add(dayNight, 'paused').name('暂停昼夜时间');
  survivalFolder.add(dayNight, 'dayDuration', 15, 300, 5).name('白天时长 (秒)');
  survivalFolder.add(dayNight, 'nightDuration', 15, 300, 5).name('黑夜时长 (秒)');
  const sharedControls = survivalFolder.controllers.filter(c => c.property !== 'fullHeal');
  const setManualEnabled = enabled => {
    manual = enabled;
    for (const controller of sharedControls) controller.disable(!enabled).updateDisplay();
  };
  if (sound) {
    survivalFolder.add(sound, 'muted').name('静音音效 (M)');
  }
  if (touchControls) {
    survivalFolder
      .add(touchControls, 'enabled')
      .name('📱 触屏虚拟按键 (iPad)')
      .onChange((v) => touchControls.setEnabled(v));
  }

  const playerFolder = gui.addFolder('Player').close();
  playerFolder.add(player, 'maxSpeed', 1, 20, 0.1).name('Max Speed');
  playerFolder.add(player, 'jumpSpeed', 1, 10, 0.1).name('Jump Speed');
  playerFolder.add(player.boundsHelper, 'visible').name('Show Player Bounds');
  playerFolder.add(player.cameraHelper, 'visible').name('Show Camera Helper');

  const physicsFolder = gui.addFolder('Physics').close();
  physicsFolder.add(physics, 'autoStep').name('自动上 1 格台阶');
  physicsFolder.add(physics.helpers, 'visible').name('Visualize Collisions');
  physicsFolder.add(physics, 'simulationRate', 10, 1000).name('Sim Rate');

  const worldFolder = gui.addFolder('World').close();
  worldFolder.add(world, 'drawDistance', 0, 5, 1).name('Draw Distance');
  worldFolder.add(world, 'asyncLoading').name('Async Loading');
  worldFolder.add(dayNight.baseFog, 'near', 1, 200, 1).name('Fog Near');
  worldFolder.add(dayNight.baseFog, 'far', 1, 200, 1).name('Fog Far');

  const terrainFolder = worldFolder.addFolder('Terrain').close();
  terrainFolder.add(world.params, 'seed', 0, 10000, 1).name('Seed');
  terrainFolder.add(world.params.terrain, 'scale', 10, 100).name('Scale');
  terrainFolder.add(world.params.terrain, 'magnitude', 0, 1).name('Magnitude');
  terrainFolder.add(world.params.terrain, 'offset', 0, 32, 1).name('Offset');
  terrainFolder.add(world.params.terrain, 'waterOffset', 0, 32, 1).name('Water Offset');

  const biomesFolder = gui.addFolder('Biomes').close();
  biomesFolder.add(world.params.biomes, 'scale', 100, 10000).name('Biome Scale');
  biomesFolder.add(world.params.biomes.variation, 'amplitude', 0, 1).name('Variation Amplitude');
  biomesFolder.add(world.params.biomes.variation, 'scale', 10, 500).name('Variation Scale');
  biomesFolder.add(world.params.biomes, 'tundraToTemperate', 0, 1).name('Tundra -> Temperate');
  biomesFolder.add(world.params.biomes, 'temperateToJungle', 0, 1).name('Temperate -> Jungle');
  biomesFolder.add(world.params.biomes, 'jungleToDesert', 0, 1).name('Jungle -> Desert');

  const resourcesFolder = worldFolder.addFolder('Resources').close();
  for (const resource of resources) {
    const resourceFolder = resourcesFolder.addFolder(resource.name);
    resourceFolder.add(resource, 'scarcity', 0, 1).name('Scarcity');
    resourceFolder.add(resource.scale, 'x', 10, 100).name('Scale X');
    resourceFolder.add(resource.scale, 'y', 10, 100).name('Scale Y');
    resourceFolder.add(resource.scale, 'z', 10, 100).name('Scale Z');
  }

  const treesFolder = terrainFolder.addFolder('Trees').close();
  treesFolder.add(world.params.trees, 'frequency', 0, 0.1).name('Frequency');
  treesFolder.add(world.params.trees.trunk, 'minHeight', 0, 10, 1).name('Min Trunk Height');
  treesFolder.add(world.params.trees.trunk, 'maxHeight', 0, 10, 1).name('Max Trunk Height');
  treesFolder.add(world.params.trees.canopy, 'minRadius', 0, 10, 1).name('Min Canopy Size');
  treesFolder.add(world.params.trees.canopy, 'maxRadius', 0, 10, 1).name('Max Canopy Size');
  treesFolder.add(world.params.trees.canopy, 'density', 0, 1).name('Canopy Density');

  const cloudsFolder = worldFolder.addFolder('Clouds').close();
  cloudsFolder.add(world.params.clouds, 'density', 0, 1).name('Density');
  cloudsFolder.add(world.params.clouds, 'scale', 1, 100, 1).name('Scale');

  worldFolder.onFinishChange(() => {
    world.generate(true);
  });

  const toggleDebug = () => {
    if (player.arenaRestricted) return false;
    const show = Boolean(gui._hidden);
    if (show) gui.show();
    else gui.hide();
    onToggleDebug?.(show);
    return show;
  };

  document.addEventListener('keydown', (event) => {
    if (event.code === 'KeyU' && !event.target?.closest?.('input, select, textarea, [contenteditable]')) {
      toggleDebug();
    }
  });

  const hideDebug = () => {
    gui.hide();
    onToggleDebug?.(false);
  };
  return { gui, toggleDebug, hideDebug, setManualEnabled };
}
