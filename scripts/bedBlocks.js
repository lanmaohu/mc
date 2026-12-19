export const BED_FIRST_BLOCK_ID = 25;
export const BED_TOP = -0.07;
export const BED_DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
export const BED_BLOCK_IDS = Array.from({ length: 8 }, (_, index) => BED_FIRST_BLOCK_ID + index);

export function bedBlockId(direction, end) {
  return BED_FIRST_BLOCK_ID + direction * 2 + end;
}

export function isBedBlock(id) {
  return Number.isInteger(id) && id >= BED_FIRST_BLOCK_ID && id < BED_FIRST_BLOCK_ID + 8;
}

export function bedDirection(dx, dz) {
  if (Math.abs(dx) >= Math.abs(dz)) return dx < 0 ? 2 : 0;
  return dz < 0 ? 3 : 1;
}

export function bedAngle(direction) {
  return direction * Math.PI / 2;
}
