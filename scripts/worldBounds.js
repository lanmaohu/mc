// Keep existing terrain, builds and saved positions in their original coordinates.
export const BEDROCK_Y = -4;
export const BEDROCK_ID = 43;
export const MIN_BUILD_Y = BEDROCK_Y + 1;
export const MIN_DROP_Y = BEDROCK_Y + 0.72;

// The original terrain generator and its packed caches cover y >= 0 only.
export function subsoilId(y) {
  if (y < BEDROCK_Y) return 0;
  return y === BEDROCK_Y ? BEDROCK_ID : 3; // stone
}
