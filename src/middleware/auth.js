const crypto = require('crypto');
const { db } = require('../db');

function getTokenSecret() {
  if (process.env.TOKEN_SECRET && process.env.TOKEN_SECRET.trim().length >= 8) {
    return process.env.TOKEN_SECRET.trim();
  }
  const fallback = String(process.env.ADMIN_PASSWORD || 'admin123');
  return crypto
    .createHash('sha256')
    .update(`wholesale-pos-secret:${fallback}`)
    .digest('hex');
}

function getTokenTtlMs() {
  const hours = Number(process.env.TOKEN_TTL_HOURS || 720);
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : 720;
  return safeHours * 3600 * 1000;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'POS' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', getTokenSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function issueToken(user) {
  const now = Date.now();
  const exp = now + getTokenTtlMs();
  return {
    token: signToken({
      uid: user.id,
      username: user.username,
      role: user.role,
      tv: user.token_version,
      iat: now,
      exp,
    }),
    expiresAt: exp,
  };
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(`${header}.${payload}`)
    .digest('base64url');

  if (!safeEqual(sig, expectedSig)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (
      !decoded ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp ||
      !Number.isInteger(decoded.uid)
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function formatUserPublic(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    active: Boolean(user.active),
    companyName: user.company_name,
    defaultWarehouse: user.default_warehouse,
    defaultSalesperson: user.default_salesperson,
    defaultMaker: user.default_maker,
    defaultPaymentAccount: user.default_payment_account,
    createdAt: user.created_at,
  };
}

function formatUserConfig(user) {
  return {
    companyName: user.company_name || '批发部',
    defaultWarehouse: user.default_warehouse || '默认仓库',
    defaultSalesperson: user.default_salesperson || '老板',
    defaultMaker: user.default_maker || '老板',
    defaultPaymentAccount: user.default_payment_account || '默认账户',
  };
}

const getUserByIdStmt = db.prepare(
  `SELECT id, username, role, active, token_version,
          company_name, default_warehouse, default_salesperson,
          default_maker, default_payment_account, created_at
   FROM users WHERE id = ?`
);

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  let token = '';
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.headers['x-auth-token']) {
    token = String(req.headers['x-auth-token']).trim();
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({ error: '登录已失效，请重新登录' });
  }

  const user = getUserByIdStmt.get(decoded.uid);
  if (!user) {
    return res.status(401).json({ error: '账号不存在，请重新登录' });
  }
  if (!user.active) {
    return res.status(401).json({ error: '该账号已被管理员停用' });
  }
  if (user.token_version !== decoded.tv) {
    return res.status(401).json({ error: '密码已变更，请重新登录' });
  }

  req.user = user;
  req.tokenExp = decoded.exp;
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员可执行此操作' });
  }
  return next();
}

module.exports = {
  issueToken,
  verifyToken,
  requireAuth,
  requireAdmin,
  formatUserPublic,
  formatUserConfig,
};
