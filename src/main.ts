import "./ui/hud.css";
import { SoundEngine } from "./audio/SoundEngine";
import { ArcLayer } from "./renderer/ArcLayer";
import { EARTH_RADIUS } from "./renderer/EarthGlobe";
import { EarthScene } from "./renderer/EarthScene";
import { GlobeInteraction } from "./renderer/GlobeInteraction";
import { PlayerLabels } from "./renderer/PlayerLabels";
import { RailLayer } from "./renderer/RailLayer";
import { TerritoryTexture } from "./renderer/TerritoryTexture";
import { UnitLayer } from "./renderer/UnitLayer";
import { generateRoomCode } from "./shared/protocol";
import type {
  BuildableKind,
  GameEvent,
  GameTransport,
  HudSnapshot,
  PlayerSummary,
} from "./transport/GameTransport";
import { LocalTransport } from "./transport/LocalTransport";
import { WsTransport } from "./transport/WsTransport";
import { HudView } from "./ui/HudView";
import { loadSettings, saveSettings, type UserSettings } from "./ui/SettingsStore";

const canvas = document.getElementById("globe-canvas") as HTMLCanvasElement;
const labelsLayer = document.getElementById("labels-layer") as HTMLElement;
const hudRoot = document.getElementById("hud-root") as HTMLElement;

let settings: UserSettings = loadSettings();
const scene = new EarthScene(canvas, settings.showClouds, settings.showDayNight);
const labels = new PlayerLabels(labelsLayer, EARTH_RADIUS);
const unitLayer = new UnitLayer(labelsLayer);
const arcLayer = new ArcLayer();
const railLayer = new RailLayer();
const sfx = new SoundEngine(settings.sfxEnabled);

scene.globe.group.add(railLayer.group);
scene.globe.group.add(unitLayer.group);
scene.globe.group.add(arcLayer.group);

let activeTransport: GameTransport = new LocalTransport();
let wsTransport: WsTransport | null = null;
let transportUnsubs: Array<() => void> = [];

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

function handleEvents(events: GameEvent[]): void {
  for (const ev of events) {
    switch (ev.kind) {
      case "nuke_launch":
        arcLayer.addLaunch(ev.unitId, ev.unitType, ev.fromTile, ev.toTile, ev.color);
        sfx.nukeLaunch();
        break;
      case "nuke_impact":
        arcLayer.addImpact(ev.tile, ev.unitType);
        sfx.nukeImpact();
        break;
      case "alliance_request":
        hud.showAllianceRequest(ev.fromID, ev.fromName);
        sfx.ally();
        break;
      case "alliance_broken":
        hud.showInfo(`${ev.name} broke your alliance!`);
        break;
      case "emoji": {
        const sender = latestHud?.players.find((p) => p.id === ev.playerID);
        if (sender) hud.showInfo(`${sender.displayName}: ${ev.emoji}`);
        break;
      }
      case "quick_chat":
        hud.showInfo(`Chat: ${ev.text}`);
        break;
      case "win":
        sfx.win(ev.isSelf);
        break;
    }
  }
}

function bindTransport(t: GameTransport): void {
  for (const u of transportUnsubs) u();
  transportUnsubs = [];
  activeTransport = t;

  transportUnsubs.push(
    t.onMapReady((info) => {
      territoryTex?.dispose();
      territoryTex = new TerritoryTexture(info.width, info.height);
      scene.globe.bindTerritoryTexture(territoryTex);
      unitLayer.setMapSize(info.width, info.height);
      arcLayer.setMapSize(info.width, info.height);
      railLayer.setMapSize(info.width, info.height);
      interaction.setMapData(info.width, info.height, info.terrain);
      if (!isPlaying) {
        isPlaying = true;
        autoSpinOnStart = false;
        scene.globe.group.rotation.y = 0;
        hud.setMode("playing");
      }
    }),
    t.onTileUpdate((delta) => {
      territoryTex?.applyPackedUpdates(delta.packedTileUpdates);
    }),
    t.onHudUpdate((snap) => {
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
    }),
    t.onUnitsUpdate((units) => {
      unitLayer.syncUnits(units);
    }),
    t.onRailUpdate((rail) => {
      railLayer.applyUpdate(rail);
    }),
    t.onEvents((events) => {
      handleEvents(events);
    }),
    t.onError((msg) => {
      hud.showError(msg);
    }),
  );
}

function resetVisualState(): void {
  isPlaying = false;
  latestHud = null;
  playerBySmallID.clear();
  territoryTex?.clear();
  unitLayer.clear();
  arcLayer.clear();
  railLayer.clear();
  setBuildMode(null);
  scene.globe.setHoverSmallID(0);
  autoSpinOnStart = true;
}

function ensureWsTransport(): WsTransport {
  if (!wsTransport) {
    wsTransport = new WsTransport();
    wsTransport.onRoomState((state) => {
      hud.setSelfClientID(wsTransport!.clientID);
      hud.setRoomState(state);
    });
  }
  bindTransport(wsTransport);
  return wsTransport;
}

const hud = new HudView(hudRoot, settings, {
  onStartSolo: (next) => {
    settings = next;
    saveSettings(settings);
    wsTransport?.disconnectRoom();
    const local = new LocalTransport();
    bindTransport(local);
    resetVisualState();
    autoSpinOnStart = false;
    scene.globe.group.rotation.y = 0;
    isPlaying = true;
    hud.setMode("playing");
    sfx.click();
    void local.start({
      username: settings.username,
      botCount: settings.botCount,
      nationCount: settings.nationCount,
      difficulty: settings.difficulty,
      attackRatio: settings.attackRatio,
    });
  },
  onCreateRoom: (next) => {
    settings = next;
    saveSettings(settings);
    const code = generateRoomCode(6);
    const url = new URL(window.location.href);
    url.searchParams.set("room", code);
    window.history.replaceState({}, "", url.toString());
    const ws = ensureWsTransport();
    ws.connectRoom(code, settings.username);
  },
  onJoinRoom: (code, next) => {
    settings = next;
    saveSettings(settings);
    const url = new URL(window.location.href);
    url.searchParams.set("room", code);
    window.history.replaceState({}, "", url.toString());
    const ws = ensureWsTransport();
    ws.connectRoom(code, settings.username);
  },
  onLeaveRoom: () => {
    wsTransport?.disconnectRoom();
    const url = new URL(window.location.href);
    url.searchParams.delete("room");
    window.history.replaceState({}, "", url.toString());
    hud.setRoomState(null);
  },
  onUpdateRoomConfig: (patch) => {
    wsTransport?.updateRoomConfig(patch);
  },
  onSetTeam: (idx) => {
    wsTransport?.setTeam(idx);
  },
  onStartRoomGame: () => {
    sfx.click();
    wsTransport?.startRoomGame();
  },
  onTogglePause: () => {
    activeTransport.sendIntent({ type: "toggle_pause" });
  },
  onRestart: () => {
    wsTransport?.disconnectRoom();
    activeTransport.dispose();
    resetVisualState();
    hud.setRoomState(null);
    hud.setMode("start");
  },
  onRatioChange: (ratio) => {
    settings.attackRatio = ratio;
    saveSettings(settings);
  },
  onToggleClouds: () => {
    settings.showClouds = !settings.showClouds;
    scene.globe.setShowClouds(settings.showClouds);
    hud.syncToggles(settings.showClouds, settings.showDayNight, settings.sfxEnabled);
    saveSettings(settings);
  },
  onToggleDayNight: () => {
    settings.showDayNight = !settings.showDayNight;
    scene.globe.setShowDayNight(settings.showDayNight);
    hud.syncToggles(settings.showClouds, settings.showDayNight, settings.sfxEnabled);
    saveSettings(settings);
  },
  onToggleSfx: () => {
    settings.sfxEnabled = !settings.sfxEnabled;
    sfx.enabled = settings.sfxEnabled;
    if (settings.sfxEnabled) sfx.click();
    hud.syncToggles(settings.showClouds, settings.showDayNight, settings.sfxEnabled);
    saveSettings(settings);
  },
  onSelectBuild: (kind) => {
    setBuildMode(kind);
    if (kind) sfx.click();
  },
  onDiplomacyAction: (action, targetID, extra) => {
    switch (action) {
      case "ally":
        activeTransport.sendIntent({ type: "alliance_request", recipientID: targetID });
        sfx.ally();
        break;
      case "extend":
        activeTransport.sendIntent({ type: "alliance_extension", recipientID: targetID });
        break;
      case "break":
        activeTransport.sendIntent({ type: "break_alliance", recipientID: targetID });
        break;
      case "donate_gold":
        activeTransport.sendIntent({ type: "donate_gold", recipientID: targetID, amount: 100_000 });
        break;
      case "donate_troops":
        activeTransport.sendIntent({ type: "donate_troops", recipientID: targetID, ratio: 0.25 });
        break;
      case "embargo": {
        const p = latestHud?.players.find((pl) => pl.id === targetID);
        activeTransport.sendIntent({
          type: "embargo",
          targetID,
          action: p?.embargoedBySelf ? "stop" : "start",
        });
        break;
      }
      case "target":
        activeTransport.sendIntent({ type: "target_player", targetID });
        break;
      case "emoji":
        activeTransport.sendIntent({ type: "emoji", recipientID: targetID, emoji: extra ?? "👋" });
        break;
    }
    sfx.click();
  },
  onAllianceReply: (fromID, accept) => {
    if (accept) {
      activeTransport.sendIntent({ type: "alliance_request", recipientID: fromID });
      sfx.ally();
    } else {
      activeTransport.sendIntent({ type: "alliance_reject", requestorID: fromID });
    }
  },
});

bindTransport(activeTransport);

void scene.globe.initClouds(settings.liveClouds).then((src) => {
  hud.setCloudSource(src);
});

const KEY_TO_BUILD: Record<string, BuildableKind> = {
  "1": "City",
  "2": "DefensePost",
  "3": "Port",
  "4": "Factory",
  "5": "Warship",
  "6": "MissileSilo",
  "7": "SAMLauncher",
  "8": "AtomBomb",
  "9": "HydrogenBomb",
  "0": "MIRV",
};

const interaction = new GlobeInteraction(
  canvas,
  scene.camera,
  scene.globe.surfaceMesh,
  {
    onClick: (hit, button) => {
      if (!isPlaying || !latestHud || latestHud.winner) return;

      // Right-click: cancel build mode, move owned Warship on water, or launch Transport Ship
      if (button === 2) {
        if (pendingBuild) {
          setBuildMode(null);
          return;
        }
        if (latestHud.inSpawnPhase || !territoryTex) return;
        if (!hit.isLand) {
          const ships = unitLayer.getAllOwnedWarshipIDs();
          if (ships.length > 0) {
            activeTransport.sendIntent({ type: "move_warship", unitIds: ships, tile: hit.tileRef });
            sfx.boat();
          }
          return;
        }
        const targetOwner = territoryTex.ownerAt(hit.tileRef);
        if (latestHud.self && targetOwner === latestHud.self.smallID) return;
        activeTransport.sendIntent({
          type: "boat_attack",
          dst: hit.tileRef,
          ratio: settings.attackRatio,
        });
        sfx.boat();
        return;
      }

      if (button !== 0) return;

      if (latestHud.inSpawnPhase) {
        if (!hit.isLand) {
          hud.showError("Pick a land tile to deploy!");
          return;
        }
        activeTransport.sendIntent({ type: "spawn", tile: hit.tileRef });
        sfx.click();
        return;
      }

      if (!territoryTex) return;

      if (pendingBuild) {
        const isNuke =
          pendingBuild === "AtomBomb" ||
          pendingBuild === "HydrogenBomb" ||
          pendingBuild === "MIRV";
        const isWaterUnit = pendingBuild === "Warship";
        if (isWaterUnit && hit.isLand) {
          hud.showError("Deploy Warships in ocean water.");
          return;
        }
        if (!isNuke && !isWaterUnit) {
          const owner = territoryTex.ownerAt(hit.tileRef);
          if (!hit.isLand || !latestHud.self || owner !== latestHud.self.smallID) {
            hud.showError("Build structures on your own territory.");
            return;
          }
        }
        activeTransport.sendIntent({
          type: "build_unit",
          unit: pendingBuild,
          tile: hit.tileRef,
        });
        if (isNuke) sfx.nukeLaunch();
        else sfx.build();
        setBuildMode(null);
        return;
      }

      if (!hit.isLand) return;
      const targetOwner = territoryTex.ownerAt(hit.tileRef);
      if (latestHud.self && targetOwner === latestHud.self.smallID) {
        const near = unitLayer.findOwnedUpgradableNear(hit.tileRef, 8);
        if (near) {
          activeTransport.sendIntent({
            type: "upgrade_structure",
            unit: near.type,
            unitId: near.id,
          });
          sfx.build();
        }
        return;
      }

      activeTransport.sendIntent({
        type: "attack",
        targetSmallID: targetOwner === 0 ? null : targetOwner,
        ratio: settings.attackRatio,
      });
      sfx.click();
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
        const isNuke =
          pendingBuild === "AtomBomb" ||
          pendingBuild === "HydrogenBomb" ||
          pendingBuild === "MIRV";
        hud.setTooltip(
          `${isNuke ? "Launch" : "Build"} ${pendingBuild}`,
          `${Math.round(cost / 1000)}K gold`,
          cx,
          cy,
        );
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
        hud.setTooltip(terrain, hit.isLand ? "Unclaimed" : "R-click move ship", cx, cy);
      }
    },
    onKeyShortcut: (key) => {
      const k = key.toLowerCase();
      if (k === "r") scene.resetCamera();
      if (k === "escape" && pendingBuild) setBuildMode(null);
      if (isPlaying && latestHud && !latestHud.inSpawnPhase && KEY_TO_BUILD[k]) {
        const target = KEY_TO_BUILD[k];
        setBuildMode(pendingBuild === target ? null : target);
      }
      if (k === "c") {
        settings.showClouds = !settings.showClouds;
        scene.globe.setShowClouds(settings.showClouds);
        hud.syncToggles(settings.showClouds, settings.showDayNight, settings.sfxEnabled);
        saveSettings(settings);
      }
      if (k === "l") {
        settings.showDayNight = !settings.showDayNight;
        scene.globe.setShowDayNight(settings.showDayNight);
        hud.syncToggles(settings.showClouds, settings.showDayNight, settings.sfxEnabled);
        saveSettings(settings);
      }
      if (k === " " && isPlaying && !latestHud?.isMultiplayer) {
        activeTransport.sendIntent({ type: "toggle_pause" });
      }
    },
  },
);

scene.onFrame((dt) => {
  if (autoSpinOnStart) {
    scene.globe.group.rotation.y += dt * 0.04;
  }
  territoryTex?.flush();
  arcLayer.update(dt);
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

window.addEventListener("beforeunload", () => {
  interaction.dispose();
  labels.dispose();
  unitLayer.dispose();
  arcLayer.dispose();
  railLayer.dispose();
  territoryTex?.dispose();
  wsTransport?.dispose();
  activeTransport.dispose();
  sfx.dispose();
  scene.dispose();
});
