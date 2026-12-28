import * as THREE from "three";
import type { OutgoingAttackSummary, UnitKind } from "../transport/GameTransport";
import { EARTH_RADIUS } from "./EarthGlobe";
import { tileToUv, uvToSpherePoint } from "./geoMath";

interface ActiveArc {
  id: number;
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  mat: THREE.LineBasicMaterial;
  head: THREE.Mesh;
  headMat: THREE.MeshBasicMaterial;
  points: THREE.Vector3[];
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

interface MushroomCloud {
  root: THREE.Group;
  flash: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  dome: THREE.Mesh;
  domeMat: THREE.MeshBasicMaterial;
  stem: THREE.Mesh;
  stemMat: THREE.MeshStandardMaterial;
  capTorus: THREE.Mesh;
  capTop: THREE.Mesh;
  capMat: THREE.MeshStandardMaterial;
  age: number;
  duration: number;
  scale: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const COL_WHITE = new THREE.Color(0xfffbeb);
const COL_YELLOW = new THREE.Color(0xfbbf24);
const COL_ORANGE = new THREE.Color(0xea580c);
const COL_RED = new THREE.Color(0x991b1b);
const COL_SMOKE = new THREE.Color(0x27272a);
const tmpCol = new THREE.Color();

/**
 * Renders:
 *  - 3D great-circle ballistic trajectories with a glowing moving warhead flare
 *  - Multi-stage 3D nuclear detonations (flash sphere, shockwave dome, blast ring,
 *    rising incandescent mushroom cloud stem + billowing toroidal cap cooling to smoke)
 *  - Cyan airburst flashes for SAM intercepts
 *  - Active outgoing attack front lines
 */
export class ArcLayer {
  public readonly group = new THREE.Group();
  private mapWidth = 2048;
  private mapHeight = 1024;
  private arcs = new Map<number, ActiveArc>();
  private rings: ShockRing[] = [];
  private clouds: MushroomCloud[] = [];
  private attackLines = new Map<
    string,
    { line: THREE.Line; geo: THREE.BufferGeometry; mat: THREE.LineBasicMaterial }
  >();

  // Shared reusable geometries (disposed on dispose())
  private readonly ringGeo = new THREE.RingGeometry(0.018, 0.028, 40);
  private readonly flashGeo = new THREE.SphereGeometry(0.018, 16, 12);
  private readonly domeGeo = new THREE.SphereGeometry(0.022, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5);
  private readonly stemGeo = new THREE.CylinderGeometry(0.006, 0.012, 0.045, 14, 1, true);
  private readonly capTorusGeo = new THREE.TorusGeometry(0.017, 0.0095, 12, 24);
  private readonly capTopGeo = new THREE.SphereGeometry(0.021, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.65);
  private readonly headGeo = new THREE.SphereGeometry(0.0065, 8, 6);

  constructor() {
    this.group.name = "ArcLayer";
    this.ringGeo.rotateX(-Math.PI * 0.5);
    this.stemGeo.translate(0, 0.0225, 0);
    this.capTorusGeo.rotateX(Math.PI * 0.5);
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
        ? 0.44
        : unitType === "HydrogenBomb"
          ? 0.36
          : unitType === "SAMMissile"
            ? 0.14
            : 0.25;
    const maxAlt = Math.max(0.08, Math.min(peakBoost, angle * 0.28 + 0.05));

    const segments = 40;
    const positions = new Float32Array((segments + 1) * 3);
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const tmp = new THREE.Vector3();
      if (angle > 1e-4) {
        const s0 = Math.sin((1 - t) * angle) / Math.sin(angle);
        const s1 = Math.sin(t * angle) / Math.sin(angle);
        tmp.copy(p0).multiplyScalar(s0).addScaledVector(p1, s1).normalize();
      } else {
        tmp.copy(p0);
      }
      const r = EARTH_RADIUS * 1.006 + Math.sin(t * Math.PI) * maxAlt;
      tmp.multiplyScalar(r);
      points.push(tmp);
      positions[i * 3] = tmp.x;
      positions[i * 3 + 1] = tmp.y;
      positions[i * 3 + 2] = tmp.z;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const color =
      unitType === "SAMMissile"
        ? 0x38bdf8
        : unitType === "MIRV" || unitType === "HydrogenBomb"
          ? 0xf87171
          : new THREE.Color(colorHex || "#f97316").getHex();
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    this.group.add(line);

    const headMat = new THREE.MeshBasicMaterial({
      color: unitType === "SAMMissile" ? 0x7dd3fc : 0xfef08a,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const head = new THREE.Mesh(this.headGeo, headMat);
    head.position.copy(points[0]);
    this.group.add(head);

    this.arcs.set(unitId, {
      id: unitId,
      line,
      geo,
      mat,
      head,
      headMat,
      points,
      age: 0,
      duration: unitType === "SAMMissile" ? 2.0 : 5.2,
    });
  }

  public addImpact(tile: number, unitType: UnitKind): void {
    const n = this.tileNormal(tile);
    const scale =
      unitType === "HydrogenBomb"
        ? 2.15
        : unitType === "MIRV" || unitType === "MIRVWarhead"
          ? 0.78
          : 1.05;

    // 1) Ground shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: unitType === "HydrogenBomb" || unitType === "MIRV" ? 0xf87171 : 0xfbbf24,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.copy(n).multiplyScalar(EARTH_RADIUS * 1.006);
    ring.quaternion.setFromUnitVectors(UP, n);
    this.group.add(ring);
    this.rings.push({
      mesh: ring,
      mat: ringMat,
      age: 0,
      duration: 1.8 * Math.min(1.6, scale),
      maxScale: 4.5 * scale,
    });

    // 2) Full 3D mushroom cloud oriented along surface normal
    const root = new THREE.Group();
    root.position.copy(n).multiplyScalar(EARTH_RADIUS * 1.003);
    root.quaternion.setFromUnitVectors(UP, n);

    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xfffbeb,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(this.flashGeo, flashMat);
    flash.position.set(0, 0.008, 0);
    root.add(flash);

    const domeMat = new THREE.MeshBasicMaterial({
      color: 0xfde68a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dome = new THREE.Mesh(this.domeGeo, domeMat);
    root.add(dome);

    const stemMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xea580c,
      emissiveIntensity: 1.4,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const stem = new THREE.Mesh(this.stemGeo, stemMat);
    root.add(stem);

    const capMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 1.6,
      roughness: 0.85,
      metalness: 0.0,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const capTorus = new THREE.Mesh(this.capTorusGeo, capMat);
    const capTop = new THREE.Mesh(this.capTopGeo, capMat);
    capTop.scale.set(1.0, 0.62, 1.0);
    root.add(capTorus, capTop);

    this.group.add(root);
    this.clouds.push({
      root,
      flash,
      flashMat,
      dome,
      domeMat,
      stem,
      stemMat,
      capTorus,
      capTop,
      capMat,
      age: 0,
      duration: unitType === "HydrogenBomb" ? 8.5 : 6.0,
      scale,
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
    mesh.position.copy(n).multiplyScalar(EARTH_RADIUS * 1.032);
    mesh.quaternion.setFromUnitVectors(UP, n);
    this.group.add(mesh);
    this.rings.push({
      mesh,
      mat,
      age: 0,
      duration: 0.95,
      maxScale: 2.8,
    });

    // Small cyan airburst puff
    const puffMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(this.flashGeo, puffMat);
    puff.position.copy(n).multiplyScalar(EARTH_RADIUS * 1.032);
    this.group.add(puff);
    this.rings.push({
      mesh: puff,
      mat: puffMat,
      age: 0,
      duration: 0.65,
      maxScale: 1.4,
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
    // 1) Ballistic arcs & moving head flare
    for (const [id, arc] of this.arcs) {
      arc.age += dt;
      const t = arc.age / arc.duration;
      if (t >= 1) {
        this.group.remove(arc.line);
        this.group.remove(arc.head);
        arc.geo.dispose();
        arc.mat.dispose();
        arc.headMat.dispose();
        this.arcs.delete(id);
      } else {
        arc.mat.opacity = 0.9 * (1 - t * t);
        const f = Math.min(1, t * 1.08);
        const maxIdx = arc.points.length - 1;
        const posF = f * maxIdx;
        const i0 = Math.floor(posF);
        const i1 = Math.min(maxIdx, i0 + 1);
        arc.head.position.lerpVectors(arc.points[i0], arc.points[i1], posF - i0);
        arc.headMat.opacity = t < 0.85 ? 1 : (1 - t) / 0.15;
      }
    }

    // 2) Ground rings & airburst puffs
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

    // 3) Multi-stage 3D mushroom clouds
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i];
      c.age += dt;
      const t = c.age / c.duration;
      if (t >= 1) {
        this.group.remove(c.root);
        c.flashMat.dispose();
        c.domeMat.dispose();
        c.stemMat.dispose();
        c.capMat.dispose();
        this.clouds.splice(i, 1);
        continue;
      }

      // Flash sphere (0..0.18): blinding bright burst then vanish
      if (t < 0.18) {
        const ft = t / 0.18;
        c.flash.visible = true;
        c.flash.scale.setScalar(c.scale * (0.6 + ft * 2.2));
        c.flashMat.opacity = (1 - ft) * 0.95;
      } else {
        c.flash.visible = false;
      }

      // Shockwave dome (0..0.38): expands across blast radius
      if (t < 0.38) {
        const dt2 = t / 0.38;
        c.dome.visible = true;
        c.dome.scale.setScalar(c.scale * (0.5 + dt2 * 3.8));
        c.domeMat.opacity = (1 - dt2) * 0.48;
      } else {
        c.dome.visible = false;
      }

      // Rising stem & billowing cap (0..1)
      const rise = 1 - Math.pow(1 - Math.min(1, t * 2.4), 3); // fast initial surge
      const expand = 0.45 + Math.pow(t, 0.55) * 1.45;
      const stemHeight = c.scale * (0.35 + rise * 1.25);
      const stemWidth = c.scale * (0.45 + t * 0.65);
      c.stem.scale.set(stemWidth, stemHeight, stemWidth);

      const capY = 0.045 * stemHeight;
      c.capTorus.position.set(0, capY, 0);
      c.capTorus.scale.setScalar(c.scale * expand);
      c.capTop.position.set(0, capY + 0.002 * c.scale, 0);
      c.capTop.scale.set(c.scale * expand * 1.05, c.scale * expand * 0.58, c.scale * expand * 1.05);

      // Cool temperature ramp: white → yellow → orange → deep red → dark charcoal smoke
      if (t < 0.12) {
        tmpCol.copy(COL_WHITE).lerp(COL_YELLOW, t / 0.12);
        c.capMat.emissiveIntensity = 1.9;
      } else if (t < 0.32) {
        tmpCol.copy(COL_YELLOW).lerp(COL_ORANGE, (t - 0.12) / 0.2);
        c.capMat.emissiveIntensity = 1.5;
      } else if (t < 0.58) {
        tmpCol.copy(COL_ORANGE).lerp(COL_RED, (t - 0.32) / 0.26);
        c.capMat.emissiveIntensity = 0.85 * (1 - (t - 0.32) / 0.26);
      } else {
        tmpCol.copy(COL_RED).lerp(COL_SMOKE, (t - 0.58) / 0.42);
        c.capMat.emissiveIntensity = 0.08;
      }
      c.capMat.color.copy(tmpCol);
      c.capMat.emissive.copy(tmpCol);
      c.stemMat.color.copy(tmpCol);
      c.stemMat.emissive.copy(tmpCol);
      c.stemMat.emissiveIntensity = c.capMat.emissiveIntensity * 0.7;

      const fadeOut = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
      c.capMat.opacity = 0.92 * fadeOut;
      c.stemMat.opacity = 0.82 * fadeOut;
    }
  }

  public clear(): void {
    for (const arc of this.arcs.values()) {
      this.group.remove(arc.line);
      this.group.remove(arc.head);
      arc.geo.dispose();
      arc.mat.dispose();
      arc.headMat.dispose();
    }
    this.arcs.clear();
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      r.mat.dispose();
    }
    this.rings.length = 0;
    for (const c of this.clouds) {
      this.group.remove(c.root);
      c.flashMat.dispose();
      c.domeMat.dispose();
      c.stemMat.dispose();
      c.capMat.dispose();
    }
    this.clouds.length = 0;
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
    this.flashGeo.dispose();
    this.domeGeo.dispose();
    this.stemGeo.dispose();
    this.capTorusGeo.dispose();
    this.capTopGeo.dispose();
    this.headGeo.dispose();
  }
}
