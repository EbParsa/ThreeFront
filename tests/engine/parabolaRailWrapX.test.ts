import { describe, expect, it } from "vitest";
import { GameMapImpl } from "@openfront/engine-lib/game/GameMapImpl";
import { LAND_BIT } from "@openfront/engine-lib/mapgen/TerrainBytes";
import { AStarRail } from "@openfront/engine/pathfinding/algorithms/AStar.Rail";
import {
  getParabolaControlPoints,
  ParabolaUniversalPathFinder,
} from "@openfront/engine/pathfinding/PathFinder.Parabola";

describe("wrapX ballistic parabola & railroad pathfinding", () => {
  it("computes shortest wrapped parabola control points across antimeridian", () => {
    const W = 200;
    const H = 100;
    const gm = new GameMapImpl(W, H, new Uint8Array(W * H).fill(LAND_BIT | 2), W * H, true, false);
    const from = gm.ref(195, 50);
    const to = gm.ref(5, 50);

    const [p0, p1, p2, p3] = getParabolaControlPoints(gm, from, to);
    expect(p0.x).toBe(195);
    expect(p3.x).toBe(5);
    // Wrapped dx = +10 (east across seam), NOT -190 across center of map!
    expect(p1.x).toBeCloseTo(197.5, 4);
    expect(p2.x).toBeCloseTo(202.5, 4);

    const pf = new ParabolaUniversalPathFinder(gm);
    const path = pf.findPath(from, to);
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThan(2);
    for (const tile of path!) {
      expect(gm.isValidRef(tile)).toBe(true);
    }
  });

  it("connects AStarRail across the wrapX antimeridian seam", () => {
    const W = 32;
    const H = 12;
    const terrain = new Uint8Array(W * H).fill(LAND_BIT | 2);
    const gm = new GameMapImpl(W, H, terrain, W * H, true, false);
    const rail = new AStarRail(gm);

    const a = gm.ref(1, 6);
    const b = gm.ref(W - 2, 6);
    const path = rail.findPath(a, b);
    expect(path).not.toBeNull();
    expect(path!.length).toBeLessThanOrEqual(5);
  });
});
