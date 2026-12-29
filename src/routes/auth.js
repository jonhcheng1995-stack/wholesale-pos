const express = require('express');
const { verifyPassword, issueToken, requireAuth } = require('../middleware/auth');

const router = express.Router();

// Simple in-memory rate limiter for login brute-force protection
const loginAttempts = new Map();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60 * 1000;

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function getShopConfig() {
  return {
    companyName: process.env.COMPANY_NAME || '鲜肉批发部',
    defaultWarehouse: process.env.DEFAULT_WAREHOUSE || '默认仓库',
    defaultSalesperson: process.env.DEFAULT_SALESPERSON || '老板',
    defaultMaker: process.env.DEFAULT_MAKER || '老板',
    defaultPaymentAccount: process.env.DEFAULT_PAYMENT_ACCOUNT || '默认账户',
  };
}

router.post('/login', (req, res) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const record = loginAttempts.get(ip);

  if (record && now - record.firstAt < WINDOW_MS && record.count >= MAX_ATTEMPTS) {
    return res.status(429).json({ error: '尝试次数过多，请 10 分钟后再试' });
  }

  const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';
  if (!verifyPassword(password)) {
    if (!record || now - record.firstAt >= WINDOW_MS) {
      loginAttempts.set(ip, { count: 1, firstAt: now });
    } else {
      record.count += 1;
    }
    return res.status(401).json({ error: '管理员密码错误' });
  }

  loginAttempts.delete(ip);
  const { token, expiresAt } = issueToken();
  return res.json({
    token,
    expiresAt,
    config: getShopConfig(),
  });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({
    authenticated: true,
    expiresAt: req.user.exp,
    config: getShopConfig(),
  });
});

module.exports = { router, getShopConfig };
