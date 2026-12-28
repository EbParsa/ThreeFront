// THREEFRONT: deterministic cos(latitude) area weights per equirectangular row.
// Floors extreme polar rows at MIN_LAT_WEIGHT so zero-area singularities never
// produce zero troop loss or infinite instant capture speed.

export const MIN_LAT_WEIGHT = 0.05;

export function buildLatitudeWeights(height: number): Float32Array {
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`Invalid map height for latitude weights: ${height}`);
  }
  const weights = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    const lat = Math.PI * 0.5 - ((y + 0.5) / height) * Math.PI;
    // Quantize to 1e-4 for cross-platform determinism
    const raw = Math.max(MIN_LAT_WEIGHT, Math.cos(lat));
    weights[y] = Math.round(raw * 10000) / 10000;
  }
  return weights;
}

/**
 * Sum of latitude weights across all passable land tiles in terrain.
 * Represents effective area in "equatorial-tile units".
 */
export function computeWeightedLandArea(
  terrain: Uint8Array,
  width: number,
  height: number,
  weights: Float32Array,
): number {
  const LAND_BIT = 0x80;
  const MAGNITUDE_MASK = 0x1f;
  const IMPASSABLE = 31;
  let total = 0;
  for (let y = 0, i = 0; y < height; y++) {
    const w = weights[y];
    for (let x = 0; x < width; x++, i++) {
      const b = terrain[i];
      if ((b & LAND_BIT) !== 0 && (b & MAGNITUDE_MASK) !== IMPASSABLE) {
        total += w;
      }
    }
  }
  return total;
}
