import { describe, expect, it } from "vitest";
import { GameMapImpl } from "@openfront/engine-lib/game/GameMapImpl";
import { LAND_BIT } from "@openfront/engine-lib/mapgen/TerrainBytes";

describe("GameMapImpl horizontal wrapX (antimeridian)", () => {
  const W = 16;
  const H = 8;

  function makeMap(wrapX: boolean) {
    const terrain = new Uint8Array(W * H).fill(LAND_BIT | 3);
    return new GameMapImpl(W, H, terrain, W * H, wrapX, true);
  }

  it("connects west edge (x=0) and east edge (x=W-1) when wrapX=true", () => {
    const gm = makeMap(true);
    const left = gm.ref(0, 4);
    const right = gm.ref(W - 1, 4);

    expect(gm.neighbors(left)).toContain(right);
    expect(gm.neighbors(right)).toContain(left);

    const buf = [0, 0, 0, 0];
    const n = gm.neighbors4(left, buf);
    expect(n).toBe(4);
    expect(buf.slice(0, n)).toContain(right);

    const buf8 = new Array<number>(8).fill(0);
    const n8 = gm.neighbors8(left, buf8);
    expect(n8).toBe(8);
    expect(buf8.slice(0, n8)).toContain(gm.ref(W - 1, 3));
    expect(buf8.slice(0, n8)).toContain(gm.ref(W - 1, 5));
  });

  it("does not wrap horizontally when wrapX=false", () => {
    const gm = makeMap(false);
    const left = gm.ref(0, 4);
    const right = gm.ref(W - 1, 4);
    expect(gm.neighbors(left)).not.toContain(right);
    expect(gm.isOnEdgeOfMap(left)).toBe(true);
  });

  it("treats antimeridian edges as non-edge interior and detects borders across seam", () => {
    const gm = makeMap(true);
    const left = gm.ref(0, 4);
    const right = gm.ref(W - 1, 4);
    expect(gm.isOnEdgeOfMap(left)).toBe(false);
    expect(gm.isOnEdgeOfMap(gm.ref(5, 0))).toBe(true); // North Pole row IS an edge

    gm.setOwnerID(left, 1);
    gm.setOwnerID(gm.ref(1, 4), 1);
    gm.setOwnerID(gm.ref(0, 3), 1);
    gm.setOwnerID(gm.ref(0, 5), 1);
    gm.setOwnerID(right, 2);
    expect(gm.isBorder(left)).toBe(true);

    gm.setOwnerID(right, 1);
    expect(gm.isBorder(left)).toBe(false);
  });

  it("computes wrapped distances and circleSearch across ±180°", () => {
    const gm = makeMap(true);
    const a = gm.ref(0, 4);
    const b = gm.ref(W - 1, 4);
    expect(gm.manhattanDist(a, b)).toBe(1);
    expect(gm.euclideanDistSquared(a, b)).toBe(1);
    expect(gm.circleSearch(a, 1).has(b)).toBe(true);
  });
});
