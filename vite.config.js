import { fileURLToPath } from 'node:url';
import { createMultiplayerPlugin } from './scripts/server/mpServerPlugin.js';

/**
* @type {import('vite').UserConfig}
*/
export default {
  base: './',
  plugins: [createMultiplayerPlugin()],
  build: {
    sourcemap: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        preview: fileURLToPath(new URL('./preview.html', import.meta.url))
      }
    }
  }
};
