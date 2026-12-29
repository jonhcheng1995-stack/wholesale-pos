const express = require('express');
const { db, hashPassword, seedStarterDataForUser } = require('../db');
const { formatUserPublic } = require('../middleware/auth');

const router = express.Router();

// Admin: list all accounts with isolated data counts
router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.active, u.company_name,
              u.default_warehouse, u.default_salesperson, u.default_maker,
              u.default_payment_account, u.created_at,
              (SELECT COUNT(*) FROM products p WHERE p.user_id = u.id) AS product_count,
              (SELECT COUNT(*) FROM customers c WHERE c.user_id = u.id) AS customer_count,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count
       FROM users u
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.id DESC`
    )
    .all();

  const items = rows.map((r) => ({
    ...formatUserPublic(r),
    stats: {
      products: r.product_count,
      customers: r.customer_count,
      orders: r.order_count,
    },
  }));

  res.json({ items });
});

// Admin: create new independent shop account
router.post('/', (req, res) => {
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const companyName = String(body.companyName || '').trim() || `${username}批发部`;
  const defaultWarehouse = String(body.defaultWarehouse || '').trim() || '默认仓库';
  const defaultSalesperson = String(body.defaultSalesperson || '').trim() || '老板';
  const defaultMaker = String(body.defaultMaker || '').trim() || '老板';
  const defaultPaymentAccount = String(body.defaultPaymentAccount || '').trim() || '默认账户';
  const seedDemo = body.seedDemo !== false;

  if (!username || username.length < 2 || username.length > 32) {
    return res.status(400).json({ error: '登录账号长度需在 2~32 位之间' });
  }
  if (/\s/.test(username)) {
    return res.status(400).json({ error: '登录账号不能包含空格' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: '初始密码长度不能少于 4 位' });
  }

  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
    .get(username);
  if (dup) {
    return res.status(409).json({ error: `账号「${username}」已存在` });
  }

  const info = db
    .prepare(
      `INSERT INTO users (
        username, password_hash, role, active,
        company_name, default_warehouse, default_salesperson, default_maker, default_payment_account
      ) VALUES (?, ?, 'user', 1, ?, ?, ?, ?, ?)`
    )
    .run(
      username,
      hashPassword(password),
      companyName,
      defaultWarehouse,
      defaultSalesperson,
      defaultMaker,
      defaultPaymentAccount
    );

  const newUserId = info.lastInsertRowid;
  seedStarterDataForUser(newUserId, seedDemo);

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId);
  return res.status(201).json({
    item: {
      ...formatUserPublic(created),
      stats: {
        products: db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE user_id = ?').get(newUserId).cnt,
        customers: db.prepare('SELECT COUNT(*) AS cnt FROM customers WHERE user_id = ?').get(newUserId).cnt,
        orders: 0,
      },
    },
  });
});

// Admin: update account status, shop name, or reset password
router.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的账号 ID' });
  }

  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: '账号不存在' });
  }

  const body = req.body || {};
  const companyName = String(body.companyName ?? existing.company_name).trim() || existing.company_name;
  const active = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;
  const newPassword = typeof body.password === 'string' ? body.password : '';

  if (existing.id === req.user.id && active === 0) {
    return res.status(400).json({ error: '不能停用当前正在使用的管理员账号' });
  }
  if (newPassword && newPassword.length < 4) {
    return res.status(400).json({ error: '重置密码长度不能少于 4 位' });
  }

  const shouldBumpToken = Boolean(newPassword) || active !== existing.active;

  if (newPassword) {
    db.prepare(
      `UPDATE users
       SET company_name = ?,
           active = ?,
           password_hash = ?,
           token_version = token_version + 1,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(companyName, active, hashPassword(newPassword), id);
  } else {
    db.prepare(
      `UPDATE users
       SET company_name = ?,
           active = ?,
           token_version = token_version + ?,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(companyName, active, shouldBumpToken ? 1 : 0, id);
  }

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return res.json({ item: formatUserPublic(updated) });
});

// Admin: delete non-admin account and all its isolated data
router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的账号 ID' });
  }

  const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: '账号不存在' });
  }
  if (existing.id === req.user.id || existing.role === 'admin') {
    return res.status(400).json({ error: '不能删除管理员账号' });
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM orders WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM products WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM customers WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  });
  tx();

  return res.json({ ok: true });
});

module.exports = router;
