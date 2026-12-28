import { clampRoomConfig, DEFAULT_ROOM_CONFIG, type RoomConfig } from "../shared/protocol";
import type { DifficultyKey } from "../transport/GameTransport";

export interface UserSettings {
  username: string;
  botCount: number;
  nationCount: number;
  difficulty: DifficultyKey;
  attackRatio: number; // 0.01 .. 1.0
  showClouds: boolean;
  showDayNight: boolean;
  liveClouds: boolean;
  sfxEnabled: boolean;
  rules: RoomConfig;
}

const STORAGE_KEY = "threefront.settings.v1";

export const DEFAULT_SETTINGS: UserSettings = {
  username: "Commander",
  botCount: 25,
  nationCount: 18,
  difficulty: "Medium",
  attackRatio: 0.35,
  showClouds: true,
  showDayNight: true,
  liveClouds: true,
  sfxEnabled: true,
  rules: { ...DEFAULT_ROOM_CONFIG },
};

export function loadSettings(): UserSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, rules: { ...DEFAULT_ROOM_CONFIG } };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      username: typeof parsed.username === "string" && parsed.username.trim()
        ? parsed.username.slice(0, 20)
        : DEFAULT_SETTINGS.username,
      botCount: clampInt(parsed.botCount, 0, 120, DEFAULT_SETTINGS.botCount),
      nationCount: clampInt(parsed.nationCount, 0, 26, DEFAULT_SETTINGS.nationCount),
      difficulty:
        parsed.difficulty === "Easy" ||
        parsed.difficulty === "Medium" ||
        parsed.difficulty === "Hard" ||
        parsed.difficulty === "Impossible"
          ? parsed.difficulty
          : DEFAULT_SETTINGS.difficulty,
      attackRatio:
        typeof parsed.attackRatio === "number" && Number.isFinite(parsed.attackRatio)
          ? Math.max(0.01, Math.min(1, parsed.attackRatio))
          : DEFAULT_SETTINGS.attackRatio,
      showClouds: typeof parsed.showClouds === "boolean" ? parsed.showClouds : DEFAULT_SETTINGS.showClouds,
      showDayNight: typeof parsed.showDayNight === "boolean" ? parsed.showDayNight : DEFAULT_SETTINGS.showDayNight,
      liveClouds: typeof parsed.liveClouds === "boolean" ? parsed.liveClouds : DEFAULT_SETTINGS.liveClouds,
      sfxEnabled: typeof parsed.sfxEnabled === "boolean" ? parsed.sfxEnabled : DEFAULT_SETTINGS.sfxEnabled,
      rules: clampRoomConfig(DEFAULT_ROOM_CONFIG, parsed.rules ?? {}),
    };
  } catch {
    return { ...DEFAULT_SETTINGS, rules: { ...DEFAULT_ROOM_CONFIG } };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}
