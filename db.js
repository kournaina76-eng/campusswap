const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const CATEGORIES = ['Textbooks', 'Notes', 'Calculators', 'Lab gear', 'Stationery', 'Electronics'];
const DEAL_TYPES = ['Sell', 'Swap', 'Free'];
const CONDITIONS = ['New', 'Like New', 'Good', 'Fair'];
const PICKUP_SPOTS = [
  'Main library',
  'Block A lobby',
  'Girls hostel gate',
  'Block C canteen',
  'Workshop shed'
];

function seedListingsIfEmpty(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM listings').get();
  if (count > 0) return;

  const now = Date.now();
  const hour = 60 * 60 * 1000;

  const demoListings = [
    {
      seller_name: 'Aarav S.',
      seller_color: '#2a3fe0',
      title: 'Engineering Mathematics, B.S. Grewal, 44th ed.',
      description: 'Clean pages with light pencil notes in unit 2. Great for sem 1 and sem 2.',
      category: 'Textbooks',
      deal_type: 'Sell',
      price: 350,
      original_price: 950,
      condition: 'Good',
      course_code: '24MAT101',
      pickup_spot: 'Main library',
      photo_url: '/images/grewal-book.svg',
      created_at: now - 2 * hour
    },
    {
      seller_name: 'Diya R.',
      seller_color: '#128a56',
      title: 'Casio fx-991ES Plus scientific calculator',
      description: 'Two-way power (solar + battery), crisp display, includes original slide cover.',
      category: 'Calculators',
      deal_type: 'Sell',
      price: 650,
      original_price: 1395,
      condition: 'Like New',
      course_code: '24MAT102',
      pickup_spot: 'Block A lobby',
      photo_url: '/images/casio-calc.svg',
      created_at: now - 5 * hour
    },
    {
      seller_name: 'Meera K.',
      seller_color: '#d9483b',
      title: 'Physics lab coat, size M',
      description: 'Washed and ironed cotton lab coat. One small ink mark on the pocket.',
      category: 'Lab gear',
      deal_type: 'Sell',
      price: 180,
      original_price: 450,
      condition: 'Fair',
      course_code: '24PHY1L',
      pickup_spot: 'Girls hostel gate',
      photo_url: '/images/lab-coat.svg',
      created_at: now - 9 * hour
    },
    {
      seller_name: 'Rohan P.',
      seller_color: '#7c3aed',
      title: 'C programming handwritten notes (complete sem 1)',
      description: 'Spiral-bound neat notes covering arrays, pointers, structures and solved lab programs.',
      category: 'Notes',
      deal_type: 'Free',
      price: 0,
      original_price: 0,
      condition: 'Good',
      course_code: '24CSE101',
      pickup_spot: 'Block C canteen',
      photo_url: '/images/c-notes.svg',
      created_at: now - 14 * hour
    },
    {
      seller_name: 'Mohammad S.',
      seller_color: '#2a3fe0',
      title: 'Data Structures Using C, Reema Thareja, 2nd ed.',
      description: 'Clean copy with a few pencil marks in the trees and graph chapters.',
      category: 'Textbooks',
      deal_type: 'Sell',
      price: 380,
      original_price: 795,
      condition: 'Good',
      course_code: '24CSE201',
      pickup_spot: 'Main library',
      photo_url: '/images/dsa-book.svg',
      created_at: now - 22 * hour
    },
    {
      seller_name: 'Karan M.',
      seller_color: '#c2410c',
      title: 'Mini drafter & engineering drawing set',
      description: 'Complete drafter with T-scale and clips. Looking to swap for an Arduino Uno kit or Discrete Math book.',
      category: 'Stationery',
      deal_type: 'Swap',
      price: 0,
      original_price: 0,
      condition: 'Good',
      course_code: '24ME102',
      pickup_spot: 'Workshop shed',
      photo_url: '/images/drafter-set.svg',
      created_at: now - 30 * hour
    },
    {
      seller_name: 'Sneha T.',
      seller_color: '#0284c7',
      title: 'Arduino Uno R3 + breadboard & jumper kit',
      description: 'Used for one mini project. Includes USB cable, breadboard, 40 jumper wires and LEDs.',
      category: 'Electronics',
      deal_type: 'Sell',
      price: 550,
      original_price: 1100,
      condition: 'Like New',
      course_code: '24ECE105',
      pickup_spot: 'Block A lobby',
      photo_url: '/images/arduino-kit.svg',
      created_at: now - 40 * hour
    },
    {
      seller_name: 'Ananya V.',
      seller_color: '#be185d',
      title: 'Safety goggles, 2 pairs (chemistry lab)',
      description: 'Spare clear anti-splash lab goggles. Free for anyone starting first-year chemistry lab.',
      category: 'Lab gear',
      deal_type: 'Free',
      price: 0,
      original_price: 0,
      condition: 'New',
      course_code: '24CHE1L',
      pickup_spot: 'Girls hostel gate',
      photo_url: '/images/safety-goggles.svg',
      created_at: now - 48 * hour
    },
    {
      seller_name: 'Vikram N.',
      seller_color: '#0f766e',
      title: 'Discrete Mathematics and Its Applications, Kenneth Rosen',
      description: '7th edition paperback. Spine slightly worn, all pages intact and readable.',
      category: 'Textbooks',
      deal_type: 'Sell',
      price: 420,
      original_price: 990,
      condition: 'Fair',
      course_code: '24CSE204',
      pickup_spot: 'Main library',
      photo_url: '/images/rosen-book.svg',
      created_at: now - 56 * hour
    },
    {
      seller_name: 'Devika J.',
      seller_color: '#6d28d9',
      title: 'Signals and Systems unit-wise summary sheets',
      description: 'Swap for Engineering Graphics A2 drawing sheets or any old 2nd-year ECE notes.',
      category: 'Notes',
      deal_type: 'Swap',
      price: 0,
      original_price: 0,
      condition: 'Fair',
      course_code: '24ECE202',
      pickup_spot: 'Block C canteen',
      photo_url: '/images/signals-notes.svg',
      created_at: now - 70 * hour
    }
  ];

  const insert = db.prepare(`
    INSERT INTO listings (
      seller_name, seller_color, title, description, category, deal_type,
      price, original_price, condition, course_code, pickup_spot, photo_url, status, sold_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of demoListings) {
    insert.run(
      item.seller_name,
      item.seller_color,
      item.title,
      item.description,
      item.category,
      item.deal_type,
      item.price,
      item.original_price,
      item.condition,
      item.course_code,
      item.pickup_spot,
      item.photo_url,
      'active',
      null,
      item.created_at
    );
  }
}

function getDefaultDataDir() {
  return process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
}

function createDatabase(
  dbPath = process.env.DB_PATH || path.join(getDefaultDataDir(), 'campusswap.db'),
  options = {}
) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      is_banned INTEGER NOT NULL DEFAULT 0,
      bio TEXT NOT NULL DEFAULT '',
      course TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      avatar_color TEXT NOT NULL DEFAULT '#2a3fe0',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_login_codes_email ON login_codes(email, created_at DESC);

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);

    CREATE TABLE IF NOT EXISTS listings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      seller_name TEXT NOT NULL,
      seller_color TEXT NOT NULL DEFAULT '#2a3fe0',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      deal_type TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      original_price INTEGER NOT NULL DEFAULT 0,
      condition TEXT NOT NULL,
      course_code TEXT NOT NULL DEFAULT '',
      pickup_spot TEXT NOT NULL,
      photo_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      sold_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_listings_status_created ON listings(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filename TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploads(user_id, filename);

    CREATE TABLE IF NOT EXISTS threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(listing_id, buyer_id)
    );

    CREATE INDEX IF NOT EXISTS idx_threads_buyer ON threads(buyer_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_threads_seller ON threads(seller_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, id ASC);

    CREATE TABLE IF NOT EXISTS thread_reads (
      thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (thread_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS saved (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, listing_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '/',
      listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL,
      thread_id INTEGER REFERENCES threads(id) ON DELETE SET NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL,
      listing_id INTEGER REFERENCES listings(id) ON DELETE CASCADE,
      reported_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      admin_note TEXT NOT NULL DEFAULT '',
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reports_listing ON reports(listing_id, reporter_id);
  `);

  migrateSchemaColumns(db);
  seedListingsIfEmpty(db);
  migrateLegacyConditions(db);
  ensureDemoSellersLinked(db);

  return db;
}

function migrateSchemaColumns(db) {
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userCols.has('bio')) {
    db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';");
  }
  if (!userCols.has('course')) {
    db.exec("ALTER TABLE users ADD COLUMN course TEXT NOT NULL DEFAULT '';");
  }
  if (!userCols.has('avatar_url')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT '';");
  }
  if (!userCols.has('avatar_color')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_color TEXT NOT NULL DEFAULT '#2a3fe0';");
  }

  const listingCols = new Set(db.prepare('PRAGMA table_info(listings)').all().map((c) => c.name));
  if (!listingCols.has('sold_at')) {
    db.exec('ALTER TABLE listings ADD COLUMN sold_at INTEGER;');
  }
}

function migrateLegacyConditions(db) {
  db.prepare("UPDATE listings SET condition = 'Like New' WHERE condition = 'Like new'").run();
  db.prepare("UPDATE listings SET condition = 'Fair' WHERE condition IN ('Used', 'Well loved')").run();
}

function ensureDemoSellersLinked(db) {
  const unlinked = db
    .prepare('SELECT id, seller_name, seller_color, created_at FROM listings WHERE user_id IS NULL')
    .all();
  if (!unlinked.length) return;

  const findUser = db.prepare('SELECT id FROM users WHERE email = ?');
  const insertUser = db.prepare(
    'INSERT INTO users (email, name, is_admin, is_banned, bio, course, avatar_color, created_at) VALUES (?, ?, 0, 0, ?, ?, ?, ?)'
  );
  const linkListing = db.prepare('UPDATE listings SET user_id = ? WHERE id = ?');

  for (const row of unlinked) {
    const slug = row.seller_name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '');
    const email = `${slug || 'student'}.demo@jainuniversity.ac.in`;
    let user = findUser.get(email);
    if (!user) {
      const res = insertUser.run(
        email,
        row.seller_name,
        'CampusSwap student seller.',
        'Jain University',
        row.seller_color || '#2a3fe0',
        row.created_at || Date.now()
      );
      user = { id: Number(res.lastInsertRowid) };
    }
    linkListing.run(user.id, row.id);
  }
}

module.exports = {
  createDatabase,
  getDefaultDataDir,
  CATEGORIES,
  DEAL_TYPES,
  CONDITIONS,
  PICKUP_SPOTS
};
