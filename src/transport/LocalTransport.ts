import type {
  GameEvent,
  GameTransport,
  HudSnapshot,
  MapReadyInfo,
  MatchConfig,
  PlayerIntent,
  RailUpdate,
  TileDeltaUpdate,
  UnitSummary,
} from "./GameTransport";
import type { WorkerInbound, WorkerOutbound } from "../worker/engine.worker";

/**
 * Host-agnostic local simulation transport (single-player vs bots).
 * Runs the adapted @openfront/engine inside a dedicated Web Worker.
 */
export class LocalTransport implements GameTransport {
  private worker: Worker | null = null;
  private mapListeners = new Set<(info: MapReadyInfo) => void>();
  private tileListeners = new Set<(delta: TileDeltaUpdate) => void>();
  private hudListeners = new Set<(hud: HudSnapshot) => void>();
  private unitsListeners = new Set<(units: UnitSummary[]) => void>();
  private railListeners = new Set<(rail: RailUpdate) => void>();
  private eventListeners = new Set<(events: GameEvent[]) => void>();
  private errorListeners = new Set<(message: string) => void>();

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
    worker.onerror = (err) => {
      const message = err.message || "Simulation worker error.";
      for (const cb of this.errorListeners) cb(message);
    };
    this.worker = worker;
    return worker;
  }

  async start(config: MatchConfig): Promise<void> {
    const worker = this.ensureWorker();
    const baseUrl = new URL("./", window.location.href).href;
    const msg: WorkerInbound = { type: "start", config, baseUrl };
    worker.postMessage(msg);
  }

  sendIntent(intent: PlayerIntent): void {
    if (!this.worker) return;
    const msg: WorkerInbound = { type: "intent", intent };
    this.worker.postMessage(msg);
  }

  setPaused(paused: boolean): void {
    if (!this.worker) return;
    const msg: WorkerInbound = { type: "set_paused", paused };
    this.worker.postMessage(msg);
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
    if (this.worker) {
      const stopMsg: WorkerInbound = { type: "stop" };
      this.worker.postMessage(stopMsg);
      this.worker.terminate();
      this.worker = null;
    }
    this.mapListeners.clear();
    this.tileListeners.clear();
    this.hudListeners.clear();
    this.unitsListeners.clear();
    this.railListeners.clear();
    this.eventListeners.clear();
    this.errorListeners.clear();
  }
}
