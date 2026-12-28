import * as THREE from "three";
import { uvToLatLon, uvToTile } from "./geoMath";

export interface GlobeHit {
  x: number;
  y: number;
  tileRef: number;
  lat: number;
  lon: number;
  isLand: boolean;
  magnitude: number;
}

export interface InteractionHandlers {
  onClick: (hit: GlobeHit, button: number, shiftKey: boolean) => void;
  onHover: (hit: GlobeHit | null, clientX: number, clientY: number) => void;
  onKeyShortcut?: (key: string) => void;
}

/**
 * Distinguishes OrbitControls drag vs click-to-attack/spawn using pointer travel
 * threshold, and raycasts onto the Earth sphere to produce exact grid tileRefs.
 */
export class GlobeInteraction {
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly mesh: THREE.Object3D;
  private readonly handlers: InteractionHandlers;

  private mapWidth = 0;
  private mapHeight = 0;
  private terrain: Uint8Array | null = null;
  private downX = 0;
  private downY = 0;
  private downButton = 0;
  private pointerDown = false;
  private lastHoverTile = -1;

  constructor(
    canvas: HTMLCanvasElement,
    camera: THREE.PerspectiveCamera,
    mesh: THREE.Object3D,
    handlers: InteractionHandlers,
  ) {
    this.canvas = canvas;
    this.camera = camera;
    this.mesh = mesh;
    this.handlers = handlers;

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("contextmenu", this.onContextMenu);
    window.addEventListener("keydown", this.onKeyDown);
  }

  public setMapData(width: number, height: number, terrain: Uint8Array): void {
    this.mapWidth = width;
    this.mapHeight = height;
    this.terrain = terrain;
  }

  private pick(clientX: number, clientY: number): GlobeHit | null {
    if (!this.terrain || this.mapWidth === 0 || this.mapHeight === 0) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.mesh, false);
    if (hits.length === 0 || !hits[0].uv) return null;

    const uv = hits[0].uv;
    const { x, y, tileRef } = uvToTile(uv.x, uv.y, this.mapWidth, this.mapHeight);
    const { lat, lon } = uvToLatLon(uv.x, uv.y);
    const byte = this.terrain[tileRef];
    const isLand = (byte & 0x80) !== 0;
    const magnitude = byte & 0x1f;
    return { x, y, tileRef, lat, lon, isLand, magnitude };
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDown = true;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.downButton = e.button;
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    const dist = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
    // Ignore orbit drags
    if (dist > 5) return;
    const hit = this.pick(e.clientX, e.clientY);
    if (hit) this.handlers.onClick(hit, this.downButton, e.shiftKey);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.pointerDown) return;
    const hit = this.pick(e.clientX, e.clientY);
    if (!hit) {
      if (this.lastHoverTile !== -1) {
        this.lastHoverTile = -1;
        this.handlers.onHover(null, e.clientX, e.clientY);
      }
      return;
    }
    this.lastHoverTile = hit.tileRef;
    this.handlers.onHover(hit, e.clientX, e.clientY);
  };

  private onPointerLeave = (): void => {
    this.lastHoverTile = -1;
    this.handlers.onHover(null, 0, 0);
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    this.handlers.onKeyShortcut?.(e.key);
  };

  public dispose(): void {
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    window.removeEventListener("keydown", this.onKeyDown);
  }
}
