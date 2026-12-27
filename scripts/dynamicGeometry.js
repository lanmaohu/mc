import { DynamicDrawUsage } from 'three';

// These batches are rewritten from index zero. Three r156 resets the range
// after bufferSubData, so specify the populated prefix on every refresh.
export function uploadPrefix(attribute, count) {
  if (!attribute || !count) return;
  if (!attribute.version) attribute.setUsage(DynamicDrawUsage);
  attribute.updateRange.offset = 0;
  attribute.updateRange.count = count * attribute.itemSize;
  attribute.needsUpdate = true;
}

// Sparse edits can touch several instances before the next render. Accumulate
// their union until Three uploads the range, even if the mesh is off screen.
export function markEditedRange(attribute, first, end) {
  if (end <= first) return;
  const range = attribute.updateRange;
  let start = first * attribute.itemSize;
  let stop = end * attribute.itemSize;
  if (range.count >= 0) {
    start = Math.min(start, range.offset);
    stop = Math.max(stop, range.offset + range.count);
  }
  range.offset = start;
  range.count = stop - start;
  attribute.needsUpdate = true;
}
