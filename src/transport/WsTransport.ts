import {
  PROTOCOL_VERSION,
  type ClientToServerMsg,
  type RoomConfig,
  type RoomStatePayload,
  type ServerToClientMsg,
  type WireIntent,
} from "../shared/protocol";
import type {
  BuildableKind,
  GameEvent,
  GameTransport,
  HudSnapshot,
  MapReadyInfo,
  MatchConfig,
  PlayerIntent,
  PlayerSummary,
  RailUpdate,
  TileDeltaUpdate,
  UnitSummary,
} from "./GameTransport";
import type { WorkerInbound, WorkerOutbound } from "../worker/engine.worker";

const CLIENT_ID_KEY = "threefront.mp.clientID";
const SEAT_TOKEN_PREFIX = "threefront.mp.token.";
const INTENT_COALESCE_MS = 150;
const MAX_RECONNECT_ATTEMPTS = 5;

export type ConnectionState = "idle" | "connecting" | "connected" | "reconnecting" | "disconnected";

function getOrCreateClientID(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const id = `c-${crypto.randomUUID().slice(0, 12)}`;
    window.localStorage.setItem(CLIENT_ID_KEY, id);
    return id;
  } catch {
    return `c-${Math.random().toString(36).slice(2, 14)}`;
  }
}

function loadSeatToken(roomCode: string): string | undefined {
  try {
    return window.localStorage.getItem(`${SEAT_TOKEN_PREFIX}${roomCode.toUpperCase()}`) ?? undefined;
  } catch {
    return undefined;
  }
}

function saveSeatToken(roomCode: string, token: string): void {
  try {
    window.localStorage.setItem(`${SEAT_TOKEN_PREFIX}${roomCode.toUpperCase()}`, token);
  } catch {
    // Ignore storage errors
  }
}

function clearSeatToken(roomCode: string): void {
  try {
    window.localStorage.removeItem(`${SEAT_TOKEN_PREFIX}${roomCode.toUpperCase()}`);
  } catch {
    // Ignore storage errors
  }
}

function buildableToUnitStr(kind: BuildableKind): string {
  switch (kind) {
    case "City": return "City";
    case "DefensePost": return "Defense Post";
    case "Port": return "Port";
    case "Factory": return "Factory";
    case "Warship": return "Warship";
    case "MissileSilo": return "Missile Silo";
    case "SAMLauncher": return "SAM Launcher";
    case "AtomBomb": return "Atom Bomb";
    case "HydrogenBomb": return "Hydrogen Bomb";
    case "MIRV": return "MIRV";
  }
}

/**
 * Multiplayer WebSocket transport connecting to Cloudflare Workers + SQLite Durable Objects.
 * Implements secret rejoin tokens, trailing intent coalescing (never drops quick clicks),
 * chunked rejoin replay with progress callbacks, and exponential-backoff reconnect.
 */
export class WsTransport implements GameTransport {
  public readonly clientID = getOrCreateClientID();
  private ws: WebSocket | null = null;
  private worker: Worker | null = null;
  private roomListeners = new Set<(state: RoomStatePayload) => void>();
  private connListeners = new Set<(state: ConnectionState, attempt: number) => void>();
  private rejoinListeners = new Set<(loaded: number, total: number, done: boolean) => void>();
  private mapListeners = new Set<(info: MapReadyInfo) => void>();
  private tileListeners = new Set<(delta: TileDeltaUpdate) => void>();
  private hudListeners = new Set<(hud: HudSnapshot) => void>();
  private unitsListeners = new Set<(units: UnitSummary[]) => void>();
  private railListeners = new Set<(rail: RailUpdate) => void>();
  private eventListeners = new Set<(events: GameEvent[]) => void>();
  private errorListeners = new Set<(message: string) => void>();

  private lastHud: HudSnapshot | null = null;
  private lastCoalescedSentMs = 0;
  private queuedCoalescedIntent: Omit<WireIntent, "clientID"> | null = null;
  private coalesceTimer: number | null = null;

  private currentRoomCode = "";
  private currentUsername = "Commander";
  private intentionalLeave = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;

  private emitConn(state: ConnectionState, attempt = 0): void {
    for (const cb of this.connListeners) cb(state, attempt);
  }

  private emitRejoin(loaded: number, total: number, done: boolean): void {
    for (const cb of this.rejoinListeners) cb(loaded, total, done);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(
      new URL("../worker/engine.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = (e: MessageEvent<WorkerOutbound>) => {
      const msg = e.data;
      switch (msg.type) {
        case "map_ready":
          for (const cb of this.mapListeners) cb(msg.info);
          break;
        case "tile_update":
          for (const cb of this.tileListeners) cb(msg.delta);
          break;
        case "hud_update":
          this.lastHud = msg.hud;
          for (const cb of this.hudListeners) cb(msg.hud);
          break;
        case "units_update":
          for (const cb of this.unitsListeners) cb(msg.units);
          break;
        case "rail_update":
          for (const cb of this.railListeners) cb(msg.rail);
          break;
        case "events":
          for (const cb of this.eventListeners) cb(msg.events);
          break;
        case "error":
          for (const cb of this.errorListeners) cb(msg.message);
          break;
      }
    };
    this.worker = worker;
    return worker;
  }

  private sendWs(msg: ClientToServerMsg): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearCoalesceTimer(): void {
    if (this.coalesceTimer !== null) {
      window.clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    this.queuedCoalescedIntent = null;
  }

  private openSocket(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws/room/${encodeURIComponent(this.currentRoomCode)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    this.emitConn(this.reconnectAttempts > 0 ? "reconnecting" : "connecting", this.reconnectAttempts);

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.emitConn("connected", 0);
      this.sendWs({
        type: "join",
        protocolVersion: PROTOCOL_VERSION,
        clientID: this.clientID,
        rejoinToken: loadSeatToken(this.currentRoomCode),
        username: this.currentUsername,
      });
    };

    ws.onmessage = (ev) => {
      let msg: ServerToClientMsg;
      try {
        msg = JSON.parse(String(ev.data)) as ServerToClientMsg;
      } catch {
        return;
      }
      if (msg.type === "seat_token") {
        if (this.currentRoomCode && msg.clientID === this.clientID) {
          saveSeatToken(this.currentRoomCode, msg.rejoinToken);
        }
      } else if (msg.type === "room_state") {
        for (const cb of this.roomListeners) cb(msg.state);
      } else if (msg.type === "game_start") {
        for (const cb of this.roomListeners) cb(msg.state);
        const worker = this.ensureWorker();
        const baseUrl = new URL("./", window.location.href).href;
        if (msg.totalTurns > 0) this.emitRejoin(0, msg.totalTurns, false);
        const inbound: WorkerInbound = {
          type: "start_lockstep",
          selfClientID: this.clientID,
          gameStart: msg.gameStart,
          initialTurns: msg.initialTurns,
          baseUrl,
        };
        worker.postMessage(inbound);
      } else if (msg.type === "turn_batch") {
        this.emitRejoin(msg.loadedTurns, msg.totalTurns, msg.done);
        if (this.worker) {
          this.worker.postMessage({
            type: "server_turn_batch",
            turns: msg.turns,
            done: msg.done,
          } satisfies WorkerInbound);
        }
      } else if (msg.type === "turn") {
        if (this.worker) {
          this.worker.postMessage({ type: "server_turn", turn: msg.turn } satisfies WorkerInbound);
        }
      } else if (msg.type === "match_ended") {
        for (const cb of this.roomListeners) cb(msg.state);
      } else if (msg.type === "error") {
        if (
          msg.code === "VERSION_MISMATCH" ||
          msg.code === "ROOM_FULL" ||
          msg.code === "MATCH_STARTED" ||
          msg.code === "UNAUTHORIZED"
        ) {
          this.intentionalLeave = true;
        }
        for (const cb of this.errorListeners) cb(msg.message);
      }
    };

    ws.onerror = () => {
      if (this.reconnectAttempts === 0) {
        for (const cb of this.errorListeners) {
          cb("WebSocket connection failed. Multiplayer requires Cloudflare Workers (or `wrangler dev`).");
        }
      }
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.intentionalLeave || !this.currentRoomCode) {
        this.emitConn("idle", 0);
        return;
      }
      if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        const delayMs = Math.min(8000, 1000 * 2 ** this.reconnectAttempts);
        this.reconnectAttempts++;
        this.emitConn("reconnecting", this.reconnectAttempts);
        this.clearReconnectTimer();
        this.reconnectTimer = window.setTimeout(() => {
          if (!this.intentionalLeave && this.currentRoomCode) this.openSocket();
        }, delayMs);
      } else {
        this.emitConn("disconnected", this.reconnectAttempts);
        for (const cb of this.errorListeners) {
          cb("Lost connection to room. Refresh or rejoin to replay.");
        }
      }
    };
  }

  public connectRoom(roomCode: string, username: string): void {
    this.disconnectRoom();
    this.intentionalLeave = false;
    this.reconnectAttempts = 0;
    this.currentRoomCode = roomCode.toUpperCase();
    this.currentUsername = username;
    this.openSocket();
  }

  public updateRoomConfig(config: Partial<RoomConfig>): void {
    this.sendWs({ type: "update_config", config });
  }

  public setTeam(teamIndex: number | null): void {
    this.sendWs({ type: "set_team", teamIndex });
  }

  public startRoomGame(): void {
    this.sendWs({ type: "start_game" });
  }

  public returnToLobby(): void {
    this.sendWs({ type: "return_to_lobby" });
  }

  public notifyMatchEnded(winnerName: string): void {
    this.sendWs({ type: "match_ended", winnerName });
  }

  public disconnectRoom(forgetSeat = false): void {
    this.intentionalLeave = true;
    this.clearReconnectTimer();
    this.clearCoalesceTimer();
    if (forgetSeat && this.currentRoomCode) {
      clearSeatToken(this.currentRoomCode);
    }
    this.currentRoomCode = "";
    this.reconnectAttempts = 0;
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    if (this.worker) {
      this.worker.postMessage({ type: "stop" } satisfies WorkerInbound);
      this.worker.terminate();
      this.worker = null;
    }
    this.lastHud = null;
    this.emitConn("idle", 0);
  }

  async start(_config: MatchConfig): Promise<void> {
    this.startRoomGame();
  }

  sendIntent(intent: PlayerIntent): void {
    if (intent.type === "toggle_pause") return;
    if (intent.type === "notify_match_ended") {
      this.notifyMatchEnded(intent.winnerName);
      return;
    }

    const wire = this.encodeIntent(intent);
    if (!wire) return;

    // Trailing coalesce for rapid attacks / warship moves so quick clicks are NEVER silently dropped
    if (intent.type === "attack" || intent.type === "move_warship") {
      const now = Date.now();
      const elapsed = now - this.lastCoalescedSentMs;
      if (elapsed >= INTENT_COALESCE_MS) {
        this.lastCoalescedSentMs = now;
        this.sendWs({ type: "intent", intent: wire });
      } else {
        this.queuedCoalescedIntent = wire;
        if (this.coalesceTimer === null) {
          const wait = INTENT_COALESCE_MS - elapsed;
          this.coalesceTimer = window.setTimeout(() => {
            this.coalesceTimer = null;
            if (this.queuedCoalescedIntent) {
              const next = this.queuedCoalescedIntent;
              this.queuedCoalescedIntent = null;
              this.lastCoalescedSentMs = Date.now();
              this.sendWs({ type: "intent", intent: next });
            }
          }, wait);
        }
      }
      return;
    }

    this.sendWs({ type: "intent", intent: wire });
  }

  private encodeIntent(intent: PlayerIntent): Omit<WireIntent, "clientID"> | null {
    const hud = this.lastHud;
    const selfP: PlayerSummary | null = hud?.self ?? null;
    const playerBySmall = (sid: number | null) =>
      sid && sid > 0 ? (hud?.players.find((p) => p.smallID === sid)?.id ?? null) : null;

    switch (intent.type) {
      case "spawn":
        return { type: "spawn", tile: intent.tile };
      case "attack": {
        if (!selfP) return null;
        const targetID = intent.targetSmallID ? playerBySmall(intent.targetSmallID) : null;
        if (targetID === selfP.id) return null;
        return {
          type: "attack",
          targetID,
          troops: Math.max(1, Math.floor(selfP.troops * Math.max(0.01, Math.min(1, intent.ratio)))),
        };
      }
      case "cancel_attack":
        return { type: "cancel_attack", attackID: intent.attackID };
      case "cancel_boat":
        return { type: "cancel_boat", unitID: intent.unitID };
      case "build_unit":
        return { type: "build_unit", unit: buildableToUnitStr(intent.unit), tile: intent.tile };
      case "upgrade_structure":
        return {
          type: "upgrade_structure",
          unit: buildableToUnitStr(intent.unit),
          unitId: intent.unitId,
          amount: 1,
        };
      case "delete_unit":
        return { type: "delete_unit", unitId: intent.unitId };
      case "move_warship":
        return { type: "move_warship", unitIds: intent.unitIds, tile: intent.tile };
      case "boat_attack":
        if (!selfP) return null;
        return {
          type: "boat",
          dst: intent.dst,
          troops: Math.max(1, Math.floor(selfP.troops * Math.max(0.01, Math.min(1, intent.ratio)))),
        };
      case "alliance_request":
        return { type: "allianceRequest", recipient: intent.recipientID };
      case "alliance_reject":
        return { type: "allianceReject", requestor: intent.requestorID };
      case "alliance_extension":
        return { type: "allianceExtension", recipient: intent.recipientID };
      case "break_alliance":
        return { type: "breakAlliance", recipient: intent.recipientID };
      case "donate_gold":
        return { type: "donate_gold", recipient: intent.recipientID, gold: Math.max(0, Math.floor(intent.amount)) };
      case "donate_troops":
        if (!selfP) return null;
        return {
          type: "donate_troops",
          recipient: intent.recipientID,
          troops: Math.max(1, Math.floor(selfP.troops * Math.max(0.01, Math.min(1, intent.ratio)))),
        };
      case "embargo":
        return { type: "embargo", targetID: intent.targetID, action: intent.action };
      case "embargo_all":
        return { type: "embargo_all", action: intent.action };
      case "target_player":
        return { type: "targetPlayer", target: intent.targetID };
      case "emoji":
        return { type: "emoji", recipient: intent.recipientID === "*" ? "AllPlayers" : intent.recipientID, emoji: intent.emoji };
      case "quick_chat":
        return { type: "quick_chat", recipient: intent.recipientID === "*" ? "AllPlayers" : intent.recipientID, quickChatKey: intent.key };
      default:
        return null;
    }
  }

  setPaused(_paused: boolean): void {}

  onRoomState(cb: (state: RoomStatePayload) => void): () => void {
    this.roomListeners.add(cb);
    return () => this.roomListeners.delete(cb);
  }

  onConnectionState(cb: (state: ConnectionState, attempt: number) => void): () => void {
    this.connListeners.add(cb);
    return () => this.connListeners.delete(cb);
  }

  onRejoinProgress(cb: (loaded: number, total: number, done: boolean) => void): () => void {
    this.rejoinListeners.add(cb);
    return () => this.rejoinListeners.delete(cb);
  }

  onMapReady(cb: (info: MapReadyInfo) => void): () => void {
    this.mapListeners.add(cb);
    return () => this.mapListeners.delete(cb);
  }

  onTileUpdate(cb: (delta: TileDeltaUpdate) => void): () => void {
    this.tileListeners.add(cb);
    return () => this.tileListeners.delete(cb);
  }

  onHudUpdate(cb: (hud: HudSnapshot) => void): () => void {
    this.hudListeners.add(cb);
    return () => this.hudListeners.delete(cb);
  }

  onUnitsUpdate(cb: (units: UnitSummary[]) => void): () => void {
    this.unitsListeners.add(cb);
    return () => this.unitsListeners.delete(cb);
  }

  onRailUpdate(cb: (rail: RailUpdate) => void): () => void {
    this.railListeners.add(cb);
    return () => this.railListeners.delete(cb);
  }

  onEvents(cb: (events: GameEvent[]) => void): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  onError(cb: (message: string) => void): () => void {
    this.errorListeners.add(cb);
    return () => this.errorListeners.delete(cb);
  }

  dispose(): void {
    this.disconnectRoom(false);
    this.mapListeners.clear();
    this.tileListeners.clear();
    this.hudListeners.clear();
    this.unitsListeners.clear();
    this.railListeners.clear();
    this.eventListeners.clear();
    this.errorListeners.clear();
  }
}
