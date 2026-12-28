import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GameMapImpl } from "@openfront/engine-lib/game/GameMapImpl";
import { LAND_BIT, OCEAN_BIT } from "@openfront/engine-lib/mapgen/TerrainBytes";
import { AStarWater } from "@openfront/engine/pathfinding/algorithms/AStar.Water";
import { ConnectedComponents } from "@openfront/engine/pathfinding/algorithms/ConnectedComponents";
import { MiniMapTransformer } from "@openfront/engine/pathfinding/transformers/MiniMapTransformer";

describe("wrapX water pathfinding across antimeridian", () => {
  it("routes AStarWater straight across x=0 <-> x=W-1 seam", () => {
    const W = 40;
    const H = 10;
    const terrain = new Uint8Array(W * H).fill(OCEAN_BIT | 5);
    const gm = new GameMapImpl(W, H, terrain, 0, true, false);
    const astar = new AStarWater(gm);

    const start = gm.ref(1, 5);
    const goal = gm.ref(W - 2, 5);
    const path = astar.findPath(start, goal);

    expect(path).not.toBeNull();
    // Should wrap across seam in 4 tiles (1 -> 0 -> 39 -> 38), NOT 38 tiles across center
    expect(path!.length).toBeLessThanOrEqual(5);
  });

  it("merges west and east edge ocean tiles into one ConnectedComponent", () => {
    const W = 32;
    const H = 10;
    const terrain = new Uint8Array(W * H).fill(OCEAN_BIT | 4);
    // Vertical continent wall down the middle separating x=0 and x=W-1 except via seam
    for (let y = 0; y < H; y++) {
      terrain[y * W + 16] = LAND_BIT | 3;
    }
    const gm = new GameMapImpl(W, H, terrain, H, true, false);
    const cc = new ConnectedComponents(gm);
    cc.initialize();

    const west = cc.getComponentId(gm.ref(0, 5));
    const east = cc.getComponentId(gm.ref(W - 1, 5));
    expect(west).toBeGreaterThan(0);
    expect(west).toBe(east);
  });

  it("upscales wrapped minimap paths without jumping across the whole map", () => {
    const W = 64;
    const H = 32;
    const mainTerrain = new Uint8Array(W * H).fill(OCEAN_BIT | 5);
    const miniTerrain = new Uint8Array((W >> 1) * (H >> 1)).fill(OCEAN_BIT | 5);
    const mainMap = new GameMapImpl(W, H, mainTerrain, 0, true, false);
    const miniMap = new GameMapImpl(W >> 1, H >> 1, miniTerrain, 0, true, false);

    const astar = new AStarWater(miniMap);
    const transformer = new MiniMapTransformer(astar, mainMap, miniMap);

    const path = transformer.findPath(mainMap.ref(2, 16), mainMap.ref(W - 2, 16));
    expect(path).not.toBeNull();
    expect(path!.length).toBeLessThan(12);

    // Every consecutive step along the path must stay within 1 tile wrapped
    for (let i = 1; i < path!.length; i++) {
      expect(mainMap.manhattanDist(path![i - 1], path![i])).toBeLessThanOrEqual(2);
    }
  });

  it("routes across the real Pacific antimeridian on generated Earth map.bin", () => {
    const dir = path.resolve("public/assets/maps/earth");
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    const map4x = new Uint8Array(fs.readFileSync(path.join(dir, "map4x.bin")));
    const mini = new GameMapImpl(
      manifest.map4x.width,
      manifest.map4x.height,
      map4x,
      manifest.map4x.num_land_tiles,
      true,
      true,
    );

    const astar = new AStarWater(mini);
    // Equatorial Pacific seam: x=8 (just east of 180°W) <-> x=width-8 (just west of 180°E)
    const y = Math.floor(manifest.map4x.height * 0.5);
    const start = mini.ref(8, y);
    const goal = mini.ref(manifest.map4x.width - 8, y);
    const pathTiles = astar.findPath(start, goal);

    expect(pathTiles).not.toBeNull();
    expect(pathTiles!.length).toBeLessThan(30);
  });
});
