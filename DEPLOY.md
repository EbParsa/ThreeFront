# Deploying ThreeFront at \$0 Budget

ThreeFront is built as a pure static Vite app (`dist/`) with a decoupled `GameTransport` interface (`src/transport/GameTransport.ts`).

## 1. Local Play (Required — Don't Open `index.html` via `file://`)
Browsers block ES modules, Web Workers, and `fetch()` when opening HTML files directly from disk. Run one of:

```bash
npm install
npm run dev      # dev server at http://localhost:5173
# or:
npm run build
npm run preview  # production build at http://localhost:4173
```

## 2. Static Deployment — Cloudflare Workers Builds (\$0, Recommended)

### Option A: Git Integration via Workers Builds (`wrangler.jsonc`)
1. Push this repository (including `wrangler.jsonc`) to GitHub / GitLab.
2. Open **Cloudflare Dashboard → Workers & Pages → Create → Connect to Git**.
3. Select the repository and configure:
   - **Project name:** `threefront` *(must match `"name"` in `wrangler.jsonc`)*
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy`
   - **Preview command:** `npx wrangler preview`
   - **Path (Root directory):** `/` *(leave at repo root — **not** `/dist`)*
   - **Environment variables:** none needed
4. Deploy. Cloudflare serves `dist/` (globe textures, `map.bin`, ES worker) globally over HTTPS for free, and keeps you on the same Worker for future Durable Objects multiplayer.

### Option B: Classic Cloudflare Pages
1. Open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Configure:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Root directory:** *(leave empty)*

### Option C: Manual CLI Deploy (Wrangler)
```bash
npm run build
npx wrangler deploy
```

*(Because `vite.config.ts` uses `base: "./"`, the exact same `dist/` bundle also deploys unchanged to Vercel, Netlify, or GitHub Pages.)*

## 3. Zero-Budget Multiplayer Roadmap (Cloudflare Workers + Durable Objects)

### Verified Free Plan Limits (Reset Daily at 00:00 UTC)
- **Storage backend:** SQLite-backed Durable Objects (included on Workers Free plan)
- **Requests:** **100,000 requests / day** (includes HTTP requests, **every incoming WebSocket message**, and alarms)
- **Compute duration:** **13,000 GB-seconds / day** (WebSocket Hibernation keeps idle sockets free of duration cost)
- **Storage:** **5 GB** total per account (**1 GB** per Durable Object)

### Is It Usable for Real Multiplayer?
- **Friends / small beta lobbies — YES:** `@openfront/engine` is deterministic lockstep, so clients run the simulation locally and only exchange tiny intents (`spawn`, `attack`, `boat`, `build_unit`, `upgrade_structure`). A 10-player match sending ~1 intent every 2 seconds uses ~3,000 incoming messages per 10-minute match (~25–30 matches/day for \$0).
- **Large public OpenFront-scale traffic — NO:** Hundreds of concurrent 50-player lobbies will hit the 100k/day quota until 00:00 UTC reset. At that scale, upgrade to **Workers Paid (\$5/month)** or swap the relay server to a VPS/Docker host.

### Architecture Seam
Adding multiplayer only requires implementing `WsTransport implements GameTransport` in `src/transport/` and connecting it to a Durable Object room that collects player intents and broadcasts deterministic `Turn` batches. **`src/renderer/` and `src/ui/` stay unchanged.**
