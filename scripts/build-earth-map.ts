import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { deriveTerrain } from "../packages/engine-lib/src/mapgen/DeriveTerrain";
import {
  countLandTiles,
  downscaleTerrain,
  LAND_BIT,
} from "../packages/engine-lib/src/mapgen/TerrainBytes";

// Build OpenFront-compatible equirectangular Earth map.bin directly from
// Solar System Scope's 2K specular + day/normal maps so coastlines match the
// 3D globe textures pixel-for-pixel.
const WIDTH = Number(process.argv[2] ?? 1024);
const HEIGHT = Math.floor(WIDTH / 2);

const EARTH_DIR = path.resolve("public/assets/earth");
const OUT_DIR = path.resolve(process.argv[3] ?? "public/assets/maps/earth");

const latLonToTile = (lat: number, lon: number, w: number, h: number): [number, number] => {
  const x = Math.max(0, Math.min(w - 1, Math.floor(((lon + 180) / 360) * w)));
  const y = Math.max(0, Math.min(h - 1, Math.floor(((90 - lat) / 180) * h)));
  return [x, y];
};

function findNearestLand(
  terrain: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
): [number, number] {
  if ((terrain[y0 * w + x0] & LAND_BIT) !== 0) return [x0, y0];
  const maxR = Math.max(60, Math.round(60 * (w / 1024)));
  for (let r = 1; r < maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = y0 + dy;
      if (y < 0 || y >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const x = ((x0 + dx) % w + w) % w;
        if ((terrain[y * w + x] & LAND_BIT) !== 0) return [x, y];
      }
    }
  }
  return [x0, y0];
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Specular map: white (> 127) = water/ocean, dark = land (including Antarctica)
  const spec = await sharp(path.join(EARTH_DIR, "earth_specular_2k.jpg"))
    .resize(WIDTH, HEIGHT, { kernel: "lanczos3" })
    .greyscale()
    .raw()
    .toBuffer();

  // Normal map gives subtle terrain slope magnitude for Highland/Mountain bands
  const norm = await sharp(path.join(EARTH_DIR, "earth_normal_2k.jpg"))
    .resize(WIDTH, HEIGHT, { kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Day map brightness helps distinguish icy/highland interiors vs green plains
  const day = await sharp(path.join(EARTH_DIR, "2k_earth_daymap.jpg"))
    .resize(WIDTH, HEIGHT, { kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const terrain = new Uint8Array(WIDTH * HEIGHT);
  const nCh = norm.info.channels;
  const dCh = day.info.channels;

  for (let y = 0; y < HEIGHT; y++) {
    const lat = 90 - ((y + 0.5) / HEIGHT) * 180;
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      const isWater = spec[i] > 120;
      if (isWater) {
        terrain[i] = 0;
        continue;
      }

      // Slope energy from normal map R/G deviation from 128
      const ni = i * nCh;
      const nx = (norm.data[ni] - 128) / 128;
      const ny = (norm.data[ni + 1] - 128) / 128;
      const slope = Math.sqrt(nx * nx + ny * ny);

      // Subtle color cue: arid/rocky high plateaus (Tibetan/Andean/Rockies) vs green lowlands
      const di = i * dCh;
      const r = day.data[di];
      const g = day.data[di + 1];
      const b = day.data[di + 2];
      const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;

      let mag = 3; // Default Plains (0..9)
      if (lat < -62) {
        // Keep Antarctica completely playable (gentle highland/plains mix)
        mag = slope > 0.25 ? 12 : 5;
      } else if (slope > 0.38 || (slope > 0.24 && lum > 0.45 && r > g * 0.95)) {
        mag = Math.min(28, 20 + Math.round(slope * 18)); // Mountain (20..30)
      } else if (slope > 0.18 || (lum > 0.55 && r > 140 && g > 125 && b > 100 && lat > 20 && lat < 45)) {
        mag = Math.min(19, 10 + Math.round(slope * 22)); // Highland (10..19)
      } else {
        mag = Math.min(9, Math.round(2 + slope * 35)); // Plains (0..9)
      }

      terrain[i] = LAND_BIT | mag;
    }
  }

  deriveTerrain(terrain, WIDTH, HEIGHT, { wrapX: true });
  const numLand = countLandTiles(terrain);

  const w4 = WIDTH >> 1;
  const h4 = HEIGHT >> 1;
  const map4x = downscaleTerrain(terrain, WIDTH, HEIGHT);
  deriveTerrain(map4x, w4, h4, { source: { terrain, width: WIDTH }, wrapX: true });
  const numLand4 = countLandTiles(map4x);

  const w16 = w4 >> 1;
  const h16 = h4 >> 1;
  const map16x = downscaleTerrain(map4x, w4, h4);
  deriveTerrain(map16x, w16, h16, { source: { terrain: map4x, width: w4 }, wrapX: true });
  const numLand16 = countLandTiles(map16x);

  fs.writeFileSync(path.join(OUT_DIR, "map.bin"), terrain);
  fs.writeFileSync(path.join(OUT_DIR, "map4x.bin"), map4x);
  fs.writeFileSync(path.join(OUT_DIR, "map16x.bin"), map16x);

  const seedCoords: Array<{ name: string; lat: number; lon: number }> = [
    { name: "United States", lat: 39, lon: -98 },
    { name: "Canada", lat: 56, lon: -106 },
    { name: "Mexico", lat: 23, lon: -102 },
    { name: "Brazil", lat: -10, lon: -52 },
    { name: "Argentina", lat: -35, lon: -65 },
    { name: "Colombia", lat: 4, lon: -73 },
    { name: "United Kingdom", lat: 54, lon: -2 },
    { name: "France", lat: 46, lon: 2 },
    { name: "Germany", lat: 51, lon: 10 },
    { name: "Spain", lat: 40, lon: -4 },
    { name: "Scandinavia", lat: 62, lon: 15 },
    { name: "Russia", lat: 58, lon: 62 },
    { name: "Siberia", lat: 63, lon: 120 },
    { name: "Egypt", lat: 26, lon: 30 },
    { name: "Nigeria", lat: 9, lon: 8 },
    { name: "South Africa", lat: -29, lon: 24 },
    { name: "Ethiopia", lat: 9, lon: 40 },
    { name: "Iran", lat: 32, lon: 53 },
    { name: "Saudi Arabia", lat: 24, lon: 45 },
    { name: "India", lat: 22, lon: 78 },
    { name: "China", lat: 35, lon: 105 },
    { name: "Japan", lat: 36, lon: 138 },
    { name: "Indonesia", lat: -2, lon: 114 },
    { name: "Australia", lat: -25, lon: 134 },
    { name: "Antarctica West", lat: -75, lon: -65 },
    { name: "Antarctica East", lat: -74, lon: 75 },
  ];

  const nations = seedCoords.map((n) => {
    const [tx, ty] = latLonToTile(n.lat, n.lon, WIDTH, HEIGHT);
    const [lx, ly] = findNearestLand(terrain, WIDTH, HEIGHT, tx, ty);
    return {
      name: n.name,
      coordinates: [lx, ly] as [number, number],
    };
  });

  const manifest = {
    id: "World",
    name: "World",
    translation_key: "map.world",
    display_name: "Earth (3D Globe)",
    categories: ["world"],
    nations,
    additionalNations: [],
    map: { width: WIDTH, height: HEIGHT, num_land_tiles: numLand },
    map4x: { width: w4, height: h4, num_land_tiles: numLand4 },
    map16x: { width: w16, height: h16, num_land_tiles: numLand16 },
  };

  fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));

  // Verify Antarctica tiles count
  let antarcticaLand = 0;
  for (let y = Math.floor(HEIGHT * (150 / 180)); y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if ((terrain[y * WIDTH + x] & LAND_BIT) !== 0) antarcticaLand++;
    }
  }
  console.log(
    `Generated Earth map ${WIDTH}x${HEIGHT}: ${numLand} land tiles (${((numLand / (WIDTH * HEIGHT)) * 100).toFixed(1)}%), Antarctica: ${antarcticaLand} tiles, map4x=${numLand4}, map16x=${numLand16}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
