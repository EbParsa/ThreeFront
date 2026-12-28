export const PROTOCOL_VERSION = 4;
export const MAX_ROOM_PLAYERS = 16;
export const MAX_INTENTS_PER_SEC = 20;
export const MAX_LOBBY_MSGS_PER_SEC = 8;
export const MAX_WS_MSG_BYTES = 4096;
export const MAX_MAP_TILE_REF = 8_388_607; // supports up to 4096x2048 (Huge 4K Earth)
export const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
export const CLIENT_ID_RE = /^[a-zA-Z0-9_-]{4,48}$/;
export const REJOIN_TOKEN_RE = /^[a-zA-Z0-9_-]{16,128}$/;

export type DifficultyName = "Easy" | "Medium" | "Hard" | "Impossible";
export type RoomGameMode = "FFA" | "Teams";
export type RoomStatus = "lobby" | "playing" | "ended";
export type DoomsdaySpeed = "slow" | "normal" | "fast" | "veryfast";
export type MapSizePreset = "compact" | "large" | "huge";

export const MAP_SIZE_INFO: Record<MapSizePreset, { label: string; short: string; dir: string; width: number; height: number }> = {
  compact: { label: "Compact 1K (0.5MB · Mobile)", short: "1K Map", dir: "assets/maps/earth", width: 1024, height: 512 },
  large: { label: "Large 2K (2MB · Default)", short: "2K Map", dir: "assets/maps/earth-2k", width: 2048, height: 1024 },
  huge: { label: "Huge 4K (8MB · Desktop)", short: "4K Map", dir: "assets/maps/earth-4k", width: 4096, height: 2048 },
};

export interface RoomConfig {
  mapSize: MapSizePreset;
  difficulty: DifficultyName;
  botCount: number;
  nationCount: number;
  gameMode: RoomGameMode;
  teamCount: 2 | 3 | 4;
  maxPlayers: number;
  // Core chill / sandbox toggles
  infiniteGold: boolean;
  infiniteTroops: boolean;
  instantBuild: boolean;
  randomSpawn: boolean;
  // Expandable "More Rules"
  winThresholdPct: number; // 10..99
  goldMultiplier: number; // 0.5..100
  startingGold: number; // 0..100_000_000
  peaceTimeSec: number; // 0..300
  disableAlliances: boolean;
  disableNukes: boolean;
  disableSams: boolean;
  waterNukes: boolean;
  doomsdayEnabled: boolean;
  doomsdaySpeed: DoomsdaySpeed;
  overtimeEnabled: boolean;
  overtimeStartMin: number; // 1..120
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  mapSize: "large",
  difficulty: "Medium",
  botCount: 20,
  nationCount: 18,
  gameMode: "FFA",
  teamCount: 2,
  maxPlayers: MAX_ROOM_PLAYERS,
  infiniteGold: false,
  infiniteTroops: false,
  instantBuild: false,
  randomSpawn: false,
  winThresholdPct: 80,
  goldMultiplier: 1,
  startingGold: 0,
  peaceTimeSec: 0,
  disableAlliances: false,
  disableNukes: false,
  disableSams: false,
  waterNukes: false,
  doomsdayEnabled: false,
  doomsdaySpeed: "normal",
  overtimeEnabled: false,
  overtimeStartMin: 20,
};

export interface RoomPlayer {
  clientID: string;
  username: string;
  connected: boolean;
  isHost: boolean;
  teamIndex: number | null;
}

export interface RoomStatePayload {
  roomCode: string;
  status: RoomStatus;
  hostClientID: string;
  config: RoomConfig;
  players: RoomPlayer[];
  currentTick: number;
  winnerName?: string | null;
}

export interface WireIntent {
  type: string;
  clientID: string;
  [key: string]: unknown;
}

export interface WireTurn {
  turnNumber: number;
  intents: WireIntent[];
}

export interface WireGameStart {
  gameID: string;
  lobbyCreatedAt: number;
  config: RoomConfig;
  players: Array<{
    clientID: string;
    username: string;
    isLobbyCreator: boolean;
    teamIndex: number | null;
  }>;
}

export type ClientToServerMsg =
  | {
      type: "join";
      protocolVersion: number;
      clientID: string;
      rejoinToken?: string;
      username: string;
    }
  | {
      type: "update_config";
      config: Partial<RoomConfig>;
    }
  | {
      type: "set_team";
      teamIndex: number | null;
    }
  | {
      type: "start_game";
    }
  | {
      type: "return_to_lobby";
    }
  | {
      type: "match_ended";
      winnerName: string;
    }
  | {
      type: "intent";
      intent: Omit<WireIntent, "clientID">;
    }
  | {
      type: "ping";
      t: number;
    };

export type ServerToClientMsg =
  | {
      /** Sent privately ONLY to the owning socket; never broadcast. */
      type: "seat_token";
      clientID: string;
      rejoinToken: string;
    }
  | {
      type: "room_state";
      state: RoomStatePayload;
    }
  | {
      type: "game_start";
      gameStart: WireGameStart;
      /** For fresh starts this is []; for mid-match rejoins turns stream via turn_batch. */
      initialTurns: WireTurn[];
      totalTurns: number;
      state: RoomStatePayload;
    }
  | {
      type: "turn_batch";
      turns: WireTurn[];
      loadedTurns: number;
      totalTurns: number;
      done: boolean;
    }
  | {
      type: "turn";
      turn: WireTurn;
    }
  | {
      type: "match_ended";
      winnerName: string;
      state: RoomStatePayload;
    }
  | {
      type: "error";
      code:
        | "VERSION_MISMATCH"
        | "ROOM_FULL"
        | "INVALID_CODE"
        | "RATE_LIMITED"
        | "UNAUTHORIZED"
        | "BAD_MESSAGE"
        | "MATCH_STARTED";
      message: string;
    }
  | {
      type: "pong";
      t: number;
    };

const ALLOWED_UNIT_STRINGS = new Set([
  "City",
  "Defense Post",
  "Port",
  "Factory",
  "Warship",
  "Missile Silo",
  "SAM Launcher",
  "Atom Bomb",
  "Hydrogen Bomb",
  "MIRV",
]);

const ALLOWED_QUICK_CHAT_KEYS = new Set([
  "greet.hello",
  "greet.good_luck",
  "greet.have_fun",
  "greet.gg",
  "greet.thanks",
  "greet.oops",
  "greet.trust_me",
  "greet.why_attack",
  "help.troops",
  "help.gold",
  "help.no_attack",
  "help.alliance",
  "help.renew_alliance",
  "help.trade_partners",
  "attack.build_warships",
  "attack.build_sams",
  "attack.crown",
  "attack.spend_gold",
  "defend.build_posts",
  "warnings.stalemate",
  "warnings.nuke_threat",
  "warnings.stop_war",
  "warnings.stop_trading_enemies",
]);

const ID_SAFE_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const EMOJI_SAFE_RE = /^[\p{Extended_Pictographic}\uFE0F\u200D]{1,8}$/u;

function isSafeInt(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && Number.isFinite(v) && v >= min && v <= max;
}

function isSafeNonNegNum(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;
}

function isSafeId(v: unknown): v is string {
  return typeof v === "string" && ID_SAFE_RE.test(v);
}

/**
 * Strictly validates a client-sent intent and returns a fresh object containing
 * ONLY the expected allowlisted fields (dropping any extra/injected keys).
 */
export function sanitizeWireIntent(raw: unknown): Omit<WireIntent, "clientID"> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== "string") return null;

  switch (obj.type) {
    case "spawn":
      if (!isSafeInt(obj.tile, 0, MAX_MAP_TILE_REF)) return null;
      return { type: "spawn", tile: obj.tile };

    case "attack":
      if (obj.targetID !== null && !isSafeId(obj.targetID)) return null;
      if (!isSafeNonNegNum(obj.troops, 1e12) || obj.troops < 1) return null;
      return { type: "attack", targetID: obj.targetID, troops: Math.floor(obj.troops) };

    case "cancel_attack":
      if (!isSafeId(obj.attackID)) return null;
      return { type: "cancel_attack", attackID: obj.attackID };

    case "cancel_boat":
      if (!isSafeInt(obj.unitID, 0, 10_000_000)) return null;
      return { type: "cancel_boat", unitID: obj.unitID };

    case "build_unit":
      if (typeof obj.unit !== "string" || !ALLOWED_UNIT_STRINGS.has(obj.unit)) return null;
      if (!isSafeInt(obj.tile, 0, MAX_MAP_TILE_REF)) return null;
      return { type: "build_unit", unit: obj.unit, tile: obj.tile };

    case "upgrade_structure": {
      if (typeof obj.unit !== "string" || !ALLOWED_UNIT_STRINGS.has(obj.unit)) return null;
      if (!isSafeInt(obj.unitId, 0, 10_000_000)) return null;
      const amount = obj.amount === undefined ? 1 : obj.amount;
      if (!isSafeInt(amount, 1, 100)) return null;
      return { type: "upgrade_structure", unit: obj.unit, unitId: obj.unitId, amount };
    }

    case "delete_unit":
      if (!isSafeInt(obj.unitId, 0, 10_000_000)) return null;
      return { type: "delete_unit", unitId: obj.unitId };

    case "move_warship":
      if (!Array.isArray(obj.unitIds) || obj.unitIds.length === 0 || obj.unitIds.length > 64) return null;
      if (!obj.unitIds.every((id) => isSafeInt(id, 0, 10_000_000))) return null;
      if (!isSafeInt(obj.tile, 0, MAX_MAP_TILE_REF)) return null;
      return { type: "move_warship", unitIds: [...obj.unitIds], tile: obj.tile };

    case "boat":
      if (!isSafeInt(obj.dst, 0, MAX_MAP_TILE_REF)) return null;
      if (!isSafeNonNegNum(obj.troops, 1e12) || obj.troops < 1) return null;
      return { type: "boat", dst: obj.dst, troops: Math.floor(obj.troops) };

    case "allianceRequest":
    case "allianceExtension":
    case "breakAlliance":
      if (!isSafeId(obj.recipient)) return null;
      return { type: obj.type, recipient: obj.recipient };

    case "allianceReject":
      if (!isSafeId(obj.requestor)) return null;
      return { type: "allianceReject", requestor: obj.requestor };

    case "donate_gold":
      if (!isSafeId(obj.recipient) || !isSafeNonNegNum(obj.gold, 1e12)) return null;
      return { type: "donate_gold", recipient: obj.recipient, gold: Math.floor(obj.gold) };

    case "donate_troops":
      if (!isSafeId(obj.recipient) || !isSafeNonNegNum(obj.troops, 1e12)) return null;
      return { type: "donate_troops", recipient: obj.recipient, troops: Math.floor(obj.troops) };

    case "embargo":
      if (!isSafeId(obj.targetID)) return null;
      if (obj.action !== "start" && obj.action !== "stop") return null;
      return { type: "embargo", targetID: obj.targetID, action: obj.action };

    case "embargo_all":
      if (obj.action !== "start" && obj.action !== "stop") return null;
      return { type: "embargo_all", action: obj.action };

    case "targetPlayer":
      if (!isSafeId(obj.target)) return null;
      return { type: "targetPlayer", target: obj.target };

    case "emoji":
      if (obj.recipient !== "AllPlayers" && !isSafeId(obj.recipient)) return null;
      if (typeof obj.emoji !== "string" || !EMOJI_SAFE_RE.test(obj.emoji)) return null;
      return { type: "emoji", recipient: obj.recipient, emoji: obj.emoji };

    case "quick_chat":
      if (obj.recipient !== "AllPlayers" && obj.recipient !== "*" && !isSafeId(obj.recipient)) return null;
      if (typeof obj.quickChatKey !== "string" || !ALLOWED_QUICK_CHAT_KEYS.has(obj.quickChatKey)) return null;
      return {
        type: "quick_chat",
        recipient: obj.recipient === "*" ? "AllPlayers" : obj.recipient,
        quickChatKey: obj.quickChatKey,
      };

    default:
      return null;
  }
}

export function isValidWireIntent(raw: unknown): raw is Omit<WireIntent, "clientID"> {
  return sanitizeWireIntent(raw) !== null;
}

export function formatRulesSummary(cfg: RoomConfig): string[] {
  const chips: string[] = [];
  if (cfg.mapSize === "compact") chips.push("1K Map");
  else if (cfg.mapSize === "huge") chips.push("4K Map");
  else chips.push("2K Map");
  if (cfg.infiniteGold) chips.push("∞ Gold");
  if (cfg.infiniteTroops) chips.push("∞ Troops");
  if (cfg.instantBuild) chips.push("Instant Build");
  if (cfg.randomSpawn) chips.push("Random Spawn");
  if (cfg.disableAlliances) chips.push("No Allies");
  if (cfg.disableNukes) chips.push("No Nukes");
  if (cfg.disableSams) chips.push("No SAMs");
  if (cfg.waterNukes) chips.push("Water Nukes");
  if (cfg.peaceTimeSec > 0) chips.push(`Peace ${cfg.peaceTimeSec}s`);
  if (cfg.winThresholdPct !== 80) chips.push(`Win ${cfg.winThresholdPct}%`);
  if (cfg.goldMultiplier !== 1) chips.push(`${cfg.goldMultiplier}× Gold`);
  if (cfg.doomsdayEnabled) chips.push("Doomsday");
  if (cfg.overtimeEnabled) chips.push(`Overtime ${cfg.overtimeStartMin}m`);
  return chips;
}

export function clampRoomConfig(
  base: RoomConfig,
  patch: Partial<RoomConfig>,
): RoomConfig {
  const rawSize = patch.mapSize;
  const mapSize: MapSizePreset =
    rawSize === "compact" || rawSize === "large" || rawSize === "huge"
      ? rawSize
      : base.mapSize;
  const diff = patch.difficulty;
  const validDiff: DifficultyName =
    diff === "Easy" || diff === "Medium" || diff === "Hard" || diff === "Impossible"
      ? diff
      : base.difficulty;
  const mode: RoomGameMode =
    patch.gameMode === "Teams" || patch.gameMode === "FFA"
      ? patch.gameMode
      : base.gameMode;
  const teamCount: 2 | 3 | 4 =
    patch.teamCount === 2 || patch.teamCount === 3 || patch.teamCount === 4
      ? patch.teamCount
      : base.teamCount;
  const speed = patch.doomsdaySpeed;
  const doomsdaySpeed: DoomsdaySpeed =
    speed === "slow" || speed === "normal" || speed === "fast" || speed === "veryfast"
      ? speed
      : base.doomsdaySpeed;

  const clampInt = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(min, Math.min(max, Math.round(v)))
      : fb;
  const clampNum = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(min, Math.min(max, Math.round(v * 10) / 10))
      : fb;
  const pickBool = (v: unknown, fb: boolean) => (typeof v === "boolean" ? v : fb);

  return {
    mapSize,
    difficulty: validDiff,
    botCount: clampInt(patch.botCount, 0, 100, base.botCount),
    nationCount: clampInt(patch.nationCount, 0, 26, base.nationCount),
    gameMode: mode,
    teamCount,
    maxPlayers: clampInt(patch.maxPlayers, 2, MAX_ROOM_PLAYERS, base.maxPlayers),
    infiniteGold: pickBool(patch.infiniteGold, base.infiniteGold),
    infiniteTroops: pickBool(patch.infiniteTroops, base.infiniteTroops),
    instantBuild: pickBool(patch.instantBuild, base.instantBuild),
    randomSpawn: pickBool(patch.randomSpawn, base.randomSpawn),
    winThresholdPct: clampInt(patch.winThresholdPct, 10, 99, base.winThresholdPct),
    goldMultiplier: clampNum(patch.goldMultiplier, 0.5, 100, base.goldMultiplier),
    startingGold: clampInt(patch.startingGold, 0, 100_000_000, base.startingGold),
    peaceTimeSec: clampInt(patch.peaceTimeSec, 0, 300, base.peaceTimeSec),
    disableAlliances: pickBool(patch.disableAlliances, base.disableAlliances),
    disableNukes: pickBool(patch.disableNukes, base.disableNukes),
    disableSams: pickBool(patch.disableSams, base.disableSams),
    waterNukes: pickBool(patch.waterNukes, base.waterNukes),
    doomsdayEnabled: pickBool(patch.doomsdayEnabled, base.doomsdayEnabled),
    doomsdaySpeed,
    overtimeEnabled: pickBool(patch.overtimeEnabled, base.overtimeEnabled),
    overtimeStartMin: clampInt(patch.overtimeStartMin, 1, 120, base.overtimeStartMin),
  };
}

export function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== "string") return "Commander";
  const cleaned = raw.replace(/[^a-zA-Z0-9 _.-]/g, "").trim().slice(0, 20);
  return cleaned || "Commander";
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_RE.test(code);
}

export function generateRoomCode(length = 6): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function generateSecretToken(bytesLen = 24): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly maxEvents: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    let list = this.hits.get(key);
    if (!list) {
      list = [];
      this.hits.set(key, list);
    }
    while (list.length > 0 && list[0] <= cutoff) {
      list.shift();
    }
    if (list.length >= this.maxEvents) {
      return false;
    }
    list.push(nowMs);
    return true;
  }

  delete(key: string): void {
    this.hits.delete(key);
  }
}
