const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'vartalap.db'));

// Enable WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    firstName TEXT NOT NULL,
    lastName TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    receiver_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sender_id) REFERENCES users(id),
    FOREIGN KEY (receiver_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS idx_messages_participants 
    ON messages(sender_id, receiver_id);
  CREATE INDEX IF NOT EXISTS idx_messages_timestamp 
    ON messages(timestamp);
`);

// ─── SEED DEMO USERS ─────────────────────────────────────────
const bcrypt = require('bcryptjs');

const seedUsers = [
  { firstName: 'Sourabh',  lastName: 'Tembhare', email: 'sourabh@vartalap.com' },
  { firstName: 'Abhay',    lastName: 'Tembhare', email: 'abhay@vartalap.com' },
  { firstName: 'Rohit',    lastName: 'Sharma',   email: 'rohit@vartalap.com' },
  { firstName: 'Pranshul', lastName: 'Tembhare', email: 'pranshul@vartalap.com' },
  { firstName: 'Elon',     lastName: 'Musk',     email: 'elon@vartalap.com' },
  { firstName: 'Sumanth',  lastName: 'Prabhu',   email: 'sumanth@vartalap.com' },
];

const defaultHash = bcrypt.hashSync('1234', 10);
const insertUser = db.prepare(
  'INSERT OR IGNORE INTO users (firstName, lastName, email, password_hash) VALUES (?, ?, ?, ?)'
);

const seedTransaction = db.transaction(() => {
  for (const u of seedUsers) {
    insertUser.run(u.firstName, u.lastName, u.email, defaultHash);
  }
});

seedTransaction();

const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
console.log(`📋 Database ready — ${userCount} users`);

module.exports = db;
