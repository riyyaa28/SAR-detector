/**
 * SAR Prototype API
 * Flow: transactions → checks → risk score → alert queue → human decision → SAR
 */

const express = require('express');
const path = require('path');
const { db } = require('./db');
const detection = require('./services/detection');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

// ----- Data input -----

// POST /api/users — insert user (account_age_days set automatically if omitted, for user signup)
app.post('/api/users', (req, res) => {
  const { user_id, name, country, account_age_days } = req.body;
  if (!user_id || name == null || country == null) {
    return res.status(400).json({ error: 'Missing user_id, name, or country' });
  }
  const ageDays = account_age_days != null ? account_age_days : 0;
  try {
    db.prepare(
      'INSERT INTO users (user_id, name, country, account_age_days) VALUES (?, ?, ?, ?)'
    ).run(user_id, name, country, ageDays);
    res.status(201).json({ user_id, name, country });
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT' || (e.code && String(e.code).startsWith('SQLITE_CONSTRAINT')) || (e.message && e.message.includes('UNIQUE constraint'))) {
      return res.status(409).json({ error: 'Account already exists. Please sign in.' });
    }
    throw e;
  }
});

// GET /api/users/check/:id — check if user exists (for login); no internal data exposed
app.get('/api/users/check/:id', (req, res) => {
  const row = db.prepare('SELECT user_id, name FROM users WHERE user_id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Account not found' });
  res.json({ user_id: row.user_id, name: row.name });
});

// POST /api/transactions — insert transaction and run detection (create alert if threshold passed)
app.post('/api/transactions', (req, res) => {
  const { transaction_id, user_id, timestamp, amount, country, device_id } = req.body;
  if (!transaction_id || !user_id || !timestamp || amount == null || !country || !device_id) {
    return res.status(400).json({ error: 'Missing transaction_id, user_id, timestamp, amount, country, or device_id' });
  }
  try {
    db.prepare(
      `INSERT INTO transactions (transaction_id, user_id, timestamp, amount, country, device_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(transaction_id, user_id, timestamp, amount, country, device_id);

    const result = detection.runDetectionAndCreateAlertIfNeeded(transaction_id);
    const minimal = req.query.minimal === '1' || (req.headers['x-user-client'] === '1');
    if (minimal) {
      res.status(201).json({ transaction_id, ok: true });
    } else {
      res.status(201).json({
        transaction_id,
        detection: result
          ? { score: result.score, reasons: result.reasons, alertId: result.alertId }
          : result
            ? { score: result.score, reasons: result.reasons, belowThreshold: true }
            : null,
      });
    }
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT') return res.status(409).json({ error: 'transaction_id already exists' });
    throw e;
  }
});

// GET /api/transactions — list (optional)
app.get('/api/transactions', (req, res) => {
  const rows = db.prepare('SELECT * FROM transactions ORDER BY timestamp DESC LIMIT 200').all();
  res.json(rows);
});

// ----- Alerts & Reviewer -----

// GET /api/alerts — list alerts (optional ?status=pending)
app.get('/api/alerts', (req, res) => {
  const { status } = req.query;
  const stmt = status
    ? db.prepare('SELECT * FROM alerts WHERE status = ? ORDER BY created_at DESC')
    : db.prepare('SELECT * FROM alerts ORDER BY created_at DESC');
  const rows = status ? stmt.all(status) : stmt.all();
  const withReasons = rows.map((r) => ({ ...r, reasons: JSON.parse(r.reasons || '[]') }));
  res.json(withReasons);
});

// GET /api/alerts/:id — get one alert with transaction and user (for reviewer)
app.get('/api/alerts/:id', (req, res) => {
  const alert = db.prepare('SELECT * FROM alerts WHERE alert_id = ?').get(req.params.id);
  if (!alert) return res.status(404).json({ error: 'Alert not found' });
  const transaction = detection.getTransaction(alert.transaction_id);
  const user = transaction ? detection.getUser(transaction.user_id) : null;
  res.json({
    ...alert,
    reasons: JSON.parse(alert.reasons || '[]'),
    transaction,
    user,
  });
});

// POST /api/alerts/:id/approve — create SAR and set alert to approved
app.post('/api/alerts/:id/approve', (req, res) => {
  const { reviewer_name } = req.body;
  const reviewer = reviewer_name || 'Unknown Reviewer';
  const alert = db.prepare('SELECT * FROM alerts WHERE alert_id = ?').get(req.params.id);
  if (!alert) return res.status(404).json({ error: 'Alert not found' });
  if (alert.status !== 'pending') return res.status(400).json({ error: 'Alert is not pending' });

  const transaction = detection.getTransaction(alert.transaction_id);
  const user = transaction ? detection.getUser(transaction.user_id) : null;

  const payload = {
    user: user,
    transaction,
    reasons: JSON.parse(alert.reasons || '[]'),
    reviewer_name: reviewer,
    created_at: new Date().toISOString(),
  };

  const sarId = 'sar_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
  db.prepare(
    `INSERT INTO sars (sar_id, alert_id, created_by, created_at, payload, status) VALUES (?, ?, ?, datetime('now'), ?, 'active')`
  ).run(sarId, alert.alert_id, reviewer, JSON.stringify(payload));

  db.prepare('UPDATE alerts SET status = ? WHERE alert_id = ?').run('approved', alert.alert_id);

  res.json({ sar_id: sarId, alert_id: alert.alert_id, payload });
});

// POST /api/alerts/:id/dismiss
app.post('/api/alerts/:id/dismiss', (req, res) => {
  const alert = db.prepare('SELECT * FROM alerts WHERE alert_id = ?').get(req.params.id);
  if (!alert) return res.status(404).json({ error: 'Alert not found' });
  if (alert.status !== 'pending') return res.status(400).json({ error: 'Alert is not pending' });
  db.prepare('UPDATE alerts SET status = ? WHERE alert_id = ?').run('dismissed', alert.alert_id);
  res.json({ alert_id: alert.alert_id, status: 'dismissed' });
});

// ----- SAR records -----

// GET /api/sars — list SARs (optional ?status=active|revoked)
app.get('/api/sars', (req, res) => {
  const { status } = req.query;
  const stmt = status
    ? db.prepare('SELECT * FROM sars WHERE status = ? ORDER BY created_at DESC')
    : db.prepare('SELECT * FROM sars ORDER BY created_at DESC');
  const rows = status ? stmt.all(status) : stmt.all();
  const withPayload = rows.map((r) => ({ ...r, payload: JSON.parse(r.payload || '{}') }));
  res.json(withPayload);
});

// GET /api/sars/:id — get one SAR for review
app.get('/api/sars/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM sars WHERE sar_id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'SAR not found' });
  res.json({
    ...row,
    payload: JSON.parse(row.payload || '{}'),
  });
});

// POST /api/sars/:id/revoke — revoke SAR (set status to revoked)
app.post('/api/sars/:id/revoke', (req, res) => {
  const row = db.prepare('SELECT * FROM sars WHERE sar_id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'SAR not found' });
  const status = row.status || 'active';
  if (status !== 'active') return res.status(400).json({ error: 'SAR is already revoked' });
  db.prepare('UPDATE sars SET status = ? WHERE sar_id = ?').run('revoked', row.sar_id);
  res.json({ sar_id: row.sar_id, status: 'revoked' });
});

// POST /api/sars/:id/restore — restore a revoked SAR (set status back to active)
app.post('/api/sars/:id/restore', (req, res) => {
  const row = db.prepare('SELECT * FROM sars WHERE sar_id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'SAR not found' });
  const status = row.status || 'active';
  if (status !== 'revoked') return res.status(400).json({ error: 'SAR is not revoked' });
  db.prepare('UPDATE sars SET status = ? WHERE sar_id = ?').run('active', row.sar_id);
  res.json({ sar_id: row.sar_id, status: 'active' });
});

// ----- Dashboard stats -----

app.get('/api/stats', (req, res) => {
  const totalAlerts = db.prepare('SELECT COUNT(*) as n FROM alerts').get().n;
  const pending = db.prepare("SELECT COUNT(*) as n FROM alerts WHERE status = 'pending'").get().n;
  const approved = db.prepare("SELECT COUNT(*) as n FROM alerts WHERE status = 'approved'").get().n;
  const dismissed = db.prepare("SELECT COUNT(*) as n FROM alerts WHERE status = 'dismissed'").get().n;
  const sarsTotal = db.prepare('SELECT COUNT(*) as n FROM sars').get().n;
  let sarsActive = sarsTotal, sarsRevoked = 0;
  try {
    sarsActive = db.prepare("SELECT COUNT(*) as n FROM sars WHERE status = 'active'").get().n;
    sarsRevoked = db.prepare("SELECT COUNT(*) as n FROM sars WHERE status = 'revoked'").get().n;
  } catch (_) { /* status column may not exist yet */ }
  res.json({
    alerts: { total: totalAlerts, pending, approved, dismissed },
    sars: sarsTotal,
    sars_active: sarsActive,
    sars_revoked: sarsRevoked,
  });
});

// ----- Serve UI -----

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/reviewer', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'reviewer.html'));
});

app.get('/sars', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'sars.html'));
});

app.get('/user', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'user.html'));
});

// Ensure API errors return JSON (no HTML)
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

app.listen(PORT, () => {
  console.log('SAR Prototype running at http://localhost:' + PORT);
  console.log('Dashboard: /  |  Reviewer: /reviewer  |  SARs: /sars  |  User: /user');
});
