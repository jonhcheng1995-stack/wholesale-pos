const express = require('express');
const { db } = require('../db');

const router = express.Router();

// List / search customers belonging to current user
router.get('/', (req, res) => {
  const userId = req.user.id;
  const q = String(req.query.q || '').trim();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `SELECT id, name, phone, remark, created_at, updated_at
         FROM customers
         WHERE user_id = ? AND (name LIKE ? OR phone LIKE ? OR remark LIKE ?)
         ORDER BY id DESC`
      )
      .all(userId, like, like, like);
  } else {
    rows = db
      .prepare(
        `SELECT id, name, phone, remark, created_at, updated_at
         FROM customers
         WHERE user_id = ?
         ORDER BY CASE WHEN name = '散客' THEN 0 ELSE 1 END, id DESC`
      )
      .all(userId);
  }
  res.json({ items: rows });
});

// Create customer for current user
router.post('/', (req, res) => {
  const userId = req.user.id;
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  const remark = String(req.body?.remark || '').trim();

  if (!name) {
    return res.status(400).json({ error: '请输入客户名称' });
  }

  const info = db
    .prepare(
      `INSERT INTO customers (user_id, name, phone, remark, updated_at)
       VALUES (?, ?, ?, ?, datetime('now', 'localtime'))`
    )
    .run(userId, name, phone, remark);

  const created = db
    .prepare(
      'SELECT id, name, phone, remark, created_at, updated_at FROM customers WHERE id = ? AND user_id = ?'
    )
    .get(info.lastInsertRowid, userId);

  return res.status(201).json({ item: created });
});

// Update customer owned by current user
router.put('/:id', (req, res) => {
  const userId = req.user.id;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的客户 ID' });
  }

  const existing = db
    .prepare('SELECT id FROM customers WHERE id = ? AND user_id = ?')
    .get(id, userId);
  if (!existing) {
    return res.status(404).json({ error: '客户不存在' });
  }

  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  const remark = String(req.body?.remark || '').trim();

  if (!name) {
    return res.status(400).json({ error: '请输入客户名称' });
  }

  db.prepare(
    `UPDATE customers
     SET name = ?, phone = ?, remark = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ? AND user_id = ?`
  ).run(name, phone, remark, id, userId);

  const updated = db
    .prepare(
      'SELECT id, name, phone, remark, created_at, updated_at FROM customers WHERE id = ? AND user_id = ?'
    )
    .get(id, userId);

  return res.json({ item: updated });
});

// Delete customer owned by current user
router.delete('/:id', (req, res) => {
  const userId = req.user.id;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的客户 ID' });
  }
  const info = db
    .prepare('DELETE FROM customers WHERE id = ? AND user_id = ?')
    .run(id, userId);
  if (info.changes === 0) {
    return res.status(404).json({ error: '客户不存在' });
  }
  return res.json({ ok: true });
});

module.exports = router;
