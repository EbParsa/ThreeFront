# ThreeFront

A **3D realistic Earth globe** version of [OpenFrontIO](https://github.com/openfrontio/openfrontio) built with **TypeScript, Vite, Three.js (`r188`)**, OpenFrontIO's deterministic `@openfront/engine`, and a **$0 Cloudflare Workers + SQLite Durable Objects** multiplayer backend.

## Features
- **Realistic 3D Globe:** Solar System Scope 2K Earth textures (CC BY 4.0), normal/specular terrain relief, day/night city lights, Fresnel atmosphere, and live EUMETSAT satellite clouds with automatic static fallback.
- **Full OpenFront Gameplay Parity:**
  - Seamless antimeridian wrapping (`wrapX`) for borders, water shipping, parabolic missiles, and railroads.
  - Deterministic latitude-weighted area, combat speed, and losses (`cos(lat)`, floored at `0.05`) — Antarctica is playable and balanced.
  - All structures & units: **City, Defense Post, Port, Factory/Train, Warship, Missile Silo, SAM Launcher, Atom Bomb, Hydrogen Bomb, MIRV**, Transport Ships, and Trade Ships.
  - GLSL3 `R16UI` territory overlay with **fallout glow (bit 13)** and **Defense Post bonus hatch (bit 14)**.
  - 3D great-circle missile arcs, SAM intercept bursts, active attack front lines, blast-radius/SAM preview rings, and Silo readiness badges.
  - Diplomacy (alliances, extend/break, donate gold/troops, target, embargo / embargo all), emojis, QuickChat, and zero-asset Web Audio SFX.
- **Chill / Sandbox & Custom Match Rules (Solo & Multiplayer):**
  - Core toggles: **`∞ Gold`**, **`∞ Troops`**, **`Instant Build`**, **`Random Spawn`**.
  - Expandable **More Rules**: Win %, Gold Multiplier, Starting Gold, Peace Time, No Alliances, No Nukes, No SAMs, Water Nukes, Doomsday Clock, and Overtime.
- **Multiplayer Beta (`$0` Cloudflare Free Tier):**
  - Private invite-link lobbies (`/?room=XXXXXX`), up to 16 players, FFA or Teams (2–4) with team colors/totals.
  - WebSocket Hibernation, SQLite turn replay for mid-match refresh rejoin, `localStorage` seat persistence, auto-reconnect with exponential backoff, intent validation, and automatic Durable Object alarm shutdown on match end.

## Quick Start
```bash
npm install
npm run dev       # Local solo play at http://localhost:5173
npm test          # Run Vitest suite
npm run build     # Typecheck client + worker + build dist/
```

To test **multiplayer locally**, run Cloudflare's local runtime after building:
```bash
npm run build
npx wrangler dev  # Serves app + SQLite GameRoom Durable Object locally
```
Open a normal browser window and an **Incognito** window to the same `/?room=XXXXXX` link so each window gets its own `localStorage` seat token.

## Controls
| Input | Action |
| :--- | :--- |
| Left-click drag / Scroll | Orbit / Zoom globe |
| Left-click land (enemy / neutral) | Attack using ratio slider |
| Left-click own structure | Select to **Upgrade** or **Demolish** (`Del`) |
| Left-click own Warship (`Shift` to add) | Select Warship(s); tap water to move |
| Right-click (or **Boat Mode `B`** on touch) | Launch Transport Ship or move Warship(s) |
| **`1`–`0`** | Build City / Defense / Port / Factory / Warship / Silo / SAM / Atom / H-Bomb / MIRV |
| **`Q`** | Open QuickChat |
| **`H`** / **`R`** | Center on Empire / Reset camera |
| **`C`** / **`L`** | Toggle Clouds / Day-Night lighting |
| **`Space`** | Pause (Solo only) |
| **`Esc`** | Cancel build / boat mode / selection |

## Architecture
- `src/shared/` — Protocol types, validation, `RoomConfig`, QuickChat labels
- `src/server/` — Cloudflare Worker router + SQLite `GameRoom` Durable Object
- `src/transport/` — Host-agnostic `GameTransport` (`LocalTransport`, `WsTransport`)
- `src/worker/` — Dedicated Web Worker hosting `@openfront/engine` (local & lockstep modes)
- `src/renderer/` — Three.js globe, `R16UI` shaders, hybrid `UnitLayer`, `ArcLayer`, `RailLayer`
- `src/ui/` — Minimal HUD, lobby rules, active operations panel, Diplomacy, QuickChat
- `src/audio/` — Zero-asset Web Audio API synthesizer (`SoundEngine`)

See [DEPLOY.md](DEPLOY.md) for deployment instructions and [CREDITS.md](CREDITS.md) for attributions.

## License
Code licensed under **AGPL-3.0-only** ([LICENSE](LICENSE)), matching OpenFrontIO.
