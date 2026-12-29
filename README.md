# 批发开单宝（轻量手机 PWA 批发销售开单系统）

一套面向低配 Linux VPS（512MB~1GB 内存即可流畅运行）设计的手机端优先（Mobile-First）PWA 批发开单系统，风格参考“秦丝生意通”核心流程。

- **极致轻量**：单进程 `Node.js (Express)` + `SQLite (better-sqlite3)`，直接托管静态前端，日常内存占用约 40MB~70MB。
- **零外部 CDN 依赖**：已将 `html2canvas` 与 `qrcode-generator` 打包至 `public/js/vendor/`，弱网/国内网络均可秒开并生成热敏小票长图和二维码。
- **完整 PWA**：内置 `manifest.json`、`sw.js`、PNG 图标，支持 iOS Safari / Android Chrome “添加到主屏幕”全屏使用。
- **A4 横版标准销售单**：完整黑框 7 列商品表、人民币大写金额、制单/销售/复核/客户签字栏、核对二维码、高清 `1920px` 横版 PNG 图片导出（微信转发清晰）与 `@page { size: A4 landscape; }` 直接横打。
- **AI 拍照 / 微信截图识单**：接入官方 `@google/genai` SDK（默认 `gemini-helium`，兼容通义千问 / 豆包 / 硅基流动等 OpenAI 兼容视觉接口），自动压缩手机照片并结合当前店铺商品库/客户库模糊匹配，识别后一键核对并填入快速开单页。
- **多商户独立账号**：支持超级管理员在网页端「我的 -> 独立商户账号管理」中开通/停用/重置密码/删除其他独立账号；每个账号拥有完全隔离的商品库、客户库、销售单据、营业额汇总和专属单据抬头，数据互不可见。
- **安全保护**：密码采用 Node.js 原生 `scrypt` 加盐哈希存储，后端签发 HMAC-SHA256 Token 并支持密码变更/停用即时吊销登录态，内置登录防爆破限流。

---

## 目录结构

```text
wholesale-pos/
├── .env.example          # 环境变量配置模板
├── .gitignore
├── Caddyfile             # 极简 HTTPS 反向代理配置（含避开 VPN 端口方案）
├── deploy-check.sh       # VPS 端口冲突检查脚本
├── ecosystem.config.cjs  # PM2 低内存常驻配置
├── package.json
├── data/
│   └── shop.db           # 首次启动自动创建并写入测试商品/客户
├── src/
│   ├── server.js         # Express 入口（API + 托管 public/ 静态资源）
│   ├── db.js             # SQLite 初始化（WAL 模式 + 自动建表 + 种子数据）
│   ├── middleware/
│   │   └── auth.js       # 管理员密码校验与 Token 鉴权中间件
│   └── routes/
│       ├── auth.js       # 登录与店铺默认配置接口
│       ├── products.js   # 商品管理 CRUD 接口
│       ├── customers.js  # 客户管理 CRUD 接口
│       └── orders.js     # 开单（生成 XS 单号）、历史搜索、今日/本月汇总接口
└── public/
    ├── index.html        # 手机端 SPA 主页面（开单/商品/客户/历史/小票预览）
    ├── manifest.json     # PWA 清单
    ├── sw.js             # Service Worker 离线缓存框架
    ├── icons/            # 192x192 / 512x512 PWA 图标
    ├── css/
    │   └── style.css     # 高对比度大按钮样式 + @media print 热敏打印样式
    └── js/
        ├── api.js        # 带 Token 校验的请求封装
        ├── app.js        # 全部前端交互、小票二维码绘制、长图导出逻辑
        └── vendor/       # 本地化 html2canvas.min.js 与 qrcode.js
```

---

## 一、本地运行

需要 **Node.js 18+**（推荐 Node 20 / 22 LTS）：

```bash
# 1. 进入项目目录并安装依赖
cd wholesale-pos
npm install

# 2. 复制配置文件并修改管理员密码
cp .env.example .env
# 编辑 .env，务必修改 ADMIN_PASSWORD 与 TOKEN_SECRET

# 3. 启动服务（自动初始化 data/shop.db 与测试商品）
npm start
```

启动后浏览器访问 `http://127.0.0.1:38200`（默认测试密码为 `admin123`）。

---

## 二、低配 Linux 服务器（VPS）部署 + PM2 常驻

假设将项目放在 `/opt/wholesale-pos`：

```bash
# 1. 安装基础编译工具（better-sqlite3 若无预编译包时使用）与 Node.js 22
apt-get update && apt-get install -y build-essential python3 curl
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs

# 2. 安装 PM2
npm install -g pm2

# 3. 上传代码到 /opt/wholesale-pos 后安装生产依赖
cd /opt/wholesale-pos
npm install --omit=dev

# 4. 配置环境变量（修改密码、店铺名称与安全密钥）
cp .env.example .env
nano .env

# 5. 检查现有 VPN 占用端口，确认 38200 空闲
chmod +x deploy-check.sh && ./deploy-check.sh

# 6. 使用 PM2 常驻启动（已限制内存上限，防止低配机 OOM）
mkdir -p logs
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

常用 PM2 运维命令：

```bash
pm2 status                    # 查看运行状态与内存占用
pm2 logs wholesale-pos        # 查看实时日志
pm2 restart wholesale-pos     # 修改 .env 后重启生效
```

---

## 三、HTTPS 反向代理与避开现有 VPN 端口（`jonhcheng.top`）

后端默认仅监听 **`127.0.0.1:38200`**，不会与任何公网 VPN 端口冲突。对外 HTTPS 访问请根据你 VPS 上 VPN 实际占用的端口二选一：

### 情况 1：VPN 未占用 TCP 80 / 443 端口（如 WireGuard、Hysteria2 UDP、或自定义高位端口）

1. 在 Cloudflare DNS 中为 `jonhcheng.top` 添加一条 A 记录：`pos` -> 你的 VPS IP（可开启或关闭代理）。
2. 安装 Caddy：
   ```bash
   apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
   apt-get update && apt-get install -y caddy
   ```
3. 将本项目中的 `Caddyfile` 复制到 `/etc/caddy/Caddyfile`，重启 Caddy：
   ```bash
   cp /opt/wholesale-pos/Caddyfile /etc/caddy/Caddyfile
   systemctl reload caddy
   ```
4. 手机浏览器直接访问 `https://pos.jonhcheng.top`！

### 情况 2：VPN 已经占用了 TCP 443 端口（如 Xray/VLESS Reality、Trojan、sing-box）

千万不要强行停止原有 VPN，推荐使用以下两种**零冲突方案**之一：

- **方案 2A（Caddy 监听 8443 + Cloudflare 代理，最省事）**
  1. 编辑 `/etc/caddy/Caddyfile`，注释掉方案 A，启用文件中的 **方案 B（监听 `8443` 端口）** 并放行防火墙 TCP `8443`。
  2. 在 Cloudflare DNS 添加 A 记录 `pos` -> 你的 VPS IP，并**开启橙色云朵（Proxied）**。
  3. 方式① 直接手机访问 `https://pos.jonhcheng.top:8443`；
     方式② 在 Cloudflare 控制台 -> `Rules` -> `Origin Rules` 添加一条规则：当主机名等于 `pos.jonhcheng.top` 时，重写目标端口为 `8443`，即可无端口号直接访问 `https://pos.jonhcheng.top`！

- **方案 2B（Cloudflare Tunnel，完全不开任何公网入站端口）**
  1. 在 VPS 安装 `cloudflared`，将 `pos.jonhcheng.top` 指向 `http://127.0.0.1:38200`。
  2. 完全不占用 80/443 或任何额外端口，与任何 VPN 100% 隔离。

---

## 四、手机端 PWA 安装方式

- **iPhone (Safari)**：打开 `https://pos.jonhcheng.top` -> 点击底部“分享”按钮 -> 选择 **“添加到主屏幕”**，即可像原生 App 一样全屏快速开单。
- **Android (Chrome / Edge)**：打开网址 -> 点击右上角菜单 -> **“安装应用” / “添加到主屏幕”**。

---

## 五、数据备份

所有商品、客户与销售单据均保存在单个文件 `data/shop.db` 中。建议每日通过 cron 备份：

```bash
# 使用 sqlite3 安全热备（不会损坏正在写入的 WAL 数据库）
sqlite3 /opt/wholesale-pos/data/shop.db ".backup '/root/backups/shop_$(date +%F).db'"
```
