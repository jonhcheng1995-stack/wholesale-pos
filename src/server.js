const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });

if (!process.env.TZ) {
  process.env.TZ = 'Asia/Shanghai';
}

const express = require('express');
const { db, dbPath } = require('./db');
const { requireAuth, requireAdmin } = require('./middleware/auth');
const { router: authRouter } = require('./routes/auth');
const productsRouter = require('./routes/products');
const customersRouter = require('./routes/customers');
const ordersRouter = require('./routes/orders');
const usersRouter = require('./routes/users');
const aiRouter = require('./routes/ai');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(express.json({ limit: '8mb' }));

// Basic lightweight security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Health endpoint for monitoring / reverse proxy checks
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Auth & profile routes
app.use('/api/auth', authRouter);

// Protected tenant-isolated business routes
app.use('/api/products', requireAuth, productsRouter);
app.use('/api/customers', requireAuth, customersRouter);
app.use('/api/orders', requireAuth, ordersRouter);
app.use('/api/ai', requireAuth, aiRouter);

// Admin-only multi-account management routes
app.use('/api/users', requireAuth, requireAdmin, usersRouter);

// Unknown API routes return JSON 404
app.use('/api', (req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

// Static frontend files (single-process hosting)
const publicDir = path.resolve(__dirname, '../public');
app.use(
  express.static(publicDir, {
    etag: true,
    maxAge: '7d',
    setHeaders: (res, filePath) => {
      const isImmutableVendor =
        filePath.includes(`${path.sep}vendor${path.sep}`) ||
        filePath.includes(`${path.sep}icons${path.sep}`);
      if (!isImmutableVendor) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

// SPA fallback for client-side routes
app.get('*', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Global error handler
app.use((err, req, res, _next) => {
  console.error('[Server Error]', err);
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: '请求 JSON 格式错误' });
  }
  return res.status(500).json({ error: '服务器内部错误，请稍后重试' });
});

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 38200);

const server = app.listen(PORT, HOST, () => {
  console.log(`[wholesale-pos] Listening on http://${HOST}:${PORT}`);
  console.log(`[wholesale-pos] SQLite DB: ${dbPath}`);
});

function shutdown(signal) {
  console.log(`[wholesale-pos] Received ${signal}, shutting down...`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore close error
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
