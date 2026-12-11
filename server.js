import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachMultiplayerWebSocket } from './scripts/server/mpServerPlugin.js';

const APP_DIR = fs.realpathSync(path.dirname(fileURLToPath(import.meta.url)));
const STATIC_DIRS = [path.join(APP_DIR, 'dist'), path.join(APP_DIR, 'public')];
const PORT = Number(process.env.PORT || 80);
const installFeiyuLandmarks = process.env.MC_INSTALL_FEIYU_LANDMARKS === '1';
if (installFeiyuLandmarks && !path.isAbsolute(process.env.MC_SAVE_DIR ?? '')) {
  throw new Error('MC_SAVE_DIR must be the absolute active save directory to install Feiyu landmarks.');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

function resolveStaticFile(reqUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(reqUrl.split('?', 1)[0]);
  } catch {
    return null;
  }
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\') ||
      pathname.includes('\0') || pathname.split('/').some((part) => part.startsWith('.'))) {
    return null;
  }

  const filename = pathname === '/' ? 'index.html' : pathname.slice(1);
  for (const directory of STATIC_DIRS) {
    try {
      const filePath = fs.realpathSync(path.resolve(directory, filename));
      const relative = path.relative(directory, filePath);
      if (path.isAbsolute(relative) || relative.split(path.sep).some((part) => part.startsWith('.'))) continue;
      if (fs.statSync(filePath).isFile()) return filePath;
    } catch {
      // The path may exist in the next public directory.
    }
  }

  return null;
}

let mpService = null;

const server = http.createServer((req, res) => {
  // CORS 和基本头
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (mpService?.handleHttpRequest(req, res)) {
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain' });
    res.end('Method Not Allowed');
    return;
  }

  const filePath = resolveStaticFile(req.url);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  // 缓存控制：带哈希的资产强缓存 1 年，html 不缓存以保证即时更新
  const isHtml = ext === '.html';
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', isHtml ? 'no-cache' : 'public, max-age=31536000, immutable');

  if (req.method === 'HEAD') {
    res.writeHead(200);
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal Server Error');
    }
  });
  stream.pipe(res);
});

// 挂载 WebSocket 多人联机与云端存档服务
mpService = attachMultiplayerWebSocket(server, { installFeiyuLandmarks });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(`🎮 西游双人联机服务已在生产模式启动！`);
  console.log(`🌐 监听端口: ${PORT}`);
  console.log(`🔗 本地访问: http://localhost:${PORT}/`);
  console.log(`🔗 域名访问: http://huyufei.cn (需解析到本机公网 IP)`);
  console.log(`⚔️ 3D 展台: http://localhost:${PORT}/preview.html`);
  console.log(`=======================================================`);
});
