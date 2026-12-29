#!/usr/bin/env node
/**
 * 导入《田趣食品配送 · 产品单价表》（共 31 项：26 项已确认单价 + 5 项待补单价）
 * 默认导入至管理员账号 admin，并替换该账号原有测试商品（不影响历史单据及其他独立商户账号）。
 *
 * 用法：
 *   node scripts/import-tianqu-products.js
 *   node scripts/import-tianqu-products.js --username=admin
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { db, dbPath } = require('../src/db');

const PRODUCTS = [
  // 一、已确认产品单价（26 项）
  { code: '00001', name: '牛肉', default_price: 50.0 },
  { code: '00002', name: '牛腩', default_price: 50.0 },
  { code: '00003', name: '腩肉', default_price: 13.0 },
  { code: '00004', name: '排骨', default_price: 30.0 },
  { code: '00005', name: '鸡', default_price: 22.0 },
  { code: '00006', name: '鱼/海鱼', default_price: 17.0 },
  { code: '00007', name: '虾', default_price: 20.0 },
  { code: '00008', name: '白菜', default_price: 3.5 },
  { code: '00009', name: '白菜花', default_price: 3.5 },
  { code: '00010', name: '黄芽白', default_price: 3.5 },
  { code: '00011', name: '椰子菜', default_price: 3.0 },
  { code: '00012', name: '绿豆芽', default_price: 3.0 },
  { code: '00013', name: '娃娃菜', default_price: 3.0 },
  { code: '00014', name: '花蒲瓜', default_price: 3.5 },
  { code: '00015', name: '白萝卜', default_price: 2.5 },
  { code: '00016', name: '香菇', default_price: 42.0 },
  { code: '00017', name: '豆饼(个)', default_price: 3.5 },
  { code: '00018', name: '葱', default_price: 7.0 },
  { code: '00019', name: '生姜', default_price: 8.0 },
  { code: '00020', name: '蒜子', default_price: 8.0 },
  { code: '00021', name: '胡椒', default_price: 60.0 },
  { code: '00022', name: '粉丝', default_price: 10.0 },
  { code: '00023', name: '米(包)', default_price: 144.0 },
  { code: '00024', name: '花生油', default_price: 16.0 },
  { code: '00025', name: '洗洁精(件)', default_price: 135.0 },
  { code: '00026', name: '一次性碗(件)', default_price: 80.0 },

  // 二、待补充单价品名（5 项，暂设为 0.00，后续可在商品管理页补充）
  { code: '00027', name: '南瓜', default_price: 0.0 },
  { code: '00028', name: '蚝油(件)', default_price: 0.0 },
  { code: '00029', name: '小上海青菜', default_price: 0.0 },
  { code: '00030', name: '抽纸(件)', default_price: 0.0 },
  { code: '00031', name: '生抽(件)', default_price: 0.0 },
];

function getTargetUsername() {
  const arg = process.argv.find((a) => a.startsWith('--username='));
  if (arg) return arg.slice('--username='.length).trim();
  return (process.env.ADMIN_USERNAME || 'admin').trim() || 'admin';
}

function main() {
  const targetUsername = getTargetUsername();
  const user =
    db.prepare('SELECT id, username, role FROM users WHERE LOWER(username) = LOWER(?)').get(targetUsername) ||
    db.prepare("SELECT id, username, role FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();

  if (!user) {
    console.error(`未找到账号「${targetUsername}」，请确认数据库已初始化。`);
    process.exit(1);
  }

  const runImport = db.transaction(() => {
    const delInfo = db.prepare('DELETE FROM products WHERE user_id = ?').run(user.id);
    const insertStmt = db.prepare(
      `INSERT INTO products (user_id, code, name, default_price, updated_at)
       VALUES (?, ?, ?, ?, datetime('now', 'localtime'))`
    );
    for (const p of PRODUCTS) {
      insertStmt.run(user.id, p.code, p.name, p.default_price);
    }
    return { removed: delInfo.changes, inserted: PRODUCTS.length };
  });

  const { removed, inserted } = runImport();
  console.log(`数据库: ${dbPath}`);
  console.log(`目标账号: ${user.username} (id=${user.id})`);
  console.log(`已清空原商品: ${removed} 项`);
  console.log(`已成功导入《田趣食品配送》商品: ${inserted} 项（26 项已确认单价 + 5 项待补单价）`);
}

main();
