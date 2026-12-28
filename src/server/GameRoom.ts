import { DurableObject } from "cloudflare:workers";
import {
  clampRoomConfig,
  DEFAULT_ROOM_CONFIG,
  isValidWireIntent,
  MAX_INTENTS_PER_SEC,
  PROTOCOL_VERSION,
  sanitizeUsername,
  SlidingWindowLimiter,
  type ClientToServerMsg,
  type RoomConfig,
  type RoomPlayer,
  type RoomStatePayload,
  type RoomStatus,
  type ServerToClientMsg,
  type WireGameStart,
  type WireIntent,
  type WireTurn,
} from "../shared/protocol";

const TICK_MS = 100; // 10 Hz deterministic lockstep turn cadence
const IDLE_STOP_MS = 10 * 60 * 1000;

interface SocketAttachment {
  clientID: string;
}

export class GameRoom extends DurableObject {
  private roomCode = "";
  private status: RoomStatus = "lobby";
  private hostClientID = "";
  private config: RoomConfig = { ...DEFAULT_ROOM_CONFIG };
  private players: RoomPlayer[] = [];
  private gameStart: WireGameStart | null = null;
  private turnNumber = 0;
  private pendingIntents: WireIntent[] = [];
  private winnerName: string | null = null;
  private lastActivityMs = Date.now();
  private loaded = false;
  private readonly limiter = new SlidingWindowLimiter(MAX_INTENTS_PER_SEC, 1000);

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS turns (
        turn_number INTEGER PRIMARY KEY,
        intents_json TEXT NOT NULL
      );
    `);
  }

  private loadState(): void {
    if (this.loaded) return;
    this.loaded = true;
    const rows = this.ctx.storage.sql.exec(`SELECT k, v FROM meta`).toArray();
    for (const row of rows) {
      const k = String(row.k);
      const v = String(row.v);
      switch (k) {
        case "roomCode":
          this.roomCode = v;
          break;
        case "status":
          this.status = v === "playing" || v === "ended" ? v : "lobby";
          break;
        case "hostClientID":
          this.hostClientID = v;
          break;
        case "config":
          try {
            this.config = clampRoomConfig(DEFAULT_ROOM_CONFIG, JSON.parse(v));
          } catch {
            this.config = { ...DEFAULT_ROOM_CONFIG };
          }
          break;
        case "players":
          try {
            this.players = JSON.parse(v);
          } catch {
            this.players = [];
          }
          break;
        case "gameStart":
          this.gameStart = v ? JSON.parse(v) : null;
          break;
        case "turnNumber":
          this.turnNumber = Number(v) || 0;
          break;
        case "winnerName":
          this.winnerName = v || null;
          break;
        case "lastActivityMs":
          this.lastActivityMs = Number(v) || Date.now();
          break;
      }
    }
    // Reconcile connected flags against actually live hibernatable sockets
    const liveIDs = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.clientID) liveIDs.add(att.clientID);
    }
    for (const p of this.players) {
      p.connected = liveIDs.has(p.clientID);
    }
  }

  private saveMeta(k: string, v: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`,
      k,
      v,
    );
  }

  private persistState(): void {
    this.saveMeta("roomCode", this.roomCode);
    this.saveMeta("status", this.status);
    this.saveMeta("hostClientID", this.hostClientID);
    this.saveMeta("config", JSON.stringify(this.config));
    this.saveMeta("players", JSON.stringify(this.players));
    this.saveMeta("gameStart", this.gameStart ? JSON.stringify(this.gameStart) : "");
    this.saveMeta("turnNumber", String(this.turnNumber));
    this.saveMeta("winnerName", this.winnerName ?? "");
    this.saveMeta("lastActivityMs", String(this.lastActivityMs));
  }

  private roomStatePayload(): RoomStatePayload {
    return {
      roomCode: this.roomCode,
      status: this.status,
      hostClientID: this.hostClientID,
      config: { ...this.config },
      players: this.players.map((p) => ({ ...p })),
      currentTick: this.turnNumber,
      winnerName: this.winnerName,
    };
  }

  private readAllTurns(): WireTurn[] {
    const rows = this.ctx.storage.sql
      .exec(`SELECT turn_number, intents_json FROM turns ORDER BY turn_number ASC`)
      .toArray();
    return rows.map((r) => ({
      turnNumber: Number(r.turn_number),
      intents: JSON.parse(String(r.intents_json)) as WireIntent[],
    }));
  }

  private send(ws: WebSocket, msg: ServerToClientMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore broken socket; webSocketClose handles cleanup
    }
  }

  private broadcast(msg: ServerToClientMsg): void {
    const raw = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(raw);
      } catch {
        // Ignore dead socket
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    this.loadState();
    const url = new URL(request.url);
    const code = url.searchParams.get("room") ?? "";
    if (!this.roomCode && code) {
      this.roomCode = code.toUpperCase();
      this.saveMeta("roomCode", this.roomCode);
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response(JSON.stringify(this.roomStatePayload()), {
        headers: { "content-type": "application/json" },
      });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    this.loadState();
    this.lastActivityMs = Date.now();

    let parsed: unknown;
    try {
      const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      parsed = JSON.parse(text);
    } catch {
      this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Invalid JSON message." });
      return;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Message must be a JSON object." });
      return;
    }
    const msg = parsed as ClientToServerMsg;
    if (typeof (msg as { type?: unknown }).type !== "string") {
      this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Missing message type." });
      return;
    }

    if (msg.type === "ping") {
      this.send(ws, { type: "pong", t: typeof msg.t === "number" ? msg.t : Date.now() });
      return;
    }

    if (msg.type === "join") {
      if (msg.protocolVersion !== PROTOCOL_VERSION) {
        this.send(ws, {
          type: "error",
          code: "VERSION_MISMATCH",
          message: `Client version mismatch (server v${PROTOCOL_VERSION}). Please refresh.`,
        });
        ws.close(1008, "Version mismatch");
        return;
      }

      const clientID = String(msg.clientID || "").slice(0, 48);
      if (!clientID) {
        this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Missing clientID." });
        return;
      }

      const username = sanitizeUsername(msg.username);
      let player = this.players.find((p) => p.clientID === clientID);

      if (player) {
        // Rejoin existing seat (works in lobby, mid-match, and ended screen)
        player.connected = true;
        if (this.status === "lobby") player.username = username;
        ws.serializeAttachment({ clientID } satisfies SocketAttachment);

        if (this.status === "playing" && this.gameStart) {
          this.pendingIntents.push({
            type: "mark_disconnected",
            clientID,
            isDisconnected: false,
          });
          this.send(ws, {
            type: "game_start",
            gameStart: this.gameStart,
            initialTurns: this.readAllTurns(),
            state: this.roomStatePayload(),
          });
          await this.ensureAlarm();
        }
      } else {
        if (this.status !== "lobby") {
          this.send(ws, {
            type: "error",
            code: "MATCH_STARTED",
            message: "Match already in progress. Only existing players can rejoin.",
          });
          ws.close(1008, "Match started");
          return;
        }
        if (this.players.length >= this.config.maxPlayers) {
          this.send(ws, {
            type: "error",
            code: "ROOM_FULL",
            message: `Room is full (max ${this.config.maxPlayers} players).`,
          });
          ws.close(1008, "Room full");
          return;
        }

        const isHost = this.players.length === 0 || !this.hostClientID;
        if (isHost) this.hostClientID = clientID;
        const teamIndex =
          this.config.gameMode === "Teams"
            ? this.players.length % this.config.teamCount
            : null;
        player = {
          clientID,
          username,
          connected: true,
          isHost,
          teamIndex,
        };
        this.players.push(player);
        ws.serializeAttachment({ clientID } satisfies SocketAttachment);
      }

      this.persistState();
      this.broadcast({ type: "room_state", state: this.roomStatePayload() });
      return;
    }

    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.clientID) {
      this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Join the room first." });
      return;
    }
    const clientID = att.clientID;

    if (msg.type === "update_config") {
      if (this.status !== "lobby" || clientID !== this.hostClientID) {
        this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Only the host can change room settings." });
        return;
      }
      if (!msg.config || typeof msg.config !== "object") return;
      this.config = clampRoomConfig(this.config, msg.config);
      if (this.config.gameMode === "Teams") {
        this.players.forEach((p, idx) => {
          if (p.teamIndex === null || p.teamIndex >= this.config.teamCount) {
            p.teamIndex = idx % this.config.teamCount;
          }
        });
      } else {
        this.players.forEach((p) => {
          p.teamIndex = null;
        });
      }
      this.persistState();
      this.broadcast({ type: "room_state", state: this.roomStatePayload() });
      return;
    }

    if (msg.type === "set_team") {
      if (this.status !== "lobby" || this.config.gameMode !== "Teams") return;
      const p = this.players.find((pl) => pl.clientID === clientID);
      if (!p) return;
      const idx =
        typeof msg.teamIndex === "number" && msg.teamIndex >= 0 && msg.teamIndex < this.config.teamCount
          ? Math.floor(msg.teamIndex)
          : 0;
      p.teamIndex = idx;
      this.persistState();
      this.broadcast({ type: "room_state", state: this.roomStatePayload() });
      return;
    }

    if (msg.type === "start_game") {
      if (this.status !== "lobby" || clientID !== this.hostClientID) {
        this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Only the host can start the match." });
        return;
      }
      this.status = "playing";
      this.turnNumber = 0;
      this.winnerName = null;
      this.pendingIntents = [];
      this.ctx.storage.sql.exec(`DELETE FROM turns`);

      this.gameStart = {
        gameID: `mp-${this.roomCode}-${Date.now().toString(36)}`,
        lobbyCreatedAt: Date.now(),
        config: { ...this.config },
        players: this.players.map((p) => ({
          clientID: p.clientID,
          username: p.username,
          isLobbyCreator: p.isHost,
          teamIndex: this.config.gameMode === "Teams" ? (p.teamIndex ?? 0) : null,
        })),
      };
      this.persistState();

      this.broadcast({
        type: "game_start",
        gameStart: this.gameStart,
        initialTurns: [],
        state: this.roomStatePayload(),
      });
      await this.ensureAlarm();
      return;
    }

    if (msg.type === "match_ended") {
      if (this.status !== "playing") return;
      if (clientID !== this.hostClientID && this.turnNumber < 20) return;
      this.status = "ended";
      this.winnerName = sanitizeUsername(msg.winnerName);
      this.pendingIntents = [];
      await this.ctx.storage.deleteAlarm();
      this.persistState();
      const state = this.roomStatePayload();
      this.broadcast({ type: "match_ended", winnerName: this.winnerName, state });
      this.broadcast({ type: "room_state", state });
      return;
    }

    if (msg.type === "return_to_lobby") {
      if (clientID !== this.hostClientID) {
        this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Only the host can return to lobby." });
        return;
      }
      if (this.status === "lobby") return;
      this.status = "lobby";
      this.gameStart = null;
      this.turnNumber = 0;
      this.winnerName = null;
      this.pendingIntents = [];
      this.ctx.storage.sql.exec(`DELETE FROM turns`);
      await this.ctx.storage.deleteAlarm();
      // Keep only currently connected players when re-entering lobby
      this.players = this.players.filter((p) => p.connected);
      this.persistState();
      this.broadcast({ type: "room_state", state: this.roomStatePayload() });
      return;
    }

    if (msg.type === "intent") {
      if (this.status !== "playing") return;
      if (!this.limiter.allow(clientID)) {
        this.send(ws, {
          type: "error",
          code: "RATE_LIMITED",
          message: "Too many actions — slowing down to protect free-tier quota.",
        });
        return;
      }
      if (!isValidWireIntent(msg.intent)) {
        this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Invalid or unsupported intent." });
        return;
      }
      // Stamp server-authenticated clientID to prevent spoofing
      this.pendingIntents.push({
        ...(msg.intent as WireIntent),
        clientID,
      });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.loadState();
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.clientID) return;
    const clientID = att.clientID;
    this.limiter.delete(clientID);

    const p = this.players.find((pl) => pl.clientID === clientID);
    if (!p) return;
    p.connected = false;

    if (this.status === "lobby") {
      this.players = this.players.filter((pl) => pl.clientID !== clientID);
      if (this.hostClientID === clientID) {
        const nextHost = this.players[0] ?? null;
        this.hostClientID = nextHost?.clientID ?? "";
        if (nextHost) nextHost.isHost = true;
      }
    } else if (this.status === "playing") {
      this.pendingIntents.push({
        type: "mark_disconnected",
        clientID,
        isDisconnected: true,
      });
    }

    this.persistState();
    this.broadcast({ type: "room_state", state: this.roomStatePayload() });
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  private async ensureAlarm(): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null) {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    }
  }

  async alarm(): Promise<void> {
    this.loadState();
    if (this.status !== "playing") {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const anyConnected = this.ctx.getWebSockets().length > 0;
    if (!anyConnected && Date.now() - this.lastActivityMs > IDLE_STOP_MS) {
      // Stop ticking so the Durable Object hibernates cleanly at $0 idle cost
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const turn: WireTurn = {
      turnNumber: this.turnNumber++,
      intents: this.pendingIntents,
    };
    this.pendingIntents = [];

    this.ctx.storage.sql.exec(
      `INSERT INTO turns (turn_number, intents_json) VALUES (?, ?)`,
      turn.turnNumber,
      JSON.stringify(turn.intents),
    );
    this.saveMeta("turnNumber", String(this.turnNumber));

    this.broadcast({ type: "turn", turn });
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }
}
