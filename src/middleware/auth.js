const crypto = require('crypto');

function getAdminPassword() {
  return String(process.env.ADMIN_PASSWORD || 'admin123');
}

function getTokenSecret() {
  if (process.env.TOKEN_SECRET && process.env.TOKEN_SECRET.trim().length >= 8) {
    return process.env.TOKEN_SECRET.trim();
  }
  return crypto
    .createHash('sha256')
    .update(`wholesale-pos-secret:${getAdminPassword()}`)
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

function verifyPassword(inputPassword) {
  return safeEqual(String(inputPassword || ''), getAdminPassword());
}

function signToken(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'POS' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', getTokenSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function issueToken() {
  const now = Date.now();
  const exp = now + getTokenTtlMs();
  // Include a short password fingerprint so changing ADMIN_PASSWORD invalidates old tokens
  const pwHash = crypto
    .createHash('sha256')
    .update(getAdminPassword())
    .digest('hex')
    .slice(0, 12);
  return {
    token: signToken({ sub: 'admin', iat: now, exp, p: pwHash }),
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
    if (!decoded || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) {
      return null;
    }
    const pwHash = crypto
      .createHash('sha256')
      .update(getAdminPassword())
      .digest('hex')
      .slice(0, 12);
    if (decoded.p !== pwHash) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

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
    return res.status(401).json({ error: '登录已失效，请重新输入密码登录' });
  }
  req.user = decoded;
  return next();
}

module.exports = {
  verifyPassword,
  issueToken,
  verifyToken,
  requireAuth,
};
