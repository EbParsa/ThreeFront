import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  countLandTiles,
  LAND_BIT,
  OCEAN_BIT,
  SHORELINE_BIT,
} from "@openfront/engine-lib/mapgen/TerrainBytes";

describe("Generated Earth map binaries", () => {
  const dir = path.resolve("public/assets/maps/earth");

  it("has valid manifest and matching map.bin/map4x.bin/map16x.bin sizes", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    const mapBin = new Uint8Array(fs.readFileSync(path.join(dir, "map.bin")));
    const map4x = new Uint8Array(fs.readFileSync(path.join(dir, "map4x.bin")));
    const map16x = new Uint8Array(fs.readFileSync(path.join(dir, "map16x.bin")));

    expect(mapBin.length).toBe(manifest.map.width * manifest.map.height);
    expect(map4x.length).toBe(manifest.map4x.width * manifest.map4x.height);
    expect(map16x.length).toBe(manifest.map16x.width * manifest.map16x.height);
    expect(countLandTiles(mapBin)).toBe(manifest.map.num_land_tiles);
    expect(countLandTiles(map4x)).toBe(manifest.map4x.num_land_tiles);
    expect(countLandTiles(map16x)).toBe(manifest.map16x.num_land_tiles);
  });

  it("keeps Antarctica playable land with valid derived shoreline & ocean bits", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    const mapBin = new Uint8Array(fs.readFileSync(path.join(dir, "map.bin")));
    const { width, height } = manifest.map;

    let antarcticaLand = 0;
    let shorelines = 0;
    let ocean = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const b = mapBin[y * width + x];
        if ((b & SHORELINE_BIT) !== 0) shorelines++;
        if ((b & OCEAN_BIT) !== 0) ocean++;
        if (y >= Math.floor(height * (150 / 180)) && (b & LAND_BIT) !== 0) {
          antarcticaLand++;
        }
      }
    }
    expect(antarcticaLand).toBeGreaterThan(10000);
    expect(shorelines).toBeGreaterThan(1000);
    expect(ocean).toBeGreaterThan(width * height * 0.5);
  });
});
