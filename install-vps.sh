#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# 批发开单宝 · 低配 Linux VPS 一键无冲突部署脚本
# 特点：
#   1. 绝不停止、绝不修改你现有的 VPN 服务及端口
#   2. 后端仅监听本机回环 127.0.0.1（默认 38200，若被占用自动顺延）
#   3. 自动检测 80 / 443 占用情况，智能选择不冲突的 Caddy HTTPS 反向代理方案
# ==============================================================================

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOMAIN="${DOMAIN:-pos.jonhcheng.top}"
ADMIN_PASS_INPUT="${ADMIN_PASSWORD:-}"

echo "============================================================"
echo "  批发开单宝 · VPS 一键部署（自动避开现有 VPN 端口）"
echo "  安装目录: ${APP_DIR}"
echo "  绑定域名: ${DOMAIN}"
echo "============================================================"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "请使用 root 权限运行：sudo bash install-vps.sh"
  exit 1
fi

is_tcp_port_used() {
  local port="$1"
  ss -tln 2>/dev/null | awk '{print $4}' | grep -qE "(:|\\.)${port}$"
}

find_free_port() {
  for p in "$@"; do
    if ! is_tcp_port_used "$p"; then
      echo "$p"
      return 0
    fi
  done
  return 1
}

echo ""
echo "[1/6] 检查并安装基础依赖 (Node.js 22 / build-essential / PM2)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg build-essential python3 openssl sqlite3

NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
  if [[ "${NODE_MAJOR}" -lt 18 ]]; then
    NEED_NODE=1
  fi
fi

if [[ "${NEED_NODE}" -eq 1 ]]; then
  echo "  -> 安装 Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -qq nodejs
fi
echo "  -> Node.js 版本: $(node -v)"

if ! command -v pm2 >/dev/null 2>&1; then
  echo "  -> 安装 PM2..."
  npm install -g pm2 --silent
fi

echo ""
echo "[2/6] 安装后端依赖 (Express + SQLite)..."
cd "${APP_DIR}"
npm install --omit=dev --no-audit --no-fund
if [[ ! -f "${APP_DIR}/public/js/vendor/html2canvas.min.js" || ! -f "${APP_DIR}/public/js/vendor/qrcode.js" ]]; then
  echo "  -> 补全前端本地化依赖 (html2canvas & qrcode)..."
  mkdir -p "${APP_DIR}/public/js/vendor"
  npm install --no-save html2canvas qrcode-generator --no-audit --no-fund
  cp node_modules/html2canvas/dist/html2canvas.min.js public/js/vendor/html2canvas.min.js
  cp node_modules/qrcode-generator/qrcode.js public/js/vendor/qrcode.js
  npm prune --omit=dev --no-audit --no-fund
fi

echo ""
echo "[3/6] 自动选择空闲本机端口并生成 .env 配置..."
APP_PORT="$(find_free_port 38200 38201 38202 38203 38204 38205)"
if [[ -z "${APP_PORT}" ]]; then
  echo "无法找到可用的本机回环端口 (38200-38205)"
  exit 1
fi

if [[ ! -f "${APP_DIR}/.env" ]]; then
  if [[ -z "${ADMIN_PASS_INPUT}" ]]; then
    ADMIN_PASS_INPUT="$(openssl rand -base64 9 | tr -dc 'A-Za-z0-9' | head -c 10)"
  fi
  TOKEN_SECRET_GEN="$(openssl rand -hex 24)"
  cat > "${APP_DIR}/.env" <<EOF
HOST=127.0.0.1
PORT=${APP_PORT}
ADMIN_PASSWORD=${ADMIN_PASS_INPUT}
TOKEN_SECRET=${TOKEN_SECRET_GEN}
TOKEN_TTL_HOURS=720
TZ=Asia/Shanghai
COMPANY_NAME=鲜肉批发部
DEFAULT_WAREHOUSE=默认仓库
DEFAULT_SALESPERSON=老板
DEFAULT_MAKER=老板
DEFAULT_PAYMENT_ACCOUNT=默认账户
DB_PATH=data/shop.db
EOF
  echo "  -> 已生成新配置 ${APP_DIR}/.env（端口 127.0.0.1:${APP_PORT}）"
else
  APP_PORT="$(grep -E '^PORT=' "${APP_DIR}/.env" | cut -d= -f2 | tr -d '[:space:]' || echo "${APP_PORT}")"
  ADMIN_PASS_INPUT="$(grep -E '^ADMIN_PASSWORD=' "${APP_DIR}/.env" | cut -d= -f2- | tr -d '\r' || echo '见 .env 文件')"
  echo "  -> 检测到已有 .env，保留现有配置（端口 127.0.0.1:${APP_PORT}）"
fi

echo ""
echo "[4/6] 使用 PM2 常驻启动应用..."
mkdir -p "${APP_DIR}/logs" "${APP_DIR}/data"
pm2 delete wholesale-pos >/dev/null 2>&1 || true
pm2 start "${APP_DIR}/ecosystem.config.cjs"
pm2 save >/dev/null
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true

sleep 2
if curl -sf "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null; then
  echo "  -> 后端启动成功！健康检查通过 (127.0.0.1:${APP_PORT})"
else
  echo "  -> 警告：健康检查未通过，请执行 pm2 logs wholesale-pos 查看日志"
  exit 1
fi

echo ""
echo "[5/6] 检测现有 VPN 端口占用情况并配置 Caddy HTTPS 反向代理..."
PORT80_USED=0
PORT443_USED=0
is_tcp_port_used 80 && PORT80_USED=1
is_tcp_port_used 443 && PORT443_USED=1

echo "  -> TCP 80  状态: $([[ $PORT80_USED -eq 1 ]] && echo '已被占用（保留原服务不动）' || echo '空闲')"
echo "  -> TCP 443 状态: $([[ $PORT443_USED -eq 1 ]] && echo '已被占用（保留原 VPN 不动）' || echo '空闲')"

if ! command -v caddy >/dev/null 2>&1; then
  echo "  -> 安装 Caddy..."
  apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -qq
  apt-get install -y -qq caddy
  systemctl stop caddy >/dev/null 2>&1 || true
  systemctl disable caddy >/dev/null 2>&1 || true
fi

mkdir -p /etc/caddy
CADDY_POS_FILE="/etc/caddy/Caddyfile.pos"
ACCESS_URL=""
CF_NOTE=""

if [[ $PORT80_USED -eq 0 && $PORT443_USED -eq 0 ]]; then
  # 80 和 443 均空闲 -> 标准自动 HTTPS
  cat > "${CADDY_POS_FILE}" <<EOF
${DOMAIN} {
    encode gzip zstd
    reverse_proxy 127.0.0.1:${APP_PORT}
}
EOF
  PUBLIC_PORT="443"
  ACCESS_URL="https://${DOMAIN}"
  CF_NOTE="请在 Cloudflare DNS 为 ${DOMAIN} 添加 A 记录指向本机 IP（可开或关小黄云），等待 1 分钟自动签发 HTTPS 证书后即可直接访问。"
elif [[ $PORT443_USED -eq 1 && $PORT80_USED -eq 0 ]]; then
  # 443 被 VPN 占用，80 空闲 -> 80 仅做 ACME 证书验证，HTTPS 监听空闲高位端口（支持 Cloudflare 代理）
  PUBLIC_PORT="$(find_free_port 8443 2053 2083 2087 2096)"
  cat > "${CADDY_POS_FILE}" <<EOF
{
    auto_https disable_redirects
    https_port ${PUBLIC_PORT}
}

${DOMAIN}:${PUBLIC_PORT} {
    encode gzip zstd
    reverse_proxy 127.0.0.1:${APP_PORT}
}
EOF
  ACCESS_URL="https://${DOMAIN}:${PUBLIC_PORT}"
  CF_NOTE="443 端口已为你的 VPN 保留！本系统使用独立 HTTPS 端口 ${PUBLIC_PORT}（已兼容 Cloudflare 代理）。在 Cloudflare -> Rules -> Origin Rules 将 ${DOMAIN} 回源端口设为 ${PUBLIC_PORT} 后，即可免端口号直接访问 https://${DOMAIN}。"
else
  # 80 和 443 均被占用 -> 使用独立非冲突 HTTPS 端口 + 内置证书（配合 Cloudflare 橙色云朵 Full 模式）
  PUBLIC_PORT="$(find_free_port 8443 2053 2083 2087 2096)"
  INTERNAL_HTTP_PORT="$(find_free_port 38080 38081 38082 38083)"
  cat > "${CADDY_POS_FILE}" <<EOF
{
    auto_https off
    http_port ${INTERNAL_HTTP_PORT}
    https_port ${PUBLIC_PORT}
}

https://${DOMAIN}:${PUBLIC_PORT} {
    tls internal
    encode gzip zstd
    reverse_proxy 127.0.0.1:${APP_PORT}
}
EOF
  ACCESS_URL="https://${DOMAIN}:${PUBLIC_PORT}"
  CF_NOTE="80/443 均已为原有服务保留！本系统监听独立 HTTPS 端口 ${PUBLIC_PORT}。请在 Cloudflare：① 添加 A 记录 ${DOMAIN} 并开启【橙色云朵代理】；② SSL/TLS 设为【Full（完全）】；③（可选）在 Rules -> Origin Rules 将 ${DOMAIN} 回源端口设为 ${PUBLIC_PORT}，手机即可直接访问 https://${DOMAIN}。"
fi

# 使用独立的 systemd 服务 caddy-pos，绝对不干扰系统原有 caddy/nginx/vpn
cat > /etc/systemd/system/caddy-pos.service <<EOF
[Unit]
Description=Caddy Reverse Proxy for Wholesale POS
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
User=root
ExecStart=/usr/bin/caddy run --environ --config ${CADDY_POS_FILE} --adapter caddyfile
ExecReload=/usr/bin/caddy reload --config ${CADDY_POS_FILE} --adapter caddyfile --force
TimeoutStopSec=5s
LimitNOFILE=1048576
PrivateTmp=true
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable caddy-pos >/dev/null 2>&1
systemctl restart caddy-pos

# 若启用了 ufw 防火墙，自动放行所需端口
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${PUBLIC_PORT}/tcp" >/dev/null 2>&1 || true
  if [[ $PORT80_USED -eq 0 ]]; then
    ufw allow 80/tcp >/dev/null 2>&1 || true
  fi
fi

echo ""
echo "[6/6] 部署完成！"
echo "============================================================"
echo "  访问地址:   ${ACCESS_URL}"
echo "  管理员密码: ${ADMIN_PASS_INPUT}"
echo "  后端监听:   127.0.0.1:${APP_PORT} (PM2: wholesale-pos)"
echo "  反向代理:   caddy-pos (监听端口 ${PUBLIC_PORT}，未触动原有 VPN)"
echo "  配置文件:   ${APP_DIR}/.env"
echo "------------------------------------------------------------"
echo "  Cloudflare 提示:"
echo "  ${CF_NOTE}"
echo "============================================================"
