export const PROTOCOL_VERSION = 1;
export const MAX_ROOM_PLAYERS = 16;
export const MAX_INTENTS_PER_SEC = 20;
export const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;

export type DifficultyName = "Easy" | "Medium" | "Hard" | "Impossible";
export type RoomGameMode = "FFA" | "Teams";
export type RoomStatus = "lobby" | "playing" | "ended";

export interface RoomConfig {
  difficulty: DifficultyName;
  botCount: number;
  nationCount: number;
  gameMode: RoomGameMode;
  teamCount: 2 | 3 | 4;
  maxPlayers: number;
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  difficulty: "Medium",
  botCount: 20,
  nationCount: 18,
  gameMode: "FFA",
  teamCount: 2,
  maxPlayers: MAX_ROOM_PLAYERS,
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
  const clampInt = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(min, Math.min(max, Math.round(v)))
      : fb;

  return {
    difficulty: validDiff,
    botCount: clampInt(patch.botCount, 0, 100, base.botCount),
    nationCount: clampInt(patch.nationCount, 0, 26, base.nationCount),
    gameMode: mode,
    teamCount,
    maxPlayers: clampInt(patch.maxPlayers, 2, MAX_ROOM_PLAYERS, base.maxPlayers),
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
