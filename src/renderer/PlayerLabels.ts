import * as THREE from "three";
import type { PlayerSummary } from "../transport/GameTransport";
import { uvToSpherePoint } from "./geoMath";

interface LabelNode {
  el: HTMLDivElement;
  nameEl: HTMLSpanElement;
  troopsEl: HTMLSpanElement;
}

function formatTroops(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.floor(n));
}

/**
 * Projects nation names & troop counts onto screen space above the globe,
 * smoothly hiding labels facing away from the camera.
 */
export class PlayerLabels {
  private container: HTMLElement;
  private nodes = new Map<string, LabelNode>();
  private radius: number;
  private worldPos = new THREE.Vector3();
  private normal = new THREE.Vector3();
  private camDir = new THREE.Vector3();
  private projected = new THREE.Vector3();

  constructor(container: HTMLElement, globeRadius: number) {
    this.container = container;
    this.radius = globeRadius * 1.018;
  }

  public update(
    players: PlayerSummary[],
    camera: THREE.PerspectiveCamera,
    viewportW: number,
    viewportH: number,
    globeRotationY: number,
  ): void {
    const aliveIds = new Set<string>();
    const camDist = camera.position.length();
    const minTileThreshold = camDist > 4.2 ? 900 : camDist > 2.8 ? 350 : 120;

    for (const p of players) {
      if (!p.isAlive || p.labelX === null || p.labelY === null) continue;
      if (!p.isSelf && p.tilesOwned < minTileThreshold) continue;
      aliveIds.add(p.id);

      let node = this.nodes.get(p.id);
      if (!node) {
        const el = document.createElement("div");
        el.className = "globe-label";
        const nameEl = document.createElement("span");
        nameEl.className = "globe-label-name";
        const troopsEl = document.createElement("span");
        troopsEl.className = "globe-label-troops";
        el.append(nameEl, troopsEl);
        this.container.appendChild(el);
        node = { el, nameEl, troopsEl };
        this.nodes.set(p.id, node);
      }

      if (node.nameEl.textContent !== p.displayName) {
        node.nameEl.textContent = p.displayName;
      }
      node.troopsEl.textContent = formatTroops(p.troops);
      node.el.style.setProperty("--label-accent", p.color);
      node.el.classList.toggle("is-self", p.isSelf);

      // Match SphereGeometry UV convention: u=labelX, v=1-labelY
      uvToSpherePoint(p.labelX, 1 - p.labelY, this.radius, this.worldPos);
      if (globeRotationY !== 0) {
        this.worldPos.applyAxisAngle(THREE.Object3D.DEFAULT_UP, globeRotationY);
      }
      this.normal.copy(this.worldPos).normalize();
      this.camDir.copy(camera.position).sub(this.worldPos).normalize();
      const facing = this.normal.dot(this.camDir);

      if (facing < 0.16) {
        node.el.style.opacity = "0";
        node.el.style.pointerEvents = "none";
        continue;
      }

      this.projected.copy(this.worldPos).project(camera);
      if (this.projected.z > 1) {
        node.el.style.opacity = "0";
        continue;
      }
      const x = (this.projected.x * 0.5 + 0.5) * viewportW;
      const y = (-this.projected.y * 0.5 + 0.5) * viewportH;
      const fade = Math.min(1, (facing - 0.16) / 0.28);
      node.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      node.el.style.opacity = fade.toFixed(2);
    }

    for (const [id, node] of this.nodes) {
      if (!aliveIds.has(id)) {
        node.el.remove();
        this.nodes.delete(id);
      }
    }
  }

  public dispose(): void {
    for (const node of this.nodes.values()) node.el.remove();
    this.nodes.clear();
  }
}
