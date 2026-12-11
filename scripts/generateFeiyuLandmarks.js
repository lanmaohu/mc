// Regenerate the production candidate from the same seed-0 terrain used by the browser.
import { EventEmitter } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Texture, TextureLoader } from 'three';
import { createServer as createViteServer } from 'vite';
import { buildFeiyuLandmarkPlan, parseFeiyuBlueprint } from './feiyuLandmarkLayout.js';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
  throw new Error('Usage: node scripts/generateFeiyuLandmarks.js [--check]');
}
const candidate = new URL('./server/feiyuLandmarkPlan.json', import.meta.url);
const root = process.cwd();
const source = await readFile(path.join(root, 'docs/feiyu-web/blueprint.csv'), 'utf8');
const vite = await createViteServer({
  root,
  configFile: false,
  server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
});
const originalLoad = TextureLoader.prototype.load;
const originalDocument = globalThis.document;
try {
  TextureLoader.prototype.load = () => new Texture();
  const { World } = await vite.ssrLoadModule('/scripts/world.js');
  globalThis.document = { addEventListener() {} };
  const world = new World();
  if (world.params.seed !== 0 || world.chunkSize.height !== 32) {
    throw new Error('Re-audit the default terrain before updating the Feiyu landmark candidate');
  }
  const plan = buildFeiyuLandmarkPlan(parseFeiyuBlueprint(source), world.getTerrainBlockId.bind(world));
  const json = JSON.stringify(plan) + '\n';
  if (args[0] === '--check') {
    if (await readFile(candidate, 'utf8') !== json) throw new Error('Feiyu landmark manifest differs from the current blueprint or terrain');
  } else {
    await writeFile(candidate, json);
  }
  console.log(`${plan.sites.length} sites, ${plan.blocks.length} writes and ${plan.clearance.length} guarded air cells`);
} finally {
  TextureLoader.prototype.load = originalLoad;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  await vite.close();
}
