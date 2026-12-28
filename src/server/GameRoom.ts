import { DurableObject } from "cloudflare:workers";
import {
  clampRoomConfig,
  CLIENT_ID_RE,
  DEFAULT_ROOM_CONFIG,
  generateSecretToken,
  MAX_INTENTS_PER_SEC,
  MAX_LOBBY_MSGS_PER_SEC,
  MAX_WS_MSG_BYTES,
  PROTOCOL_VERSION,
  REJOIN_TOKEN_RE,
  sanitizeUsername,
  sanitizeWireIntent,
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
const FLUSH_BATCH_SIZE = 50; // Persist 5 seconds of turns per single SQLite row write
const WATCHDOG_ALARM_MS = 60_000; // Low-cost crash-recovery alarm (instead of 10 Hz setAlarm!)
const REJOIN_CHUNK_SIZE = 200; // Stream catch-up replay in chunks
const IDLE_STOP_MS = 10 * 60 * 1000;

interface SocketAttachment {
  clientID: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Constant-time string compare to avoid leaking rejoin tokens via timing. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export class GameRoom extends DurableObject {
  private roomCode = "";
  private status: RoomStatus = "lobby";
  private hostClientID = "";
  private config: RoomConfig = { ...DEFAULT_ROOM_CONFIG };
  private players: RoomPlayer[] = [];
  /** Private secret rejoin tokens — NEVER broadcast or included in room_state. */
  private seatTokens = new Map<string, string>();
  private gameStart: WireGameStart | null = null;
  private turnNumber = 0;
  private pendingIntents: WireIntent[] = [];
  /** Unflushed turns buffered in memory to stay well within Cloudflare's 100k rows/day free limit. */
  private unflushedTurns: WireTurn[] = [];
  private winnerName: string | null = null;
  private lastActivityMs = Date.now();
  private loaded = false;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  private readonly intentLimiter = new SlidingWindowLimiter(MAX_INTENTS_PER_SEC, 1000);
  private readonly msgLimiter = new SlidingWindowLimiter(MAX_INTENTS_PER_SEC + MAX_LOBBY_MSGS_PER_SEC, 1000);
  private readonly lobbyLimiter = new SlidingWindowLimiter(MAX_LOBBY_MSGS_PER_SEC, 1000);
  private readonly joinLimiter = new SlidingWindowLimiter(4, 10_000);
  private readonly socketKeys = new WeakMap<WebSocket, string>();
  private nextSocketSeq = 1;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.ensureSchema();
  }

  private getSocketKey(ws: WebSocket): string {
    let k = this.socketKeys.get(ws);
    if (!k) {
      k = `ws-${this.nextSocketSeq++}`;
      this.socketKeys.set(ws, k);
    }
    return k;
  }

  private ensureSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seats (
        client_id TEXT PRIMARY KEY,
        token TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS turn_batches (
        start_turn INTEGER PRIMARY KEY,
        turns_json TEXT NOT NULL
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
          try {
            this.gameStart = v ? JSON.parse(v) : null;
          } catch {
            this.gameStart = null;
          }
          break;
        case "winnerName":
          this.winnerName = v || null;
          break;
        case "lastActivityMs":
          this.lastActivityMs = Number(v) || Date.now();
          break;
      }
    }

    this.seatTokens.clear();
    const seatRows = this.ctx.storage.sql.exec(`SELECT client_id, token FROM seats`).toArray();
    for (const row of seatRows) {
      this.seatTokens.set(String(row.client_id), String(row.token));
    }

    // Derive next turnNumber from persisted batches (zero per-tick meta writes!)
    this.turnNumber = this.computePersistedTurnCount();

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

  private computePersistedTurnCount(): number {
    const rows = this.ctx.storage.sql
      .exec(`SELECT start_turn, turns_json FROM turn_batches ORDER BY start_turn DESC LIMIT 1`)
      .toArray();
    if (rows.length === 0) return 0;
    const startTurn = Number(rows[0].start_turn) || 0;
    try {
      const arr = JSON.parse(String(rows[0].turns_json)) as WireTurn[];
      return startTurn + arr.length;
    } catch {
      return startTurn;
    }
  }

  private flushTurnBatch(): void {
    if (this.unflushedTurns.length === 0) return;
    const startTurn = this.unflushedTurns[0].turnNumber;
    const payload = JSON.stringify(this.unflushedTurns);
    this.unflushedTurns = [];
    this.ctx.storage.sql.exec(
      `INSERT INTO turn_batches (start_turn, turns_json) VALUES (?, ?) ON CONFLICT(start_turn) DO UPDATE SET turns_json = excluded.turns_json`,
      startTurn,
      payload,
    );
  }

  private readAllTurns(): WireTurn[] {
    const rows = this.ctx.storage.sql
      .exec(`SELECT turns_json FROM turn_batches ORDER BY start_turn ASC`)
      .toArray();
    const out: WireTurn[] = [];
    for (const r of rows) {
      try {
        const chunk = JSON.parse(String(r.turns_json)) as WireTurn[];
        for (const t of chunk) out.push(t);
      } catch {
        // Ignore corrupted row
      }
    }
    for (const t of this.unflushedTurns) out.push(t);
    return out;
  }

  private saveMeta(k: string, v: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`,
      k,
      v,
    );
  }

  private saveSeatToken(clientID: string, token: string): void {
    this.seatTokens.set(clientID, token);
    this.ctx.storage.sql.exec(
      `INSERT INTO seats (client_id, token) VALUES (?, ?) ON CONFLICT(client_id) DO UPDATE SET token = excluded.token`,
      clientID,
      token,
    );
  }

  private deleteSeatToken(clientID: string): void {
    this.seatTokens.delete(clientID);
    this.ctx.storage.sql.exec(`DELETE FROM seats WHERE client_id = ?`, clientID);
  }

  private persistState(): void {
    this.saveMeta("roomCode", this.roomCode);
    this.saveMeta("status", this.status);
    this.saveMeta("hostClientID", this.hostClientID);
    this.saveMeta("config", JSON.stringify(this.config));
    this.saveMeta("players", JSON.stringify(this.players));
    this.saveMeta("gameStart", this.gameStart ? JSON.stringify(this.gameStart) : "");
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

  private streamRejoinTurns(ws: WebSocket, allTurns: WireTurn[]): void {
    const totalTurns = allTurns.length;
    if (totalTurns === 0) return;
    for (let i = 0; i < totalTurns; i += REJOIN_CHUNK_SIZE) {
      const slice = allTurns.slice(i, i + REJOIN_CHUNK_SIZE);
      const loadedTurns = i + slice.length;
      this.send(ws, {
        type: "turn_batch",
        turns: slice,
        loadedTurns,
        totalTurns,
        done: loadedTurns >= totalTurns,
      });
    }
  }

  private startTickLoop(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => {
      this.stepTurn();
    }, TICK_MS);
  }

  private stopTickLoop(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private stepTurn(): void {
    if (this.status !== "playing") {
      this.stopTickLoop();
      return;
    }
    const anyConnected = this.ctx.getWebSockets().length > 0;
    if (!anyConnected && Date.now() - this.lastActivityMs > IDLE_STOP_MS) {
      this.flushTurnBatch();
      this.stopTickLoop();
      void this.ctx.storage.deleteAlarm();
      return;
    }

    const turn: WireTurn = {
      turnNumber: this.turnNumber++,
      intents: this.pendingIntents,
    };
    this.pendingIntents = [];
    this.unflushedTurns.push(turn);

    if (this.unflushedTurns.length >= FLUSH_BATCH_SIZE) {
      this.flushTurnBatch();
    }

    this.broadcast({ type: "turn", turn });
  }

  private async ensureWatchdogAlarm(): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null) {
      await this.ctx.storage.setAlarm(Date.now() + WATCHDOG_ALARM_MS);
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

    const byteLen = typeof raw === "string" ? textEncoder.encode(raw).byteLength : raw.byteLength;
    if (byteLen > MAX_WS_MSG_BYTES) {
      this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Message too large." });
      return;
    }

    const sockKey = this.getSocketKey(ws);
    if (!this.msgLimiter.allow(sockKey)) {
      this.send(ws, { type: "error", code: "RATE_LIMITED", message: "Rate limit exceeded." });
      return;
    }

    let parsed: unknown;
    try {
      const text = typeof raw === "string" ? raw : textDecoder.decode(raw);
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
      if (!this.joinLimiter.allow(sockKey)) {
        this.send(ws, { type: "error", code: "RATE_LIMITED", message: "Too many join attempts." });
        return;
      }
      if (msg.protocolVersion !== PROTOCOL_VERSION) {
        this.send(ws, {
          type: "error",
          code: "VERSION_MISMATCH",
          message: `Client version mismatch (server v${PROTOCOL_VERSION}). Please refresh.`,
        });
        ws.close(1008, "Version mismatch");
        return;
      }

      const clientID = typeof msg.clientID === "string" ? msg.clientID.trim() : "";
      if (!CLIENT_ID_RE.test(clientID)) {
        this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Invalid clientID format." });
        return;
      }

      // Block one connection from hijacking multiple seats by sending repeated joins
      const existingAtt = ws.deserializeAttachment() as SocketAttachment | null;
      if (existingAtt?.clientID && existingAtt.clientID !== clientID) {
        this.send(ws, {
          type: "error",
          code: "UNAUTHORIZED",
          message: "This connection is already bound to a different player seat.",
        });
        return;
      }

      const providedToken = typeof msg.rejoinToken === "string" ? msg.rejoinToken.trim() : "";
      const username = sanitizeUsername(msg.username);
      let player = this.players.find((p) => p.clientID === clientID);

      if (player) {
        // Verify secret rejoin token so strangers cannot impersonate the host or other players!
        const storedToken = this.seatTokens.get(clientID);
        if (!storedToken || !REJOIN_TOKEN_RE.test(providedToken) || !timingSafeEqual(storedToken, providedToken)) {
          this.send(ws, {
            type: "error",
            code: "UNAUTHORIZED",
            message: "Invalid seat token. Cannot claim an existing player's seat.",
          });
          ws.close(1008, "Unauthorized");
          return;
        }

        player.connected = true;
        if (this.status === "lobby") player.username = username;
        ws.serializeAttachment({ clientID } satisfies SocketAttachment);
        this.send(ws, { type: "seat_token", clientID, rejoinToken: storedToken });

        if (this.status === "playing" && this.gameStart) {
          this.flushTurnBatch();
          const allTurns = this.readAllTurns();
          this.pendingIntents.push({
            type: "mark_disconnected",
            clientID,
            isDisconnected: false,
          });
          this.send(ws, {
            type: "game_start",
            gameStart: this.gameStart,
            initialTurns: [],
            totalTurns: allTurns.length,
            state: this.roomStatePayload(),
          });
          this.streamRejoinTurns(ws, allTurns);
          this.startTickLoop();
          await this.ensureWatchdogAlarm();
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
        const token = generateSecretToken();
        this.saveSeatToken(clientID, token);
        ws.serializeAttachment({ clientID } satisfies SocketAttachment);
        this.send(ws, { type: "seat_token", clientID, rejoinToken: token });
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
      if (!this.lobbyLimiter.allow(clientID)) {
        this.send(ws, { type: "error", code: "RATE_LIMITED", message: "Slow down settings changes." });
        return;
      }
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
      if (!this.lobbyLimiter.allow(clientID)) {
        this.send(ws, { type: "error", code: "RATE_LIMITED", message: "Slow down team switches." });
        return;
      }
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
      if (!this.lobbyLimiter.allow(clientID)) {
        this.send(ws, { type: "error", code: "RATE_LIMITED", message: "Please wait before starting." });
        return;
      }
      if (this.status !== "lobby" || clientID !== this.hostClientID) {
        this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Only the host can start the match." });
        return;
      }
      this.status = "playing";
      this.turnNumber = 0;
      this.winnerName = null;
      this.pendingIntents = [];
      this.unflushedTurns = [];
      this.ctx.storage.sql.exec(`DELETE FROM turn_batches`);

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
        totalTurns: 0,
        state: this.roomStatePayload(),
      });
      this.startTickLoop();
      await this.ensureWatchdogAlarm();
      return;
    }

    if (msg.type === "match_ended") {
      // Host-only first step to prevent arbitrary players from ending matches early
      if (this.status !== "playing") return;
      if (clientID !== this.hostClientID) {
        this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Only the host can finalize match end." });
        return;
      }
      this.flushTurnBatch();
      this.stopTickLoop();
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
      if (!this.lobbyLimiter.allow(clientID)) {
        this.send(ws, { type: "error", code: "RATE_LIMITED", message: "Please wait before returning to lobby." });
        return;
      }
      if (clientID !== this.hostClientID) {
        this.send(ws, { type: "error", code: "UNAUTHORIZED", message: "Only the host can return to lobby." });
        return;
      }
      if (this.status === "lobby") return;
      this.stopTickLoop();
      this.status = "lobby";
      this.gameStart = null;
      this.turnNumber = 0;
      this.winnerName = null;
      this.pendingIntents = [];
      this.unflushedTurns = [];
      this.ctx.storage.sql.exec(`DELETE FROM turn_batches`);
      await this.ctx.storage.deleteAlarm();
      const removed = this.players.filter((p) => !p.connected);
      for (const p of removed) this.deleteSeatToken(p.clientID);
      this.players = this.players.filter((p) => p.connected);
      this.persistState();
      this.broadcast({ type: "room_state", state: this.roomStatePayload() });
      return;
    }

    if (msg.type === "intent") {
      if (this.status !== "playing") return;
      if (!this.intentLimiter.allow(clientID)) {
        this.send(ws, {
          type: "error",
          code: "RATE_LIMITED",
          message: "Too many actions — slowing down to protect free-tier quota.",
        });
        return;
      }
      const clean = sanitizeWireIntent(msg.intent);
      if (!clean) {
        this.send(ws, { type: "error", code: "BAD_MESSAGE", message: "Invalid or unsupported intent." });
        return;
      }
      // Stamp server-authenticated clientID (extra fields already stripped by sanitizeWireIntent)
      this.pendingIntents.push({
        ...(clean as WireIntent),
        clientID,
      });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.loadState();
    const sockKey = this.getSocketKey(ws);
    this.msgLimiter.delete(sockKey);
    this.joinLimiter.delete(sockKey);

    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.clientID) return;
    const clientID = att.clientID;
    this.intentLimiter.delete(clientID);
    this.lobbyLimiter.delete(clientID);

    const p = this.players.find((pl) => pl.clientID === clientID);
    if (!p) return;
    p.connected = false;

    if (this.status === "lobby") {
      this.players = this.players.filter((pl) => pl.clientID !== clientID);
      this.deleteSeatToken(clientID);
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
      this.flushTurnBatch();
    }

    this.persistState();
    this.broadcast({ type: "room_state", state: this.roomStatePayload() });
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    this.loadState();
    if (this.status !== "playing") {
      this.stopTickLoop();
      await this.ctx.storage.deleteAlarm();
      return;
    }

    // Flush any buffered turns for durability across DO eviction/restarts
    this.flushTurnBatch();

    const anyConnected = this.ctx.getWebSockets().length > 0;
    if (!anyConnected && Date.now() - this.lastActivityMs > IDLE_STOP_MS) {
      this.stopTickLoop();
      await this.ctx.storage.deleteAlarm();
      return;
    }

    // Resume in-memory 10 Hz tick loop if DO restarted while a match was active
    this.startTickLoop();
    await this.ctx.storage.setAlarm(Date.now() + WATCHDOG_ALARM_MS);
  }
}
