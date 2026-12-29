const crypto = require('crypto');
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

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(password || ''), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function hasColumn(tableName, columnName) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return cols.some((c) => c.name === columnName);
}

function tableExists(tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(tableName);
  return Boolean(row);
}

function getEnvPasswordFingerprint(pw) {
  return crypto.createHash('sha256').update(`env-admin-pw:${String(pw)}`).digest('hex');
}

function seedStarterDataForUser(userId, includeDemoProducts = true) {
  const insertCustomer = db.prepare(
    'INSERT INTO customers (user_id, name, phone, remark) VALUES (?, ?, ?, ?)'
  );
  const custCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM customers WHERE user_id = ?')
    .get(userId).cnt;

  if (custCount === 0) {
    const tx = db.transaction(() => {
      insertCustomer.run(userId, '散客', '', '默认现结散客');
      if (includeDemoProducts) {
        insertCustomer.run(userId, '李记肉档', '13800138000', '城东农贸市场3号档');
        insertCustomer.run(userId, '王老板食堂', '13900139000', '早市配送');
      }
    });
    tx();
  }

  if (includeDemoProducts) {
    const prodCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM products WHERE user_id = ?')
      .get(userId).cnt;
    if (prodCount === 0) {
      const insertProduct = db.prepare(
        'INSERT INTO products (user_id, code, name, default_price) VALUES (?, ?, ?, ?)'
      );
      const demoProducts = [
        ['00007', '骨', 11.5],
        ['00003', '圆蹄', 16.0],
        ['00002', '连头腩肉', 15.8],
        ['00005', '瘦肉', 14.5],
        ['00001', '排骨', 21.0],
        ['00004', '前腿肉', 13.5],
      ];
      const tx = db.transaction(() => {
        for (const [code, name, price] of demoProducts) {
          insertProduct.run(userId, code, name, price);
        }
      });
      tx();
    }
  }
}

function initSchemaAndMigrate() {
  // 1. Core metadata & users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      active INTEGER NOT NULL DEFAULT 1,
      company_name TEXT NOT NULL DEFAULT '批发部',
      default_warehouse TEXT NOT NULL DEFAULT '默认仓库',
      default_salesperson TEXT NOT NULL DEFAULT '老板',
      default_maker TEXT NOT NULL DEFAULT '老板',
      default_payment_account TEXT NOT NULL DEFAULT '默认账户',
      token_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);

  // 2. Ensure default admin user exists
  const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim() || 'admin';
  const envAdminPassword = String(process.env.ADMIN_PASSWORD || 'admin123');
  const envPwFp = getEnvPasswordFingerprint(envAdminPassword);

  let adminUser = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
  if (!adminUser) {
    const info = db
      .prepare(
        `INSERT INTO users (
          username, password_hash, role, active,
          company_name, default_warehouse, default_salesperson, default_maker, default_payment_account
        ) VALUES (?, ?, 'admin', 1, ?, ?, ?, ?, ?)`
      )
      .run(
        adminUsername,
        hashPassword(envAdminPassword),
        process.env.COMPANY_NAME || '鲜肉批发部',
        process.env.DEFAULT_WAREHOUSE || '默认仓库',
        process.env.DEFAULT_SALESPERSON || '老板',
        process.env.DEFAULT_MAKER || '老板',
        process.env.DEFAULT_PAYMENT_ACCOUNT || '默认账户'
      );
    adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    db.prepare('INSERT OR REPLACE INTO system_meta (key, value) VALUES (?, ?)').run(
      'env_admin_pw_fp',
      envPwFp
    );
  } else {
    // Allow updating ADMIN_PASSWORD in .env + restart to act as emergency password sync
    const savedFp = db.prepare("SELECT value FROM system_meta WHERE key = 'env_admin_pw_fp'").get();
    if (!savedFp) {
      db.prepare('INSERT OR REPLACE INTO system_meta (key, value) VALUES (?, ?)').run(
        'env_admin_pw_fp',
        envPwFp
      );
    } else if (savedFp.value !== envPwFp) {
      db.prepare(
        `UPDATE users
         SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(hashPassword(envAdminPassword), adminUser.id);
      db.prepare('INSERT OR REPLACE INTO system_meta (key, value) VALUES (?, ?)').run(
        'env_admin_pw_fp',
        envPwFp
      );
    }
  }

  const adminId = adminUser.id;
  const isFreshInstall = !tableExists('products');

  // 3. Create or migrate business tables for multi-tenant isolation
  if (isFreshInstall) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        default_price REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        UNIQUE(user_id, code),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        remark TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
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
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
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
    `);

    seedStarterDataForUser(adminId, true);
  } else {
    // Seamless upgrade from v1 single-tenant DB -> v2 multi-tenant DB
    if (!hasColumn('products', 'user_id')) {
      console.log('[db] Migrating v1 single-tenant database to v2 multi-tenant schema...');
      db.pragma('foreign_keys = OFF');
      const migrateTx = db.transaction(() => {
        // Recreate products with composite UNIQUE(user_id, code)
        db.exec(`
          CREATE TABLE products_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            code TEXT NOT NULL,
            name TEXT NOT NULL,
            default_price REAL NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            UNIQUE(user_id, code),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
        `);
        db.prepare(
          `INSERT INTO products_v2 (id, user_id, code, name, default_price, created_at, updated_at)
           SELECT id, ?, code, name, default_price, created_at, updated_at FROM products`
        ).run(adminId);
        db.exec('DROP TABLE products; ALTER TABLE products_v2 RENAME TO products;');

        if (!hasColumn('customers', 'user_id')) {
          db.exec(`ALTER TABLE customers ADD COLUMN user_id INTEGER NOT NULL DEFAULT ${adminId};`);
        }
        if (!hasColumn('orders', 'user_id')) {
          db.exec(`ALTER TABLE orders ADD COLUMN user_id INTEGER NOT NULL DEFAULT ${adminId};`);
        }
      });
      migrateTx();
      db.pragma('foreign_keys = ON');
      console.log('[db] Migration to v2 multi-tenant completed cleanly.');
    }
  }

  // 4. Indexes for fast multi-tenant queries
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_products_user_code ON products(user_id, code);
    CREATE INDEX IF NOT EXISTS idx_products_user_name ON products(user_id, name);
    CREATE INDEX IF NOT EXISTS idx_customers_user_name ON customers(user_id, name);
    CREATE INDEX IF NOT EXISTS idx_orders_user_date ON orders(user_id, business_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_user_no ON orders(user_id, order_no);
    CREATE INDEX IF NOT EXISTS idx_orders_user_customer ON orders(user_id, customer_name);
    CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
  `);
}

initSchemaAndMigrate();

module.exports = {
  db,
  dbPath,
  hashPassword,
  verifyPasswordHash,
  seedStarterDataForUser,
};
