import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION, type ServerToClientMsg } from "../../src/shared/protocol";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class MockDO {
    protected ctx: unknown;
    protected env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import { GameRoom } from "../../src/server/GameRoom";

class MockSocket {
  public sent: ServerToClientMsg[] = [];
  public closedCode: number | null = null;
  private attachment: unknown = null;

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as ServerToClientMsg);
  }
  close(code = 1000): void {
    this.closedCode = code;
  }
  serializeAttachment(att: unknown): void {
    this.attachment = att;
  }
  deserializeAttachment(): unknown {
    return this.attachment;
  }
  lastOf<T extends ServerToClientMsg["type"]>(
    type: T,
  ): Extract<ServerToClientMsg, { type: T }> | undefined {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i].type === type) {
        return this.sent[i] as Extract<ServerToClientMsg, { type: T }>;
      }
    }
    return undefined;
  }
}

class MockSql {
  public meta = new Map<string, string>();
  public seats = new Map<string, string>();
  public batches = new Map<number, string>();
  public writeCount = 0;

  exec(sql: string, ...args: unknown[]): { toArray(): Array<Record<string, unknown>> } {
    const q = sql.trim().replace(/\s+/g, " ");
    if (q.startsWith("CREATE TABLE")) return { toArray: () => [] };
    if (q.startsWith("SELECT k, v FROM meta")) {
      return {
        toArray: () => Array.from(this.meta.entries()).map(([k, v]) => ({ k, v })),
      };
    }
    if (q.startsWith("INSERT INTO meta")) {
      this.writeCount++;
      this.meta.set(String(args[0]), String(args[1]));
      return { toArray: () => [] };
    }
    if (q.startsWith("SELECT client_id, token FROM seats")) {
      return {
        toArray: () =>
          Array.from(this.seats.entries()).map(([client_id, token]) => ({ client_id, token })),
      };
    }
    if (q.startsWith("INSERT INTO seats")) {
      this.writeCount++;
      this.seats.set(String(args[0]), String(args[1]));
      return { toArray: () => [] };
    }
    if (q.startsWith("DELETE FROM seats")) {
      this.writeCount++;
      this.seats.delete(String(args[0]));
      return { toArray: () => [] };
    }
    if (q.startsWith("SELECT start_turn, turns_json FROM turn_batches ORDER BY start_turn DESC LIMIT 1")) {
      if (this.batches.size === 0) return { toArray: () => [] };
      const maxKey = Math.max(...this.batches.keys());
      return {
        toArray: () => [{ start_turn: maxKey, turns_json: this.batches.get(maxKey)! }],
      };
    }
    if (q.startsWith("SELECT turns_json FROM turn_batches ORDER BY start_turn ASC")) {
      const keys = Array.from(this.batches.keys()).sort((a, b) => a - b);
      return { toArray: () => keys.map((k) => ({ turns_json: this.batches.get(k)! })) };
    }
    if (q.startsWith("INSERT INTO turn_batches")) {
      this.writeCount++;
      this.batches.set(Number(args[0]), String(args[1]));
      return { toArray: () => [] };
    }
    if (q.startsWith("DELETE FROM turn_batches")) {
      this.writeCount++;
      this.batches.clear();
      return { toArray: () => [] };
    }
    throw new Error(`Unhandled mock SQL: ${q}`);
  }
}

function createHarness(sql = new MockSql()) {
  const sockets: MockSocket[] = [];
  let alarmAt: number | null = null;
  const ctx = {
    storage: {
      sql,
      getAlarm: async () => alarmAt,
      setAlarm: async (ts: number) => {
        alarmAt = ts;
      },
      deleteAlarm: async () => {
        alarmAt = null;
      },
    },
    getWebSockets: () => sockets,
    acceptWebSocket: (ws: MockSocket) => {
      sockets.push(ws);
    },
  };
  const room = new GameRoom(ctx as unknown as DurableObjectState, {} as Cloudflare.Env);
  return {
    room,
    sql,
    sockets,
    getAlarm: () => alarmAt,
    connect: () => {
      const ws = new MockSocket();
      sockets.push(ws);
      return ws;
    },
    send: async (ws: MockSocket, obj: unknown) => {
      await room.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(obj));
    },
  };
}

describe("GameRoom Durable Object security, batching, and lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("issues secret seat_token, blocks host impersonation, and never leaks tokens in room_state", async () => {
    const h = createHarness();
    const host = h.connect();
    await h.send(host, {
      type: "join",
      protocolVersion: PROTOCOL_VERSION,
      clientID: "host-1111",
      username: "Host",
    });

    const tokenMsg = host.lastOf("seat_token");
    expect(tokenMsg).toBeTruthy();
    expect(tokenMsg!.rejoinToken.length).toBeGreaterThanOrEqual(32);

    const stateMsg = host.lastOf("room_state")!;
    expect(JSON.stringify(stateMsg)).not.toContain(tokenMsg!.rejoinToken);

    // Attacker tries to claim host's clientID without token
    const attacker = h.connect();
    await h.send(attacker, {
      type: "join",
      protocolVersion: PROTOCOL_VERSION,
      clientID: "host-1111",
      username: "Eve",
    });
    expect(attacker.lastOf("error")?.code).toBe("UNAUTHORIZED");
    expect(attacker.closedCode).toBe(1008);

    // Real host rejoins cleanly with matching secret token
    const hostRejoin = h.connect();
    await h.send(hostRejoin, {
      type: "join",
      protocolVersion: PROTOCOL_VERSION,
      clientID: "host-1111",
      rejoinToken: tokenMsg!.rejoinToken,
      username: "Host",
    });
    expect(hostRejoin.lastOf("seat_token")?.rejoinToken).toBe(tokenMsg!.rejoinToken);
    expect(hostRejoin.lastOf("error")).toBeUndefined();
  });

  it("blocks duplicate join with a different clientID on the same socket and caps message size", async () => {
    const h = createHarness();
    const ws = h.connect();
    await h.send(ws, {
      type: "join",
      protocolVersion: PROTOCOL_VERSION,
      clientID: "seat-aaaa",
      username: "P1",
    });
    await h.send(ws, {
      type: "join",
      protocolVersion: PROTOCOL_VERSION,
      clientID: "seat-bbbb",
      username: "Fake2",
    });
    expect(ws.lastOf("error")?.code).toBe("UNAUTHORIZED");
    expect(ws.lastOf("room_state")?.state.players.length).toBe(1);

    // Oversized message (> 4 KB) rejected
    await h.room.webSocketMessage(ws as unknown as WebSocket, "x".repeat(5000));
    expect(ws.lastOf("error")?.code).toBe("BAD_MESSAGE");
  });

  it("rate-limits lobby config spam and enforces host-only update_config and match_ended", async () => {
    const h = createHarness();
    const host = h.connect();
    const guest = h.connect();

    await h.send(host, { type: "join", protocolVersion: PROTOCOL_VERSION, clientID: "host-1111", username: "Host" });
    await h.send(guest, { type: "join", protocolVersion: PROTOCOL_VERSION, clientID: "guest-2222", username: "Guest" });

    // Guest cannot update config
    await h.send(guest, { type: "update_config", config: { infiniteGold: true } });
    expect(guest.lastOf("error")?.code).toBe("UNAUTHORIZED");

    // Host config spam gets rate-limited
    for (let i = 0; i < 12; i++) {
      await h.send(host, { type: "update_config", config: { botCount: i } });
    }
    expect(host.lastOf("error")?.code).toBe("RATE_LIMITED");

    // Wait for lobby rate-limit window to reset before starting match
    await vi.advanceTimersByTimeAsync(1100);
    await h.send(host, { type: "start_game" });
    expect(h.getAlarm()).not.toBeNull();

    // Advance 30 ticks (3 seconds) — guest still cannot end the match!
    await vi.advanceTimersByTimeAsync(3000);
    await h.send(guest, { type: "match_ended", winnerName: "Cheater" });
    expect(guest.lastOf("error")?.code).toBe("UNAUTHORIZED");
    expect(h.getAlarm()).not.toBeNull();

    // Host ends match -> alarm cleared & status = "ended"
    await h.send(host, { type: "match_ended", winnerName: "Host" });
    expect(h.getAlarm()).toBeNull();
    expect(host.lastOf("room_state")?.state.status).toBe("ended");
    expect(host.lastOf("match_ended")?.winnerName).toBe("Host");
  });

  it("batches turn writes in SQLite, survives DO restart, and streams chunked rejoin replay", async () => {
    const sql = new MockSql();
    const h1 = createHarness(sql);
    const host = h1.connect();
    await h1.send(host, { type: "join", protocolVersion: PROTOCOL_VERSION, clientID: "host-1111", username: "Host" });
    const token = host.lastOf("seat_token")!.rejoinToken;
    await h1.send(host, { type: "start_game" });

    const writesAfterStart = sql.writeCount;
    // Run 60 ticks (6 seconds) -> only 1 batched SQLite row write (at tick 50)!
    await vi.advanceTimersByTimeAsync(6000);
    expect(sql.writeCount - writesAfterStart).toBeLessThanOrEqual(2);

    // Flush via watchdog alarm (simulates DO eviction recovery)
    await h1.room.alarm();
    expect(sql.batches.size).toBeGreaterThanOrEqual(2);

    // Spin up a brand new GameRoom instance over the same SQLite database
    const h2 = createHarness(sql);
    const hostRejoin = h2.connect();
    await h2.send(hostRejoin, {
      type: "join",
      protocolVersion: PROTOCOL_VERSION,
      clientID: "host-1111",
      rejoinToken: token,
      username: "Host",
    });

    const gs = hostRejoin.lastOf("game_start");
    expect(gs).toBeTruthy();
    expect(gs!.initialTurns).toEqual([]);
    expect(gs!.totalTurns).toBeGreaterThanOrEqual(55);

    const batches = hostRejoin.sent.filter((m) => m.type === "turn_batch");
    expect(batches.length).toBeGreaterThanOrEqual(1);
    const lastBatch = batches[batches.length - 1] as Extract<ServerToClientMsg, { type: "turn_batch" }>;
    expect(lastBatch.done).toBe(true);
    expect(lastBatch.loadedTurns).toBe(gs!.totalTurns);

    // Host can return to lobby cleanly
    await h2.send(hostRejoin, { type: "return_to_lobby" });
    expect(hostRejoin.lastOf("room_state")?.state.status).toBe("lobby");
    expect(h2.getAlarm()).toBeNull();
  });
});
