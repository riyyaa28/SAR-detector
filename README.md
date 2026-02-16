# SAR Prototype

Minimal end-to-end **Suspicious Activity Report** prototype. Flow:

**transactions → simple checks → risk score → alert queue → human decision → SAR record**

- No automation that blocks or alerts the customer.
- Alerts are internal only; a human approves or dismisses before any SAR is created.

## Quick start

```bash
npm install
npm run init-db
npm run seed
npm start
```

- **Dashboard:** http://localhost:3000  
- **Reviewer UI:** http://localhost:3000/reviewer  

## Data model

- **Users:** user_id, name, country, account_age_days  
- **Transactions:** transaction_id, user_id, timestamp, amount, country, device_id  
- **Alerts:** alert_id, transaction_id, risk_score, reasons, status (pending | approved | dismissed)  
- **SARs:** sar_id, alert_id, created_by, created_at, payload (JSON)  

Storage: SQLite (`db/sar.db`). Tables are separate; records are not deleted.

## Data input

### APIs

- **POST /api/users** — insert user  
  `{ "user_id", "name", "country", "account_age_days" }`
- **POST /api/transactions** — insert transaction; detection runs automatically and may create an alert  
  `{ "transaction_id", "user_id", "timestamp", "amount", "country", "device_id" }`

### Script

- **npm run seed** — inserts sample users and transactions and runs detection (some alerts will be created).

Example with curl:

```bash
# Add a user
curl -X POST http://localhost:3000/api/users -H "Content-Type: application/json" -d "{\"user_id\":\"u99\",\"name\":\"Test User\",\"country\":\"US\",\"account_age_days\":100}"

# Add a transaction (detection runs; may create alert)
curl -X POST http://localhost:3000/api/transactions -H "Content-Type: application/json" -d "{\"transaction_id\":\"tx99\",\"user_id\":\"u99\",\"timestamp\":\"2025-02-15T12:00:00Z\",\"amount\":50000,\"country\":\"RU\",\"device_id\":\"dev_new\"}"
```

## Detection (simple rules)

1. **Amount > fixed threshold** ($10,000) → +35  
2. **Amount > 3× user average** (when history exists) → +40  
3. **First time in this country** → +30; if country seen before → −20  
4. **Unseen device** → +25; if device seen before → −15  

Score is capped 0–100. If score ≥ 50 → create alert (pending). Each alert stores the list of **reasons** (which rules fired) for explainability.

## Reviewer flow

1. Open **Reviewer** page → list of pending alerts.  
2. Click an alert → see risk score, **rules that fired**, transaction, user.  
3. **Approve** → create SAR (user, transaction, reasons, reviewer name, timestamp) and mark alert approved.  
4. **Dismiss** → mark alert dismissed.  

SARs are returned as JSON (e.g. GET /api/sars).

## Dashboard

Shows: total alerts, pending, approved, dismissed, and number of SARs created.
