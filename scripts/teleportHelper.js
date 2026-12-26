import { MIN_BUILD_Y } from './worldBounds.js';
const NON_SOLID_IDS = new Set([0, 9, 15, 16, 18]);

function isSolid(id) {
  return Boolean(id) && !NON_SOLID_IDS.has(id);
}

function isStandable(getBlockId, x, y, z) {
  const bx = Math.floor(x + 0.5);
  const bz = Math.floor(z + 0.5);
  const floor = getBlockId(bx, y - 1, bz);
  const body0 = getBlockId(bx, y, bz);
  const body1 = getBlockId(bx, y + 1, bz);
  if (floor == null || body0 == null || body1 == null) return false;
  return isSolid(floor) && !isSolid(body0) && !isSolid(body1);
}

/**
 * 寻找传送到队友身旁的安全落点：
 * 优先搜索队友脚下高度 ±2 格内的同层室内/洞穴安全格，避免被直接传到屋顶；
 * 找不到时再回退到地表搜索函数。
 */
export function findTeammateTeleportSpot(getBlockId, targetPos, targetYaw, fallbackSurfaceY) {
  const baseAngle = Number.isFinite(targetYaw) ? Math.atan2(Math.cos(targetYaw), Math.sin(targetYaw)) : 0;
  const angles = [baseAngle, baseAngle + Math.PI / 2, baseAngle - Math.PI / 2, baseAngle + Math.PI, 0, Math.PI / 4];
  const baseFeetY = Math.round(targetPos.y + 0.05);

  for (const r of [2.0, 1.4, 2.6]) {
    for (const a of angles) {
      const tx = targetPos.x + Math.cos(a) * r;
      const tz = targetPos.z + Math.sin(a) * r;
      for (const dy of [0, -1, 1, -2, 2]) {
        const y = baseFeetY + dy;
        if (y < MIN_BUILD_Y) continue;
        if (isStandable(getBlockId, tx, y, tz)) {
          return { x: tx, y: y - 0.5, z: tz, sameFloor: true };
        }
      }
    }
  }

  for (const a of angles) {
    const tx = targetPos.x + Math.cos(a) * 2.2;
    const tz = targetPos.z + Math.sin(a) * 2.2;
    const gy = fallbackSurfaceY?.(tx, tz) ?? null;
    if (gy !== null) {
      return { x: tx, y: gy, z: tz, sameFloor: false };
    }
  }

  return null;
}
