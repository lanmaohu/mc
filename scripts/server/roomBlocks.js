import { SIGN_BLOCK_ID } from '../inventoryModel.js';

// Stored edits are replaced, never mutated. A transaction may also swap the whole map.
export class RoomBlocks extends Map {
  constructor(previous) {
    super(previous);
    this.wildPreserve = previous?.wildPreserve ?? [];
  }
  revision = 0;
  set(key, value) {
    this.revision++;
    return super.set(key, value);
  }
  delete(key) {
    if (!super.delete(key)) return false;
    this.revision++;
    return true;
  }
  clear() {
    this.revision++;
    super.clear();
  }
}

export function snapshotBlocks(blocks) {
  return Array.from(blocks.values(), block => {
    const cell = [block.x, block.y, block.z, block.blockId];
    if (block.blockId===52 && block.struck) cell.push({struck:true});
    else if (block.fist) cell.push({ ownerKey: block.fist.ownerKey });
    else if (block.doorBase !== undefined) cell.push({ doorBase: block.doorBase, doorAxis: block.doorAxis });
    else if (block.blockId === SIGN_BLOCK_ID) cell.push({ signId: block.signId, text: block.text });
    return cell;
  });
}

// Only this module's JSON encoder supplies bytes. No user text is interpolated.
// One entry per loaded room, with a process-wide FIFO byte limit.
export function createBlockCache(limit = 32 * 1024 * 1024) {
  const entries = new Map();
  let bytes = 0;
  function discard(room) {
    const old = entries.get(room);
    if (old) bytes -= old.data.length;
    entries.delete(room);
  }
  function prepare(room) {
    const blocks = room.blockChanges;
    const revision = blocks.revision;
    const old = entries.get(room);
    const hit = !!old && old.blocks === blocks && old.revision === revision;
    if (!hit) discard(room);
    const snapshot = hit ? null : snapshotBlocks(blocks);
    let data = hit ? old.data : null;
    return {
      hit, snapshot,
      encode(payload) {
        if (!data) {
          if (!limit || !(blocks instanceof RoomBlocks) || !Number.isSafeInteger(revision)) {
            return Buffer.from(JSON.stringify(payload));
          }
          data = Buffer.from(JSON.stringify(snapshot));
        }
        // Split at the known top-level field, never by searching within serialized text.
        const before = {}, after = {};
        let part = before;
        for (const [key, value] of Object.entries(payload)) {
          if (key === 'blocks') part = after;
          else part[key] = value;
        }
        const left = JSON.stringify(before).slice(0, -1);
        const right = JSON.stringify(after).slice(1);
        return Buffer.concat([
          Buffer.from(left + (left.length > 1 ? ',' : '') + '"blocks":'),
          data, Buffer.from((right.length > 1 ? ',' : '') + right)
        ]);
      },
      commit() {
        if (hit || !data || data.length > limit || blocks !== room.blockChanges || revision !== blocks.revision) return;
        while (bytes + data.length > limit && entries.size) discard(entries.keys().next().value);
        entries.set(room, { blocks, revision, data });
        bytes += data.length;
      }
    };
  }
  return { prepare, discard, get bytes() { return bytes; } };
}

export const blockCache = createBlockCache(process.env.MC_BLOCK_CACHE === '0' ? 0 : undefined);
