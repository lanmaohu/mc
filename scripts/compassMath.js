/**
 * 将角度归一化到 (-π, π]
 * @param {number} rad
 * @returns {number}
 */
export function normalizeAngle(rad) {
  let a = (rad + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  const out = a - Math.PI;
  return out <= -Math.PI ? Math.PI : out;
}

const CARDINAL_DIRS = [
  { id: 'n', label: 'N', dx: 0, dz: -1, kind: 'cardinal' },
  { id: 'e', label: 'E', dx: 1, dz: 0, kind: 'cardinal' },
  { id: 's', label: 'S', dx: 0, dz: 1, kind: 'cardinal' },
  { id: 'w', label: 'W', dx: -1, dz: 0, kind: 'cardinal' }
];

/**
 * 计算罗盘上各方位与地标/队友标记的归一化水平偏移 [-1, 1]。
 * Three.js 玩家朝向 yaw=0 时面朝 -Z（北）；yaw 增加时逆时针转向 -X（西）。
 *
 * @param {{ x: number, z: number }} playerPos
 * @param {number} playerYaw 弧度
 * @param {{ id: string, label: string, x: number, z: number, kind?: string }[]} targets
 * @param {number} fovHalfRad 半视场角度（默认 95°）
 */
export function computeCompassMarkers(playerPos, playerYaw, targets = [], fovHalfRad = (95 * Math.PI) / 180) {
  const forwardX = -Math.sin(playerYaw);
  const forwardZ = -Math.cos(playerYaw);
  const forwardAngle = Math.atan2(forwardX, forwardZ);
  const markers = [];

  for (const dir of CARDINAL_DIRS) {
    const targetAngle = Math.atan2(dir.dx, dir.dz);
    const delta = normalizeAngle(forwardAngle - targetAngle);
    const norm = delta / fovHalfRad;
    markers.push({
      id: dir.id,
      label: dir.label,
      kind: 'cardinal',
      offset: Math.max(-1, Math.min(1, norm)),
      visible: Math.abs(norm) <= 1.02,
      distance: null
    });
  }

  for (const target of targets) {
    if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z)) continue;
    const dx = target.x - playerPos.x;
    const dz = target.z - playerPos.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.5) continue;
    const targetAngle = Math.atan2(dx, dz);
    const delta = normalizeAngle(forwardAngle - targetAngle);
    const norm = delta / fovHalfRad;
    markers.push({
      id: target.id,
      label: target.label,
      kind: target.kind || 'landmark',
      offset: Math.max(-1, Math.min(1, norm)),
      visible: true,
      clamped: Math.abs(norm) > 1,
      distance: Math.round(distance)
    });
  }

  return markers;
}
