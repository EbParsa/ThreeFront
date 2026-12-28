import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import type { MapFiles, MapManifest } from "@openfront/engine-api/game/MapFiles";
import type { GameStartInfo, Intent } from "@openfront/engine-api/Schemas";
import { createGameRunner } from "@openfront/engine/GameRunner";

function loadEarthMap(): MapFiles {
  const dir = resolve(process.cwd(), "public/assets/maps/earth");
  const manifest = JSON.parse(readFileSync(resolve(dir, "manifest.json"), "utf8")) as MapManifest;
  return {
    map: GameMapType.World,
    mapSize: GameMapSize.Normal,
    manifest,
    mapBin: new Uint8Array(readFileSync(resolve(dir, "map.bin"))),
    map4xBin: new Uint8Array(readFileSync(resolve(dir, "map4x.bin"))),
    map16xBin: new Uint8Array(readFileSync(resolve(dir, "map16x.bin"))),
    wrapX: true,
    useLatWeights: true,
  };
}

describe("Chill rules & tactical intents on 1024x512 Earth", () => {
  it("runs infiniteGold, infiniteTroops, instantBuild, retreat, and demolish with 0 errors", async () => {
    const mapFiles = loadEarthMap();
    const gameStart: GameStartInfo = {
      gameID: "chill-test-1",
      lobbyCreatedAt: 1700000000000,
      config: {
        gameMap: GameMapType.World,
        gameMapSize: GameMapSize.Normal,
        gameType: GameType.Singleplayer,
        gameMode: GameMode.FFA,
        difficulty: Difficulty.Easy,
        donateGold: true,
        donateTroops: true,
        disableAlliances: false,
        disabledUnits: [UnitType.SAMLauncher],
        nations: "disabled",
        bots: 4,
        infiniteGold: true,
        infiniteTroops: true,
        instantBuild: true,
        randomSpawn: false,
        winThresholdTenths: 850,
        spawnImmunityDuration: 50,
      },
      players: [
        {
          clientID: "p1",
          username: "Tester",
          clanTag: null,
          isLobbyCreator: true,
        },
      ],
    };

    const errors: string[] = [];
    const runner = await createGameRunner(gameStart, "p1", mapFiles, (gu) => {
      if ("errMsg" in gu) errors.push(gu.errMsg);
    });

    // Find a valid land tile around Western Europe (lon ~10, lat ~50)
    const w = mapFiles.manifest.map.width;
    const h = mapFiles.manifest.map.height;
    let spawnTile = -1;
    for (let y = Math.floor(h * 0.22); y < Math.floor(h * 0.35); y++) {
      for (let x = Math.floor(w * 0.5); x < Math.floor(w * 0.56); x++) {
        const ref = y * w + x;
        if (runner.game.isLand(ref)) {
          spawnTile = ref;
          break;
        }
      }
      if (spawnTile >= 0) break;
    }
    expect(spawnTile).toBeGreaterThanOrEqual(0);

    let t = 0;
    const step = (intents: Array<Intent & { clientID: string }> = []) => {
      runner.addTurn({ turnNumber: t++, intents });
      runner.executeNextTick(1);
    };

    step([{ type: "spawn", clientID: "p1", tile: spawnTile }]);
    // Advance past spawn phase + build a City instantaneously using infiniteGold
    for (let i = 0; i < 60; i++) step();

    const p1 = runner.game.players().find((p) => p.clientID() === "p1")!;
    expect(p1).toBeTruthy();
    // OpenFront implements infiniteGold by making unit costs 0, and infiniteTroops by raising max/start troops
    expect(Number(runner.game.config().unitInfo(UnitType.City).cost(runner.game, p1))).toBe(0);
    expect(p1.troops()).toBeGreaterThanOrEqual(500_000);

    const ownedTile = p1.tiles().values().next().value as number;
    step([{ type: "build_unit", clientID: "p1", unit: UnitType.City, tile: ownedTile }]);
    step();
    step();

    const city = p1.units(UnitType.City)[0];
    expect(city).toBeTruthy();
    expect(city.isUnderConstruction()).toBe(false);

    // Start an attack against TerraNullius, then cancel using real attack.id()
    step([{ type: "attack", clientID: "p1", targetID: null, troops: 5000 }]);
    step();
    const atk = p1.outgoingAttacks()[0];
    if (atk) {
      step([{ type: "cancel_attack", clientID: "p1", attackID: atk.id() }]);
      step();
    }

    // Demolish City via delete_unit
    step([{ type: "delete_unit", clientID: "p1", unitId: city.id() }]);
    for (let i = 0; i < 15; i++) step();

    expect(errors).toEqual([]);
  });
});
