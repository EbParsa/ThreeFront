export const PROTOCOL_VERSION = 2;
export const MAX_ROOM_PLAYERS = 16;
export const MAX_INTENTS_PER_SEC = 20;
export const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;

export type DifficultyName = "Easy" | "Medium" | "Hard" | "Impossible";
export type RoomGameMode = "FFA" | "Teams";
export type RoomStatus = "lobby" | "playing" | "ended";
export type DoomsdaySpeed = "slow" | "normal" | "fast" | "veryfast";

export interface RoomConfig {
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
      type: "room_state";
      state: RoomStatePayload;
    }
  | {
      type: "game_start";
      gameStart: WireGameStart;
      initialTurns: WireTurn[];
      state: RoomStatePayload;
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

const ALLOWED_INTENT_TYPES = new Set([
  "spawn",
  "attack",
  "cancel_attack",
  "cancel_boat",
  "build_unit",
  "upgrade_structure",
  "delete_unit",
  "move_warship",
  "boat",
  "allianceRequest",
  "allianceReject",
  "allianceExtension",
  "breakAlliance",
  "donate_gold",
  "donate_troops",
  "embargo",
  "embargo_all",
  "targetPlayer",
  "emoji",
  "quick_chat",
]);

export function isValidWireIntent(raw: unknown): raw is Omit<WireIntent, "clientID"> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== "string" || !ALLOWED_INTENT_TYPES.has(obj.type)) {
    return false;
  }
  const isFiniteNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  switch (obj.type) {
    case "spawn":
      return isFiniteNum(obj.tile) && (obj.tile as number) >= 0;
    case "attack":
      return (obj.targetID === null || typeof obj.targetID === "string") && isFiniteNum(obj.troops);
    case "cancel_attack":
      return typeof obj.attackID === "string" && obj.attackID.length > 0 && obj.attackID.length <= 64;
    case "cancel_boat":
      return isFiniteNum(obj.unitID);
    case "build_unit":
      return typeof obj.unit === "string" && isFiniteNum(obj.tile);
    case "upgrade_structure":
      return typeof obj.unit === "string" && isFiniteNum(obj.unitId);
    case "delete_unit":
      return isFiniteNum(obj.unitId);
    case "move_warship":
      return (
        Array.isArray(obj.unitIds) &&
        obj.unitIds.length > 0 &&
        obj.unitIds.length <= 64 &&
        obj.unitIds.every((id) => isFiniteNum(id)) &&
        isFiniteNum(obj.tile)
      );
    case "boat":
      return isFiniteNum(obj.dst) && isFiniteNum(obj.troops);
    case "allianceRequest":
    case "allianceExtension":
    case "breakAlliance":
      return typeof obj.recipient === "string";
    case "allianceReject":
      return typeof obj.requestor === "string";
    case "donate_gold":
      return typeof obj.recipient === "string" && isFiniteNum(obj.gold) && (obj.gold as number) >= 0;
    case "donate_troops":
      return typeof obj.recipient === "string" && isFiniteNum(obj.troops) && (obj.troops as number) >= 0;
    case "embargo":
      return typeof obj.targetID === "string" && (obj.action === "start" || obj.action === "stop");
    case "embargo_all":
      return obj.action === "start" || obj.action === "stop";
    case "targetPlayer":
      return typeof obj.target === "string";
    case "emoji":
      return typeof obj.recipient === "string" && typeof obj.emoji === "string" && obj.emoji.length <= 16;
    case "quick_chat":
      return (
        typeof obj.recipient === "string" &&
        typeof obj.quickChatKey === "string" &&
        obj.quickChatKey.length <= 64
      );
    default:
      return false;
  }
}

export function formatRulesSummary(cfg: RoomConfig): string[] {
  const chips: string[] = [];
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
