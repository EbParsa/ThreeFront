# AGENTS.md — ThreeFront

## Purpose
This file records every explicit instruction from the user, agreed-upon decisions, and the history of changes for **ThreeFront** (a 3D web-based version of OpenFront).

## Ground Rules (User Instructions)
1. **No unagreed work:** Do not create code, plans, scaffolds, dependencies, or features that the user has not explicitly asked for or agreed to.
2. **No hallucinating or filling gaps:** Never invent requirements, assumptions, or missing details. Ask before deciding anything not yet agreed upon.
3. **Interview first (`/grill-me`):** Walk down the design tree one question at a time using the questioning tool, giving a recommended answer for each question, until there is a shared understanding before any plan or implementation work begins.
4. **Keep `AGENTS.md` updated:** Save every explicit user instruction, confirmed decision, and change history entry in this file.
5. **Reuse best existing references:** Find and use the best existing open-source references, Earth models, textures, and libraries rather than building everything from scratch (verify licenses and quality before choosing).
6. **Modular, host-agnostic architecture:** Keep code modular and clean (separate simulation engine, networking/host transport, 3D globe renderer, and UI) so changing the host or multiplayer architecture later won't break other parts.

## Confirmed Project Inputs (Explicitly Provided by User)
- **Reference Repositories:**
  - `https://github.com/CloudAI-X/threejs-skills` — Three.js agent skill files (up-to-date Three.js API guidance)
  - `https://github.com/openfrontio/openfrontio` — OpenFrontIO (browser-based RTS territorial conquest game; TypeScript monorepo with `/src/client`, `/src/server`, `/packages/engine`, `/packages/engine-api`, `/packages/engine-lib`; AGPL v3 code license / CC BY-SA 4.0 assets)
- **Concept:** 3D web-based version of OpenFront.
- **Map:** A globe of Earth with natural terrains.
- **Hosting:** Free tools like Vercel, Netlify, or similar.
- **Visual Style Preference:** Full realistic globe (confirmed).

## Agreed Decisions
- **Gameplay & Multiplayer Goal:** Ideal target is OpenFront-like multiplayer if feasible at zero budget ($0). User is open to a simpler option (e.g., single-player vs bots first or lighter multiplayer architecture) if true OpenFront-scale multiplayer cannot be done reliably for free. Exact networking architecture is still undecided.
- **Visual Style:** Full realistic globe — high-resolution terrain displacement, clouds, ocean reflections, atmosphere scattering, and day/night lighting. Look for and use the best existing Earth model/texture/reference sources rather than building everything from scratch.
- **Engine Relationship:** Fork/adapt OpenFrontIO's engine (`@openfront/engine`, `@openfront/engine-api`, `@openfront/engine-lib`, `@openfront/zbin`) on an equirectangular Earth grid (faithful to real OpenFront rules, deterministic & replay-ready, **AGPL v3 license**).
- **v1 Feature Scope:** Core conquest loop first — realistic Earth globe + spawning, border expansion, attacks vs bots, troops/economy, and terrain effects. Defer navies/ports, nukes/SAMs, trains/logistics, buildings, and diplomacy/alliances to later phases.
- **Hosting & Multiplayer Path:** Cloudflare Pages (free static host) for v1, with planned expansion to Cloudflare Workers / Durable Objects free tier for WebSocket multiplayer rooms later (single $0 platform). Must stay modular so host/architecture can be swapped cleanly (`GameTransport` interface).
- **Frontend Stack:** Confirmed **TypeScript + Vite + Vanilla Three.js (`three@0.188`)** + minimal HTML/CSS HUD (lightweight, easy-to-make, good-looking sweet spot; matches OpenFrontIO's Vite tooling and `CloudAI-X/threejs-skills`).
- **Polar Regions & Playable Globe:** Entire Earth including Antarctica playable, realistic like real Earth.
- **Grid Model (Confirmed):** `@openfront/engine` equirectangular pixel grid (`1024 × 512` default for v1, scriptable to `2048 × 1024`) with surgical horizontal **antimeridian wrap (`wrapX`)** across `±180°` longitude and **deterministic latitude-weighted balancing (`cos(lat)`, floored at `0.05`)** applied to conquest speed, losses, and territory area. Verified against OpenFrontIO's actual `GameMapImpl.ts`, `AttackExecution.ts`, and `EngineConfig.ts`.
- **Territory Overlay Visuals:** Semi-transparent colored tint + crisp glowing/solid borders rendered directly in GLSL from the zero-copy `R16UI` `tileStateBuffer()` texture, plus toggles for clouds and day/night lighting.
- **Earth Textures & Atmosphere:** Self-hosted static Solar System Scope 2K base textures (CC BY 4.0) + multi-layer Fresnel atmosphere & day/night shader (`earthThreeJs` / `Earth3D` style), plus live satellite cloud map (`matteason/live-cloud-maps`, CC0 + EUMETSAT/NASA attribution) with automatic fallback to bundled static clouds.
- **Target Devices & Controls (v1):** Desktop browser first (mouse + keyboard), responsive architecture for future mobile/touch.
- **`CloudAI-X/threejs-skills`:** Installed locally (9 relevant `SKILL.md` skills into `.agents/skills/`, MIT license, targets `three@0.188`).
- **UI, Audio & Persistence (v1):** Minimal clean OpenFront-style HUD (troops, gold, attack ratio slider, player/leaderboard, clouds & day/night toggles, subtle credits popover), settings saved in `localStorage`, no audio in v1.
- **Git Setup:** Initialize local Git repository with `.gitignore` and initial commit after work is verified.

## Verified Reference Options (Research Notes — Not Yet Selected)
- **Earth Textures & Cloud Data:**
  - `solarsystemscope.com/textures` — free 2K–8K Earth day map, topography/relief, night city lights, cloud textures.
  - `github.com/matteason/live-cloud-maps` — free CORS-enabled satellite cloud maps updated every few hours (EUMETSAT).
- **Three.js Realistic Earth References:**
  - `github.com/mitchcamza/Earth3D` — custom GLSL day/night transitions + atmospheric glow.
  - `github.com/ViktorHadz/earthThreeJs` — multi-layer Earth (diffuse, specular, bump, night lights, animated clouds, Fresnel atmosphere).
  - `github.com/franky-adl/threejs-earth` — bump-mapped terrain, ocean reflections, night lights, atmospheric halo.
  - `github.com/takram-design-engineering/three-geospatial` — precomputed atmospheric scattering & volumetric clouds.
  - `github.com/vasturiano/three-globe` / `globe.gl` — Three.js globe plugin with built-in H3 hexed polygon layer.
- **Spherical Grid / Globe Logic Libraries:**
  - `h3-js` (Uber H3) — hierarchical spherical hex grid (+12 pentagons) with minimal pole distortion, built-in neighbor queries, TS typings.
  - `s2-geometry` (Google S2) — cube-sphere quad grid with low distortion for spatial indexing.
  - `Hexasphere.js` — lightweight geodesic hex+pentagon sphere grid.
  - Native `@openfront/engine` 2D equirectangular grid + latitude weighting — preserves OpenFront's pixel-smooth borders & full engine determinism.

## Open Questions (Pre-Implementation Checks Only)
_All pre-implementation checks complete and implementation plan approved on 2026-12-28._

## Change History
| Date | Summary |
| :--- | :--- |
| 2026-12-28 | Created `AGENTS.md` with explicit user instructions, confirmed inputs, empty decisions log, and open questions list. No project code or plan created. |
| 2026-12-28 | Recorded Q1 answer: user ideally wants OpenFront-like multiplayer at $0 budget, open to less if not feasible. |
| 2026-12-28 | Recorded Q2 answer: full realistic globe style; added instruction to research and use the best existing Earth model/texture references instead of building from scratch. |
| 2026-12-28 | Recorded Q3 answer: fork/adapt OpenFrontIO's `@openfront/engine` on an equirectangular Earth grid (AGPL v3). |
| 2026-12-28 | Recorded Q4 answer: v1 focuses on core conquest loop vs bots; advanced systems deferred to later phases. |
| 2026-12-28 | Recorded Q5 answer: Cloudflare Pages for v1 + Cloudflare Workers/Durable Objects free tier planned for multiplayer later. |
| 2026-12-28 | Recorded Q6 answer: prioritize sweet spot of lightweight, easy-to-make, and good-looking result; added rule #6 for modular, host-agnostic architecture. |
| 2026-12-28 | Recorded Q7 answer: entire Earth including Antarctica playable with realistic balancing; asked to search for existing engine/grid options. |
| 2026-12-28 | Added verified research notes for Earth textures, Three.js Earth reference repos, and spherical grid libraries (`h3-js`, `s2-geometry`, `Hexasphere.js`). |
| 2026-12-28 | Recorded Q8 answer: leaning toward `@openfront/engine` equirectangular grid + latitude weighting, to confirm after inspecting OpenFrontIO's grid code. |
| 2026-12-28 | Recorded Q9 answer: semi-transparent tint + crisp borders + toggles for clouds/day-night lighting. |
| 2026-12-28 | Recorded Q10 answer: self-hosted static Earth textures + Fresnel/day-night shader + live satellite clouds with automatic static fallback. |
| 2026-12-28 | Recorded Q11 answer: desktop browser first (mouse + keyboard), responsive architecture for future mobile/touch. |
| 2026-12-28 | Recorded Q12 answer: install `CloudAI-X/threejs-skills` locally once verified usable and useful. |
| 2026-12-28 | Verified `CloudAI-X/threejs-skills` (MIT license, targets Three.js `r188`, modular `SKILL.md` skills). |
| 2026-12-28 | Recorded Q13 answer: minimal OpenFront-style HUD + `localStorage` settings, no audio in v1. Discovery interview complete. |
| 2026-12-28 | Inspected OpenFrontIO engine source (`GameMapImpl.ts`, `AttackExecution.ts`, `EngineConfig.ts`, `TerrainBytes.ts`, `DeriveTerrain.ts`, `Worker.worker.ts`). Confirmed equirectangular grid + `wrapX` + latitude weights. User approved `implementation_plan.md` and asked to initialize git repo after build. |
| 2026-12-28 | Implemented ThreeFront v1: vendored `@openfront/engine*` + `zbin` (AGPL-3.0), installed 9 `threejs-*` skills (`three@0.188`), downloaded Solar System Scope 2K Earth textures & converted TIFFs to JPG, built `scripts/build-earth-map.ts` generating `1024×512` `map.bin`/`map4x.bin`/`map16x.bin` (172,239 land tiles, 48,882 Antarctica tiles), patched `GameMapImpl`/`DeriveTerrain` for `wrapX` and `EngineConfig`/`AttackExecution` for deterministic `cos(lat)` weighting (`tickFraction` & troop losses), built host-agnostic `GameTransport` + `LocalTransport` + `engine.worker.ts`, built GLSL3 `EarthGlobe` (`R16UI` territory overlay + Fresnel halo + day/night city lights + live EUMETSAT cloud loader with static fallback), minimal HUD + `localStorage` settings, and 4 Vitest suites (12/12 pass). |
| 2026-12-28 | Browser verification caught `useDefineForClassFields: true` breaking `NationNukeBehavior` field initializers. Fixed via `useDefineForClassFields: false` across `tsconfig.json`, `tsconfig.base.json`, and `vite.config.ts`. Also balanced sunlit desert exposure, smoothed atmosphere halo falloff, and raised live cloud timeout to 7s. Re-verified 25-tick Node run (0 errors), 12/12 unit tests, production `vite build`, and live browser gameplay (`Clouds · Live`, spawning, expansion, zero console/worker errors). |
| 2026-12-28 | Initialized local Git repository and created initial commit. Note for v1.1: leaderboard/win % currently reflects OpenFront's raw `numTilesOwned()` tile count (combat speed & troop losses are latitude-weighted). |
| 2026-12-28 | Fixed weighted area scoring bug: added exact integer `LAT_WEIGHT_SCALE = 10000` units in `LatitudeWeights.ts`, `GameMap`/`GameMapImpl` (`totalWeightedLandUnits`/`falloutWeightedLandUnits`), `Player`/`PlayerImpl` (`_weightedAreaUnits`/`areaUnitsOwned`), `GameImpl` (`conquer`/`relinquish`), `WinCheckExecution`, `engine.worker.ts`, and `HudView.ts`. Verified 13/13 tests, clean `vite build`, and live simulation (`Brazil` 0.27% raw → 0.47% weighted; `Antarctica West` 0.46% raw → 0.24% weighted). |
| 2026-12-28 | Next-phase Q1 answered: **Cross-continent gameplay first** (Ports & Transport Ships / boat crossings + Cities / Defense Posts). User also reported current version wouldn't start when they tried playing — investigating `vite dev` vs `preview`. |
| 2026-12-28 | Verified `vite dev` (`http://localhost:5174`) & `vite preview` (`http://localhost:4173`) both run cleanly with 0 console/network errors and balanced weighted leaderboard (`Ethiopia 0.7%`, `Colombia 0.7%`, `Argentina 0.7%`, `Nigeria 0.7%`, `Russia 0.6%`). |
| 2026-12-28 | Phase 2 Q2 answered: Compact build bar next to Attack Ratio + hotkeys (`1`: City, `2`: Defense Post, `3`: Port) + right-click to send Transport Ship across water. |
| 2026-12-28 | Phase 2 Q3 answered: **Hybrid** rendering for structures & ships — crisp SVG/HTML markers zoomed out, simple procedural 3D `InstancedMesh` meshes aligned to globe normals zoomed close. |
| 2026-12-28 | Phase 2 Q4 answered: Verify & patch water pathfinding for `wrapX` so Transport Ships sail straight across the `±180°` Pacific seam. |
| 2026-12-28 | Phase 2 Q5 answered: Include **Trade Ships** (auto-spawned between Ports for gold income) + **building upgrades** in Phase 2. |
| 2026-12-28 | Phase 2 Q6 answered: Add `DEPLOY.md` (Cloudflare Pages \$0 setup + Workers/DO roadmap) and clear `file://` launch warning. Phase 2 discovery complete. |
| 2026-12-28 | Implemented & verified Phase 2: patched `AStar.Water`, `MiniMapTransformer`, `ConnectedComponents`, `PathFinder`, and `SpatialQuery` for `wrapX` Pacific antimeridian sailing; enabled `City`, `DefensePost`, `Port`, `TransportShip`, `TradeShip`, and structure upgrades in `engine.worker.ts` & `GameTransport`/`LocalTransport`; built hybrid `UnitLayer` (SVG/HTML markers zoomed out + 5 normal-aligned procedural 3D `InstancedMesh` layers zoomed close + spherical `slerp` smoothing); added `HemisphereLight` + sun-synced `DirectionalLight` in `EarthScene`; built compact Build Bar (`1` City, `2` Defense, `3` Port) + right-click boat launch + click-to-upgrade; added `DEPLOY.md` & `file://` warning in `index.html`. Verified **17/17 tests**, clean `tsc --noEmit` + `vite build`, 120-tick smoke test (`5` Transport Ships, `0` errors), and live browser verification (`0` console/worker/network errors, `26` live unit/ship markers incl. Trade Ship diamonds & Cities). |
| 2026-12-28 | Added `wrangler.jsonc` (`name: "threefront"`, `assets.directory: "dist"`) and updated `DEPLOY.md` to match Cloudflare Workers Builds UI (`Build command: npm run build`, `Deploy command: npx wrangler deploy`, `Path: /`). |
| 2026-12-28 | Phase 3 `/grill-me` & `/plan` approved: **Phase 3A** = Multiplayer Beta (Cloudflare Worker + SQLite Durable Object `GameRoom`, WebSocket Hibernation, private invite-link rooms `/?room=AB12`, up to 16 players, FFA/Teams 2–4, `mark_disconnected` + SQLite `turns[]` rejoin replay, `run_worker_first: ["/ws/*", "/api/*"]`); **Phase 3B** = Full OpenFront Gameplay Parity (`Warship`, `Factory`/`Train`, `MissileSilo`, `SAMLauncher`, `AtomBomb`/`HydrogenBomb`/`MIRV`, `wrapX` parabola/rail fixes, 3D great-circle arcs, GLSL3 `R16UI` bit-13 fallout glow, curved rail polylines, Alliances/Donations/Embargo/Target/QuickChat/Emojis, zero-asset Web Audio SFX toggle). Mobile/touch & 2K map picker deferred to Phase 4. |
| 2026-12-28 | Implemented & verified Phase 3 (3A + 3B): added `src/shared/protocol.ts`, `src/server/index.ts`, `src/server/GameRoom.ts` (SQLite DO + WebSocket Hibernation + rate limit + rejoin replay), `src/server/tsconfig.json`, `wrangler.jsonc` (`run_worker_first` + `new_sqlite_classes`), `src/transport/WsTransport.ts`, lockstep + full-parity `engine.worker.ts` (`disabledUnits: []`, alliances & donations enabled, `TerraNullius` `null` target fix, `Embargo.target.id()` fix); patched `PathFinder.Parabola.ts` & `AStar.Rail.ts` (`RailComponents` + `RailAdapter`) for `wrapX`; added GLSL3 `R16UI` bit-13 fallout glow, `ArcLayer`, `RailLayer`, full 16-unit hybrid `UnitLayer`, zero-asset `SoundEngine` (Web Audio), Multiplayer Lobby UI, full 10-item Build Bar, Diplomacy popover & alliance request toast. Verified **22/22 tests**, clean dual `tsc --noEmit` (`src` + `src/server`), clean `vite build`, 140-tick full-parity smoke test (`0` errors), and live browser verification (`0` console/worker/WebGL/network errors). |
| 2026-12-28 | Phase 4 `/grill-me` & `/plan` approved (`implementation_plan_phase4.md`): Chill/sandbox & custom rules (`infiniteGold`, `infiniteTroops`, `instantBuild`, `randomSpawn` + expandable More Rules in Solo & MP Lobby), full tactical controls (retreat attack with real `attackID`, recall boat, demolish structure, Warship selection, QuickChat, SAM intercepts, Defense Post bit-14 overlay, nuke/SAM hover preview ring & Silo readiness badge, active attack lines, Center-on-Empire `H`, real failure/success SFX), MP reliability (`PROTOCOL_VERSION=2`, turn buffering during map load, duplicate turn-0 fix, `wsTransport` re-entry fix, DO alarm shutdown on `match_ended`, `return_to_lobby`, `isValidWireIntent`, auto-reconnect, `localStorage` seat persistence, Difficulty + team colors/totals), touch Boat Mode (`B`), clean scrollbar-free build bar, `favicon.svg`, `README.md`, and updated `DEPLOY.md`. Map resolution stays `1024×512`. |
| 2026-12-28 | Implemented & verified Phase 4: fixed `UnitType.MIRVWarhead` lookup caught in live browser verification, verified **25/25 Vitest tests**, clean dual `tsc --noEmit` (`src` + `src/server`) + `vite build`, and live browser check (`0` console/worker/WebGL/404/favicon errors; `∞ Gold`/`∞ Troops`/`Instant Build` chips, free City build, `City L1 / Upgrade / Demolish` bar, `No Silo` badges, QuickChat, compact 2-row build bar). Note: live `wrangler dev` 2-client DO test pending user push/install because `wrangler` is not installed locally. |
| 2026-12-29 | Confirmed & resolved security/reliability audit findings #1–#12 + #14 (`PROTOCOL_VERSION=3`): secret per-seat `rejoinToken` stored in SQLite `seats` table (constant-time compare, never broadcast), host-only `match_ended`, duplicate-seat join rejection on same socket, 50-turn SQLite batching (`turn_batches`) + derived `turnNumber` + in-memory 10 Hz `setInterval` with 60s watchdog alarm (`~30 rows/sec` / ~55 min/day → `~0.22 rows/sec` / ~125 hr/day), 4 KB cap + rate limits on all message types, strict `sanitizeWireIntent()` allowlist dropping extra fields, chunked `turn_batch` rejoin replay with progress banner, trailing 150ms coalesce queue in `WsTransport`, new `tests/server/gameRoom.test.ts` (4 tests), `strict: true` in `src/server/tsconfig.json`, AGPL source link (`github.com/EbParsa/ThreeFront`) in Credits popover, updated `DEPLOY.md` with 100k rows/day SQLite write limit, upgraded `vitest@5.1.2` + `sharp@latest` (`npm audit`: **0 vulnerabilities**). Verified **29/29 tests** and clean dual `tsc` + `vite build`. Deferred gradual file splitting (#13) & chunk splitting (#15) as recommended. |
