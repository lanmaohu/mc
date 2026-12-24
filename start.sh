#!/usr/bin/env bash
set -e

echo "🎮 正在配置并启动西游双人联机游戏 (huyufei.cn)..."

# 1. 检测 Node.js 环境，若无则自动安装
if ! command -v node >/dev/null 2>&1; then
  echo "📦 未检测到 Node.js，正在自动安装 Node.js 22..."
  if command -v apt-get >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
  elif command -v yum >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | sudo bash -
    sudo yum install -y nodejs
  fi
fi

echo "✅ Node.js 版本: $(node -v)"

node -e "require('node:sqlite')" || { echo '需要支持 SQLite 的 Node.js 22.13 或更新版本'; exit 1; }
if ! node -e "require('@node-rs/argon2')" 2>/dev/null; then
  npm ci --include=dev
fi

# 2. 首次部署时构建生产服务需要的页面
if [ ! -f "dist/index.html" ] || [ ! -f "dist/preview.html" ]; then
  if [ ! -x "node_modules/.bin/vite" ]; then
    echo "📦 正在安装构建依赖..."
    npm ci --include=dev
  fi
  npm run build
fi

# 3. 停止旧的可能占用的 80 端口进程
if command -v fuser >/dev/null 2>&1; then
  sudo fuser -k 80/tcp 2>/dev/null || true
fi

# 4. 后台常驻启动游戏
sudo PORT=80 nohup node server.js > game.log 2>&1 &

echo "=========================================================="
echo "🎉 游戏已成功在腾讯云后台启动运行！"
echo "🌐 监听端口: 80 (标准 HTTP 网页端口，无需输冒号和端口号)"
echo "🔗 域名访问: http://huyufei.cn"
echo "🔗 二级域名: http://mc.huyufei.cn (或 http://game.huyufei.cn)"
echo "📝 查看实时运行日志: tail -f game.log"
echo "=========================================================="
