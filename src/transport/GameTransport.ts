export type DifficultyKey = "Easy" | "Medium" | "Hard" | "Impossible";

export interface MatchConfig {
  username: string;
  botCount: number;
  difficulty: DifficultyKey;
  attackRatio: number; // 0.01 .. 1.0
  nationCount: number;
}

export type BuildableKind = "City" | "DefensePost" | "Port";
export type UnitKind = BuildableKind | "TransportShip" | "TradeShip";

export interface BuildCosts {
  City: number;
  DefensePost: number;
  Port: number;
}

export interface UnitSummary {
  id: number;
  type: UnitKind;
  ownerSmallID: number;
  color: string;
  isSelf: boolean;
  tile: number;
  lastTile: number;
  level: number;
  underConstruction: boolean;
  troops: number;
}

export type PlayerIntent =
  | { type: "spawn"; tile: number }
  | { type: "attack"; targetSmallID: number | null; ratio: number }
  | { type: "cancel_attack"; targetSmallID: number | null }
  | { type: "build_unit"; unit: BuildableKind; tile: number }
  | { type: "upgrade_structure"; unit: BuildableKind; unitId: number }
  | { type: "boat_attack"; dst: number; ratio: number }
  | { type: "toggle_pause" };

export interface PlayerSummary {
  id: string;
  smallID: number;
  clientID: string | null;
  name: string;
  displayName: string;
  isHuman: boolean;
  isSelf: boolean;
  isAlive: boolean;
  hasSpawned: boolean;
  color: string; // #rrggbb
  tilesOwned: number;
  /** Exact integer latitude-weighted surface area units (1/10000 equatorial tile). */
  areaUnitsOwned: number;
  troops: number;
  gold: number;
  // Normalized equirectangular label position [0..1, 0..1]
  labelX: number | null;
  labelY: number | null;
}

export interface HudSnapshot {
  tick: number;
  inSpawnPhase: boolean;
  paused: boolean;
  totalLandTiles: number;
  totalLandAreaUnits: number;
  buildCosts: BuildCosts;
  self: PlayerSummary | null;
  players: PlayerSummary[];
  winner: { name: string; isSelf: boolean } | null;
}

export interface TileDeltaUpdate {
  tick: number;
  /** Packed [tileRef, uint16State] pairs */
  packedTileUpdates: Uint32Array;
}

export interface MapReadyInfo {
  width: number;
  height: number;
  numLandTiles: number;
  /** Raw OpenFront terrain byte array (bit 7 = land, 0..4 = magnitude) */
  terrain: Uint8Array;
}

export interface GameTransport {
  start(config: MatchConfig): Promise<void>;
  sendIntent(intent: PlayerIntent): void;
  setPaused(paused: boolean): void;
  onMapReady(cb: (info: MapReadyInfo) => void): () => void;
  onTileUpdate(cb: (delta: TileDeltaUpdate) => void): () => void;
  onHudUpdate(cb: (hud: HudSnapshot) => void): () => void;
  onUnitsUpdate(cb: (units: UnitSummary[]) => void): () => void;
  onError(cb: (message: string) => void): () => void;
  dispose(): void;
}
