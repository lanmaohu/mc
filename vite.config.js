import { createMultiplayerPlugin } from './scripts/server/mpServerPlugin.js';

/**
* @type {import('vite').UserConfig}
*/
export default {
  base: './',
  plugins: [createMultiplayerPlugin()],
  build: {
    sourcemap: true
  }
}