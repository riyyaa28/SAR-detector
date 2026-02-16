/**
 * Detection: 3–5 simple rules, risk score 0–100, threshold → alert.
 * False-positive care: reduce score if country/device seen before.
 * Every alert shows which rules fired (explainability).
 */

const { db } = require('../db');

const ALERT_THRESHOLD = 50;
const AMOUNT_FIXED_THRESHOLD = 100000;  // only transactions >= 100k qualify for amount-based alert
const MIN_AMOUNT_FOR_ALERT = 100000;    // do not create alert for transactions under this
const AVG_MULTIPLIER = 3;
const NEW_ACCOUNT_BURST_HOURS = 24;
const NEW_ACCOUNT_BURST_MIN_USERS = 5;
const POINTS = {
  amountOverFixed: 35,
  amountOver3xAvg: 40,
  unseenDevice: 25,
  burstOfNewAccounts: 30,
  deviceSeenBefore: -15,
};

function getTransaction(transactionId) {
  return db.prepare(
    'SELECT * FROM transactions WHERE transaction_id = ?'
  ).get(transactionId);
}

function getUser(userId) {
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
}

function getUserTransactionHistory(userId, excludeTransactionId) {
  const rows = db.prepare(
    `SELECT amount, country, device_id FROM transactions
     WHERE user_id = ? AND transaction_id != ?`
  ).all(userId, excludeTransactionId || '');
  return rows;
}

function getDevicesSeenByUser(userId, excludeTransactionId) {
  const rows = db.prepare(
    `SELECT DISTINCT device_id FROM transactions
     WHERE user_id = ? AND transaction_id != ?`
  ).all(userId, excludeTransactionId || '');
  return rows.map((r) => r.device_id);
}

/**
 * Count how many distinct users had their first-ever transaction within the same
 * time window (e.g. 24h) as this user's first transaction. Flags "too many accounts in too little time".
 */
function getNewAccountBurstCount(userId) {
  const row = db.prepare(
    'SELECT MIN(timestamp) AS first_ts FROM transactions WHERE user_id = ?'
  ).get(userId);
  if (!row || !row.first_ts) return 0;
  const firstTs = row.first_ts;
  const countRow = db.prepare(
    `WITH first_per_user AS (
       SELECT user_id, MIN(timestamp) AS first_ts FROM transactions GROUP BY user_id
     )
     SELECT COUNT(DISTINCT user_id) AS n FROM first_per_user
     WHERE first_ts >= datetime(?, '-24 hours') AND first_ts <= datetime(?, '+24 hours')`
  ).get(firstTs, firstTs);
  return countRow ? countRow.n : 0;
}

/**
 * Run all rules and compute risk score + reasons.
 */
function evaluateTransaction(transactionId) {
  const tx = getTransaction(transactionId);
  if (!tx) return null;

  const user = getUser(tx.user_id);
  if (!user) return null;

  const history = getUserTransactionHistory(tx.user_id, tx.transaction_id);
  const devicesSeen = getDevicesSeenByUser(tx.user_id, tx.transaction_id);

  let score = 0;
  const reasons = [];

  // Rule 1: amount exceeds regulatory threshold ($100,000)
  if (tx.amount >= AMOUNT_FIXED_THRESHOLD) {
    score += POINTS.amountOverFixed;
    reasons.push(`Transaction amount ($${Number(tx.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) exceeds regulatory threshold ($${AMOUNT_FIXED_THRESHOLD.toLocaleString()})`);
  }

  // Rule 2: amount significantly above account average (3×)
  if (history.length > 0) {
    const avg = history.reduce((s, r) => s + r.amount, 0) / history.length;
    if (tx.amount > avg * AVG_MULTIPLIER) {
      score += POINTS.amountOver3xAvg;
      reasons.push(`Transaction amount ($${Number(tx.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) is more than 3× the account’s typical activity (avg $${Number(avg).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`);
    }
  }

  // Rule 3: device not previously associated with this account
  const isUnseenDevice = !devicesSeen.includes(tx.device_id);
  if (isUnseenDevice) {
    score += POINTS.unseenDevice;
    reasons.push(`Device (${tx.device_id}) not previously seen on this account`);
  } else {
    score += POINTS.deviceSeenBefore;
    reasons.push(`Device (${tx.device_id}) previously used on this account — risk reduced`);
  }

  // Rule 4: unusual concentration of new accounts in short window
  const newAccountBurstCount = getNewAccountBurstCount(tx.user_id);
  if (newAccountBurstCount >= NEW_ACCOUNT_BURST_MIN_USERS) {
    score += POINTS.burstOfNewAccounts;
    reasons.push(
      `Unusual concentration of new accounts: ${newAccountBurstCount} accounts had first activity within ${NEW_ACCOUNT_BURST_HOURS} hours (threshold: ${NEW_ACCOUNT_BURST_MIN_USERS})`
    );
  }

  score = Math.max(0, Math.min(100, score));

  return {
    transactionId: tx.transaction_id,
    userId: tx.user_id,
    score,
    reasons,
    passed: score >= ALERT_THRESHOLD,
  };
}

/**
 * If score >= threshold, create alert (pending). Skip if this transaction already has an alert.
 */
function runDetectionAndCreateAlertIfNeeded(transactionId) {
  const existing = db.prepare('SELECT alert_id FROM alerts WHERE transaction_id = ?').get(transactionId);
  if (existing) return evaluateTransaction(transactionId); // no new alert

  const tx = getTransaction(transactionId);
  if (tx && tx.amount < MIN_AMOUNT_FOR_ALERT) return evaluateTransaction(transactionId); // no alert for transactions under 100k

  const result = evaluateTransaction(transactionId);
  if (!result || !result.passed) return result;

  const alertId = 'alt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
  const reasonsJson = JSON.stringify(result.reasons);

  db.prepare(
    `INSERT INTO alerts (alert_id, transaction_id, risk_score, reasons, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', datetime('now'))`
  ).run(alertId, transactionId, result.score, reasonsJson);

  return {
    ...result,
    alertId,
  };
}

module.exports = {
  evaluateTransaction,
  runDetectionAndCreateAlertIfNeeded,
  ALERT_THRESHOLD,
  getTransaction,
  getUser,
};
