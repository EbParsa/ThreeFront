import type { RoomConfig, RoomGameMode } from "../shared/protocol";

export type DifficultyKey = "Easy" | "Medium" | "Hard" | "Impossible";

export interface MatchConfig {
  username: string;
  botCount: number;
  difficulty: DifficultyKey;
  attackRatio: number; // 0.01 .. 1.0
  nationCount: number;
  gameMode?: RoomGameMode;
  teamCount?: 2 | 3 | 4;
  rules?: RoomConfig;
}

export type BuildableKind =
  | "City"
  | "DefensePost"
  | "Port"
  | "Factory"
  | "Warship"
  | "MissileSilo"
  | "SAMLauncher"
  | "AtomBomb"
  | "HydrogenBomb"
  | "MIRV";

export type UnitKind =
  | BuildableKind
  | "TransportShip"
  | "TradeShip"
  | "Train"
  | "MIRVWarhead"
  | "SAMMissile"
  | "Shell";

export type BuildCosts = Record<BuildableKind, number>;

export const ALL_BUILDABLES: readonly BuildableKind[] = [
  "City",
  "DefensePost",
  "Port",
  "Factory",
  "Warship",
  "MissileSilo",
  "SAMLauncher",
  "AtomBomb",
  "HydrogenBomb",
  "MIRV",
];

export const DEFAULT_BUILD_COSTS: BuildCosts = {
  City: 125_000,
  DefensePost: 50_000,
  Port: 125_000,
  Factory: 125_000,
  Warship: 250_000,
  MissileSilo: 1_000_000,
  SAMLauncher: 1_500_000,
  AtomBomb: 750_000,
  HydrogenBomb: 5_000_000,
  MIRV: 25_000_000,
};

export interface UnitSummary {
  id: number;
  type: UnitKind;
  ownerSmallID: number;
  color: string;
  isSelf: boolean;
  tile: number;
  lastTile: number;
  targetTile: number | null;
  level: number;
  underConstruction: boolean;
  troops: number;
  cooldownTicks: number;
  isRetreating?: boolean;
}

export interface OutgoingAttackSummary {
  id: string;
  targetSmallID: number;
  targetName: string;
  targetColor: string;
  troops: number;
  retreating: boolean;
  sourceTile: number | null;
  targetTile: number | null;
}

export interface TeamTotalSummary {
  team: string;
  color: string;
  areaUnits: number;
  memberCount: number;
}

export interface RailUpdate {
  added: Array<{ id: number; tiles: number[] }>;
  removed: number[];
}

export type GameEvent =
  | { kind: "nuke_launch"; unitId: number; unitType: UnitKind; fromTile: number; toTile: number; color: string }
  | { kind: "nuke_impact"; tile: number; unitType: UnitKind }
  | { kind: "sam_intercept"; tile: number; color: string }
  | { kind: "alliance_request"; fromID: string; fromName: string; fromSmallID: number }
  | { kind: "alliance_broken"; name: string }
  | { kind: "emoji"; playerID: string; emoji: string }
  | { kind: "quick_chat"; fromName: string; text: string }
  | { kind: "win"; isSelf: boolean; name: string }
  | { kind: "build_ok"; unit: BuildableKind }
  | { kind: "boat_ok" }
  | { kind: "action_failed"; reason: string };

export type PlayerIntent =
  | { type: "spawn"; tile: number }
  | { type: "attack"; targetSmallID: number | null; ratio: number }
  | { type: "cancel_attack"; attackID: string }
  | { type: "cancel_boat"; unitID: number }
  | { type: "build_unit"; unit: BuildableKind; tile: number }
  | { type: "upgrade_structure"; unit: BuildableKind; unitId: number }
  | { type: "delete_unit"; unitId: number }
  | { type: "move_warship"; unitIds: number[]; tile: number }
  | { type: "boat_attack"; dst: number; ratio: number }
  | { type: "alliance_request"; recipientID: string }
  | { type: "alliance_reject"; requestorID: string }
  | { type: "alliance_extension"; recipientID: string }
  | { type: "break_alliance"; recipientID: string }
  | { type: "donate_gold"; recipientID: string; amount: number }
  | { type: "donate_troops"; recipientID: string; ratio: number }
  | { type: "embargo"; targetID: string; action: "start" | "stop" }
  | { type: "embargo_all"; action: "start" | "stop" }
  | { type: "target_player"; targetID: string }
  | { type: "emoji"; recipientID: string; emoji: string }
  | { type: "quick_chat"; recipientID: string; key: string }
  | { type: "notify_match_ended"; winnerName: string }
  | { type: "toggle_pause" };

export interface PlayerSummary {
  id: string;
  smallID: number;
  clientID: string | null;
  name: string;
  displayName: string;
  team: string | null;
  isHuman: boolean;
  isSelf: boolean;
  isAlive: boolean;
  isTraitor: boolean;
  isDisconnected: boolean;
  hasSpawned: boolean;
  color: string; // #rrggbb
  tilesOwned: number;
  /** Exact integer latitude-weighted surface area units (1/10000 equatorial tile). */
  areaUnitsOwned: number;
  troops: number;
  gold: number;
  allyIDs: string[];
  embargoedBySelf: boolean;
  labelX: number | null;
  labelY: number | null;
}

export interface HudSnapshot {
  tick: number;
  inSpawnPhase: boolean;
  paused: boolean;
  isMultiplayer: boolean;
  totalLandTiles: number;
  totalLandAreaUnits: number;
  buildCosts: BuildCosts;
  disabledUnits: BuildableKind[];
  siloReadyCount: number;
  siloTotalCount: number;
  siloNextReadySec: number;
  nukeRadii: { AtomBomb: number; HydrogenBomb: number; MIRV: number };
  samRange: number;
  rulesSummary: string[];
  outgoingAttacks: OutgoingAttackSummary[];
  teamTotals: TeamTotalSummary[];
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
  onRailUpdate(cb: (rail: RailUpdate) => void): () => void;
  onEvents(cb: (events: GameEvent[]) => void): () => void;
  onError(cb: (message: string) => void): () => void;
  dispose(): void;
}
