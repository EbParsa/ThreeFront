import * as THREE from "three";
import type { RailUpdate } from "../transport/GameTransport";
import { EARTH_RADIUS } from "./EarthGlobe";
import { tileToUv, uvToSpherePoint } from "./geoMath";

/**
 * Renders subtle warm-metallic curved railroad polylines across the 3D Earth surface.
 * Wraps seamlessly across the antimeridian because segments connect 3D sphere points.
 */
export class RailLayer {
  public readonly group = new THREE.Group();
  private mapWidth = 1024;
  private mapHeight = 512;
  private rails = new Map<number, THREE.Line>();
  private readonly mat = new THREE.LineBasicMaterial({
    color: 0xd6d3d1,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });

  constructor() {
    this.group.name = "RailLayer";
  }

  public setMapSize(width: number, height: number): void {
    this.mapWidth = width;
    this.mapHeight = height;
  }

  public applyUpdate(update: RailUpdate): void {
    for (const id of update.removed) {
      const line = this.rails.get(id);
      if (line) {
        this.group.remove(line);
        line.geometry.dispose();
        this.rails.delete(id);
      }
    }

    const r = EARTH_RADIUS * 1.0025;
    const tmp = new THREE.Vector3();
    for (const rail of update.added) {
      if (rail.tiles.length < 2) continue;
      const old = this.rails.get(rail.id);
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        this.rails.delete(rail.id);
      }

      // Downsample long tracks lightly for crisp performance
      const step = rail.tiles.length > 60 ? 2 : 1;
      const pts: number[] = [];
      for (let i = 0; i < rail.tiles.length; i += step) {
        const t = rail.tiles[i];
        const x = t % this.mapWidth;
        const y = (t / this.mapWidth) | 0;
        const { u, v } = tileToUv(x, y, this.mapWidth, this.mapHeight);
        uvToSpherePoint(u, v, r, tmp);
        pts.push(tmp.x, tmp.y, tmp.z);
      }
      const last = rail.tiles[rail.tiles.length - 1];
      const lx = last % this.mapWidth;
      const ly = (last / this.mapWidth) | 0;
      const luv = tileToUv(lx, ly, this.mapWidth, this.mapHeight);
      uvToSpherePoint(luv.u, luv.v, r, tmp);
      pts.push(tmp.x, tmp.y, tmp.z);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const line = new THREE.Line(geo, this.mat);
      this.group.add(line);
      this.rails.set(rail.id, line);
    }
  }

  public clear(): void {
    for (const line of this.rails.values()) {
      this.group.remove(line);
      line.geometry.dispose();
    }
    this.rails.clear();
  }

  public dispose(): void {
    this.clear();
    this.mat.dispose();
  }
}
