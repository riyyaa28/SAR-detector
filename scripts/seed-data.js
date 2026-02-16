/**
 * Seed users and transactions.
 * Mostly normal behavior; a few clearly suspicious (large amount, new country, new device).
 */

const { db } = require('../db');
const detection = require('../services/detection');

const users = [
  { user_id: 'u1', name: 'Alice Smith', country: 'US', account_age_days: 400 },
  { user_id: 'u2', name: 'Bob Jones', country: 'GB', account_age_days: 200 },
  { user_id: 'u3', name: 'Carol Lee', country: 'CA', account_age_days: 90 },
  { user_id: 'u4', name: 'Dan Brown', country: 'US', account_age_days: 30 },
  { user_id: 'u5', name: 'Eve Wilson', country: 'DE', account_age_days: 500 },
];

const transactions = [
  // Normal: small amounts, same country/device
  { transaction_id: 'tx1', user_id: 'u1', timestamp: '2025-02-01T10:00:00Z', amount: 50, country: 'US', device_id: 'dev_a1' },
  { transaction_id: 'tx2', user_id: 'u1', timestamp: '2025-02-02T11:00:00Z', amount: 120, country: 'US', device_id: 'dev_a1' },
  { transaction_id: 'tx3', user_id: 'u1', timestamp: '2025-02-03T12:00:00Z', amount: 80, country: 'US', device_id: 'dev_a1' },
  { transaction_id: 'tx4', user_id: 'u2', timestamp: '2025-02-01T09:00:00Z', amount: 200, country: 'GB', device_id: 'dev_b1' },
  { transaction_id: 'tx5', user_id: 'u2', timestamp: '2025-02-04T14:00:00Z', amount: 150, country: 'GB', device_id: 'dev_b1' },
  { transaction_id: 'tx6', user_id: 'u3', timestamp: '2025-02-02T08:00:00Z', amount: 300, country: 'CA', device_id: 'dev_c1' },
  // Suspicious: very large amount
  { transaction_id: 'tx7', user_id: 'u1', timestamp: '2025-02-10T10:00:00Z', amount: 25000, country: 'US', device_id: 'dev_a1' },
  // Suspicious: new country (u2 never in FR)
  { transaction_id: 'tx8', user_id: 'u2', timestamp: '2025-02-11T11:00:00Z', amount: 5000, country: 'FR', device_id: 'dev_b1' },
  // Suspicious: new device
  { transaction_id: 'tx9', user_id: 'u3', timestamp: '2025-02-12T12:00:00Z', amount: 8000, country: 'CA', device_id: 'dev_c2_new' },
  // Suspicious: large + new country
  { transaction_id: 'tx10', user_id: 'u4', timestamp: '2025-02-13T09:00:00Z', amount: 15000, country: 'MX', device_id: 'dev_d1' },
  // Normal again
  { transaction_id: 'tx11', user_id: 'u5', timestamp: '2025-02-05T16:00:00Z', amount: 100, country: 'DE', device_id: 'dev_e1' },
  { transaction_id: 'tx12', user_id: 'u5', timestamp: '2025-02-14T17:00:00Z', amount: 250, country: 'DE', device_id: 'dev_e1' },
];

function seed() {
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (user_id, name, country, account_age_days) VALUES (?, ?, ?, ?)'
  );
  const insertTx = db.prepare(
    `INSERT OR IGNORE INTO transactions (transaction_id, user_id, timestamp, amount, country, device_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  for (const u of users) insertUser.run(u.user_id, u.name, u.country, u.account_age_days);
  for (const t of transactions) insertTx.run(t.transaction_id, t.user_id, t.timestamp, t.amount, t.country, t.device_id);

  console.log('Seeded', users.length, 'users and', transactions.length, 'transactions.');

  // Run detection on each transaction to create alerts where threshold is passed
  let alertsCreated = 0;
  for (const t of transactions) {
    const result = detection.runDetectionAndCreateAlertIfNeeded(t.transaction_id);
    if (result && result.alertId) alertsCreated++;
  }
  console.log('Detection run; alerts created:', alertsCreated);
}

seed();
