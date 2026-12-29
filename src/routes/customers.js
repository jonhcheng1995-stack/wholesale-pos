const express = require('express');
const { db } = require('../db');

const router = express.Router();

// List / search customers
router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `SELECT id, name, phone, remark, created_at, updated_at
         FROM customers
         WHERE name LIKE ? OR phone LIKE ? OR remark LIKE ?
         ORDER BY id DESC`
      )
      .all(like, like, like);
  } else {
    rows = db
      .prepare(
        `SELECT id, name, phone, remark, created_at, updated_at
         FROM customers
         ORDER BY CASE WHEN name = '散客' THEN 0 ELSE 1 END, id DESC`
      )
      .all();
  }
  res.json({ items: rows });
});

// Create customer
router.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  const remark = String(req.body?.remark || '').trim();

  if (!name) {
    return res.status(400).json({ error: '请输入客户名称' });
  }

  const info = db
    .prepare(
      `INSERT INTO customers (name, phone, remark, updated_at)
       VALUES (?, ?, ?, datetime('now', 'localtime'))`
    )
    .run(name, phone, remark);

  const created = db
    .prepare('SELECT id, name, phone, remark, created_at, updated_at FROM customers WHERE id = ?')
    .get(info.lastInsertRowid);

  return res.status(201).json({ item: created });
});

// Update customer
router.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的客户 ID' });
  }

  const existing = db.prepare('SELECT id FROM customers WHERE id = ?').get(id);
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
     WHERE id = ?`
  ).run(name, phone, remark, id);

  const updated = db
    .prepare('SELECT id, name, phone, remark, created_at, updated_at FROM customers WHERE id = ?')
    .get(id);

  return res.json({ item: updated });
});

// Delete customer
router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的客户 ID' });
  }
  const info = db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: '客户不存在' });
  }
  return res.json({ ok: true });
});

module.exports = router;
