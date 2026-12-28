import "./ui/hud.css";
import { EarthScene } from "./renderer/EarthScene";
import { EARTH_RADIUS } from "./renderer/EarthGlobe";
import { GlobeInteraction } from "./renderer/GlobeInteraction";
import { PlayerLabels } from "./renderer/PlayerLabels";
import { TerritoryTexture } from "./renderer/TerritoryTexture";
import type { GameTransport, HudSnapshot, PlayerSummary } from "./transport/GameTransport";
import { LocalTransport } from "./transport/LocalTransport";
import { HudView } from "./ui/HudView";
import { loadSettings, saveSettings, type UserSettings } from "./ui/SettingsStore";

const canvas = document.getElementById("globe-canvas") as HTMLCanvasElement;
const labelsLayer = document.getElementById("labels-layer") as HTMLElement;
const hudRoot = document.getElementById("hud-root") as HTMLElement;

let settings: UserSettings = loadSettings();
const scene = new EarthScene(canvas, settings.showClouds, settings.showDayNight);
const labels = new PlayerLabels(labelsLayer, EARTH_RADIUS);
const transport: GameTransport = new LocalTransport();

let territoryTex: TerritoryTexture | null = null;
let latestHud: HudSnapshot | null = null;
let playerBySmallID = new Map<number, PlayerSummary>();
let isPlaying = false;
let autoSpinOnStart = true;

function terrainLabel(isLand: boolean, magnitude: number): string {
  if (!isLand) return "Ocean";
  if (magnitude < 10) return "Plains";
  if (magnitude < 20) return "Highland";
  return "Mountain";
}

const hud = new HudView(hudRoot, settings, {
  onStartMatch: (next) => {
    settings = next;
    saveSettings(settings);
    autoSpinOnStart = false;
    isPlaying = true;
    hud.setMode("playing");
    void transport.start({
      username: settings.username,
      botCount: settings.botCount,
      nationCount: settings.nationCount,
      difficulty: settings.difficulty,
      attackRatio: settings.attackRatio,
    });
  },
  onTogglePause: () => {
    transport.sendIntent({ type: "toggle_pause" });
  },
  onRestart: () => {
    isPlaying = false;
    latestHud = null;
    playerBySmallID.clear();
    territoryTex?.clear();
    scene.globe.setHoverSmallID(0);
    autoSpinOnStart = true;
    hud.setMode("start");
  },
  onRatioChange: (ratio) => {
    settings.attackRatio = ratio;
    saveSettings(settings);
  },
  onToggleClouds: () => {
    settings.showClouds = !settings.showClouds;
    scene.globe.setShowClouds(settings.showClouds);
    hud.syncToggles(settings.showClouds, settings.showDayNight);
    saveSettings(settings);
  },
  onToggleDayNight: () => {
    settings.showDayNight = !settings.showDayNight;
    scene.globe.setShowDayNight(settings.showDayNight);
    hud.syncToggles(settings.showClouds, settings.showDayNight);
    saveSettings(settings);
  },
});

// Update cloud source indicator once initial load resolves
void scene.globe.initClouds(settings.liveClouds).then((src) => {
  hud.setCloudSource(src);
});

transport.onMapReady((info) => {
  territoryTex?.dispose();
  territoryTex = new TerritoryTexture(info.width, info.height);
  scene.globe.bindTerritoryTexture(territoryTex);
  interaction.setMapData(info.width, info.height, info.terrain);
});

transport.onTileUpdate((delta) => {
  territoryTex?.applyPackedUpdates(delta.packedTileUpdates);
});

transport.onHudUpdate((snap) => {
  latestHud = snap;
  playerBySmallID.clear();
  for (const p of snap.players) {
    if (p.smallID > 0) playerBySmallID.set(p.smallID, p);
  }
  territoryTex?.updatePalette(snap.players);
  if (snap.self && snap.self.smallID > 0) {
    scene.globe.setSelfSmallID(snap.self.smallID);
  }
  hud.update(snap);
});

transport.onError((msg) => {
  hud.showError(msg);
});

const interaction = new GlobeInteraction(
  canvas,
  scene.camera,
  scene.globe.surfaceMesh,
  {
    onClick: (hit, button) => {
      if (!isPlaying || !latestHud || latestHud.winner) return;
      if (button !== 0) return;

      if (latestHud.inSpawnPhase) {
        if (!hit.isLand) {
          hud.showError("Pick a land tile to deploy!");
          return;
        }
        transport.sendIntent({ type: "spawn", tile: hit.tileRef });
        return;
      }

      if (!hit.isLand || !territoryTex) return;
      const targetOwner = territoryTex.ownerAt(hit.tileRef);
      if (latestHud.self && targetOwner === latestHud.self.smallID) {
        return;
      }
      transport.sendIntent({
        type: "attack",
        targetSmallID: targetOwner === 0 ? null : targetOwner,
        ratio: settings.attackRatio,
      });
    },
    onHover: (hit, cx, cy) => {
      if (!isPlaying || !hit || !territoryTex) {
        scene.globe.setHoverSmallID(0);
        hud.setTooltip(null, null, 0, 0);
        return;
      }
      const ownerID = territoryTex.ownerAt(hit.tileRef);
      scene.globe.setHoverSmallID(ownerID);
      const terrain = terrainLabel(hit.isLand, hit.magnitude);
      const owner = ownerID > 0 ? playerBySmallID.get(ownerID) : undefined;
      if (owner) {
        hud.setTooltip(owner.displayName, terrain, cx, cy);
      } else {
        hud.setTooltip(terrain, hit.isLand ? "Unclaimed" : null, cx, cy);
      }
    },
    onKeyShortcut: (key) => {
      const k = key.toLowerCase();
      if (k === "r") scene.resetCamera();
      if (k === "c") {
        settings.showClouds = !settings.showClouds;
        scene.globe.setShowClouds(settings.showClouds);
        hud.syncToggles(settings.showClouds, settings.showDayNight);
        saveSettings(settings);
      }
      if (k === "l") {
        settings.showDayNight = !settings.showDayNight;
        scene.globe.setShowDayNight(settings.showDayNight);
        hud.syncToggles(settings.showClouds, settings.showDayNight);
        saveSettings(settings);
      }
      if (k === " " && isPlaying) {
        transport.sendIntent({ type: "toggle_pause" });
      }
    },
  },
);

scene.onFrame((dt) => {
  if (autoSpinOnStart) {
    scene.globe.group.rotation.y += dt * 0.04;
    // Keep camera raycast & labels synced with rotation
  }
  territoryTex?.flush();
  if (isPlaying && latestHud) {
    labels.update(
      latestHud.players,
      scene.camera,
      window.innerWidth,
      window.innerHeight,
      scene.globe.group.rotation.y,
    );
  } else {
    labels.update([], scene.camera, window.innerWidth, window.innerHeight, 0);
  }
});

scene.start();

// Ensure globe resets rotation cleanly when starting match
const origStart = hudRoot.querySelector("#tf-play-btn");
origStart?.addEventListener("click", () => {
  scene.globe.group.rotation.y = 0;
});

window.addEventListener("beforeunload", () => {
  interaction.dispose();
  labels.dispose();
  territoryTex?.dispose();
  transport.dispose();
  scene.dispose();
});
