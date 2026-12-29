import { findSnowLanding, SPAWN_EXIT, SPAWN_GATE } from './snow/portal.js';
import { landingRisk } from './teleportSafety.js';

// Use the same landing and movement reset for a portal and a manual trip home.
// In particular, never run the death/respawn path (healing, bed, mob removal).
export function moveToLanding(player, touch, spot, facing) {
  touch.cancelInput();
  player.clearHeldInputs();
  if (player.lineBuild?.enabled) player.lineBuild.cancel();
  if (player.teamView?.aim) player.teamView.finish(false);
  player.velocity.set(0, 0, 0);
  player.knockbackVelocity.set(0, 0, 0);
  player.onLadder = false;
  player.onGround = true;
  player.position.set(spot.x, spot.y + player.height, spot.z);
  player.lookAtPosition(facing.x, player.position.y, facing.z);

  // At the chunk boundary the frame budget may build a neighbour first.
  const { world } = player;
  world.update(player);
  const { chunk } = world.worldToChunkCoords(spot.x, spot.y, spot.z);
  const ground = world.getChunk(chunk.x, chunk.z);
  if (!ground.loaded) ground.generate();
  // The next raycast runs before the renderer updates the new transforms.
  player.camera.updateMatrixWorld();
  world.updateMatrixWorld();
  player.selectedCoords = player.hitCell = null;
}

// Return the reason to the invoking UI so failures remain readable while paused.
export function returnToSpawn({ player, touchControls, mpClient, saveManager, snowPark }, fromMenu = false) {
  if (player.isDead || player.bedRest) return '请在清醒时返回出生点';
  if (player.interactionModalOpen || mpClient.arcade?.active || mpClient.arcade?.page) return '请先回到主世界';
  if (!player.isActive && !fromMenu) return '请先进入游戏';
  if (player.teamView?.inRound()) return '约战期间无法返回出生点';
  if (player.arenaRestricted) return '竞技场内无法返回出生点';
  if (player.snowRide && !snowPark.ride?.finished) return '请先退出滑行项目';
  const account = mpClient.accountGame;
  if (!saveManager.profileHydrated || account?.paused || account?.transferring || account?.ended ||
      (mpClient.hasSharedWorld && !mpClient.connected)) return '正在同步世界，请稍后再试';
  if (player.lineBuild?.pending || mpClient.meeting?.pending) return '请等当前操作完成后再返回';

  // Check the centre of the player's body, just like a teammate teleport.
  const fuses = mpClient.tntController.activeFuses;
  const nearBlast = (x, feet, z) => fuses.length > 0 &&
    landingRisk({ x, y: feet + player.height / 2, z }, false, fuses).ids.length > 0;
  const spot = findSnowLanding(player.world, SPAWN_EXIT, 4, nearBlast);
  if (!spot) return '出生点附近没有安全落点，已留在原地';

  if (fromMenu) player.startPlaying();
  if (snowPark.ride) snowPark.exit();
  if (mpClient.connected) mpClient.flushPendingBlockEdits();
  moveToLanding(player, touchControls, spot, SPAWN_GATE);
  mpClient.syncPlayerState();
  player.sound.playUiClick();
  player.hud.showToast(spot.x === SPAWN_EXIT.x && spot.z === SPAWN_EXIT.z
    ? '已回到出生点' : '已回到出生点附近的安全位置', 1800);
  return '';
}
