import {
  AllPlayers,
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  MessageType,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  type GameUpdateViewData,
  type PlayerUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import type { MapFiles, MapManifest } from "@openfront/engine-api/game/MapFiles";
import type { GameStartInfo, Intent } from "@openfront/engine-api/Schemas";
import { createGameRunner, type GameRunner } from "@openfront/engine/GameRunner";
import {
  clampRoomConfig,
  DEFAULT_ROOM_CONFIG,
  formatRulesSummary,
  MAP_SIZE_INFO,
  type MapSizePreset,
  type RoomConfig,
  type WireGameStart,
  type WireIntent,
  type WireTurn,
} from "../shared/protocol";
import { formatQuickChatKey } from "../shared/quickChat";
import {
  DEFAULT_BUILD_COSTS,
  type BuildableKind,
  type BuildCosts,
  type DifficultyKey,
  type GameEvent,
  type HudSnapshot,
  type MapReadyInfo,
  type MatchConfig,
  type OutgoingAttackSummary,
  type PlayerIntent,
  type PlayerSummary,
  type RailUpdate,
  type TeamTotalSummary,
  type TileDeltaUpdate,
  type UnitKind,
  type UnitSummary,
} from "../transport/GameTransport";

// Deterministic distinct palette tuned for readability over realistic Earth textures
const PALETTE = [
  "#3b82f6", "#ef4444", "#22c55e", "#f59e0b", "#a855f7", "#06b6d4",
  "#f43f5e", "#84cc16", "#ec4899", "#14b8a6", "#f97316", "#6366f1",
  "#eab308", "#10b981", "#d946ef", "#0ea5e9", "#fb7185", "#a3e635",
  "#c084fc", "#2dd4bf", "#fb923c", "#818cf8", "#facc15", "#34d399",
];

const TEAM_COLORS: Record<string, string> = {
  Red: "#ef4444",
  Blue: "#3b82f6",
  Yellow: "#eab308",
  Green: "#22c55e",
  Purple: "#a855f7",
  Orange: "#f97316",
  Teal: "#14b8a6",
};

const SELF_COLOR = "#38bdf8";

function colorForPlayer(smallID: number, isSelf: boolean, team: string | null): string {
  if (team && TEAM_COLORS[team]) return TEAM_COLORS[team];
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

const UNIT_KIND_BY_ENGINE: Partial<Record<UnitType, UnitKind>> = {
  [UnitType.City]: "City",
  [UnitType.DefensePost]: "DefensePost",
  [UnitType.Port]: "Port",
  [UnitType.Factory]: "Factory",
  [UnitType.Warship]: "Warship",
  [UnitType.MissileSilo]: "MissileSilo",
  [UnitType.SAMLauncher]: "SAMLauncher",
  [UnitType.AtomBomb]: "AtomBomb",
  [UnitType.HydrogenBomb]: "HydrogenBomb",
  [UnitType.MIRV]: "MIRV",
  [UnitType.MIRVWarhead]: "MIRVWarhead",
  [UnitType.SAMMissile]: "SAMMissile",
  [UnitType.Shell]: "Shell",
  [UnitType.TransportShip]: "TransportShip",
  [UnitType.TradeShip]: "TradeShip",
  [UnitType.Train]: "Train",
};

const BUILDABLE_BY_UNIT_TYPE: Partial<Record<UnitType, BuildableKind>> = {
  [UnitType.City]: "City",
  [UnitType.DefensePost]: "DefensePost",
  [UnitType.Port]: "Port",
  [UnitType.Factory]: "Factory",
  [UnitType.Warship]: "Warship",
  [UnitType.MissileSilo]: "MissileSilo",
  [UnitType.SAMLauncher]: "SAMLauncher",
  [UnitType.AtomBomb]: "AtomBomb",
  [UnitType.HydrogenBomb]: "HydrogenBomb",
  [UnitType.MIRV]: "MIRV",
};

const NUKE_TYPES = new Set<UnitKind>([
  "AtomBomb",
  "HydrogenBomb",
  "MIRV",
  "MIRVWarhead",
  "SAMMissile",
]);

function toEngineUnitType(kind: BuildableKind): UnitType {
  switch (kind) {
    case "City": return UnitType.City;
    case "DefensePost": return UnitType.DefensePost;
    case "Port": return UnitType.Port;
    case "Factory": return UnitType.Factory;
    case "Warship": return UnitType.Warship;
    case "MissileSilo": return UnitType.MissileSilo;
    case "SAMLauncher": return UnitType.SAMLauncher;
    case "AtomBomb": return UnitType.AtomBomb;
    case "HydrogenBomb": return UnitType.HydrogenBomb;
    case "MIRV": return UnitType.MIRV;
  }
}

function disabledUnitsFromRules(rules: RoomConfig): UnitType[] {
  const out: UnitType[] = [];
  if (rules.disableNukes) {
    out.push(UnitType.MissileSilo, UnitType.AtomBomb, UnitType.HydrogenBomb, UnitType.MIRV);
  }
  if (rules.disableSams) {
    out.push(UnitType.SAMLauncher);
  }
  return out;
}

export type WorkerInbound =
  | { type: "start"; config: MatchConfig; baseUrl: string }
  | {
      type: "start_lockstep";
      selfClientID: string;
      gameStart: WireGameStart;
      initialTurns: WireTurn[];
      baseUrl: string;
    }
  | { type: "server_turn"; turn: WireTurn }
  | { type: "server_turn_batch"; turns: WireTurn[]; done: boolean }
  | { type: "intent"; intent: PlayerIntent }
  | { type: "set_paused"; paused: boolean }
  | { type: "stop" };

export type WorkerOutbound =
  | { type: "map_ready"; info: MapReadyInfo }
  | { type: "tile_update"; delta: TileDeltaUpdate }
  | { type: "hud_update"; hud: HudSnapshot }
  | { type: "units_update"; units: UnitSummary[] }
  | { type: "rail_update"; rail: RailUpdate }
  | { type: "events"; events: GameEvent[] }
  | { type: "error"; message: string };

type ClientIntent = Intent & { clientID: string };

const TICK_MS = 100;
const LOCAL_SELF_CLIENT_ID = "local-human";

let mode: "local" | "lockstep" = "local";
let selfClientID = LOCAL_SELF_CLIENT_ID;
let runner: GameRunner | null = null;
let tickTimer: number | null = null;
let paused = false;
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
let knownLaunches = new Set<number>();
let catchingUp = false;
let activeRules: RoomConfig = { ...DEFAULT_ROOM_CONFIG };
let disabledBuildables: BuildableKind[] = [];
let rulesSummary: string[] = [];

// Lockstep startup turn buffer (prevents dropping early turns while fetchMapFiles awaits!)
let lockstepInitializing = false;
let bufferedServerTurns: WireTurn[] = [];
let lastAppliedServerTurn = -1;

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
  bufferedServerTurns = [];
  lockstepInitializing = false;
  lastAppliedServerTurn = -1;
  playerMap.clear();
  smallIDToPlayerID.clear();
  knownLaunches.clear();
  winnerInfo = null;
  selfSpawned = false;
  paused = false;
  catchingUp = false;
  lastHudPushTick = -1;
  turnNumber = 0;
}

function applyPlayerUpdate(pu: PlayerUpdate): void {
  const existing = playerMap.get(pu.id);
  const smallID = pu.smallID ?? existing?.smallID ?? 0;
  const clientID = pu.clientID !== undefined ? pu.clientID : (existing?.clientID ?? null);
  const isSelf = clientID === selfClientID;
  const team = pu.team !== undefined ? pu.team : (existing?.team ?? null);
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
    team,
    isHuman,
    isSelf,
    isAlive: pu.isAlive ?? existing?.isAlive ?? true,
    isTraitor: pu.isTraitor ?? existing?.isTraitor ?? false,
    isDisconnected: pu.isDisconnected ?? existing?.isDisconnected ?? false,
    hasSpawned: pu.hasSpawned ?? existing?.hasSpawned ?? false,
    color: team && TEAM_COLORS[team]
      ? TEAM_COLORS[team]
      : (existing?.color ?? colorForPlayer(smallID, isSelf, team)),
    tilesOwned: pu.tilesOwned ?? existing?.tilesOwned ?? 0,
    areaUnitsOwned: existing?.areaUnitsOwned ?? 0,
    troops: pu.troops ?? existing?.troops ?? 0,
    gold: pu.gold !== undefined ? Number(pu.gold) : (existing?.gold ?? 0),
    allyIDs: existing?.allyIDs ?? [],
    embargoedBySelf: existing?.embargoedBySelf ?? false,
    labelX: existing?.labelX ?? null,
    labelY: existing?.labelY ?? null,
  };

  if (pu.alliances) {
    summary.allyIDs = pu.alliances.map((a) => a.other);
  }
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
    for (const pu of playerUpdates) applyPlayerUpdate(pu);
  }

  if (gu.packedPlayerUpdates && gu.packedPlayerUpdates.length > 0) {
    const arr = gu.packedPlayerUpdates;
    for (let i = 0; i + 4 < arr.length; i += 5) {
      const pid = smallIDToPlayerID.get(arr[i]);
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

  // Forward railroad construction / destruction events
  const railAdded = gu.updates[GameUpdateType.RailroadConstructionEvent];
  const railRemoved = gu.updates[GameUpdateType.RailroadDestructionEvent];
  if ((railAdded && railAdded.length > 0) || (railRemoved && railRemoved.length > 0)) {
    const rail: RailUpdate = {
      added: (railAdded ?? []).map((r) => ({ id: r.id, tiles: r.tiles })),
      removed: (railRemoved ?? []).map((r) => r.id),
    };
    post({ type: "rail_update", rail });
  }

  // Suppress transient UI/audio events while fast-forwarding rejoin replay
  const events: GameEvent[] = [];
  if (!catchingUp) {
    const selfP = Array.from(playerMap.values()).find((p) => p.isSelf);
    const reqs = gu.updates[GameUpdateType.AllianceRequest];
    if (reqs && selfP) {
      for (const req of reqs) {
        if (req.recipientID === selfP.smallID) {
          const fromPID = smallIDToPlayerID.get(req.requestorID);
          const fromP = fromPID ? playerMap.get(fromPID) : undefined;
          if (fromP) {
            events.push({
              kind: "alliance_request",
              fromID: fromP.id,
              fromName: fromP.displayName,
              fromSmallID: fromP.smallID,
            });
          }
        }
      }
    }
    const broke = gu.updates[GameUpdateType.BrokeAlliance];
    if (broke && selfP) {
      for (const b of broke) {
        if (b.betrayedID === selfP.smallID) {
          const traitorPID = smallIDToPlayerID.get(b.traitorID);
          const traitor = traitorPID ? playerMap.get(traitorPID) : undefined;
          events.push({ kind: "alliance_broken", name: traitor?.displayName ?? "An ally" });
        }
      }
    }
    const emojis = gu.updates[GameUpdateType.Emoji];
    if (emojis) {
      for (const em of emojis) {
        const pid = smallIDToPlayerID.get(em.emoji.senderID);
        if (pid) events.push({ kind: "emoji", playerID: pid, emoji: String(em.emoji.message) });
      }
    }
    const chats = gu.updates[GameUpdateType.DisplayChatEvent];
    if (chats) {
      for (const c of chats) {
        const sender = c.playerID ? playerMap.get(smallIDToPlayerID.get(c.playerID) ?? "") : undefined;
        events.push({
          kind: "quick_chat",
          fromName: sender?.displayName ?? "Commander",
          text: formatQuickChatKey(c.key),
        });
      }
    }
    const displayEvents = gu.updates[GameUpdateType.DisplayEvent];
    if (displayEvents) {
      for (const de of displayEvents) {
        if (de.messageType === MessageType.SAM_HIT) {
          const ownerPID = de.playerID ? smallIDToPlayerID.get(de.playerID) : undefined;
          const unitTile =
            de.unitID !== undefined && runner ? runner.game.unit(de.unitID)?.tile() : undefined;
          const fallbackTile =
            ownerPID && runner
              ? runner.game
                  .players()
                  .find((p) => p.id() === ownerPID)
                  ?.units(UnitType.SAMLauncher)[0]
                  ?.tile()
              : undefined;
          const tile = unitTile ?? fallbackTile;
          if (tile !== undefined) {
            events.push({ kind: "sam_intercept", tile, color: "#38bdf8" });
          }
        }
      }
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
    if (winnerInfo && !catchingUp) {
      events.push({ kind: "win", isSelf: winnerInfo.isSelf, name: winnerInfo.name });
    }
  }

  const important = Boolean(playerUpdates?.length || winUpdates?.length || gu.tick === 0);
  if (!catchingUp && (important || gu.tick - lastHudPushTick >= 2)) {
    lastHudPushTick = gu.tick;
    let selfEmbargoes = new Set<string>();
    let outgoingAttacks: OutgoingAttackSummary[] = [];
    let siloReadyCount = 0;
    let siloTotalCount = 0;
    let siloNextReadySec = 0;
    let nukeRadii = { AtomBomb: 24, HydrogenBomb: 55, MIRV: 20 };
    let samRange = 75;
    let buildCosts: BuildCosts = { ...DEFAULT_BUILD_COSTS };

    if (runner) {
      const cfg = runner.game.config();
      nukeRadii = {
        AtomBomb: cfg.nukeMagnitudes(UnitType.AtomBomb).outer,
        HydrogenBomb: cfg.nukeMagnitudes(UnitType.HydrogenBomb).outer,
        MIRV: cfg.nukeMagnitudes(UnitType.MIRVWarhead).outer,
      };
      samRange = cfg.defaultSamRange();

      const epList = runner.game.players();
      for (const ep of epList) {
        const s = playerMap.get(ep.id());
        if (s) s.areaUnitsOwned = ep.areaUnitsOwned();
        if (ep.clientID() === selfClientID) {
          selfEmbargoes = new Set(ep.getEmbargoes().map((t) => t.target.id()));

          buildCosts = {
            City: Number(cfg.unitInfo(UnitType.City).cost(runner.game, ep)),
            DefensePost: Number(cfg.unitInfo(UnitType.DefensePost).cost(runner.game, ep)),
            Port: Number(cfg.unitInfo(UnitType.Port).cost(runner.game, ep)),
            Factory: Number(cfg.unitInfo(UnitType.Factory).cost(runner.game, ep)),
            Warship: Number(cfg.unitInfo(UnitType.Warship).cost(runner.game, ep)),
            MissileSilo: Number(cfg.unitInfo(UnitType.MissileSilo).cost(runner.game, ep)),
            SAMLauncher: Number(cfg.unitInfo(UnitType.SAMLauncher).cost(runner.game, ep)),
            AtomBomb: Number(cfg.unitInfo(UnitType.AtomBomb).cost(runner.game, ep)),
            HydrogenBomb: Number(cfg.unitInfo(UnitType.HydrogenBomb).cost(runner.game, ep)),
            MIRV: Number(cfg.unitInfo(UnitType.MIRV).cost(runner.game, ep)),
          };

          const silos = ep.units(UnitType.MissileSilo).filter((u) => u.isActive() && !u.isUnderConstruction());
          siloTotalCount = silos.length;
          let minCdTicks = Infinity;
          for (const silo of silos) {
            if (!silo.isInCooldown()) siloReadyCount++;
            else {
              const q = silo.missileTimerQueue();
              const nextTick = q.length > 0 ? q[0] : runner.game.ticks() + 10;
              const left = Math.max(0, nextTick - runner.game.ticks());
              if (left < minCdTicks) minCdTicks = left;
            }
          }
          if (siloTotalCount > 0 && siloReadyCount === 0 && Number.isFinite(minCdTicks)) {
            siloNextReadySec = Math.max(1, Math.ceil(minCdTicks / 10));
          }

          outgoingAttacks = ep
            .outgoingAttacks()
            .filter((a) => a.isActive())
            .map((a) => {
              const tgt = a.target();
              const isPlayer = tgt.isPlayer();
              const tSummary = isPlayer ? playerMap.get(tgt.id()) : undefined;
              const borders = a.clusteredPositions();
              return {
                id: a.id(),
                targetSmallID: isPlayer ? tgt.smallID() : 0,
                targetName: isPlayer ? (tSummary?.displayName ?? tgt.displayName()) : "Wilderness",
                targetColor: isPlayer ? (tSummary?.color ?? "#94a3b8") : "#cbd5e1",
                troops: a.troops(),
                retreating: a.retreating(),
                sourceTile: a.sourceTile() ?? (ep.units()[0]?.tile() ?? null),
                targetTile: borders[0] ?? null,
              };
            });
        }
      }
    }

    for (const s of playerMap.values()) {
      s.embargoedBySelf = selfEmbargoes.has(s.id);
    }

    const all = Array.from(playerMap.values());
    const selfPlayer = all.find((p) => p.isSelf) ?? null;
    const totalLandAreaUnits = runner
      ? Math.max(1, runner.game.totalWeightedLandUnits() - runner.game.falloutWeightedLandUnits())
      : totalLandTiles * 10000;

    // Aggregate team totals when in Teams mode
    const teamTotals: TeamTotalSummary[] = [];
    if (activeRules.gameMode === "Teams") {
      const byTeam = new Map<string, TeamTotalSummary>();
      for (const p of all) {
        if (!p.team || !p.isAlive) continue;
        let t = byTeam.get(p.team);
        if (!t) {
          t = {
            team: p.team,
            color: TEAM_COLORS[p.team] ?? p.color,
            areaUnits: 0,
            memberCount: 0,
          };
          byTeam.set(p.team, t);
        }
        t.areaUnits += p.areaUnitsOwned;
        t.memberCount++;
      }
      teamTotals.push(...Array.from(byTeam.values()).sort((a, b) => b.areaUnits - a.areaUnits));
    }

    post({
      type: "hud_update",
      hud: {
        tick: gu.tick,
        inSpawnPhase: runner ? runner.game.inSpawnPhase() : false,
        paused,
        isMultiplayer: mode === "lockstep",
        totalLandTiles,
        totalLandAreaUnits,
        buildCosts,
        disabledUnits: disabledBuildables,
        siloReadyCount,
        siloTotalCount,
        siloNextReadySec,
        nukeRadii,
        samRange,
        rulesSummary,
        outgoingAttacks,
        teamTotals,
        self: selfPlayer ? { ...selfPlayer } : null,
        players: all
          .filter((p) => p.isAlive || p.isSelf)
          .sort((a, b) => b.areaUnitsOwned - a.areaUnitsOwned)
          .map((p) => ({ ...p })),
        winner: winnerInfo,
      },
    });
  }

  // Push active unit list every tick (and detect nuke launches for 3D ballistic arcs)
  if (runner && !catchingUp) {
    const outUnits: UnitSummary[] = [];
    const aliveLaunchIDs = new Set<number>();
    for (const u of runner.game.units()) {
      if (!u.isActive()) continue;
      const kind = UNIT_KIND_BY_ENGINE[u.type()];
      if (!kind) continue;
      const owner = u.owner();
      const summary = playerMap.get(owner.id());
      const targetTile = u.targetTile() ?? null;
      const tState = u.type() === UnitType.TransportShip ? u.transportShipState() : undefined;
      const mq =
        u.isInCooldown() && (u.type() === UnitType.MissileSilo || u.type() === UnitType.SAMLauncher)
          ? u.missileTimerQueue()
          : [];
      const cdTicks = mq.length > 0 ? Math.max(0, mq[0] - runner.game.ticks()) : 0;
      outUnits.push({
        id: u.id(),
        type: kind,
        ownerSmallID: owner.smallID(),
        color: summary?.color ?? "#94a3b8",
        isSelf: summary?.isSelf ?? false,
        tile: u.tile(),
        lastTile: u.lastTile(),
        targetTile,
        level: u.level(),
        underConstruction: u.isUnderConstruction(),
        troops: u.troops(),
        cooldownTicks: cdTicks,
        isRetreating: tState?.isRetreating,
      });

      if (NUKE_TYPES.has(kind) && targetTile !== null) {
        aliveLaunchIDs.add(u.id());
        if (!knownLaunches.has(u.id())) {
          knownLaunches.add(u.id());
          events.push({
            kind: "nuke_launch",
            unitId: u.id(),
            unitType: kind,
            fromTile: u.tile(),
            toTile: targetTile,
            color: summary?.color ?? "#f97316",
          });
        }
      }
    }
    for (const id of knownLaunches) {
      if (!aliveLaunchIDs.has(id)) {
        knownLaunches.delete(id);
      }
    }
    post({ type: "units_update", units: outUnits });
  }

  if (gu.packedNukeImpacts && gu.packedNukeImpacts.length > 0 && !catchingUp) {
    events.push({
      kind: "nuke_impact",
      tile: gu.packedNukeImpacts[0],
      unitType: "AtomBomb",
    });
  }

  if (events.length > 0) {
    post({ type: "events", events });
  }
}

async function fetchMapFiles(baseUrl: string, mapSize: MapSizePreset): Promise<MapFiles> {
  const prefix = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const dir = MAP_SIZE_INFO[mapSize]?.dir ?? MAP_SIZE_INFO.large.dir;
  const [manifestRes, mapRes, map4xRes, map16xRes] = await Promise.all([
    fetch(`${prefix}${dir}/manifest.json`),
    fetch(`${prefix}${dir}/map.bin`),
    fetch(`${prefix}${dir}/map4x.bin`),
    fetch(`${prefix}${dir}/map16x.bin`),
  ]);

  if (!manifestRes.ok || !mapRes.ok || !map4xRes.ok || !map16xRes.ok) {
    throw new Error(`Failed to load Earth map assets (${mapSize}).`);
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

function buildEngineConfig(rules: RoomConfig, gameType: GameType): GameStartInfo["config"] {
  const isTeams = rules.gameMode === "Teams";
  const disabled = disabledUnitsFromRules(rules);
  return {
    gameMap: GameMapType.World,
    gameMapSize: GameMapSize.Normal,
    gameType,
    gameMode: isTeams ? GameMode.Team : GameMode.FFA,
    playerTeams: isTeams ? rules.teamCount : 0,
    difficulty: mapDifficulty(rules.difficulty),
    donateGold: true,
    donateTroops: true,
    disableAlliances: rules.disableAlliances,
    disabledUnits: disabled,
    nations: rules.nationCount > 0 ? rules.nationCount : "disabled",
    bots: rules.botCount,
    infiniteGold: rules.infiniteGold,
    infiniteTroops: rules.infiniteTroops,
    instantBuild: rules.instantBuild,
    randomSpawn: rules.randomSpawn,
    waterNukes: rules.waterNukes,
    winThresholdTenths: Math.round(rules.winThresholdPct * 10),
    goldMultiplier: rules.goldMultiplier !== 1 ? rules.goldMultiplier : undefined,
    startingGold: rules.startingGold > 0 ? rules.startingGold : undefined,
    spawnImmunityDuration: rules.peaceTimeSec > 0 ? rules.peaceTimeSec * 10 : undefined,
    doomsdayClock: rules.doomsdayEnabled
      ? { enabled: true, speed: rules.doomsdaySpeed }
      : undefined,
    overtime: rules.overtimeEnabled
      ? { enabled: true, startMinutes: rules.overtimeStartMin }
      : undefined,
  };
}

function applyRuleMetadata(rules: RoomConfig): void {
  activeRules = { ...rules };
  disabledBuildables = disabledUnitsFromRules(rules)
    .map((u) => BUILDABLE_BY_UNIT_TYPE[u])
    .filter((k): k is BuildableKind => k !== undefined);
  rulesSummary = formatRulesSummary(rules);
}

async function startLocalMatch(config: MatchConfig, baseUrl: string): Promise<void> {
  stopLoop();
  mode = "local";
  selfClientID = LOCAL_SELF_CLIENT_ID;
  const rules = clampRoomConfig(DEFAULT_ROOM_CONFIG, {
    ...(config.rules ?? {}),
    difficulty: config.difficulty,
    botCount: config.botCount,
    nationCount: config.nationCount,
    gameMode: config.gameMode ?? config.rules?.gameMode ?? "FFA",
    teamCount: config.teamCount ?? config.rules?.teamCount ?? 2,
  });
  applyRuleMetadata(rules);

  const mapFiles = await fetchMapFiles(baseUrl, rules.mapSize);
  mapWidth = mapFiles.manifest.map.width;
  mapHeight = mapFiles.manifest.map.height;
  totalLandTiles = mapFiles.manifest.map.num_land_tiles;

  const terrainCopy = new Uint8Array(mapFiles.mapBin!);
  post(
    {
      type: "map_ready",
      info: { width: mapWidth, height: mapHeight, numLandTiles: totalLandTiles, terrain: terrainCopy },
    },
    [terrainCopy.buffer],
  );

  const isTeams = rules.gameMode === "Teams";
  const gameStart: GameStartInfo = {
    gameID: `tf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    lobbyCreatedAt: Date.now(),
    config: buildEngineConfig(rules, GameType.Singleplayer),
    players: [
      {
        clientID: selfClientID,
        username: config.username.trim().slice(0, 20) || "Commander",
        clanTag: null,
        isLobbyCreator: true,
        teamIndex: isTeams ? 0 : undefined,
      },
    ],
  };

  runner = await createGameRunner(gameStart, selfClientID, mapFiles, (gu) => {
    if ("errMsg" in gu) post({ type: "error", message: gu.errMsg });
    else handleGameUpdate(gu);
  });

  runner.addTurn({ turnNumber: turnNumber++, intents: [] });
  runner.executeNextTick(1);

  tickTimer = self.setInterval(() => {
    if (!runner || paused || winnerInfo) return;
    const intents = pendingIntents;
    pendingIntents = [];
    runner.addTurn({ turnNumber: turnNumber++, intents });
    runner.executeNextTick(1);
  }, TICK_MS);
}

function executeServerTurn(turn: WireTurn): void {
  if (!runner) return;
  if (turn.turnNumber <= lastAppliedServerTurn) return;
  lastAppliedServerTurn = turn.turnNumber;
  runner.addTurn({
    turnNumber: turn.turnNumber,
    intents: turn.intents as unknown as ClientIntent[],
  });
  runner.executeNextTick(1);
}

async function startLockstepMatch(
  clientID: string,
  wireStart: WireGameStart,
  initialTurns: WireTurn[],
  baseUrl: string,
): Promise<void> {
  stopLoop();
  mode = "lockstep";
  selfClientID = clientID;
  lockstepInitializing = true;
  bufferedServerTurns = [];

  const rules = clampRoomConfig(DEFAULT_ROOM_CONFIG, wireStart.config);
  applyRuleMetadata(rules);

  const mapFiles = await fetchMapFiles(baseUrl, rules.mapSize);
  mapWidth = mapFiles.manifest.map.width;
  mapHeight = mapFiles.manifest.map.height;
  totalLandTiles = mapFiles.manifest.map.num_land_tiles;

  const terrainCopy = new Uint8Array(mapFiles.mapBin!);
  post(
    {
      type: "map_ready",
      info: { width: mapWidth, height: mapHeight, numLandTiles: totalLandTiles, terrain: terrainCopy },
    },
    [terrainCopy.buffer],
  );

  const isTeams = rules.gameMode === "Teams";
  const gameStart: GameStartInfo = {
    gameID: wireStart.gameID,
    lobbyCreatedAt: wireStart.lobbyCreatedAt,
    config: buildEngineConfig(rules, GameType.Private),
    players: wireStart.players.map((p) => ({
      clientID: p.clientID,
      username: p.username,
      clanTag: null,
      isLobbyCreator: p.isLobbyCreator,
      teamIndex: isTeams ? (p.teamIndex ?? 0) : undefined,
    })),
  };

  runner = await createGameRunner(gameStart, selfClientID, mapFiles, (gu) => {
    if ("errMsg" in gu) post({ type: "error", message: gu.errMsg });
    else handleGameUpdate(gu);
  });

  // Fast-forward catch-up turns on mid-game rejoin (NO synthetic turn 0!)
  if (initialTurns.length > 0) {
    catchingUp = true;
    for (let i = 0; i < initialTurns.length; i++) {
      if (i === initialTurns.length - 1) catchingUp = false;
      executeServerTurn(initialTurns[i]);
    }
    catchingUp = false;
  }

  // Drain any turns that arrived while fetchMapFiles / createGameRunner were awaiting
  lockstepInitializing = false;
  if (bufferedServerTurns.length > 0) {
    bufferedServerTurns.sort((a, b) => a.turnNumber - b.turnNumber);
    for (const t of bufferedServerTurns) {
      executeServerTurn(t);
    }
    bufferedServerTurns = [];
  }
}

export function translatePlayerIntent(intent: PlayerIntent): WireIntent | null {
  if (!runner) return null;
  if (intent.type === "spawn") {
    return { type: "spawn", clientID: selfClientID, tile: intent.tile };
  }
  if (intent.type === "attack") {
    const targetID =
      intent.targetSmallID === null || intent.targetSmallID === 0
        ? runner.game.terraNullius().id()
        : (smallIDToPlayerID.get(intent.targetSmallID) ?? null);
    const selfPlayer = Array.from(playerMap.values()).find((p) => p.isSelf);
    if (!selfPlayer || targetID === selfPlayer.id) return null;
    const troops = Math.max(1, Math.floor(selfPlayer.troops * Math.max(0.01, Math.min(1, intent.ratio))));
    return { type: "attack", clientID: selfClientID, targetID, troops };
  }
  if (intent.type === "cancel_attack") {
    return { type: "cancel_attack", clientID: selfClientID, attackID: intent.attackID };
  }
  if (intent.type === "cancel_boat") {
    return { type: "cancel_boat", clientID: selfClientID, unitID: intent.unitID };
  }
  if (intent.type === "build_unit") {
    return {
      type: "build_unit",
      clientID: selfClientID,
      unit: toEngineUnitType(intent.unit),
      tile: intent.tile,
    };
  }
  if (intent.type === "upgrade_structure") {
    return {
      type: "upgrade_structure",
      clientID: selfClientID,
      unit: toEngineUnitType(intent.unit),
      unitId: intent.unitId,
      amount: 1,
    };
  }
  if (intent.type === "delete_unit") {
    return { type: "delete_unit", clientID: selfClientID, unitId: intent.unitId };
  }
  if (intent.type === "move_warship") {
    return {
      type: "move_warship",
      clientID: selfClientID,
      unitIds: intent.unitIds,
      tile: intent.tile,
    };
  }
  if (intent.type === "boat_attack") {
    const selfPlayer = Array.from(playerMap.values()).find((p) => p.isSelf);
    if (!selfPlayer) return null;
    const troops = Math.max(1, Math.floor(selfPlayer.troops * Math.max(0.01, Math.min(1, intent.ratio))));
    return { type: "boat", clientID: selfClientID, dst: intent.dst, troops };
  }
  if (intent.type === "alliance_request") {
    return { type: "allianceRequest", clientID: selfClientID, recipient: intent.recipientID };
  }
  if (intent.type === "alliance_reject") {
    return { type: "allianceReject", clientID: selfClientID, requestor: intent.requestorID };
  }
  if (intent.type === "alliance_extension") {
    return { type: "allianceExtension", clientID: selfClientID, recipient: intent.recipientID };
  }
  if (intent.type === "break_alliance") {
    return { type: "breakAlliance", clientID: selfClientID, recipient: intent.recipientID };
  }
  if (intent.type === "donate_gold") {
    return {
      type: "donate_gold",
      clientID: selfClientID,
      recipient: intent.recipientID,
      gold: Math.max(0, Math.floor(intent.amount)),
    };
  }
  if (intent.type === "donate_troops") {
    const selfPlayer = Array.from(playerMap.values()).find((p) => p.isSelf);
    if (!selfPlayer) return null;
    const troops = Math.max(1, Math.floor(selfPlayer.troops * Math.max(0.01, Math.min(1, intent.ratio))));
    return {
      type: "donate_troops",
      clientID: selfClientID,
      recipient: intent.recipientID,
      troops,
    };
  }
  if (intent.type === "embargo") {
    return {
      type: "embargo",
      clientID: selfClientID,
      targetID: intent.targetID,
      action: intent.action,
    };
  }
  if (intent.type === "embargo_all") {
    return {
      type: "embargo_all",
      clientID: selfClientID,
      action: intent.action,
    };
  }
  if (intent.type === "target_player") {
    return { type: "targetPlayer", clientID: selfClientID, target: intent.targetID };
  }
  if (intent.type === "emoji") {
    return {
      type: "emoji",
      clientID: selfClientID,
      recipient: intent.recipientID === "*" ? AllPlayers : intent.recipientID,
      emoji: intent.emoji,
    };
  }
  if (intent.type === "quick_chat") {
    return {
      type: "quick_chat",
      clientID: selfClientID,
      recipient: intent.recipientID === "*" ? AllPlayers : intent.recipientID,
      quickChatKey: intent.key,
    };
  }
  return null;
}

function validateLocalAction(intent: PlayerIntent): string | null {
  if (!runner) return "Match not ready yet.";
  const selfP = runner.game.players().find((p) => p.clientID() === selfClientID);
  if (!selfP) return null;

  if (intent.type === "build_unit") {
    if (disabledBuildables.includes(intent.unit)) {
      return `${intent.unit} is disabled in this match.`;
    }
    const unitType = toEngineUnitType(intent.unit);
    const cost = Number(runner.game.config().unitInfo(unitType).cost(runner.game, selfP));
    if (!activeRules.infiniteGold && Number(selfP.gold()) < cost) {
      return `Need ${Math.round(cost / 1000)}K gold for ${intent.unit}.`;
    }
    const isNuke =
      intent.unit === "AtomBomb" ||
      intent.unit === "HydrogenBomb" ||
      intent.unit === "MIRV";
    if (isNuke) {
      const silos = selfP.units(UnitType.MissileSilo).filter((u) => u.isActive() && !u.isUnderConstruction());
      if (silos.length === 0) return "Build a Missile Silo before launching nukes.";
      if (!silos.some((s) => !s.isInCooldown())) return "All Missile Silos are reloading.";
    }
    if (intent.unit === "Port") {
      if (!runner.game.isLand(intent.tile) || !runner.game.isShore(intent.tile)) {
        return "Ports must be built on a coastal land tile.";
      }
    }
  }
  if (intent.type === "boat_attack") {
    if (!runner.game.isLand(intent.dst)) {
      return "Transport ships must target a land tile.";
    }
  }
  return null;
}

function enqueueLocalIntent(intent: PlayerIntent): void {
  if (!runner) return;
  if (intent.type === "toggle_pause") {
    paused = !paused;
    return;
  }
  if (intent.type === "notify_match_ended") return;

  const err = validateLocalAction(intent);
  if (err) {
    post({ type: "events", events: [{ kind: "action_failed", reason: err }] });
    return;
  }

  const translated = translatePlayerIntent(intent);
  if (!translated) return;
  pendingIntents.push(translated as unknown as ClientIntent);

  if (intent.type === "build_unit") {
    post({ type: "events", events: [{ kind: "build_ok", unit: intent.unit }] });
  } else if (intent.type === "boat_attack") {
    post({ type: "events", events: [{ kind: "boat_ok" }] });
  }

  if (intent.type === "spawn" && !selfSpawned && runner.game.inSpawnPhase()) {
    const turnIntents = pendingIntents;
    pendingIntents = [];
    runner.addTurn({ turnNumber: turnNumber++, intents: turnIntents });
    runner.executeNextTick(1);
  }
}

ctx.onmessage = (e: MessageEvent<WorkerInbound>) => {
  const msg = e.data;
  switch (msg.type) {
    case "start":
      void startLocalMatch(msg.config, msg.baseUrl).catch((err) => {
        post({ type: "error", message: err instanceof Error ? err.message : String(err) });
      });
      break;
    case "start_lockstep":
      void startLockstepMatch(msg.selfClientID, msg.gameStart, msg.initialTurns, msg.baseUrl).catch((err) => {
        post({ type: "error", message: err instanceof Error ? err.message : String(err) });
      });
      break;
    case "server_turn":
      if (mode === "lockstep") {
        if (lockstepInitializing || !runner) {
          bufferedServerTurns.push(msg.turn);
        } else {
          executeServerTurn(msg.turn);
        }
      }
      break;
    case "server_turn_batch":
      if (mode === "lockstep") {
        if (lockstepInitializing || !runner) {
          for (const t of msg.turns) bufferedServerTurns.push(t);
        } else {
          catchingUp = !msg.done;
          for (let i = 0; i < msg.turns.length; i++) {
            if (msg.done && i === msg.turns.length - 1) catchingUp = false;
            executeServerTurn(msg.turns[i]);
          }
          catchingUp = false;
        }
      }
      break;
    case "intent":
      enqueueLocalIntent(msg.intent);
      break;
    case "set_paused":
      if (mode === "local") paused = msg.paused;
      break;
    case "stop":
      stopLoop();
      break;
  }
};
