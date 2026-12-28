import { isValidRoomCode, PROTOCOL_VERSION } from "../shared/protocol";
export { GameRoom } from "./GameRoom";

export interface Env {
  ASSETS: Fetcher;
  GAME_ROOMS: DurableObjectNamespace;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({ ok: true, protocolVersion: PROTOCOL_VERSION }),
        {
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
          },
        },
      );
    }

    if (url.pathname.startsWith("/ws/room/")) {
      const code = url.pathname.slice("/ws/room/".length).trim().toUpperCase();
      if (!isValidRoomCode(code)) {
        return new Response(
          JSON.stringify({ error: "Invalid room code (4-8 letters/digits)." }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }
      const id = env.GAME_ROOMS.idFromName(code);
      const stub = env.GAME_ROOMS.get(id);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set("room", code);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
