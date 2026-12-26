import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

export function writeRoomSaveAtomic(filePath, payload, { expectedContents } = {}) {
  const tempPath = `${filePath}.tmp.${process.pid}.${randomUUID()}`;
  try {
    fs.writeFileSync(tempPath, Buffer.isBuffer(payload) ? payload : JSON.stringify(payload), { encoding: 'utf8', flag: 'wx' });
    if (expectedContents !== undefined && fs.readFileSync(filePath, 'utf8') !== expectedContents) {
      throw new Error('Room save changed during installation. Stop active writers before retrying.');
    }
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Keep the original error if the temporary file also cannot be removed.
    }
    throw error;
  }
}
