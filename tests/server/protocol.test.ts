import { describe, expect, it } from "vitest";
import {
  clampRoomConfig,
  DEFAULT_ROOM_CONFIG,
  formatRulesSummary,
  isValidRoomCode,
  isValidWireIntent,
  MAX_ROOM_PLAYERS,
  PROTOCOL_VERSION,
  sanitizeUsername,
  sanitizeWireIntent,
  SlidingWindowLimiter,
} from "../../src/shared/protocol";

describe("Multiplayer protocol & strict validation", () => {
  it("uses protocol v4", () => {
    expect(PROTOCOL_VERSION).toBe(4);
  });

  it("validates room codes strictly", () => {
    expect(isValidRoomCode("AB12CD")).toBe(true);
    expect(isValidRoomCode("A1B2")).toBe(true);
    expect(isValidRoomCode("ab")).toBe(false);
    expect(isValidRoomCode("BAD CODE")).toBe(false);
    expect(isValidRoomCode("../ETC")).toBe(false);
  });

  it("clamps room configuration safely including chill & custom rules", () => {
    const c = clampRoomConfig(DEFAULT_ROOM_CONFIG, {
      mapSize: "huge",
      maxPlayers: 999,
      botCount: 500,
      nationCount: -5,
      gameMode: "Teams",
      teamCount: 3,
      difficulty: "Hard",
      infiniteGold: true,
      infiniteTroops: true,
      instantBuild: true,
      randomSpawn: true,
      winThresholdPct: 120,
      goldMultiplier: 500,
      startingGold: -100,
      peaceTimeSec: 900,
      disableNukes: true,
      doomsdayEnabled: true,
      doomsdaySpeed: "fast",
      overtimeEnabled: true,
      overtimeStartMin: 0,
    });
    expect(c.mapSize).toBe("huge");
    expect(c.maxPlayers).toBe(MAX_ROOM_PLAYERS);
    expect(c.botCount).toBe(100);
    expect(c.nationCount).toBe(0);
    expect(c.gameMode).toBe("Teams");
    expect(c.teamCount).toBe(3);
    expect(c.difficulty).toBe("Hard");
    expect(c.infiniteGold).toBe(true);
    expect(c.infiniteTroops).toBe(true);
    expect(c.instantBuild).toBe(true);
    expect(c.randomSpawn).toBe(true);
    expect(c.winThresholdPct).toBe(99);
    expect(c.goldMultiplier).toBe(100);
    expect(c.startingGold).toBe(0);
    expect(c.peaceTimeSec).toBe(300);
    expect(c.disableNukes).toBe(true);
    expect(c.doomsdayEnabled).toBe(true);
    expect(c.doomsdaySpeed).toBe("fast");
    expect(c.overtimeEnabled).toBe(true);
    expect(c.overtimeStartMin).toBe(1);

    const chips = formatRulesSummary(c);
    expect(chips).toContain("4K Map");
    expect(chips).toContain("∞ Gold");
    expect(chips).toContain("∞ Troops");
    expect(chips).toContain("Instant Build");
    expect(chips).toContain("No Nukes");
  });

  it("strictly validates wire intents, allowlists units/keys, and strips extra fields", () => {
    const clean = sanitizeWireIntent({
      type: "build_unit",
      unit: "City",
      tile: 1234,
      extraInjected: "evil",
      clientID: "spoofed-host",
    });
    expect(clean).toEqual({ type: "build_unit", unit: "City", tile: 1234 });
    expect("extraInjected" in clean!).toBe(false);
    expect("clientID" in clean!).toBe(false);

    expect(isValidWireIntent({ type: "spawn", tile: 1234 })).toBe(true);
    expect(isValidWireIntent({ type: "attack", targetID: null, troops: 50 })).toBe(true);
    expect(isValidWireIntent({ type: "cancel_attack", attackID: "atk-1" })).toBe(true);
    expect(isValidWireIntent({ type: "cancel_boat", unitID: 7 })).toBe(true);
    expect(isValidWireIntent({ type: "delete_unit", unitId: 4 })).toBe(true);
    expect(isValidWireIntent({ type: "embargo_all", action: "start" })).toBe(true);
    expect(isValidWireIntent({ type: "quick_chat", recipient: "AllPlayers", quickChatKey: "greet.hello" })).toBe(true);
    expect(isValidWireIntent({ type: "emoji", recipient: "AllPlayers", emoji: "👋" })).toBe(true);

    // Reject bad inputs
    expect(isValidWireIntent(null)).toBe(false);
    expect(isValidWireIntent([])).toBe(false);
    expect(isValidWireIntent({ type: "mark_disconnected", isDisconnected: false })).toBe(false);
    expect(isValidWireIntent({ type: "spawn", tile: -1 })).toBe(false);
    expect(isValidWireIntent({ type: "spawn", tile: 1.5 })).toBe(false);
    expect(isValidWireIntent({ type: "spawn", tile: 999_999_999 })).toBe(false);
    expect(isValidWireIntent({ type: "spawn", tile: 4_000_000 })).toBe(true); // valid on 4K (4096x2048) map
    expect(isValidWireIntent({ type: "build_unit", unit: "DeathStar", tile: 10 })).toBe(false);
    expect(isValidWireIntent({ type: "attack", targetID: "bad id!", troops: 50 })).toBe(false);
    expect(isValidWireIntent({ type: "attack", targetID: null, troops: 0 })).toBe(false);
    expect(isValidWireIntent({ type: "cancel_attack", attackID: "" })).toBe(false);
    expect(isValidWireIntent({ type: "move_warship", unitIds: [], tile: 10 })).toBe(false);
    expect(isValidWireIntent({ type: "move_warship", unitIds: [1.2], tile: 10 })).toBe(false);
    expect(isValidWireIntent({ type: "embargo_all", action: "nuke" })).toBe(false);
    expect(isValidWireIntent({ type: "quick_chat", recipient: "AllPlayers", quickChatKey: "evil.key" })).toBe(false);
    expect(isValidWireIntent({ type: "emoji", recipient: "AllPlayers", emoji: "<script>" })).toBe(false);
  });

  it("sanitizes usernames and enforces sliding-window rate limits", () => {
    expect(sanitizeUsername("<b>Hero!</b>")).toBe("bHerob");
    expect(sanitizeUsername("   ")).toBe("Commander");

    const lim = new SlidingWindowLimiter(3, 1000);
    expect(lim.allow("p1", 100)).toBe(true);
    expect(lim.allow("p1", 200)).toBe(true);
    expect(lim.allow("p1", 300)).toBe(true);
    expect(lim.allow("p1", 400)).toBe(false);
    expect(lim.allow("p1", 1200)).toBe(true);
  });
});
