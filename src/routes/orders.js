const crypto = require('crypto');
const express = require('express');
const { db } = require('../db');
const { formatUserConfig } = require('../middleware/auth');

const router = express.Router();

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function roundQty(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
}

function getTzDateParts(date = new Date()) {
  const tz = process.env.TZ || 'Asia/Shanghai';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
    dateStr: `${map.year}-${map.month}-${map.day}`,
    monthStr: `${map.year}-${map.month}`,
    dateTimeStr: `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`,
    compactMinute: `${map.year}${map.month}${map.day}${hour}${map.minute}`,
  };
}

function generateUniqueOrderNo() {
  const { compactMinute } = getTzDateParts();
  const checkStmt = db.prepare('SELECT 1 FROM orders WHERE order_no = ?');
  for (let i = 0; i < 20; i += 1) {
    const rand4 = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    const candidate = `XS${compactMinute}${rand4}`;
    if (!checkStmt.get(candidate)) {
      return candidate;
    }
  }
  return `XS${compactMinute}${String(Date.now()).slice(-4)}`;
}

// List orders + today/month revenue summary strictly for current user
router.get('/', (req, res) => {
  const userId = req.user.id;
  const q = String(req.query.q || '').trim();
  const limitRaw = Number(req.query.limit || 100);
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 500 ? limitRaw : 100;

  let orders;
  if (q) {
    const like = `%${q}%`;
    orders = db
      .prepare(
        `SELECT o.*,
          (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
         FROM orders o
         WHERE o.user_id = ? AND (o.customer_name LIKE ? OR o.order_no LIKE ?)
         ORDER BY o.business_date DESC, o.id DESC
         LIMIT ?`
      )
      .all(userId, like, like, limit);
  } else {
    orders = db
      .prepare(
        `SELECT o.*,
          (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
         FROM orders o
         WHERE o.user_id = ?
         ORDER BY o.business_date DESC, o.id DESC
         LIMIT ?`
      )
      .all(userId, limit);
  }

  const { dateStr, monthStr } = getTzDateParts();

  const todayRow = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(actual_amount), 0) AS amount
       FROM orders
       WHERE user_id = ? AND business_date = ?`
    )
    .get(userId, dateStr);

  const monthRow = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(actual_amount), 0) AS amount
       FROM orders
       WHERE user_id = ? AND substr(business_date, 1, 7) = ?`
    )
    .get(userId, monthStr);

  res.json({
    items: orders,
    summary: {
      todayDate: dateStr,
      todayCount: todayRow.count,
      todayAmount: roundMoney(todayRow.amount),
      monthKey: monthStr,
      monthCount: monthRow.count,
      monthAmount: roundMoney(monthRow.amount),
    },
  });
});

// Get single order owned by current user (by id or order_no)
router.get('/:idOrNo', (req, res) => {
  const userId = req.user.id;
  const param = String(req.params.idOrNo || '').trim();
  const isNumeric = /^\d+$/.test(param);

  const order = isNumeric
    ? db
        .prepare(
          `SELECT o.*, COALESCE(c.phone, '') AS customer_phone, COALESCE(c.remark, '') AS customer_remark
           FROM orders o
           LEFT JOIN customers c ON o.customer_id = c.id
           WHERE o.id = ? AND o.user_id = ?`
        )
        .get(Number(param), userId)
    : db
        .prepare(
          `SELECT o.*, COALESCE(c.phone, '') AS customer_phone, COALESCE(c.remark, '') AS customer_remark
           FROM orders o
           LEFT JOIN customers c ON o.customer_id = c.id
           WHERE o.order_no = ? AND o.user_id = ?`
        )
        .get(param, userId);

  if (!order) {
    return res.status(404).json({ error: '销售单不存在' });
  }

  const items = db
    .prepare(
      `SELECT id, order_id, product_id, product_code, product_name, qty, unit_price, amount
       FROM order_items
       WHERE order_id = ?
       ORDER BY id ASC`
    )
    .all(order.id);

  res.json({
    order: { ...order, items },
    config: formatUserConfig(req.user),
  });
});

// Create new sales order owned by current user
router.post('/', (req, res) => {
  const userId = req.user.id;
  const body = req.body || {};
  const defaults = formatUserConfig(req.user);

  const customerName = String(body.customer_name || '').trim();
  const customerId =
    body.customer_id !== undefined && body.customer_id !== null && body.customer_id !== ''
      ? Number(body.customer_id)
      : null;

  if (!customerName) {
    return res.status(400).json({ error: '请选择或输入客户' });
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    return res.status(400).json({ error: '请至少添加一条商品明细' });
  }

  const normalizedItems = [];
  let totalQty = 0;
  let preDiscountAmount = 0;

  for (let i = 0; i < rawItems.length; i += 1) {
    const it = rawItems[i] || {};
    const productCode = String(it.product_code || '').trim();
    const productName = String(it.product_name || '').trim();
    const qty = Number(it.qty);
    const unitPrice = Number(it.unit_price);
    const productId =
      it.product_id !== undefined && it.product_id !== null && it.product_id !== ''
        ? Number(it.product_id)
        : null;

    if (!productName) {
      return res.status(400).json({ error: `第 ${i + 1} 行商品名称不能为空` });
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: `商品「${productName}」数量必须大于 0` });
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return res.status(400).json({ error: `商品「${productName}」单价不能为负数` });
    }

    const cleanQty = roundQty(qty);
    const cleanPrice = roundMoney(unitPrice);
    const lineAmount = roundMoney(cleanQty * cleanPrice);

    totalQty = roundQty(totalQty + cleanQty);
    preDiscountAmount = roundMoney(preDiscountAmount + lineAmount);

    normalizedItems.push({
      product_id: Number.isInteger(productId) && productId > 0 ? productId : null,
      product_code: productCode,
      product_name: productName,
      qty: cleanQty,
      unit_price: cleanPrice,
      amount: lineAmount,
    });
  }

  const roundingRaw = Number(body.rounding_amount ?? 0);
  if (!Number.isFinite(roundingRaw) || roundingRaw < 0) {
    return res.status(400).json({ error: '抹零金额不能为负数' });
  }
  const roundingAmount = roundMoney(roundingRaw);
  const actualAmount = roundMoney(Math.max(0, preDiscountAmount - roundingAmount));

  const tzNow = getTzDateParts();
  const businessDateRaw = String(body.business_date || '').trim();
  const businessDate = /^\d{4}-\d{2}-\d{2}$/.test(businessDateRaw) ? businessDateRaw : tzNow.dateStr;

  const warehouse = String(body.warehouse || '').trim() || defaults.defaultWarehouse;
  const deliveryMethod = String(body.delivery_method || '').trim() === '配送' ? '配送' : '自提';
  const salesperson = String(body.salesperson || '').trim() || defaults.defaultSalesperson;
  const maker = String(body.maker || '').trim() || defaults.defaultMaker;
  const paymentAccount = String(body.payment_account || '').trim() || defaults.defaultPaymentAccount;
  const remark = String(body.remark || '').trim();
  const orderNo = generateUniqueOrderNo();

  // Verify customer_id belongs to current user
  let validCustomerId = null;
  if (Number.isInteger(customerId) && customerId > 0) {
    const found = db
      .prepare('SELECT id FROM customers WHERE id = ? AND user_id = ?')
      .get(customerId, userId);
    if (found) validCustomerId = found.id;
  }

  const createTx = db.transaction(() => {
    const orderInfo = db
      .prepare(
        `INSERT INTO orders (
          user_id, order_no, customer_id, customer_name, warehouse, delivery_method,
          salesperson, maker, business_date, total_qty, pre_discount_amount,
          rounding_amount, actual_amount, payment_account, remark, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        orderNo,
        validCustomerId,
        customerName,
        warehouse,
        deliveryMethod,
        salesperson,
        maker,
        businessDate,
        totalQty,
        preDiscountAmount,
        roundingAmount,
        actualAmount,
        paymentAccount,
        remark,
        tzNow.dateTimeStr
      );

    const orderId = orderInfo.lastInsertRowid;
    const insertItem = db.prepare(
      `INSERT INTO order_items (
        order_id, product_id, product_code, product_name, qty, unit_price, amount
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const item of normalizedItems) {
      let validProdId = null;
      if (item.product_id) {
        const p = db
          .prepare('SELECT id FROM products WHERE id = ? AND user_id = ?')
          .get(item.product_id, userId);
        if (p) validProdId = p.id;
      }
      insertItem.run(
        orderId,
        validProdId,
        item.product_code,
        item.product_name,
        item.qty,
        item.unit_price,
        item.amount
      );
    }

    const savedOrder = db
      .prepare(
        `SELECT o.*, COALESCE(c.phone, '') AS customer_phone, COALESCE(c.remark, '') AS customer_remark
         FROM orders o
         LEFT JOIN customers c ON o.customer_id = c.id
         WHERE o.id = ? AND o.user_id = ?`
      )
      .get(orderId, userId);
    const savedItems = db
      .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
      .all(orderId);
    return { ...savedOrder, items: savedItems };
  });

  const createdOrder = createTx();
  return res.status(201).json({
    order: createdOrder,
    config: defaults,
  });
});

// Delete order owned by current user
router.delete('/:id', (req, res) => {
  const userId = req.user.id;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '无效的单据 ID' });
  }
  const info = db
    .prepare('DELETE FROM orders WHERE id = ? AND user_id = ?')
    .run(id, userId);
  if (info.changes === 0) {
    return res.status(404).json({ error: '销售单不存在' });
  }
  return res.json({ ok: true });
});

module.exports = router;
