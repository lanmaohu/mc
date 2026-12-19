/**
 * 根据 WASD 按键状态计算归一化水平输入向量，避免松开反向键中断移动及斜向 1.41× 加速。
 * @param {{ w?: boolean, s?: boolean, a?: boolean, d?: boolean }} keys
 * @param {number} maxSpeed
 * @returns {{ x: number, z: number }}
 */
export function computeNormalizedMoveInput(keys, maxSpeed = 5) {
  let x = (keys?.d ? 1 : 0) - (keys?.a ? 1 : 0);
  let z = (keys?.w ? 1 : 0) - (keys?.s ? 1 : 0);
  if (x !== 0 && z !== 0) {
    const inv = Math.SQRT1_2;
    x *= inv;
    z *= inv;
  }
  return { x: x * maxSpeed, z: z * maxSpeed };
}
