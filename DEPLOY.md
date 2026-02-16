# Deploy SAR Prototype

The app is a Node.js server (Express + SQLite). It listens on `PORT` (default 3000).

## Option 1: Docker (any host)

Build and run locally with a persistent database:

```bash
# Build
docker build -t sar-prototype .

# Run (creates volume for db/sar.db so data persists)
docker run -p 3000:3000 -v sar-db:/app/db --name sar sar-prototype
```

Open **http://localhost:3000**. To seed sample data, run once:

```bash
docker exec sar node scripts/seed-data.js
```

Deploy the same image to any cloud that runs Docker (Railway, Fly.io, Render, DigitalOcean App Platform, etc.) and attach a persistent volume to `/app/db`.

---

## Option 2: Render

1. Push the repo to GitHub.
2. Go to [render.com](https://render.com) → **New** → **Web Service**.
3. Connect the repo; set:
   - **Build:** `npm install`
   - **Start:** `npm start` (or `node db/init.js && node server.js`)
   - **Plan:** Free (or paid if you need persistent disk for SQLite).

**Note:** On Render’s free tier the filesystem is ephemeral, so SQLite data is lost on restart. For a persistent DB, use a paid instance with a disk, or switch to Render PostgreSQL and change the app to use it.

---

## Option 3: Railway

1. Push to GitHub; go to [railway.app](https://railway.app).
2. **New Project** → **Deploy from GitHub** → select repo.
3. Railway detects Node; **Start Command** can be `npm start` (it inits the DB then starts the server).
4. Add a **Volume** and mount it at `db` so `db/sar.db` persists.
5. Deploy; use the generated URL.

---

## Option 4: Fly.io

```bash
# Install flyctl, then:
fly launch
# Choose app name, region; say no to PostgreSQL.

# Add a volume for the database
fly volumes create sar_data --size 1 --region <your-region>

# Mount it in fly.toml (in [mounts] section) or via:
# fly scale count 1
# In dashboard: mount volume to /app/db
```

Create `fly.toml` (or let `fly launch` generate it) and set:

```toml
[env]
  PORT = "3000"

[[services]]
  internal_port = 3000
  protocol = "tcp"

  [[services.ports]]
    port = 80

  [[services.ports]]
    port = 443

[mounts]
  source = "sar_data"
  destination = "/app/db"
```

Start command in Dockerfile or in `fly.toml`: `node db/init.js && node server.js`.

---

## Option 5: VPS (DigitalOcean, Linode, etc.)

```bash
# On the server
git clone <your-repo-url>
cd SAR1
npm ci --omit=dev
node db/init.js
npm run seed   # optional
# Use a process manager so it keeps running:
npm install -g pm2
PORT=3000 pm2 start server.js --name sar
pm2 save && pm2 startup
```

Put Nginx or Caddy in front as a reverse proxy and add TLS if needed.

---

## Environment

| Variable | Description |
|---------|-------------|
| `PORT`  | Port the server listens on (default: 3000). Set by most hosts automatically. |

Database path is fixed at `db/sar.db`. For persistence in containers, mount a volume at `db` (or `/app/db` inside the image).
