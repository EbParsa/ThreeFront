import { describe, expect, it } from "vitest";
import {
  latLonToSpherePoint,
  latLonToUv,
  tileToUv,
  uvToLatLon,
  uvToTile,
} from "../../src/renderer/geoMath";

describe("Equirectangular UV and globe coordinate math", () => {
  it("round-trips lat/lon <-> uv", () => {
    const pts = [
      { lat: 0, lon: 0 },
      { lat: 51.5, lon: -0.1 },
      { lat: -75, lon: 120 },
      { lat: 35.6, lon: 139.7 },
      { lat: -33.8, lon: -179.5 },
    ];
    for (const p of pts) {
      const { u, v } = latLonToUv(p.lat, p.lon);
      const back = uvToLatLon(u, v);
      expect(back.lat).toBeCloseTo(p.lat, 5);
      expect(back.lon).toBeCloseTo(p.lon, 5);
    }
  });

  it("round-trips tile <-> uv accurately", () => {
    const W = 1024;
    const H = 512;
    for (const [x, y] of [[0, 0], [512, 256], [1023, 511], [0, 511], [1023, 0]]) {
      const { u, v } = tileToUv(x, y, W, H);
      const back = uvToTile(u, v, W, H);
      expect(back.x).toBe(x);
      expect(back.y).toBe(y);
      expect(back.tileRef).toBe(y * W + x);
    }
  });

  it("places North Pole at +Y and South Pole at -Y", () => {
    const n = latLonToSpherePoint(90, 0, 2);
    const s = latLonToSpherePoint(-90, 0, 2);
    expect(n.y).toBeCloseTo(2, 5);
    expect(s.y).toBeCloseTo(-2, 5);
  });
});
