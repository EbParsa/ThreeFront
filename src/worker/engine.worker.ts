import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  GameUpdateViewData,
  PlayerUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import { MapFiles, MapManifest } from "@openfront/engine-api/game/MapFiles";
import { GameStartInfo, Intent } from "@openfront/engine-api/Schemas";
import { createGameRunner, GameRunner } from "@openfront/engine/GameRunner";
import type {
  BuildableKind,
  BuildCosts,
  DifficultyKey,
  HudSnapshot,
  MapReadyInfo,
  MatchConfig,
  PlayerIntent,
  PlayerSummary,
  TileDeltaUpdate,
  UnitKind,
  UnitSummary,
} from "../transport/GameTransport";

// Deterministic distinct palette tuned for readability over realistic Earth textures
const PALETTE = [
  "#3b82f6", "#ef4444", "#22c55e", "#f59e0b", "#a855f7", "#06b6d4",
  "#f43f5e", "#84cc16", "#ec4899", "#14b8a6", "#f97316", "#6366f1",
  "#eab308", "#10b981", "#d946ef", "#0ea5e9", "#fb7185", "#a3e635",
  "#c084fc", "#2dd4bf", "#fb923c", "#818cf8", "#facc15", "#34d399",
];

const SELF_COLOR = "#38bdf8";

function colorForSmallID(smallID: number, isSelf: boolean): string {
  if (isSelf) return SELF_COLOR;
  return PALETTE[Math.abs(smallID) % PALETTE.length];
}

function mapDifficulty(d: DifficultyKey): Difficulty {
  switch (d) {
    case "Easy": return Difficulty.Easy;
    case "Medium": return Difficulty.Medium;
    case "Hard": return Difficulty.Hard;
    case "Impossible": return Difficulty.Impossible;
    default: return Difficulty.Medium;
  }
}

export type WorkerInbound =
  | { type: "start"; config: MatchConfig; baseUrl: string }
  | { type: "intent"; intent: PlayerIntent }
  | { type: "set_paused"; paused: boolean }
  | { type: "stop" };

export type WorkerOutbound =
  | { type: "map_ready"; info: MapReadyInfo }
  | { type: "tile_update"; delta: TileDeltaUpdate }
  | { type: "hud_update"; hud: HudSnapshot }
  | { type: "units_update"; units: UnitSummary[] }
  | { type: "error"; message: string };

const VISIBLE_UNIT_TYPES: Partial<Record<UnitType, UnitKind>> = {
  [UnitType.City]: "City",
  [UnitType.DefensePost]: "DefensePost",
  [UnitType.Port]: "Port",
  [UnitType.TransportShip]: "TransportShip",
  [UnitType.TradeShip]: "TradeShip",
};

function toEngineUnitType(kind: BuildableKind): UnitType {
  switch (kind) {
    case "City": return UnitType.City;
    case "DefensePost": return UnitType.DefensePost;
    case "Port": return UnitType.Port;
  }
}

const TICK_MS = 100; // 10 ticks/sec — native OpenFront simulation cadence
const SELF_CLIENT_ID = "local-human";

let runner: GameRunner | null = null;
let tickTimer: number | null = null;
let paused = false;
type ClientIntent = Intent & { clientID: string };
let pendingIntents: ClientIntent[] = [];
let playerMap = new Map<string, PlayerSummary>();
let smallIDToPlayerID = new Map<number, string>();
let totalLandTiles = 0;
let mapWidth = 1024;
let mapHeight = 512;
let winnerInfo: { name: string; isSelf: boolean } | null = null;
let selfSpawned = false;
let lastHudPushTick = -1;
let turnNumber = 0;

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function post(msg: WorkerOutbound, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

function stopLoop(): void {
  if (tickTimer !== null) {
    self.clearInterval(tickTimer);
    tickTimer = null;
  }
  runner = null;
  pendingIntents = [];
  playerMap.clear();
  smallIDToPlayerID.clear();
  winnerInfo = null;
  selfSpawned = false;
  paused = false;
  lastHudPushTick = -1;
  turnNumber = 0;
}

function applyPlayerUpdate(pu: PlayerUpdate): void {
  const existing = playerMap.get(pu.id);
  const smallID = pu.smallID ?? existing?.smallID ?? 0;
  const clientID = pu.clientID !== undefined ? pu.clientID : (existing?.clientID ?? null);
  const isSelf = clientID === SELF_CLIENT_ID;
  const isHuman =
    pu.playerType !== undefined
      ? pu.playerType === PlayerType.Human
      : (existing?.isHuman ?? false);

  const summary: PlayerSummary = {
    id: pu.id,
    smallID,
    clientID,
    name: pu.name ?? existing?.name ?? "Nation",
    displayName: pu.displayName ?? existing?.displayName ?? pu.name ?? "Nation",
    isHuman,
    isSelf,
    isAlive: pu.isAlive ?? existing?.isAlive ?? true,
    hasSpawned: pu.hasSpawned ?? existing?.hasSpawned ?? false,
    color: existing?.color ?? colorForSmallID(smallID, isSelf),
    tilesOwned: pu.tilesOwned ?? existing?.tilesOwned ?? 0,
    areaUnitsOwned: existing?.areaUnitsOwned ?? 0,
    troops: pu.troops ?? existing?.troops ?? 0,
    gold: pu.gold !== undefined ? Number(pu.gold) : (existing?.gold ?? 0),
    labelX: existing?.labelX ?? null,
    labelY: existing?.labelY ?? null,
  };

  if (pu.nameViewData) {
    summary.labelX = (pu.nameViewData.x + 0.5) / mapWidth;
    summary.labelY = (pu.nameViewData.y + 0.5) / mapHeight;
  } else if (pu.spawnTile !== undefined && summary.labelX === null) {
    summary.labelX = ((pu.spawnTile % mapWidth) + 0.5) / mapWidth;
    summary.labelY = (Math.floor(pu.spawnTile / mapWidth) + 0.5) / mapHeight;
  }

  playerMap.set(pu.id, summary);
  if (smallID > 0) {
    smallIDToPlayerID.set(smallID, pu.id);
  }
  if (isSelf && summary.hasSpawned) {
    selfSpawned = true;
  }
}

function handleGameUpdate(gu: GameUpdateViewData): void {
  if (gu.packedTileUpdates && gu.packedTileUpdates.length > 0) {
    // Copy slice so ownership transfers cleanly without mutating engine internals
    const copy = new Uint32Array(gu.packedTileUpdates);
    post(
      {
        type: "tile_update",
        delta: { tick: gu.tick, packedTileUpdates: copy },
      },
      [copy.buffer],
    );
  }

  const playerUpdates = gu.updates[GameUpdateType.Player];
  if (playerUpdates) {
    for (const pu of playerUpdates) {
      applyPlayerUpdate(pu);
    }
  }

  if (gu.packedPlayerUpdates && gu.packedPlayerUpdates.length > 0) {
    const arr = gu.packedPlayerUpdates;
    for (let i = 0; i + 4 < arr.length; i += 5) {
      const smallID = arr[i];
      const pid = smallIDToPlayerID.get(smallID);
      if (!pid) continue;
      const p = playerMap.get(pid);
      if (!p) continue;
      p.tilesOwned = arr[i + 1];
      p.gold = arr[i + 2];
      p.troops = arr[i + 3];
    }
  }

  if (gu.playerNameViewData) {
    for (const [pid, nvd] of Object.entries(gu.playerNameViewData)) {
      const p = playerMap.get(pid);
      if (!p) continue;
      p.labelX = (nvd.x + 0.5) / mapWidth;
      p.labelY = (nvd.y + 0.5) / mapHeight;
    }
  }

  const winUpdates = gu.updates[GameUpdateType.Win];
  if (winUpdates && winUpdates.length > 0) {
    const w = winUpdates[0];
    if (w.winner && w.winner[0] === "player") {
      const wp = playerMap.get(w.winner[1]);
      winnerInfo = {
        name: wp?.displayName ?? "Winner",
        isSelf: wp?.isSelf ?? false,
      };
    } else if (w.winner) {
      winnerInfo = { name: String(w.winner[1] ?? "Winner"), isSelf: false };
    }
  }

  // Push HUD snapshot every 2 ticks (5 Hz) or immediately on key events
  const important = Boolean(playerUpdates?.length || winUpdates?.length || gu.tick === 0);
  if (important || gu.tick - lastHudPushTick >= 2) {
    lastHudPushTick = gu.tick;
    if (runner) {
      for (const ep of runner.game.players()) {
        const s = playerMap.get(ep.id());
        if (s) s.areaUnitsOwned = ep.areaUnitsOwned();
      }
    }
    const all = Array.from(playerMap.values());
    const selfPlayer = all.find((p) => p.isSelf) ?? null;
    const totalLandAreaUnits = runner
      ? Math.max(1, runner.game.totalWeightedLandUnits() - runner.game.falloutWeightedLandUnits())
      : totalLandTiles * 10000;
    let buildCosts: BuildCosts = { City: 125_000, DefensePost: 50_000, Port: 125_000 };
    if (runner && selfPlayer) {
      const ep = runner.game.players().find((p) => p.id() === selfPlayer.id);
      if (ep) {
        const cfg = runner.game.config();
        buildCosts = {
          City: Number(cfg.unitInfo(UnitType.City).cost(runner.game, ep)),
          DefensePost: Number(cfg.unitInfo(UnitType.DefensePost).cost(runner.game, ep)),
          Port: Number(cfg.unitInfo(UnitType.Port).cost(runner.game, ep)),
        };
      }
    }
    post({
      type: "hud_update",
      hud: {
        tick: gu.tick,
        inSpawnPhase: runner ? runner.game.inSpawnPhase() : false,
        paused,
        totalLandTiles,
        totalLandAreaUnits,
        buildCosts,
        self: selfPlayer ? { ...selfPlayer } : null,
        players: all
          .filter((p) => p.isAlive || p.isSelf)
          .sort((a, b) => b.areaUnitsOwned - a.areaUnitsOwned)
          .map((p) => ({ ...p })),
        winner: winnerInfo,
      },
    });
  }

  // Push compact unit snapshot every tick for smooth ship interpolation
  if (runner) {
    const outUnits: UnitSummary[] = [];
    for (const u of runner.game.units()) {
      if (!u.isActive()) continue;
      const kind = VISIBLE_UNIT_TYPES[u.type()];
      if (!kind) continue;
      const owner = u.owner();
      const summary = playerMap.get(owner.id());
      outUnits.push({
        id: u.id(),
        type: kind,
        ownerSmallID: owner.smallID(),
        color: summary?.color ?? "#94a3b8",
        isSelf: summary?.isSelf ?? false,
        tile: u.tile(),
        lastTile: u.lastTile(),
        level: u.level(),
        underConstruction: u.isUnderConstruction(),
        troops: u.troops(),
      });
    }
    post({ type: "units_update", units: outUnits });
  }
}

async function fetchMapFiles(baseUrl: string): Promise<MapFiles> {
  const prefix = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const [manifestRes, mapRes, map4xRes, map16xRes] = await Promise.all([
    fetch(`${prefix}assets/maps/earth/manifest.json`),
    fetch(`${prefix}assets/maps/earth/map.bin`),
    fetch(`${prefix}assets/maps/earth/map4x.bin`),
    fetch(`${prefix}assets/maps/earth/map16x.bin`),
  ]);

  if (!manifestRes.ok || !mapRes.ok || !map4xRes.ok || !map16xRes.ok) {
    throw new Error("Failed to load Earth map assets.");
  }

  const manifest = (await manifestRes.json()) as MapManifest;
  const mapBin = new Uint8Array(await mapRes.arrayBuffer());
  const map4xBin = new Uint8Array(await map4xRes.arrayBuffer());
  const map16xBin = new Uint8Array(await map16xRes.arrayBuffer());

  return {
    map: GameMapType.World,
    mapSize: GameMapSize.Normal,
    manifest,
    mapBin,
    map4xBin,
    map16xBin,
    wrapX: true,
    useLatWeights: true,
  };
}

async function startMatch(config: MatchConfig, baseUrl: string): Promise<void> {
  stopLoop();
  const mapFiles = await fetchMapFiles(baseUrl);
  mapWidth = mapFiles.manifest.map.width;
  mapHeight = mapFiles.manifest.map.height;
  totalLandTiles = mapFiles.manifest.map.num_land_tiles;

  // Send a copy of terrain bytes to renderer before engine takes ownership
  const terrainCopy = new Uint8Array(mapFiles.mapBin!);
  post(
    {
      type: "map_ready",
      info: {
        width: mapWidth,
        height: mapHeight,
        numLandTiles: totalLandTiles,
        terrain: terrainCopy,
      },
    },
    [terrainCopy.buffer],
  );

  // Phase 2 scope: enable City, DefensePost, Port, TransportShip & TradeShip.
  // Keep nukes, SAMs, warships, factories, trains & alliances disabled for later phases.
  const disabledUnits: UnitType[] = [
    UnitType.Factory,
    UnitType.MissileSilo,
    UnitType.SAMLauncher,
    UnitType.Warship,
    UnitType.AtomBomb,
    UnitType.HydrogenBomb,
    UnitType.MIRV,
    UnitType.Train,
  ];

  const gameStart: GameStartInfo = {
    gameID: `tf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    lobbyCreatedAt: Date.now(),
    config: {
      gameMap: GameMapType.World,
      gameMapSize: GameMapSize.Normal,
      gameType: GameType.Singleplayer,
      gameMode: GameMode.FFA,
      difficulty: mapDifficulty(config.difficulty),
      donateGold: false,
      donateTroops: false,
      disableAlliances: true,
      disabledUnits,
      nations: config.nationCount > 0 ? config.nationCount : "disabled",
      bots: config.botCount,
      infiniteGold: false,
      infiniteTroops: false,
      instantBuild: false,
      randomSpawn: false,
    },
    players: [
      {
        clientID: SELF_CLIENT_ID,
        username: config.username.trim().slice(0, 20) || "Commander",
        clanTag: null,
        isLobbyCreator: true,
      },
    ],
  };

  runner = await createGameRunner(
    gameStart,
    SELF_CLIENT_ID,
    mapFiles,
    (gu) => {
      if ("errMsg" in gu) {
        post({ type: "error", message: gu.errMsg });
      } else {
        handleGameUpdate(gu);
      }
    },
  );

  // Seed initial tick so map & nations appear immediately while picking spawn
  runner.addTurn({ turnNumber: turnNumber++, intents: [] });
  runner.executeNextTick(1);

  tickTimer = self.setInterval(() => {
    if (!runner || paused) return;
    if (winnerInfo) return;
    const intents = pendingIntents;
    pendingIntents = [];
    runner.addTurn({ turnNumber: turnNumber++, intents });
    runner.executeNextTick(1);
  }, TICK_MS);
}

function enqueueIntent(intent: PlayerIntent): void {
  if (!runner) return;
  if (intent.type === "toggle_pause") {
    paused = !paused;
    return;
  }
  if (intent.type === "spawn") {
    pendingIntents.push({
      type: "spawn",
      clientID: SELF_CLIENT_ID,
      tile: intent.tile,
    });
    // Execute spawn promptly for snappy feel
    if (!selfSpawned && runner.game.inSpawnPhase()) {
      const turnIntents = pendingIntents;
      pendingIntents = [];
      runner.addTurn({
        turnNumber: turnNumber++,
        intents: turnIntents,
      });
      runner.executeNextTick(1);
    }
    return;
  }
  if (intent.type === "attack") {
    const targetID =
      intent.targetSmallID === null || intent.targetSmallID === 0
        ? runner.game.terraNullius().id()
        : (smallIDToPlayerID.get(intent.targetSmallID) ?? null);
    const selfPlayer = Array.from(playerMap.values()).find((p) => p.isSelf);
    if (!selfPlayer) return;
    if (targetID === selfPlayer.id) return;
    const troops = Math.max(1, Math.floor(selfPlayer.troops * Math.max(0.01, Math.min(1, intent.ratio))));
    pendingIntents.push({
      type: "attack",
      clientID: SELF_CLIENT_ID,
      targetID,
      troops,
    });
    return;
  }
  if (intent.type === "cancel_attack") {
    const targetID =
      intent.targetSmallID === null || intent.targetSmallID === 0
        ? runner.game.terraNullius().id()
        : (smallIDToPlayerID.get(intent.targetSmallID) ?? null);
    if (!targetID) return;
    pendingIntents.push({
      type: "cancel_attack",
      clientID: SELF_CLIENT_ID,
      attackID: targetID,
    });
    return;
  }
  if (intent.type === "build_unit") {
    pendingIntents.push({
      type: "build_unit",
      clientID: SELF_CLIENT_ID,
      unit: toEngineUnitType(intent.unit),
      tile: intent.tile,
    });
    return;
  }
  if (intent.type === "upgrade_structure") {
    pendingIntents.push({
      type: "upgrade_structure",
      clientID: SELF_CLIENT_ID,
      unit: toEngineUnitType(intent.unit),
      unitId: intent.unitId,
      amount: 1,
    });
    return;
  }
  if (intent.type === "boat_attack") {
    const selfPlayer = Array.from(playerMap.values()).find((p) => p.isSelf);
    if (!selfPlayer) return;
    const troops = Math.max(1, Math.floor(selfPlayer.troops * Math.max(0.01, Math.min(1, intent.ratio))));
    pendingIntents.push({
      type: "boat",
      clientID: SELF_CLIENT_ID,
      dst: intent.dst,
      troops,
    });
  }
}

ctx.onmessage = (e: MessageEvent<WorkerInbound>) => {
  const msg = e.data;
  switch (msg.type) {
    case "start":
      void startMatch(msg.config, msg.baseUrl).catch((err) => {
        post({
          type: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      });
      break;
    case "intent":
      enqueueIntent(msg.intent);
      break;
    case "set_paused":
      paused = msg.paused;
      break;
    case "stop":
      stopLoop();
      break;
  }
};
