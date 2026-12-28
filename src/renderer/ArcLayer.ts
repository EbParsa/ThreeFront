import * as THREE from "three";
import type { OutgoingAttackSummary, UnitKind } from "../transport/GameTransport";
import { EARTH_RADIUS } from "./EarthGlobe";
import { tileToUv, uvToSpherePoint } from "./geoMath";

interface ActiveArc {
  id: number;
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  mat: THREE.LineBasicMaterial;
  age: number;
  duration: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  maxScale: number;
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Renders 3D great-circle ballistic trajectories for Atom/Hydrogen/MIRV/SAM missiles
 * and expanding shock rings on nuclear impact. Uses shortest spherical arc so Pacific
 * and polar trajectories wrap seamlessly without seam tearing.
 */
export class ArcLayer {
  public readonly group = new THREE.Group();
  private mapWidth = 1024;
  private mapHeight = 512;
  private arcs = new Map<number, ActiveArc>();
  private rings: ShockRing[] = [];
  private attackLines = new Map<string, { line: THREE.Line; geo: THREE.BufferGeometry; mat: THREE.LineBasicMaterial }>();
  private readonly ringGeo = new THREE.RingGeometry(0.018, 0.028, 32);

  constructor() {
    this.group.name = "ArcLayer";
    this.ringGeo.rotateX(-Math.PI * 0.5);
  }

  public setMapSize(width: number, height: number): void {
    this.mapWidth = width;
    this.mapHeight = height;
  }

  private tileNormal(tile: number, out = new THREE.Vector3()): THREE.Vector3 {
    const x = tile % this.mapWidth;
    const y = (tile / this.mapWidth) | 0;
    const { u, v } = tileToUv(x, y, this.mapWidth, this.mapHeight);
    return uvToSpherePoint(u, v, 1, out).normalize();
  }

  public addLaunch(
    unitId: number,
    unitType: UnitKind,
    fromTile: number,
    toTile: number,
    colorHex: string,
  ): void {
    if (this.arcs.has(unitId)) return;
    const p0 = this.tileNormal(fromTile);
    const p1 = this.tileNormal(toTile);
    const dot = THREE.MathUtils.clamp(p0.dot(p1), -1, 1);
    const angle = Math.acos(dot);
    const peakBoost =
      unitType === "MIRV"
        ? 0.42
        : unitType === "HydrogenBomb"
          ? 0.34
          : unitType === "SAMMissile"
            ? 0.14
            : 0.25;
    const maxAlt = Math.max(0.08, Math.min(peakBoost, angle * 0.28 + 0.05));

    const segments = 32;
    const positions = new Float32Array((segments + 1) * 3);
    const tmp = new THREE.Vector3();
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      // Spherical linear interpolation along shortest great-circle path
      if (angle > 1e-4) {
        const s0 = Math.sin((1 - t) * angle) / Math.sin(angle);
        const s1 = Math.sin(t * angle) / Math.sin(angle);
        tmp.copy(p0).multiplyScalar(s0).addScaledVector(p1, s1).normalize();
      } else {
        tmp.copy(p0);
      }
      const r = EARTH_RADIUS * 1.006 + Math.sin(t * Math.PI) * maxAlt;
      positions[i * 3] = tmp.x * r;
      positions[i * 3 + 1] = tmp.y * r;
      positions[i * 3 + 2] = tmp.z * r;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const color =
      unitType === "SAMMissile"
        ? 0x38bdf8
        : unitType === "MIRV" || unitType === "HydrogenBomb"
          ? 0xef4444
          : new THREE.Color(colorHex || "#f97316").getHex();
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    this.group.add(line);
    this.arcs.set(unitId, {
      id: unitId,
      line,
      geo,
      mat,
      age: 0,
      duration: unitType === "SAMMissile" ? 2.2 : 5.5,
    });
  }

  public addImpact(tile: number, unitType: UnitKind): void {
    const n = this.tileNormal(tile);
    const mat = new THREE.MeshBasicMaterial({
      color: unitType === "HydrogenBomb" || unitType === "MIRV" ? 0xf87171 : 0xfbbf24,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.copy(n).multiplyScalar(EARTH_RADIUS * 1.008);
    mesh.quaternion.setFromUnitVectors(UP, n);
    this.group.add(mesh);
    this.rings.push({
      mesh,
      mat,
      age: 0,
      duration: unitType === "HydrogenBomb" ? 2.4 : 1.6,
      maxScale: unitType === "HydrogenBomb" ? 7.5 : 4.2,
    });
  }

  public addSamIntercept(tile: number, colorHex = "#38bdf8"): void {
    const n = this.tileNormal(tile);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).getHex(),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.copy(n).multiplyScalar(EARTH_RADIUS * 1.028);
    mesh.quaternion.setFromUnitVectors(UP, n);
    this.group.add(mesh);
    this.rings.push({
      mesh,
      mat,
      age: 0,
      duration: 0.9,
      maxScale: 2.6,
    });
  }

  public updateAttackLines(attacks: OutgoingAttackSummary[]): void {
    const seen = new Set<string>();
    for (const a of attacks) {
      if (a.sourceTile === null || a.targetTile === null || a.sourceTile === a.targetTile) continue;
      seen.add(a.id);
      const existing = this.attackLines.get(a.id);
      if (existing) {
        existing.mat.color.setHex(a.retreating ? 0x94a3b8 : 0x38bdf8);
        continue;
      }
      const p0 = this.tileNormal(a.sourceTile);
      const p1 = this.tileNormal(a.targetTile);
      const dot = THREE.MathUtils.clamp(p0.dot(p1), -1, 1);
      const angle = Math.acos(dot);
      if (angle < 0.01) continue;
      const segs = 16;
      const positions = new Float32Array((segs + 1) * 3);
      const tmp = new THREE.Vector3();
      const maxAlt = Math.min(0.11, angle * 0.16 + 0.02);
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const s0 = Math.sin((1 - t) * angle) / Math.sin(angle);
        const s1 = Math.sin(t * angle) / Math.sin(angle);
        tmp.copy(p0).multiplyScalar(s0).addScaledVector(p1, s1).normalize();
        const r = EARTH_RADIUS * 1.006 + Math.sin(t * Math.PI) * maxAlt;
        positions[i * 3] = tmp.x * r;
        positions[i * 3 + 1] = tmp.y * r;
        positions[i * 3 + 2] = tmp.z * r;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({
        color: a.retreating ? 0x94a3b8 : 0x38bdf8,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      this.group.add(line);
      this.attackLines.set(a.id, { line, geo, mat });
    }
    for (const [id, entry] of this.attackLines) {
      if (!seen.has(id)) {
        this.group.remove(entry.line);
        entry.geo.dispose();
        entry.mat.dispose();
        this.attackLines.delete(id);
      }
    }
  }

  public update(dt: number): void {
    for (const [id, arc] of this.arcs) {
      arc.age += dt;
      const t = arc.age / arc.duration;
      if (t >= 1) {
        this.group.remove(arc.line);
        arc.geo.dispose();
        arc.mat.dispose();
        this.arcs.delete(id);
      } else {
        arc.mat.opacity = 0.9 * (1 - t * t);
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      const t = r.age / r.duration;
      if (t >= 1) {
        this.group.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
      } else {
        const s = 1 + t * r.maxScale;
        r.mesh.scale.setScalar(s);
        r.mat.opacity = (1 - t) * 0.9;
      }
    }
  }

  public clear(): void {
    for (const arc of this.arcs.values()) {
      this.group.remove(arc.line);
      arc.geo.dispose();
      arc.mat.dispose();
    }
    this.arcs.clear();
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      r.mat.dispose();
    }
    this.rings.length = 0;
    for (const entry of this.attackLines.values()) {
      this.group.remove(entry.line);
      entry.geo.dispose();
      entry.mat.dispose();
    }
    this.attackLines.clear();
  }

  public dispose(): void {
    this.clear();
    this.ringGeo.dispose();
  }
}
