# Deploying ThreeFront at \$0 Budget

ThreeFront ships as a single Cloudflare Worker (`src/server/index.ts`) serving both static assets (`dist/`) and SQLite-backed Durable Object multiplayer rooms (`GameRoom`) via `wrangler.jsonc`.

## 1. Local Play (Solo)
Browsers block ES modules, Web Workers, and `fetch()` on `file://` URLs. Run:

```bash
npm install
npm run dev      # dev server at http://localhost:5173
```

## 2. Local Multiplayer Test (`wrangler dev`)
To test real WebSockets + SQLite Durable Objects locally before deploying:

```bash
npm run build
npx wrangler dev
```

- Check health: `GET http://127.0.0.1:8787/api/health` → `{ "ok": true, "protocolVersion": 3 }`
- Open `http://127.0.0.1:8787` in a normal window, create a room, copy the `/?room=XXXXXX` link, and open it in an **Incognito** window (so each player gets a distinct `localStorage` seat ID and secret rejoin token).

## 3. Production Deploy — Cloudflare Workers Builds (\$0, Recommended)

### Option A: Git Integration via Workers Builds (`wrangler.jsonc`)
1. Push this repository (including `wrangler.jsonc`) to GitHub / GitLab.
2. Open **Cloudflare Dashboard → Workers & Pages → Create → Connect to Git**.
3. Configure:
   - **Project name:** `threefront` *(must match `"name"` in `wrangler.jsonc`)*
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy`
   - **Preview command:** `npx wrangler preview`
   - **Path (Root directory):** `/` *(repo root — **not** `/dist`)*
   - **Environment variables:** none needed
4. Deploy. `run_worker_first: ["/ws/*", "/api/*"]` ensures static assets serve directly without burning Worker request quota, while `/ws/room/:code` routes straight to the SQLite `GameRoom` Durable Object (`new_sqlite_classes: ["GameRoom"]`).

### Option B: Manual CLI Deploy
```bash
npm run build
npx wrangler deploy
```

> **Note:** Static-only hosts (Vercel, Netlify, GitHub Pages) can serve `dist/` for Solo play, but Multiplayer requires Cloudflare Workers + Durable Objects (or a custom backend implementing the same `src/shared/protocol.ts` WebSocket contract).

## 4. Free-Tier Limits & Cost Safeguards
Verified Cloudflare Workers Free Plan limits (reset daily at **00:00 UTC**):
- **Storage backend:** SQLite-backed Durable Objects (`new_sqlite_classes`, free)
- **Requests:** **100,000 / day** (HTTP + incoming WebSocket messages + alarms)
- **SQLite rows written:** **100,000 rows / day** (`INSERT`, `UPDATE`, `DELETE`, and **`setAlarm()`** all count!)
- **Compute duration:** **13,000 GB-seconds / day** (WebSocket Hibernation keeps idle lobbies free)
- **Storage:** **5 GB** total per account (**1 GB** per Durable Object)

### Expected Match Time (Why Batching Matters)
- **Before batching (10 Hz × 3 writes/tick):** `INSERT turns` + `UPDATE meta turnNumber` + `setAlarm()` = `~30 rows/sec` → **~55 minutes/day** total across all rooms.
- **After batching (`GameRoom.ts`):**
  - Persists **50 turns per SQLite row** (`turn_batches`, 1 write per 5 seconds = `0.2 rows/sec`).
  - Derives `turnNumber` from the latest batch (zero per-tick `meta` writes).
  - Drives 10 Hz ticks from an in-memory `setInterval` backed by a **60-second watchdog alarm** (`0.017 writes/sec`) for crash recovery.
  - Combined steady-state writes: **`~0.22 rows/sec` → ~125 hours/day** of active match time (over **100×** more headroom inside the 100k rows/day free limit).

### Additional Protections in `GameRoom.ts`
- Secret per-player `rejoinToken` stored server-side in SQLite (`seats` table) and never broadcast to peers (prevents host impersonation).
- Rejects second `join` with a different `clientID` on the same WebSocket connection.
- Host-only `match_ended` stops the tick loop and deletes the watchdog alarm immediately.
- Stops ticking automatically after 10 minutes with zero connected sockets.
- Per-socket message size cap (`4 KB`) + rate limits on **every** message type (`join`, lobby config, team switches, intents).
- Strict `sanitizeWireIntent()` allowlist dropping unexpected/extra fields.
- Chunked `turn_batch` replay (`200 turns/chunk`) with progress indicator on mid-match rejoin.
- Trailing coalesce queue in `WsTransport.ts` so rapid attacks/moves within 150ms are never dropped.
