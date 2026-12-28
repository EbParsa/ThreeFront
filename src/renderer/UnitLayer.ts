import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { BuildableKind, UnitKind, UnitSummary } from "../transport/GameTransport";
import { EARTH_RADIUS } from "./EarthGlobe";
import { tileToUv, uvToSpherePoint } from "./geoMath";

const MAX_INSTANCES = 1024;
const HYBRID_SWITCH_DIST = 2.65;
const HYBRID_FADE_HALF = 0.2;
const UP = new THREE.Vector3(0, 1, 0);

interface TrackedUnit {
  data: UnitSummary;
  prevPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currPos: THREE.Vector3;
  heading: THREE.Vector3;
  lerpT: number;
  el?: HTMLDivElement;
}

const SVG_ICONS: Record<UnitKind, string> = {
  City: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M2 14V6l4-2v10H2zm5 0V2l4 2v10H7zm5 0V8l2-1v7h-2z"/></svg>`,
  DefensePost: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M8 1L2 3.5v4C2 11.4 4.6 14 8 15c3.4-1 6-3.6 6-7.5v-4L8 1z"/></svg>`,
  Port: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M8 1a2 2 0 100 4 2 2 0 000-4zm-1 5v5.1A4 4 0 014.1 8H2.5a6 6 0 0011 0h-1.6A4 4 0 019 11.1V6H7z"/></svg>`,
  Factory: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M1 14V7l4 2V7l4 2V5h3V2h2v12H1z"/></svg>`,
  Warship: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M1 10l2-2h3V5h4v3h3l2 2-3 3H4l-3-3z"/></svg>`,
  MissileSilo: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M8 1l3 5v6H5V6l3-5zm-5 12h10v2H3v-2z"/></svg>`,
  SAMLauncher: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M12 2L6 8l2 2 6-6-2-2zM3 10h6v2H3v-2zm-1 3h12v2H2v-2z"/></svg>`,
  AtomBomb: `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><path d="M8 1l2.2 3.5V10l2.3 2.5v1.3l-2.8-1.1L8 14.5l-1.7-1.8-2.8 1.1v-1.3L5.8 10V4.5L8 1z"/></svg>`,
  HydrogenBomb: `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M8 .5L11 5v5.5l3 2.5v1.5l-3.6-1.2L8 15.5l-2.4-2.2L2 14.5V13l3-2.5V5L8 .5zM6.5 6v3h3V6h-3z"/></svg>`,
  MIRV: `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M8 0l2.5 4.5-2.5 1.8L5.5 4.5 8 0zM3.2 5.5l2.2 3.5-1.2 1.8-2.7-1.2 1.7-4.1zm9.6 0l1.7 4.1-2.7 1.2-1.2-1.8 2.2-3.5zM8 7.5l2.4 4.8L8 15.5l-2.4-3.2L8 7.5z"/></svg>`,
  MIRVWarhead: `<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M8 1l3 9.5L8 14l-3-3.5L8 1z"/></svg>`,
  SAMMissile: `<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M8 1l2 9.5L8 13l-2-2.5L8 1z"/></svg>`,
  Shell: `<svg viewBox="0 0 16 16" width="7" height="7" fill="currentColor"><path d="M8 3l2 7-2 3-2-3 2-7z"/></svg>`,
  TransportShip: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M8 2L3 13l5-2.5L13 13L8 2z"/></svg>`,
  TradeShip: `<svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor"><path d="M8 2l5 6-5 6-5-6 5-6z"/></svg>`,
  Train: `<svg viewBox="0 0 16 16" width="8" height="8" fill="currentColor"><rect x="3" y="4" width="10" height="8" rx="1.5"/></svg>`,
};

const UPGRADABLE_KINDS = new Set<UnitKind>(["City", "Port", "Factory", "SAMLauncher"]);
const SHIP_KINDS = new Set<UnitKind>(["TransportShip", "TradeShip", "Warship", "Train"]);
const AIR_KINDS = new Set<UnitKind>(["AtomBomb", "HydrogenBomb", "MIRV", "MIRVWarhead", "SAMMissile", "Shell"]);

function fmtTroops(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.floor(n));
}

function makeCityGeometry(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(0.014, 0.012, 0.014);
  base.translate(0, 0.006, 0);
  const spire = new THREE.BoxGeometry(0.007, 0.022, 0.007);
  spire.translate(0.002, 0.011, 0.002);
  const side = new THREE.BoxGeometry(0.006, 0.015, 0.006);
  side.translate(-0.005, 0.0075, -0.003);
  return mergeGeometries([base, spire, side], false)!;
}

function makeDefenseGeometry(): THREE.BufferGeometry {
  const bunker = new THREE.CylinderGeometry(0.009, 0.013, 0.011, 6);
  bunker.translate(0, 0.0055, 0);
  const turret = new THREE.CylinderGeometry(0.0045, 0.0055, 0.008, 6);
  turret.translate(0, 0.013, 0);
  return mergeGeometries([bunker, turret], false)!;
}

function makePortGeometry(): THREE.BufferGeometry {
  const pier = new THREE.BoxGeometry(0.016, 0.005, 0.01);
  pier.translate(0, 0.0025, 0);
  const warehouse = new THREE.BoxGeometry(0.008, 0.009, 0.007);
  warehouse.translate(-0.003, 0.009, 0);
  const crane = new THREE.BoxGeometry(0.0025, 0.018, 0.0025);
  crane.translate(0.0055, 0.011, 0);
  return mergeGeometries([pier, warehouse, crane], false)!;
}

function makeFactoryGeometry(): THREE.BufferGeometry {
  const hall = new THREE.BoxGeometry(0.017, 0.009, 0.012);
  hall.translate(0, 0.0045, 0);
  const s1 = new THREE.CylinderGeometry(0.002, 0.0026, 0.02, 6);
  s1.translate(-0.004, 0.012, 0.002);
  const s2 = new THREE.CylinderGeometry(0.002, 0.0026, 0.017, 6);
  s2.translate(0.003, 0.0105, -0.002);
  return mergeGeometries([hall, s1, s2], false)!;
}

function makeSiloGeometry(): THREE.BufferGeometry {
  const pad = new THREE.CylinderGeometry(0.012, 0.014, 0.006, 8);
  pad.translate(0, 0.003, 0);
  const cone = new THREE.ConeGeometry(0.0045, 0.018, 6);
  cone.translate(0, 0.012, 0);
  return mergeGeometries([pad, cone], false)!;
}

function makeSamGeometry(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(0.012, 0.007, 0.012);
  base.translate(0, 0.0035, 0);
  const rail = new THREE.BoxGeometry(0.004, 0.015, 0.004);
  rail.rotateZ(0.55);
  rail.translate(0.002, 0.011, 0);
  return mergeGeometries([base, rail], false)!;
}

function makeShipGeometry(lengthScale: number): THREE.BufferGeometry {
  const hull = new THREE.ConeGeometry(0.0055 * lengthScale, 0.022 * lengthScale, 4);
  hull.rotateX(Math.PI * 0.5);
  hull.scale(0.95, 0.55, 1.0);
  hull.translate(0, 0.004, 0);
  const bridge = new THREE.BoxGeometry(0.0045 * lengthScale, 0.006 * lengthScale, 0.0055 * lengthScale);
  bridge.translate(0, 0.007, -0.002 * lengthScale);
  return mergeGeometries([hull, bridge], false)!;
}

/**
 * Detailed procedural 3D missile/ICBM pointing along +Z (forward flight heading).
 * Includes fuselage, tapered warhead nose cone, 4 tail fins, and glowing exhaust nozzle.
 */
function makeMissileGeometry(scale: number, stages: 1 | 2 | "mirv"): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Main cylindrical fuselage along +Z
  const bodyLen = 0.026 * scale * (stages === 2 ? 1.25 : stages === "mirv" ? 1.15 : 1.0);
  const bodyRad = 0.0036 * scale * (stages === "mirv" ? 1.35 : stages === 2 ? 1.12 : 1.0);
  const body = new THREE.CylinderGeometry(bodyRad * 0.92, bodyRad, bodyLen, 10);
  body.rotateX(Math.PI * 0.5);
  parts.push(body);

  // Tapered warhead nose cone
  const noseLen = 0.013 * scale * (stages === "mirv" ? 1.15 : 1.0);
  const nose = new THREE.ConeGeometry(bodyRad * 0.94, noseLen, 10);
  nose.rotateX(Math.PI * 0.5);
  nose.translate(0, 0, bodyLen * 0.5 + noseLen * 0.5);
  parts.push(nose);

  // Optional upper booster stage collar for H-Bomb & MIRV
  if (stages === 2 || stages === "mirv") {
    const collar = new THREE.CylinderGeometry(bodyRad * 1.12, bodyRad * 1.15, bodyLen * 0.22, 10);
    collar.rotateX(Math.PI * 0.5);
    collar.translate(0, 0, bodyLen * 0.18);
    parts.push(collar);
  }

  // 4 swept delta tail fins
  const finSpan = bodyRad * 2.45;
  const finLen = 0.01 * scale;
  const finThick = Math.max(0.0009, 0.0012 * scale);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.BoxGeometry(finSpan, finThick, finLen);
    fin.translate(bodyRad * 0.95, 0, -bodyLen * 0.42);
    fin.rotateZ((i * Math.PI) / 2);
    parts.push(fin);
  }

  // Rear exhaust plume cone trailing behind -Z
  const plumeLen = 0.018 * scale * (stages === 2 ? 1.35 : 1.0);
  const plume = new THREE.ConeGeometry(bodyRad * 0.72, plumeLen, 8);
  plume.rotateX(-Math.PI * 0.5);
  plume.translate(0, 0, -bodyLen * 0.5 - plumeLen * 0.5);
  parts.push(plume);

  return mergeGeometries(parts, false)!;
}

function makeReentryGeometry(scale: number): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(0.0034 * scale, 0.014 * scale, 8);
  cone.rotateX(Math.PI * 0.5);
  const tail = new THREE.ConeGeometry(0.0024 * scale, 0.012 * scale, 6);
  tail.rotateX(-Math.PI * 0.5);
  tail.translate(0, 0, -0.012 * scale);
  return mergeGeometries([cone, tail], false)!;
}

/**
 * Full-parity hybrid renderer for all 16 OpenFront unit types:
 *  - Zoomed out (>= 2.65): crisp projected SVG/HTML markers with back-hemisphere occlusion
 *  - Zoomed close (< 2.65): normal-aligned procedural 3D InstancedMesh layers
 */
export class UnitLayer {
  public readonly group = new THREE.Group();
  private readonly container: HTMLElement;
  private readonly meshes: Record<UnitKind, THREE.InstancedMesh>;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.MeshStandardMaterial[] = [];

  private mapWidth = 1024;
  private mapHeight = 512;
  private tracked = new Map<number, TrackedUnit>();
  private selectedWarshipIDs = new Set<number>();
  private readonly radius = EARTH_RADIUS * 1.003;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpWorld = new THREE.Vector3();
  private readonly tmpCamDir = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly goldColor = new THREE.Color(0xfbbf24);
  private readonly nukeColor = new THREE.Color(0xef4444);

  constructor(container: HTMLElement) {
    this.container = container;
    this.group.name = "UnitLayer";

    const addLayer = (
      kind: UnitKind,
      geo: THREE.BufferGeometry,
      roughness: number,
      metalness: number,
      emissive = 0x111827,
      emissiveIntensity = 0.45,
    ): THREE.InstancedMesh => {
      this.geometries.push(geo);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness,
        metalness,
        emissive,
        emissiveIntensity,
        transparent: true,
        opacity: 1,
      });
      this.materials.push(mat);
      const mesh = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.name = `Units_${kind}`;
      this.group.add(mesh);
      return mesh;
    };

    this.meshes = {
      City: addLayer("City", makeCityGeometry(), 0.45, 0.35),
      DefensePost: addLayer("DefensePost", makeDefenseGeometry(), 0.55, 0.45),
      Port: addLayer("Port", makePortGeometry(), 0.5, 0.3),
      Factory: addLayer("Factory", makeFactoryGeometry(), 0.55, 0.5),
      Warship: addLayer("Warship", makeShipGeometry(1.35), 0.35, 0.55, 0x0f172a),
      MissileSilo: addLayer("MissileSilo", makeSiloGeometry(), 0.4, 0.55, 0x450a0a),
      SAMLauncher: addLayer("SAMLauncher", makeSamGeometry(), 0.4, 0.55, 0x0c4a6e),
      TransportShip: addLayer("TransportShip", makeShipGeometry(1.05), 0.35, 0.35, 0x1e293b),
      TradeShip: addLayer("TradeShip", makeShipGeometry(0.82), 0.3, 0.55, 0x78350f),
      Train: addLayer("Train", new THREE.BoxGeometry(0.0045, 0.004, 0.009), 0.45, 0.5),
      AtomBomb: addLayer("AtomBomb", makeMissileGeometry(1.15, 1), 0.25, 0.45, 0xf97316, 1.35),
      HydrogenBomb: addLayer("HydrogenBomb", makeMissileGeometry(1.45, 2), 0.22, 0.5, 0xef4444, 1.5),
      MIRV: addLayer("MIRV", makeMissileGeometry(1.55, "mirv"), 0.2, 0.55, 0xef4444, 1.6),
      MIRVWarhead: addLayer("MIRVWarhead", makeReentryGeometry(1.15), 0.25, 0.35, 0xf97316, 1.45),
      SAMMissile: addLayer("SAMMissile", makeMissileGeometry(0.75, 1), 0.25, 0.4, 0x38bdf8, 1.5),
      Shell: addLayer("Shell", makeReentryGeometry(0.65), 0.3, 0.2, 0xfbbf24, 1.15),
    };
  }

  public setMapSize(width: number, height: number): void {
    this.mapWidth = width;
    this.mapHeight = height;
  }

  private tileToPos(tile: number, out: THREE.Vector3, alt = 0): THREE.Vector3 {
    const x = tile % this.mapWidth;
    const y = (tile / this.mapWidth) | 0;
    const { u, v } = tileToUv(x, y, this.mapWidth, this.mapHeight);
    return uvToSpherePoint(u, v, this.radius + alt, out);
  }

  public syncUnits(units: UnitSummary[]): void {
    const seen = new Set<number>();
    for (const u of units) {
      seen.add(u.id);
      const alt = AIR_KINDS.has(u.type) ? 0.04 : 0;
      const existing = this.tracked.get(u.id);
      if (!existing) {
        const startPos = this.tileToPos(u.lastTile, new THREE.Vector3(), alt);
        const endPos = this.tileToPos(u.tile, new THREE.Vector3(), alt);
        const heading = endPos.clone().sub(startPos);
        if (heading.lengthSq() < 1e-8) heading.set(0, 0, 1);
        else heading.normalize();
        this.tracked.set(u.id, {
          data: u,
          prevPos: startPos.clone(),
          targetPos: endPos.clone(),
          currPos: endPos.clone(),
          heading,
          lerpT: 1,
        });
      } else {
        const prevTile = existing.data.tile;
        existing.data = u;
        if (u.tile !== prevTile) {
          existing.prevPos.copy(existing.currPos);
          this.tileToPos(u.tile, existing.targetPos, alt);
          const dir = this.tmpForward.copy(existing.targetPos).sub(existing.prevPos);
          if (dir.lengthSq() > 1e-8) {
            existing.heading.copy(dir).normalize();
          }
          existing.lerpT = 0;
        }
      }
    }

    for (const [id, entry] of this.tracked) {
      if (!seen.has(id)) {
        entry.el?.remove();
        this.tracked.delete(id);
      }
    }
  }

  public findOwnedUpgradableNear(
    tileRef: number,
    maxDist = 8,
  ): { id: number; type: BuildableKind; level: number } | null {
    const tx = tileRef % this.mapWidth;
    const ty = (tileRef / this.mapWidth) | 0;
    const w = this.mapWidth;
    let best: { id: number; type: BuildableKind; level: number } | null = null;
    let bestD2 = maxDist * maxDist;

    for (const entry of this.tracked.values()) {
      const u = entry.data;
      if (!u.isSelf || !UPGRADABLE_KINDS.has(u.type) || u.underConstruction) continue;
      const ux = u.tile % w;
      const uy = (u.tile / w) | 0;
      let dx = Math.abs(ux - tx);
      if (w - dx < dx) dx = w - dx;
      const dy = uy - ty;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = { id: u.id, type: u.type as BuildableKind, level: u.level };
      }
    }
    return best;
  }

  public getOwnedWarshipIDsNear(tileRef: number, maxDist = 28): number[] {
    const tx = tileRef % this.mapWidth;
    const ty = (tileRef / this.mapWidth) | 0;
    const w = this.mapWidth;
    const ids: number[] = [];
    for (const entry of this.tracked.values()) {
      const u = entry.data;
      if (!u.isSelf || u.type !== "Warship") continue;
      const ux = u.tile % w;
      const uy = (u.tile / w) | 0;
      let dx = Math.abs(ux - tx);
      if (w - dx < dx) dx = w - dx;
      const dy = uy - ty;
      if (dx * dx + dy * dy <= maxDist * maxDist) ids.push(u.id);
    }
    return ids;
  }

  public getAllOwnedWarshipIDs(): number[] {
    const ids: number[] = [];
    for (const entry of this.tracked.values()) {
      if (entry.data.isSelf && entry.data.type === "Warship") ids.push(entry.data.id);
    }
    return ids;
  }

  public getSelectedWarshipIDs(): number[] {
    const alive: number[] = [];
    for (const id of this.selectedWarshipIDs) {
      const e = this.tracked.get(id);
      if (e && e.data.isSelf && e.data.type === "Warship") alive.push(id);
      else this.selectedWarshipIDs.delete(id);
    }
    return alive;
  }

  public setSelectedWarships(ids: number[]): void {
    this.selectedWarshipIDs = new Set(ids);
  }

  public toggleSelectedWarship(id: number): void {
    if (this.selectedWarshipIDs.has(id)) this.selectedWarshipIDs.delete(id);
    else this.selectedWarshipIDs.add(id);
  }

  public clearSelectedWarships(): void {
    this.selectedWarshipIDs.clear();
  }

  public findOwnedStructureNear(
    tileRef: number,
    maxDist = 8,
  ): UnitSummary | null {
    const tx = tileRef % this.mapWidth;
    const ty = (tileRef / this.mapWidth) | 0;
    const w = this.mapWidth;
    let best: UnitSummary | null = null;
    let bestD2 = maxDist * maxDist;
    const structureKinds = new Set<UnitKind>([
      "City", "DefensePost", "Port", "Factory", "MissileSilo", "SAMLauncher",
    ]);
    for (const entry of this.tracked.values()) {
      const u = entry.data;
      if (!u.isSelf || !structureKinds.has(u.type)) continue;
      const ux = u.tile % w;
      const uy = (u.tile / w) | 0;
      let dx = Math.abs(ux - tx);
      if (w - dx < dx) dx = w - dx;
      const dy = uy - ty;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = u;
      }
    }
    return best;
  }

  public findOwnedWarshipNear(tileRef: number, maxDist = 14): UnitSummary | null {
    const tx = tileRef % this.mapWidth;
    const ty = (tileRef / this.mapWidth) | 0;
    const w = this.mapWidth;
    let best: UnitSummary | null = null;
    let bestD2 = maxDist * maxDist;
    for (const entry of this.tracked.values()) {
      const u = entry.data;
      if (!u.isSelf || u.type !== "Warship") continue;
      const ux = u.tile % w;
      const uy = (u.tile / w) | 0;
      let dx = Math.abs(ux - tx);
      if (w - dx < dx) dx = w - dx;
      const dy = uy - ty;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = u;
      }
    }
    return best;
  }

  public getOwnedTransportShips(): UnitSummary[] {
    const out: UnitSummary[] = [];
    for (const entry of this.tracked.values()) {
      if (entry.data.isSelf && entry.data.type === "TransportShip") {
        out.push(entry.data);
      }
    }
    return out;
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    viewportW: number,
    viewportH: number,
    globeRotationY: number,
  ): void {
    const camDist = camera.position.length();
    const meshFactor = THREE.MathUtils.clamp(
      (HYBRID_SWITCH_DIST + HYBRID_FADE_HALF - camDist) / (HYBRID_FADE_HALF * 2),
      0,
      1,
    );
    const iconFactor = 1 - meshFactor;

    const counts = Object.keys(this.meshes).reduce((acc, k) => {
      acc[k as UnitKind] = 0;
      return acc;
    }, {} as Record<UnitKind, number>);

    const showMeshes = meshFactor > 0.02;
    const showIcons = iconFactor > 0.05;
    const scaleMult = THREE.MathUtils.clamp(camDist / 2.2, 0.65, 1.35) * (0.4 + 0.6 * meshFactor);

    for (const entry of this.tracked.values()) {
      const u = entry.data;
      const targetR = this.radius + (AIR_KINDS.has(u.type) ? 0.04 : 0);
      if (entry.lerpT < 1) {
        entry.lerpT = Math.min(1, entry.lerpT + dt * 9.5);
        entry.currPos
          .copy(entry.prevPos)
          .lerp(entry.targetPos, entry.lerpT)
          .normalize()
          .multiplyScalar(targetR);
      }

      const isShip = SHIP_KINDS.has(u.type);

      if (showMeshes) {
        const idx = counts[u.type];
        if (idx < MAX_INSTANCES) {
          this.tmpNormal.copy(entry.currPos).normalize();
          this.dummy.position.copy(entry.currPos);

          if (isShip || AIR_KINDS.has(u.type)) {
            this.tmpForward.copy(entry.heading).projectOnPlane(this.tmpNormal);
            if (this.tmpForward.lengthSq() < 1e-8) {
              this.tmpForward.set(1, 0, 0).projectOnPlane(this.tmpNormal);
            }
            this.tmpForward.normalize();
            this.tmpRight.crossVectors(this.tmpNormal, this.tmpForward).normalize();
            this.tmpMat.makeBasis(this.tmpRight, this.tmpNormal, this.tmpForward);
            this.tmpQuat.setFromRotationMatrix(this.tmpMat);
            this.dummy.quaternion.copy(this.tmpQuat);
          } else {
            this.dummy.quaternion.setFromUnitVectors(UP, this.tmpNormal);
          }

          const lvlBoost = isShip || AIR_KINDS.has(u.type) ? 1 : 1 + Math.min(0.45, (u.level - 1) * 0.12);
          const buildPulse = u.underConstruction ? 0.65 + 0.18 * Math.sin(performance.now() * 0.008) : 1;
          this.dummy.scale.setScalar(scaleMult * lvlBoost * buildPulse);
          this.dummy.updateMatrix();

          const mesh = this.meshes[u.type];
          mesh.setMatrixAt(idx, this.dummy.matrix);
          if (u.type === "TradeShip") {
            mesh.setColorAt(idx, this.goldColor);
          } else if (u.type === "Warship" && this.selectedWarshipIDs.has(u.id)) {
            this.tmpColor.setHex(0xfef08a);
            mesh.setColorAt(idx, this.tmpColor);
          } else if (u.type === "AtomBomb" || u.type === "HydrogenBomb" || u.type === "MIRV" || u.type === "MIRVWarhead") {
            mesh.setColorAt(idx, this.nukeColor);
          } else {
            this.tmpColor.set(u.color);
            if (u.underConstruction) this.tmpColor.multiplyScalar(0.65);
            mesh.setColorAt(idx, this.tmpColor);
          }
          counts[u.type]++;
        }
      }

      if (!showIcons || u.type === "Shell") {
        if (entry.el) entry.el.style.opacity = "0";
        continue;
      }

      this.tmpWorld.copy(entry.currPos);
      if (globeRotationY !== 0) {
        this.tmpWorld.applyAxisAngle(UP, globeRotationY);
      }
      this.tmpNormal.copy(this.tmpWorld).normalize();
      this.tmpCamDir.copy(camera.position).sub(this.tmpWorld).normalize();
      const facing = this.tmpNormal.dot(this.tmpCamDir);

      if (facing < 0.14) {
        if (entry.el) entry.el.style.opacity = "0";
        continue;
      }

      if (!entry.el) {
        const el = document.createElement("div");
        el.className = `unit-marker unit-${u.type}`;
        el.innerHTML = SVG_ICONS[u.type];
        const badge = document.createElement("span");
        badge.className = "unit-badge";
        el.appendChild(badge);
        this.container.appendChild(el);
        entry.el = el;
      }

      const badge = entry.el.querySelector(".unit-badge") as HTMLSpanElement;
      if (u.type === "TransportShip") {
        badge.textContent = u.isRetreating ? `↩${fmtTroops(u.troops)}` : fmtTroops(u.troops);
        badge.style.display = "inline";
      } else if ((u.type === "MissileSilo" || u.type === "SAMLauncher") && u.isSelf && u.cooldownTicks > 0) {
        badge.textContent = `${Math.ceil(u.cooldownTicks / 10)}s`;
        badge.style.display = "inline";
      } else if (UPGRADABLE_KINDS.has(u.type) && u.level > 1) {
        badge.textContent = String(u.level);
        badge.style.display = "inline";
      } else {
        badge.style.display = "none";
      }

      const markerColor =
        u.type === "Warship" && this.selectedWarshipIDs.has(u.id)
          ? "#fef08a"
          : u.type === "TradeShip"
            ? "#fbbf24"
            : AIR_KINDS.has(u.type) && u.type !== "SAMMissile"
              ? "#ef4444"
              : u.color;
      entry.el.style.setProperty("--unit-color", markerColor);
      entry.el.classList.toggle("is-building", u.underConstruction);
      entry.el.classList.toggle("is-self", u.isSelf);
      entry.el.classList.toggle("is-selected", u.type === "Warship" && this.selectedWarshipIDs.has(u.id));

      this.tmpProj.copy(this.tmpWorld).project(camera);
      if (this.tmpProj.z > 1) {
        entry.el.style.opacity = "0";
        continue;
      }
      const sx = (this.tmpProj.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * viewportH;
      const fade = Math.min(1, (facing - 0.14) / 0.25) * iconFactor;
      entry.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      entry.el.style.opacity = fade.toFixed(2);
    }

    (Object.keys(this.meshes) as UnitKind[]).forEach((k) => {
      const mesh = this.meshes[k];
      mesh.count = counts[k];
      mesh.visible = showMeshes && counts[k] > 0;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.opacity = meshFactor;
      if (counts[k] > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    });
  }

  public clear(): void {
    for (const entry of this.tracked.values()) entry.el?.remove();
    this.tracked.clear();
    this.selectedWarshipIDs.clear();
    for (const mesh of Object.values(this.meshes)) mesh.count = 0;
  }

  public dispose(): void {
    this.clear();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const mesh of Object.values(this.meshes)) {
      mesh.dispose();
      this.group.remove(mesh);
    }
  }
}
