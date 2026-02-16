const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'sar.db');
const schemaPath = path.join(__dirname, 'schema.sql');

const db = new Database(DB_PATH);
const schema = fs.readFileSync(schemaPath, 'utf8');
db.exec(schema);
// Migration: add status to sars if table existed without it
try {
  db.exec("ALTER TABLE sars ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
} catch (e) {
  if (!e.message.includes('duplicate column')) throw e;
}
db.close();
console.log('Database initialized at', DB_PATH);
