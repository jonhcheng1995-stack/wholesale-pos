#!/usr/bin/env bash
set -euo pipefail

echo "=== 1. 检查当前 VPS 已占用端口（识别现有 VPN 端口） ==="
ss -tulpn | grep -E 'LISTEN|UNCONN' || true

echo ""
echo "=== 2. 检查推荐端口是否空闲 ==="
for p in 80 443 8443 2053 38200; do
  if ss -tln | awk '{print $4}' | grep -qE "(:|\\.)${p}$"; then
    echo "  [已占用] TCP 端口 ${p}"
  else
    echo "  [空闲可用] TCP 端口 ${p}"
  fi
done

echo ""
echo "=== 建议 ==="
echo "- Node.js 后端默认监听 127.0.0.1:38200（仅本机回环），不会与任何公网 VPN 端口冲突。"
echo "- 若 TCP 80 和 443 均空闲：直接使用 Caddyfile 中的【方案 A】即可。"
echo "- 若 TCP 443 已被 VPN 占用：请使用 Caddyfile 中的【方案 B】（8443 或 2053 + Cloudflare Origin Rule）或 Cloudflare Tunnel。"
