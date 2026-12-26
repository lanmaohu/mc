const SUPPORT_BLOCKS = new Set([1, 2, 3, 4, 5, 8, 10, 14, 35]);

function result(x, y, z, kind, blockedSeconds) {
  return {
    x,
    y,
    z,
    kind,
    seconds: Math.ceil(12 - blockedSeconds),
  };
}

export function escortObstruction(
  point,
  blockedSeconds,
  read,
  protectedAt = () => false,
) {
  if (
    !point ||
    typeof blockedSeconds !== 'number' ||
    !(blockedSeconds >= 5 && blockedSeconds < 12)
  ) {
    return null;
  }

  const { x, z } = point;
  const footY = point.y - 0.5;
  const footBlock = read(x, footY, z);
  let target;

  if (footBlock === 0) {
    target = { x, y: footY, z, kind: 'fill' };
  } else if (!SUPPORT_BLOCKS.has(footBlock)) {
    target = { x, y: footY, z, kind: 'dig' };
  } else {
    let obstacleY = null;
    for (let offset = 1; offset <= 3; offset += 1) {
      const y = footY + offset;
      if (read(x, y, z) !== 0) {
        obstacleY = y;
        break;
      }
    }

    if (obstacleY === null) return null;
    target = { x, y: obstacleY, z, kind: 'dig' };
  }

  const kind = protectedAt(target.x, target.y, target.z)
    ? 'protected'
    : target.kind;
  return result(target.x, target.y, target.z, kind, blockedSeconds);
}

export function obstructionHint(info) {
  if (!info) return '';

  switch (info.kind) {
    case 'dig':
      return `挖开 · 剩 ${info.seconds} 秒`;
    case 'fill':
      return `补地 · 剩 ${info.seconds} 秒`;
    case 'protected':
      return `此处受保护 · 剩 ${info.seconds} 秒`;
    default:
      return '';
  }
}
