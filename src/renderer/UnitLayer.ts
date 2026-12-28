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
  TransportShip: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M8 2L3 13l5-2.5L13 13L8 2z"/></svg>`,
  TradeShip: `<svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor"><path d="M8 2l5 6-5 6-5-6 5-6z"/></svg>`,
};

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
 * Hybrid structure & ship renderer:
 *  - Zoomed out (>= 2.65): crisp projected SVG/HTML markers with back-hemisphere occlusion
 *  - Zoomed close (< 2.65): procedural 3D InstancedMesh meshes aligned flush to globe normals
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
  private readonly radius = EARTH_RADIUS * 1.003;

  // Scratch math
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

  constructor(container: HTMLElement) {
    this.container = container;
    this.group.name = "UnitLayer";

    const addLayer = (
      kind: UnitKind,
      geo: THREE.BufferGeometry,
      roughness: number,
      metalness: number,
      emissive = 0x111827,
    ): THREE.InstancedMesh => {
      this.geometries.push(geo);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness,
        metalness,
        emissive,
        emissiveIntensity: 0.45,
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
      TransportShip: addLayer("TransportShip", makeShipGeometry(1.05), 0.35, 0.35, 0x1e293b),
      TradeShip: addLayer("TradeShip", makeShipGeometry(0.82), 0.3, 0.55, 0x78350f),
    };
  }

  public setMapSize(width: number, height: number): void {
    this.mapWidth = width;
    this.mapHeight = height;
  }

  private tileToPos(tile: number, out: THREE.Vector3): THREE.Vector3 {
    const x = tile % this.mapWidth;
    const y = (tile / this.mapWidth) | 0;
    const { u, v } = tileToUv(x, y, this.mapWidth, this.mapHeight);
    return uvToSpherePoint(u, v, this.radius, out);
  }

  public syncUnits(units: UnitSummary[]): void {
    const seen = new Set<number>();
    for (const u of units) {
      seen.add(u.id);
      const existing = this.tracked.get(u.id);
      if (!existing) {
        const startPos = this.tileToPos(u.lastTile, new THREE.Vector3());
        const endPos = this.tileToPos(u.tile, new THREE.Vector3());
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
          this.tileToPos(u.tile, existing.targetPos);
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

  /**
   * Finds player's own upgradable City or Port closest to tileRef (wrapped horizontally).
   */
  public findOwnedUpgradableNear(tileRef: number, maxDist = 8): { id: number; type: BuildableKind; level: number } | null {
    const tx = tileRef % this.mapWidth;
    const ty = (tileRef / this.mapWidth) | 0;
    const w = this.mapWidth;
    let best: { id: number; type: BuildableKind; level: number } | null = null;
    let bestD2 = maxDist * maxDist;

    for (const entry of this.tracked.values()) {
      const u = entry.data;
      if (!u.isSelf || (u.type !== "City" && u.type !== "Port")) continue;
      if (u.underConstruction) continue;
      const ux = u.tile % w;
      const uy = (u.tile / w) | 0;
      let dx = Math.abs(ux - tx);
      if (w - dx < dx) dx = w - dx;
      const dy = uy - ty;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = { id: u.id, type: u.type, level: u.level };
      }
    }
    return best;
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    viewportW: number,
    viewportH: number,
    globeRotationY: number,
  ): void {
    const camDist = camera.position.length();
    // Smooth hybrid blend: 1.0 = full 3D mesh close up, 0.0 = full SVG icon zoomed out
    const meshFactor = THREE.MathUtils.clamp(
      (HYBRID_SWITCH_DIST + HYBRID_FADE_HALF - camDist) / (HYBRID_FADE_HALF * 2),
      0,
      1,
    );
    const iconFactor = 1 - meshFactor;

    const counts: Record<UnitKind, number> = {
      City: 0,
      DefensePost: 0,
      Port: 0,
      TransportShip: 0,
      TradeShip: 0,
    };

    const showMeshes = meshFactor > 0.02;
    const showIcons = iconFactor > 0.05;
    const scaleMult = THREE.MathUtils.clamp(camDist / 2.2, 0.65, 1.35) * (0.4 + 0.6 * meshFactor);

    for (const entry of this.tracked.values()) {
      // Smooth spherical step toward targetPos (shortest great-circle arc across ±180°)
      if (entry.lerpT < 1) {
        entry.lerpT = Math.min(1, entry.lerpT + dt * 9.5);
        entry.currPos
          .copy(entry.prevPos)
          .lerp(entry.targetPos, entry.lerpT)
          .normalize()
          .multiplyScalar(this.radius);
      }

      const u = entry.data;
      const isShip = u.type === "TransportShip" || u.type === "TradeShip";

      if (showMeshes) {
        const idx = counts[u.type];
        if (idx < MAX_INSTANCES) {
          this.tmpNormal.copy(entry.currPos).normalize();
          this.dummy.position.copy(entry.currPos);

          if (isShip) {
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

          const lvlBoost = isShip ? 1 : 1 + Math.min(0.45, (u.level - 1) * 0.12);
          const buildPulse = u.underConstruction ? 0.65 + 0.18 * Math.sin(performance.now() * 0.008) : 1;
          this.dummy.scale.setScalar(scaleMult * lvlBoost * buildPulse);
          this.dummy.updateMatrix();

          const mesh = this.meshes[u.type];
          mesh.setMatrixAt(idx, this.dummy.matrix);
          if (u.type === "TradeShip") {
            mesh.setColorAt(idx, this.goldColor);
          } else {
            this.tmpColor.set(u.color);
            if (u.underConstruction) this.tmpColor.multiplyScalar(0.65);
            mesh.setColorAt(idx, this.tmpColor);
          }
          counts[u.type]++;
        }
      }

      // Projected SVG marker (zoomed out or cross-fade)
      if (!showIcons) {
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
        badge.textContent = fmtTroops(u.troops);
        badge.style.display = "inline";
      } else if ((u.type === "City" || u.type === "Port") && u.level > 1) {
        badge.textContent = String(u.level);
        badge.style.display = "inline";
      } else {
        badge.style.display = "none";
      }

      entry.el.style.setProperty("--unit-color", u.type === "TradeShip" ? "#fbbf24" : u.color);
      entry.el.classList.toggle("is-building", u.underConstruction);
      entry.el.classList.toggle("is-self", u.isSelf);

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
