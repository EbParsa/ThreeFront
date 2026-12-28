import { describe, expect, it } from "vitest";
import {
  clampRoomConfig,
  DEFAULT_ROOM_CONFIG,
  isValidRoomCode,
  MAX_ROOM_PLAYERS,
  sanitizeUsername,
  SlidingWindowLimiter,
} from "../../src/shared/protocol";

describe("Multiplayer protocol & GameRoom guards", () => {
  it("validates room codes strictly", () => {
    expect(isValidRoomCode("AB12CD")).toBe(true);
    expect(isValidRoomCode("A1B2")).toBe(true);
    expect(isValidRoomCode("ab")).toBe(false);
    expect(isValidRoomCode("BAD CODE")).toBe(false);
    expect(isValidRoomCode("../ETC")).toBe(false);
  });

  it("clamps room configuration safely including maxPlayers=16 and teams 2-4", () => {
    const c = clampRoomConfig(DEFAULT_ROOM_CONFIG, {
      maxPlayers: 999,
      botCount: 500,
      nationCount: -5,
      gameMode: "Teams",
      teamCount: 3,
      difficulty: "Hard",
    });
    expect(c.maxPlayers).toBe(MAX_ROOM_PLAYERS);
    expect(c.botCount).toBe(100);
    expect(c.nationCount).toBe(0);
    expect(c.gameMode).toBe("Teams");
    expect(c.teamCount).toBe(3);
    expect(c.difficulty).toBe("Hard");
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
