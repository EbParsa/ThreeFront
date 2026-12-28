import { describe, expect, it } from "vitest";
import {
  buildLatitudeWeights,
  buildLatitudeWeightUnits,
  computeWeightedLandArea,
  LAT_WEIGHT_SCALE,
  MIN_LAT_WEIGHT,
} from "@openfront/engine-lib/game/LatitudeWeights";
import { GameMapImpl } from "@openfront/engine-lib/game/GameMapImpl";
import { LAND_BIT } from "@openfront/engine-lib/mapgen/TerrainBytes";

describe("Deterministic latitude weights", () => {
  it("produces deterministic cos(lat) weights with equator ≈ 1 and polar floor", () => {
    const a = buildLatitudeWeights(512);
    const b = buildLatitudeWeights(512);
    expect(Array.from(a)).toEqual(Array.from(b));

    const eq = a[256];
    const mid = a[128]; // ~45° N
    const polar = a[0]; // near North Pole
    const southPolar = a[511]; // near South Pole

    expect(eq).toBeGreaterThan(0.999);
    expect(mid).toBeGreaterThan(0.68);
    expect(mid).toBeLessThan(0.73);
    expect(polar).toBeCloseTo(MIN_LAT_WEIGHT, 5);
    expect(southPolar).toBeCloseTo(MIN_LAT_WEIGHT, 5);
  });

  it("attaches weights cleanly to GameMapImpl when enabled", () => {
    const W = 8;
    const H = 64;
    const terrain = new Uint8Array(W * H).fill(LAND_BIT | 2);
    const gm = new GameMapImpl(W, H, terrain, W * H, true, true);
    expect(gm.latWeight(gm.ref(0, 32))).toBeGreaterThan(0.99);
    expect(gm.latWeight(gm.ref(0, 0))).toBeCloseTo(MIN_LAT_WEIGHT, 5);

    const flat = new GameMapImpl(W, H, terrain, W * H, true, false);
    expect(flat.latWeight(flat.ref(0, 0))).toBe(1);
  });

  it("computes smaller weighted area than raw tile count across full Earth rows", () => {
    const W = 16;
    const H = 32;
    const terrain = new Uint8Array(W * H).fill(LAND_BIT | 1);
    const weights = buildLatitudeWeights(H);
    const area = computeWeightedLandArea(terrain, W, H, weights);
    expect(area).toBeLessThan(W * H);
    expect(area).toBeGreaterThan(W * H * 0.55);
  });

  it("tracks exact integer weighted area units across terrain edits and fallout", () => {
    const W = 8;
    const H = 64;
    const terrain = new Uint8Array(W * H).fill(LAND_BIT | 1);
    const gm = new GameMapImpl(W, H, terrain, W * H, true, true);
    const units = buildLatitudeWeightUnits(H);
    const eqTile = gm.ref(0, 32);
    const polarTile = gm.ref(0, 0);

    expect(gm.latWeightUnits(eqTile)).toBe(units[32]);
    expect(gm.latWeightUnits(polarTile)).toBe(Math.round(MIN_LAT_WEIGHT * LAT_WEIGHT_SCALE));
    expect(gm.latWeightUnits(eqTile)).toBeGreaterThan(gm.latWeightUnits(polarTile) * 15);

    const startTotal = gm.totalWeightedLandUnits();
    gm.setWater(eqTile);
    expect(gm.totalWeightedLandUnits()).toBe(startTotal - units[32]);

    gm.setFallout(polarTile, true);
    expect(gm.falloutWeightedLandUnits()).toBe(units[0]);
    gm.setFallout(polarTile, false);
    expect(gm.falloutWeightedLandUnits()).toBe(0);
  });
});
