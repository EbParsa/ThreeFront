import "./ui/hud.css";
import { EarthScene } from "./renderer/EarthScene";
import { EARTH_RADIUS } from "./renderer/EarthGlobe";
import { GlobeInteraction } from "./renderer/GlobeInteraction";
import { PlayerLabels } from "./renderer/PlayerLabels";
import { TerritoryTexture } from "./renderer/TerritoryTexture";
import { UnitLayer } from "./renderer/UnitLayer";
import type {
  BuildableKind,
  GameTransport,
  HudSnapshot,
  PlayerSummary,
} from "./transport/GameTransport";
import { LocalTransport } from "./transport/LocalTransport";
import { HudView } from "./ui/HudView";
import { loadSettings, saveSettings, type UserSettings } from "./ui/SettingsStore";

const canvas = document.getElementById("globe-canvas") as HTMLCanvasElement;
const labelsLayer = document.getElementById("labels-layer") as HTMLElement;
const hudRoot = document.getElementById("hud-root") as HTMLElement;

let settings: UserSettings = loadSettings();
const scene = new EarthScene(canvas, settings.showClouds, settings.showDayNight);
const labels = new PlayerLabels(labelsLayer, EARTH_RADIUS);
const unitLayer = new UnitLayer(labelsLayer);
scene.globe.group.add(unitLayer.group);

const transport: GameTransport = new LocalTransport();

let territoryTex: TerritoryTexture | null = null;
let latestHud: HudSnapshot | null = null;
let playerBySmallID = new Map<number, PlayerSummary>();
let isPlaying = false;
let autoSpinOnStart = true;
let pendingBuild: BuildableKind | null = null;

function terrainLabel(isLand: boolean, magnitude: number): string {
  if (!isLand) return "Ocean";
  if (magnitude < 10) return "Plains";
  if (magnitude < 20) return "Highland";
  return "Mountain";
}

function setBuildMode(kind: BuildableKind | null): void {
  pendingBuild = kind;
  hud.setActiveBuild(kind);
  canvas.style.cursor = kind ? "crosshair" : "grab";
}

const hud = new HudView(hudRoot, settings, {
  onStartMatch: (next) => {
    settings = next;
    saveSettings(settings);
    autoSpinOnStart = false;
    isPlaying = true;
    setBuildMode(null);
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
    unitLayer.clear();
    setBuildMode(null);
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
  onSelectBuild: (kind) => {
    setBuildMode(kind);
  },
});

// Load clouds once using saved preference (live with static fallback)
void scene.globe.initClouds(settings.liveClouds).then((src) => {
  hud.setCloudSource(src);
});

transport.onMapReady((info) => {
  territoryTex?.dispose();
  territoryTex = new TerritoryTexture(info.width, info.height);
  scene.globe.bindTerritoryTexture(territoryTex);
  unitLayer.setMapSize(info.width, info.height);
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

transport.onUnitsUpdate((units) => {
  unitLayer.syncUnits(units);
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

      // Right-click cancels build mode or launches a Transport Ship across water
      if (button === 2) {
        if (pendingBuild) {
          setBuildMode(null);
          return;
        }
        if (latestHud.inSpawnPhase || !hit.isLand || !territoryTex) return;
        const targetOwner = territoryTex.ownerAt(hit.tileRef);
        if (latestHud.self && targetOwner === latestHud.self.smallID) return;
        transport.sendIntent({
          type: "boat_attack",
          dst: hit.tileRef,
          ratio: settings.attackRatio,
        });
        return;
      }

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

      // Build mode: place City, Defense Post, or Port on owned land
      if (pendingBuild) {
        const owner = territoryTex.ownerAt(hit.tileRef);
        if (!latestHud.self || owner !== latestHud.self.smallID) {
          hud.showError("Build structures on your own territory.");
          return;
        }
        transport.sendIntent({
          type: "build_unit",
          unit: pendingBuild,
          tile: hit.tileRef,
        });
        setBuildMode(null);
        return;
      }

      const targetOwner = territoryTex.ownerAt(hit.tileRef);
      if (latestHud.self && targetOwner === latestHud.self.smallID) {
        // Clicking near own City or Port upgrades it
        const near = unitLayer.findOwnedUpgradableNear(hit.tileRef, 8);
        if (near) {
          transport.sendIntent({
            type: "upgrade_structure",
            unit: near.type,
            unitId: near.id,
          });
        }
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

      if (pendingBuild && latestHud) {
        const cost = latestHud.buildCosts[pendingBuild];
        const isMine = latestHud.self && ownerID === latestHud.self.smallID;
        const label = pendingBuild === "DefensePost" ? "Defense" : pendingBuild;
        if (!hit.isLand || !isMine) {
          hud.setTooltip(`Place ${label}`, "Need owned land", cx, cy);
        } else {
          hud.setTooltip(`Build ${label}`, `${Math.round(cost / 1000)}K gold`, cx, cy);
        }
        return;
      }

      const owner = ownerID > 0 ? playerBySmallID.get(ownerID) : undefined;
      if (owner?.isSelf && hit.isLand) {
        const near = unitLayer.findOwnedUpgradableNear(hit.tileRef, 8);
        if (near) {
          hud.setTooltip(`Upgrade ${near.type} L${near.level + 1}`, terrain, cx, cy);
          return;
        }
      }

      if (owner) {
        hud.setTooltip(owner.displayName, `${terrain} · R-click boat`, cx, cy);
      } else {
        hud.setTooltip(terrain, hit.isLand ? "Unclaimed" : null, cx, cy);
      }
    },
    onKeyShortcut: (key) => {
      const k = key.toLowerCase();
      if (k === "r") scene.resetCamera();
      if (k === "escape" && pendingBuild) setBuildMode(null);
      if (isPlaying && latestHud && !latestHud.inSpawnPhase) {
        if (k === "1") setBuildMode(pendingBuild === "City" ? null : "City");
        if (k === "2") setBuildMode(pendingBuild === "DefensePost" ? null : "DefensePost");
        if (k === "3") setBuildMode(pendingBuild === "Port" ? null : "Port");
      }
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
    unitLayer.update(
      dt,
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
  unitLayer.dispose();
  territoryTex?.dispose();
  transport.dispose();
  scene.dispose();
});
