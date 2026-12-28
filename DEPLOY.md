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

- Check health: `GET http://127.0.0.1:8787/api/health` → `{ "ok": true, "protocolVersion": 2 }`
- Open `http://127.0.0.1:8787` in a normal window, create a room, copy the `/?room=XXXXXX` link, and open it in an **Incognito** window (so each player gets a distinct `localStorage` seat ID).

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
- **Compute duration:** **13,000 GB-seconds / day** (WebSocket Hibernation keeps idle lobbies free)
- **Storage:** **5 GB** total per account (**1 GB** per Durable Object)

Built-in protections in `GameRoom.ts`:
- Stops the 10 Hz alarm immediately when a match ends (`match_ended` → `status: "ended"`).
- Stops the alarm automatically after 10 minutes with zero connected sockets.
- Per-client sliding-window rate limiter (`20 intents/sec`).
- Strict `PROTOCOL_VERSION` check and `isValidWireIntent()` payload validation.
- Client-side 150ms attack/move coalescing and automatic reconnect backoff.
