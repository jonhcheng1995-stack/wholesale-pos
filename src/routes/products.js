const express = require('express');
const { db } = require('../db');

const router = express.Router();

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// List / search products
router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `SELECT id, code, name, default_price, created_at, updated_at
         FROM products
         WHERE code LIKE ? OR name LIKE ?
         ORDER BY code ASC, id ASC`
      )
      .all(like, like);
  } else {
    rows = db
      .prepare(
        `SELECT id, code, name, default_price, created_at, updated_at
         FROM products
         ORDER BY code ASC, id ASC`
      )
      .all();
  }
  res.json({ items: rows });
});

// Create product
router.post('/', (req, res) => {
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
        `INSERT INTO products (code, name, default_price, updated_at)
         VALUES (?, ?, ?, datetime('now', 'localtime'))`
      )
      .run(code, name, defaultPrice);

    const created = db
      .prepare('SELECT id, code, name, default_price, created_at, updated_at FROM products WHERE id = ?')
      .get(info.lastInsertRowid);
    return res.status(201).json({ item: created });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: `商品编号「${code}」已存在` });
    }
    throw err;
  }
});

// Update product
router.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的商品 ID' });
  }

  const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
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
       WHERE id = ?`
    ).run(code, name, defaultPrice, id);

    const updated = db
      .prepare('SELECT id, code, name, default_price, created_at, updated_at FROM products WHERE id = ?')
      .get(id);
    return res.json({ item: updated });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: `商品编号「${code}」已被其他商品使用` });
    }
    throw err;
  }
});

// Delete product
router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的商品 ID' });
  }
  const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: '商品不存在' });
  }
  return res.json({ ok: true });
});

module.exports = router;
