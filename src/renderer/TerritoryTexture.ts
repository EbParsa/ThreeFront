import * as THREE from "three";
import type { PlayerSummary } from "../transport/GameTransport";

const MAX_PALETTE = 4096;

/**
 * Manages the GPU R16UI tile state texture (zero-loss uint16 owner/fallout/defense)
 * and the 4096x1 RGBA player color palette texture.
 */
export class TerritoryTexture {
  public readonly width: number;
  public readonly height: number;
  public readonly stateBuffer: Uint16Array;
  public readonly stateTexture: THREE.DataTexture;
  public readonly paletteBuffer: Uint8Array;
  public readonly paletteTexture: THREE.DataTexture;

  private stateDirty = false;
  private paletteDirty = false;
  private tempColor = new THREE.Color();

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.stateBuffer = new Uint16Array(width * height);

    this.stateTexture = new THREE.DataTexture(
      this.stateBuffer,
      width,
      height,
      THREE.RedIntegerFormat,
      THREE.UnsignedShortType,
    );
    this.stateTexture.internalFormat = "R16UI";
    this.stateTexture.minFilter = THREE.NearestFilter;
    this.stateTexture.magFilter = THREE.NearestFilter;
    this.stateTexture.wrapS = THREE.RepeatWrapping;
    this.stateTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.stateTexture.generateMipmaps = false;
    this.stateTexture.flipY = false;
    this.stateTexture.colorSpace = THREE.NoColorSpace;
    this.stateTexture.needsUpdate = true;

    this.paletteBuffer = new Uint8Array(MAX_PALETTE * 4);
    this.paletteTexture = new THREE.DataTexture(
      this.paletteBuffer,
      MAX_PALETTE,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.paletteTexture.minFilter = THREE.NearestFilter;
    this.paletteTexture.magFilter = THREE.NearestFilter;
    this.paletteTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.paletteTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.paletteTexture.generateMipmaps = false;
    this.paletteTexture.flipY = false;
    this.paletteTexture.colorSpace = THREE.SRGBColorSpace;
    this.paletteTexture.needsUpdate = true;
  }

  public clear(): void {
    this.stateBuffer.fill(0);
    this.stateDirty = true;
  }

  public applyPackedUpdates(packed: Uint32Array): void {
    const buf = this.stateBuffer;
    const len = buf.length;
    for (let i = 0; i + 1 < packed.length; i += 2) {
      const ref = packed[i];
      if (ref < len) {
        buf[ref] = packed[i + 1] & 0xffff;
      }
    }
    this.stateDirty = true;
  }

  public ownerAt(tileRef: number): number {
    if (tileRef < 0 || tileRef >= this.stateBuffer.length) return 0;
    return this.stateBuffer[tileRef] & 0x0fff;
  }

  public updatePalette(players: PlayerSummary[]): void {
    for (const p of players) {
      if (p.smallID <= 0 || p.smallID >= MAX_PALETTE) continue;
      this.tempColor.set(p.color);
      // Convert sRGB hex into raw 8-bit bytes stored in SRGBColorSpace DataTexture
      const r = Math.round(Math.min(1, Math.max(0, parseInt(p.color.slice(1, 3), 16) / 255)) * 255);
      const g = Math.round(Math.min(1, Math.max(0, parseInt(p.color.slice(3, 5), 16) / 255)) * 255);
      const b = Math.round(Math.min(1, Math.max(0, parseInt(p.color.slice(5, 7), 16) / 255)) * 255);
      const idx = p.smallID * 4;
      if (
        this.paletteBuffer[idx] !== r ||
        this.paletteBuffer[idx + 1] !== g ||
        this.paletteBuffer[idx + 2] !== b ||
        this.paletteBuffer[idx + 3] !== 255
      ) {
        this.paletteBuffer[idx] = r;
        this.paletteBuffer[idx + 1] = g;
        this.paletteBuffer[idx + 2] = b;
        this.paletteBuffer[idx + 3] = 255;
        this.paletteDirty = true;
      }
    }
  }

  public flush(): void {
    if (this.stateDirty) {
      this.stateTexture.needsUpdate = true;
      this.stateDirty = false;
    }
    if (this.paletteDirty) {
      this.paletteTexture.needsUpdate = true;
      this.paletteDirty = false;
    }
  }

  public dispose(): void {
    this.stateTexture.dispose();
    this.paletteTexture.dispose();
  }
}
