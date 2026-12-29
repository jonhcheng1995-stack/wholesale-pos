const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dbRelPath = process.env.DB_PATH || 'data/shop.db';
const dbPath = path.isAbsolute(dbRelPath)
  ? dbRelPath
  : path.resolve(process.cwd(), dbRelPath);

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);

// Low-memory & crash-safe SQLite tuning for small Linux VPS
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('cache_size = -4000'); // ~4MB page cache

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      default_price REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER,
      customer_name TEXT NOT NULL,
      warehouse TEXT NOT NULL DEFAULT '默认仓库',
      delivery_method TEXT NOT NULL DEFAULT '自提',
      salesperson TEXT NOT NULL DEFAULT '',
      maker TEXT NOT NULL DEFAULT '',
      business_date TEXT NOT NULL,
      total_qty REAL NOT NULL DEFAULT 0,
      pre_discount_amount REAL NOT NULL DEFAULT 0,
      rounding_amount REAL NOT NULL DEFAULT 0,
      actual_amount REAL NOT NULL DEFAULT 0,
      payment_account TEXT NOT NULL DEFAULT '默认账户',
      remark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      product_code TEXT NOT NULL,
      product_name TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      amount REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_code ON products(code);
    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
    CREATE INDEX IF NOT EXISTS idx_orders_business_date ON orders(business_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_order_no ON orders(order_no);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_name ON orders(customer_name);
    CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
  `);
}

function seedData() {
  const productCount = db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt;
  if (productCount === 0) {
    const insertProduct = db.prepare(
      'INSERT INTO products (code, name, default_price) VALUES (@code, @name, @default_price)'
    );
    const seedProducts = [
      { code: '00007', name: '骨', default_price: 11.5 },
      { code: '00003', name: '圆蹄', default_price: 16.0 },
      { code: '00002', name: '连头腩肉', default_price: 15.8 },
      { code: '00005', name: '瘦肉', default_price: 14.5 },
      { code: '00001', name: '排骨', default_price: 21.0 },
      { code: '00004', name: '前腿肉', default_price: 13.5 },
    ];
    const insertMany = db.transaction((rows) => {
      for (const row of rows) insertProduct.run(row);
    });
    insertMany(seedProducts);
  }

  const customerCount = db.prepare('SELECT COUNT(*) AS cnt FROM customers').get().cnt;
  if (customerCount === 0) {
    const insertCustomer = db.prepare(
      'INSERT INTO customers (name, phone, remark) VALUES (@name, @phone, @remark)'
    );
    const seedCustomers = [
      { name: '散客', phone: '', remark: '默认现结散客' },
      { name: '李记肉档', phone: '13800138000', remark: '城东农贸市场3号档' },
      { name: '王老板食堂', phone: '13900139000', remark: '早市配送' },
    ];
    const insertMany = db.transaction((rows) => {
      for (const row of rows) insertCustomer.run(row);
    });
    insertMany(seedCustomers);
  }
}

initSchema();
seedData();

module.exports = { db, dbPath };
