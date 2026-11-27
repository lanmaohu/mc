import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachMultiplayerWebSocket } from './scripts/server/mpServerPlugin.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.join(__dirname, 'dist');
const ROOT_DIR = __dirname;
const PORT = Number(process.env.PORT || 80);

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

function safeResolve(reqUrl) {
  let pathname = decodeURIComponent(new URL(reqUrl, `http://localhost:${PORT}`).pathname);
  if (pathname === '/') {
    pathname = '/index.html';
  }

  // 1. 先尝试在 dist 目录查找
  const distPath = path.normalize(path.join(DIST_DIR, pathname));
  if (distPath.startsWith(DIST_DIR) && fs.existsSync(distPath) && fs.statSync(distPath).isFile()) {
    return distPath;
  }

  // 2. 检查 preview.html 或静态资源是否在根目录/public
  const rootPath = path.normalize(path.join(ROOT_DIR, pathname));
  if (rootPath.startsWith(ROOT_DIR) && fs.existsSync(rootPath) && fs.statSync(rootPath).isFile()) {
    return rootPath;
  }

  // 3. SPA 兜底：如果是页面跳转，返回 index.html
  const fallback = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(fallback)) {
    return fallback;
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

  const filePath = safeResolve(req.url);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found - 请先执行 npm run build');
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
mpService = attachMultiplayerWebSocket(server);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(`🎮 西游双人联机服务已在生产模式启动！`);
  console.log(`🌐 监听端口: ${PORT}`);
  console.log(`🔗 本地访问: http://localhost:${PORT}/`);
  console.log(`🔗 域名访问: http://huyufei.cn (需解析到本机公网 IP)`);
  console.log(`⚔️ 3D 展台: http://localhost:${PORT}/preview.html`);
  console.log(`=======================================================`);
});
