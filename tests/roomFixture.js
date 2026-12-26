// Legacy gameplay protocol fixtures exercise the room in isolation. Production always attaches accountAccess.
import { attachMultiplayerWebSocket as attach } from '../scripts/server/mpServerPlugin.js';
export const attachMultiplayerWebSocket = (server, options) => attach(server, {
  defaultMode: 'freeplay', ...options, accessFactory: () => null
});
