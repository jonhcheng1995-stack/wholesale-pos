const express = require('express');
const { db, hashPassword, verifyPasswordHash } = require('../db');
const {
  issueToken,
  requireAuth,
  formatUserPublic,
  formatUserConfig,
} = require('../middleware/auth');

const router = express.Router();

// Simple in-memory rate limiter for login brute-force protection
const loginAttempts = new Map();
const MAX_ATTEMPTS = 12;
const WINDOW_MS = 10 * 60 * 1000;

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

router.post('/login', (req, res) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const record = loginAttempts.get(ip);

  if (record && now - record.firstAt < WINDOW_MS && record.count >= MAX_ATTEMPTS) {
    return res.status(429).json({ error: '登录尝试次数过多，请 10 分钟后再试' });
  }

  const rawUsername = req.body && typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const username = rawUsername || (process.env.ADMIN_USERNAME || 'admin').trim();
  const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';

  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1')
    .get(username);

  if (!user || !verifyPasswordHash(password, user.password_hash)) {
    if (!record || now - record.firstAt >= WINDOW_MS) {
      loginAttempts.set(ip, { count: 1, firstAt: now });
    } else {
      record.count += 1;
    }
    return res.status(401).json({ error: '账号或密码错误' });
  }

  if (!user.active) {
    return res.status(403).json({ error: '该账号已被管理员停用，请联系管理员' });
  }

  loginAttempts.delete(ip);
  const { token, expiresAt } = issueToken(user);
  return res.json({
    token,
    expiresAt,
    user: formatUserPublic(user),
    config: formatUserConfig(user),
  });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({
    authenticated: true,
    expiresAt: req.tokenExp,
    user: formatUserPublic(req.user),
    config: formatUserConfig(req.user),
  });
});

// Self-service shop settings update (each independent shop customizes its own receipt header & defaults)
router.put('/profile', requireAuth, (req, res) => {
  const body = req.body || {};
  const companyName = String(body.companyName ?? req.user.company_name).trim();
  const defaultWarehouse = String(body.defaultWarehouse ?? req.user.default_warehouse).trim() || '默认仓库';
  const defaultSalesperson = String(body.defaultSalesperson ?? req.user.default_salesperson).trim() || '老板';
  const defaultMaker = String(body.defaultMaker ?? req.user.default_maker).trim() || '老板';
  const defaultPaymentAccount =
    String(body.defaultPaymentAccount ?? req.user.default_payment_account).trim() || '默认账户';

  if (!companyName) {
    return res.status(400).json({ error: '小票抬头店铺名不能为空' });
  }

  db.prepare(
    `UPDATE users
     SET company_name = ?,
         default_warehouse = ?,
         default_salesperson = ?,
         default_maker = ?,
         default_payment_account = ?,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(
    companyName,
    defaultWarehouse,
    defaultSalesperson,
    defaultMaker,
    defaultPaymentAccount,
    req.user.id
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({
    user: formatUserPublic(updated),
    config: formatUserConfig(updated),
  });
});

// Self-service password change
router.put('/password', requireAuth, (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (newPassword.length < 4) {
    return res.status(400).json({ error: '新密码长度不能少于 4 位' });
  }

  const fullUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!fullUser || !verifyPasswordHash(currentPassword, fullUser.password_hash)) {
    return res.status(400).json({ error: '原密码不正确' });
  }

  db.prepare(
    `UPDATE users
     SET password_hash = ?,
         token_version = token_version + 1,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(hashPassword(newPassword), req.user.id);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const { token, expiresAt } = issueToken(updated);
  return res.json({
    ok: true,
    token,
    expiresAt,
  });
});

module.exports = { router };
