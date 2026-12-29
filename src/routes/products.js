const express = require('express');
const { db } = require('../db');

const router = express.Router();

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// List / search products belonging to current user
router.get('/', (req, res) => {
  const userId = req.user.id;
  const q = String(req.query.q || '').trim();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `SELECT id, code, name, default_price, created_at, updated_at
         FROM products
         WHERE user_id = ? AND (code LIKE ? OR name LIKE ?)
         ORDER BY code ASC, id ASC`
      )
      .all(userId, like, like);
  } else {
    rows = db
      .prepare(
        `SELECT id, code, name, default_price, created_at, updated_at
         FROM products
         WHERE user_id = ?
         ORDER BY code ASC, id ASC`
      )
      .all(userId);
  }
  res.json({ items: rows });
});

// Create product for current user
router.post('/', (req, res) => {
  const userId = req.user.id;
  const code = String(req.body?.code || '').trim();
  const name = String(req.body?.name || '').trim();
  const rawPrice = Number(req.body?.default_price ?? 0);

  if (!code) {
    return res.status(400).json({ error: '请输入商品编号' });
  }
  if (!name) {
    return res.status(400).json({ error: '请输入商品名称' });
  }
  if (!Number.isFinite(rawPrice) || rawPrice < 0) {
    return res.status(400).json({ error: '默认单价格式不正确' });
  }

  const defaultPrice = roundMoney(rawPrice);

  try {
    const info = db
      .prepare(
        `INSERT INTO products (user_id, code, name, default_price, updated_at)
         VALUES (?, ?, ?, ?, datetime('now', 'localtime'))`
      )
      .run(userId, code, name, defaultPrice);

    const created = db
      .prepare(
        'SELECT id, code, name, default_price, created_at, updated_at FROM products WHERE id = ? AND user_id = ?'
      )
      .get(info.lastInsertRowid, userId);
    return res.status(201).json({ item: created });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: `商品编号「${code}」已存在` });
    }
    throw err;
  }
});

// Update product owned by current user
router.put('/:id', (req, res) => {
  const userId = req.user.id;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的商品 ID' });
  }

  const existing = db
    .prepare('SELECT id FROM products WHERE id = ? AND user_id = ?')
    .get(id, userId);
  if (!existing) {
    return res.status(404).json({ error: '商品不存在' });
  }

  const code = String(req.body?.code || '').trim();
  const name = String(req.body?.name || '').trim();
  const rawPrice = Number(req.body?.default_price ?? 0);

  if (!code) {
    return res.status(400).json({ error: '请输入商品编号' });
  }
  if (!name) {
    return res.status(400).json({ error: '请输入商品名称' });
  }
  if (!Number.isFinite(rawPrice) || rawPrice < 0) {
    return res.status(400).json({ error: '默认单价格式不正确' });
  }

  const defaultPrice = roundMoney(rawPrice);

  try {
    db.prepare(
      `UPDATE products
       SET code = ?, name = ?, default_price = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ? AND user_id = ?`
    ).run(code, name, defaultPrice, id, userId);

    const updated = db
      .prepare(
        'SELECT id, code, name, default_price, created_at, updated_at FROM products WHERE id = ? AND user_id = ?'
      )
      .get(id, userId);
    return res.json({ item: updated });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: `商品编号「${code}」已被其他商品使用` });
    }
    throw err;
  }
});

// Delete product owned by current user
router.delete('/:id', (req, res) => {
  const userId = req.user.id;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的商品 ID' });
  }
  const info = db
    .prepare('DELETE FROM products WHERE id = ? AND user_id = ?')
    .run(id, userId);
  if (info.changes === 0) {
    return res.status(404).json({ error: '商品不存在' });
  }
  return res.json({ ok: true });
});

module.exports = router;
