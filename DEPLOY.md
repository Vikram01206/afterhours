# Deploying AFTERHOURS Live (Vercel + Render/Railway)

## Updating a live site: server first, then Vercel
The website talks to the server by a shared protocol. Put the new server up first, check `/api/health`, then deploy the website. The other way round leaves the new site talking to an old server, without suggestions, six-digit codes or the lyrics changes.

People in a room during a server deploy are put back by themselves and the song carries on.

**One push to `main` updates both**: Vercel builds the website and Railway builds the server from `server/Dockerfile`. They do not finish together, and Railway sometimes pauses deploys on free and trial plans. Until the server catches up, the new site runs on the old one: everything old works, and the newer buttons stay hidden. To see whether the server is up to date, compare the commit on Railway's Deployments tab with the newest one on GitHub.

## Keep the data
Rooms, chat and uploaded songs live in the server's data folder. **On Railway that folder is wiped on every deploy unless a volume is mounted at `/data`** and `AFTERHOURS_DATA_DIR=/data` is set. Uploads can go to Cloudflare R2 instead (see `server/src/storage/adapter.ts`).

A room is cleared a month after the last visit, files included. Rooms from when there were accounts stay until they are deleted.

Because **Vercel Serverless** does not keep persistent WebSockets (`ws`) or local disk files, the cleanest zero-compromise deployment splits:

- **Frontend (`web/`)** → **Vercel** (global CDN, HTTPS, instant deploys)
- **Realtime Backend (`server/` — WebSockets, InnerTube proxy, Lyrics proxy, SQLite + Uploads)** → **Render / Railway / Fly.io** (using the included `server/Dockerfile` and `render.yaml`)

## Step 1 — Deploy Backend (`afterhours-server`)
### Option A: Render (Blueprint)
1. Push `afterhours/` to a GitHub repo.
2. On [render.com](https://render.com), click **New → Blueprint** and select the repo (`render.yaml` is pre-configured with a persistent `/data` disk for SQLite + uploaded tracks).
3. Copy your backend URL, e.g. `https://afterhours-server.onrender.com`.

### Option B: Railway
1. New Project → Deploy from GitHub repo → Root Directory: `/` → Dockerfile: `server/Dockerfile`.
2. Mount a persistent volume at `/data`.
3. Generate a public domain, e.g. `https://afterhours-server.up.railway.app`.

## Step 2 — Deploy Frontend on Vercel
1. On [vercel.com](https://vercel.com), click **Add New → Project** and select the repo.
2. Leave **Root Directory** empty (the repo root). `vercel.json` there builds only the website; the server runs on Railway. Setting it to `web` works too.
3. Add Environment Variables:
   - `VITE_API_URL` = `https://your-backend-url` *(no trailing slash)*
   - `VITE_WS_URL` = `wss://your-backend-url` *(no trailing slash)*
4. Deploy! `vercel.json` sends every address to the app, so opening `/room/482913` directly or refreshing it works.

## Step 3 — Lock Down CORS on Backend
Set on your Render / Railway service:
```env
ALLOWED_ORIGINS=https://your-app.vercel.app
```
*(Redeploy backend once after setting `ALLOWED_ORIGINS`.)*

Uploaded files get 300 MB altogether and 150 MB a room, so they can never fill a 500 MB volume. With a bigger one, raise `MAX_STORAGE_MB` and `MAX_ROOM_STORAGE_MB`.

## Optional: Add BitChord-Compatible Lossless Addons
```env
AFTERHOURS_ADDONS=[{"id":"lossless","name":"My Addon","baseUrl":"https://..."}]
```
