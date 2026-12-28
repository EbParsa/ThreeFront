import {
  formatRulesSummary,
  MAP_SIZE_INFO,
  type DifficultyName,
  type DoomsdaySpeed,
  type MapSizePreset,
  type RoomConfig,
  type RoomGameMode,
  type RoomStatePayload,
} from "../shared/protocol";
import { QUICK_CHAT_ITEMS } from "../shared/quickChat";
import type {
  BuildableKind,
  BuildCosts,
  HudSnapshot,
  PlayerSummary,
  UnitSummary,
} from "../transport/GameTransport";
import { ALL_BUILDABLES } from "../transport/GameTransport";
import type { UserSettings } from "./SettingsStore";

export interface HudCallbacks {
  onStartSolo: (settings: UserSettings) => void;
  onCreateRoom: (settings: UserSettings) => void;
  onJoinRoom: (code: string, settings: UserSettings) => void;
  onLeaveRoom: () => void;
  onUpdateRoomConfig: (patch: Partial<RoomConfig>) => void;
  onSetTeam: (teamIndex: number | null) => void;
  onStartRoomGame: () => void;
  onReturnToLobby: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onFocusHome: () => void;
  onToggleBoatMode: () => void;
  onRatioChange: (ratio: number) => void;
  onToggleClouds: () => void;
  onToggleDayNight: () => void;
  onToggleSfx: () => void;
  onSelectBuild: (kind: BuildableKind | null) => void;
  onCancelAttack: (attackID: string) => void;
  onCancelBoat: (unitID: number) => void;
  onUpgradeUnit: (unit: UnitSummary) => void;
  onDemolishUnit: (unit: UnitSummary) => void;
  onClearSelection: () => void;
  onEmbargoAll: (action: "start" | "stop") => void;
  onQuickChat: (key: string, recipientID: string) => void;
  onDiplomacyAction: (
    action:
      | "ally"
      | "extend"
      | "break"
      | "donate_gold"
      | "donate_troops"
      | "embargo"
      | "target"
      | "emoji",
    targetID: string,
    extra?: string,
  ) => void;
  onAllianceReply: (fromID: string, accept: boolean) => void;
}

const BUILD_META: Record<BuildableKind, { label: string; key: string }> = {
  City: { label: "City", key: "1" },
  DefensePost: { label: "Defense", key: "2" },
  Port: { label: "Port", key: "3" },
  Factory: { label: "Factory", key: "4" },
  Warship: { label: "Warship", key: "5" },
  MissileSilo: { label: "Silo", key: "6" },
  SAMLauncher: { label: "SAM", key: "7" },
  AtomBomb: { label: "Atom", key: "8" },
  HydrogenBomb: { label: "H-Bomb", key: "9" },
  MIRV: { label: "MIRV", key: "0" },
};

const QUICK_EMOJIS = ["👋", "🤝", "⚔️", "⚠️", "🚀", "👑"];
const NUKE_BUILDABLES = new Set<BuildableKind>(["AtomBomb", "HydrogenBomb", "MIRV"]);
const UPGRADABLE_KINDS = new Set(["City", "Port", "Factory", "SAMLauncher"]);

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.floor(n));
}

function renderRulesControls(rules: RoomConfig, idPrefix: string, readonly: boolean): string {
  if (readonly) {
    const chips = formatRulesSummary(rules);
    return `<div class="rules-chips">${
      chips.length > 0
        ? chips.map((c) => `<span class="rule-chip">${escapeHtml(c)}</span>`).join("")
        : `<span style="color:var(--text-muted);font-size:11px">Standard OpenFront rules</span>`
    }</div>`;
  }
  const chk = (id: string, label: string, val: boolean) =>
    `<label class="check-pill"><input type="checkbox" id="${idPrefix}-${id}" ${val ? "checked" : ""} />${label}</label>`;

  return `
    <div class="chill-grid">
      ${chk("inf-gold", "∞ Gold", rules.infiniteGold)}
      ${chk("inf-troops", "∞ Troops", rules.infiniteTroops)}
      ${chk("inst-build", "Instant Build", rules.instantBuild)}
      ${chk("rand-spawn", "Random Spawn", rules.randomSpawn)}
    </div>
    <details class="more-rules">
      <summary>More Rules ▸</summary>
      <div class="field-grid">
        <div class="field"><label for="${idPrefix}-win">Win %</label><input id="${idPrefix}-win" type="number" min="10" max="99" value="${rules.winThresholdPct}" /></div>
        <div class="field"><label for="${idPrefix}-gmult">Gold ×</label><input id="${idPrefix}-gmult" type="number" min="0.5" max="100" step="0.5" value="${rules.goldMultiplier}" /></div>
        <div class="field"><label for="${idPrefix}-sgold">Start Gold</label><input id="${idPrefix}-sgold" type="number" min="0" max="100000000" step="50000" value="${rules.startingGold}" /></div>
        <div class="field"><label for="${idPrefix}-peace">Peace (sec)</label><input id="${idPrefix}-peace" type="number" min="0" max="300" step="10" value="${rules.peaceTimeSec}" /></div>
        ${chk("no-ally", "No Alliances", rules.disableAlliances)}
        ${chk("no-nukes", "No Nukes", rules.disableNukes)}
        ${chk("no-sams", "No SAMs", rules.disableSams)}
        ${chk("water-nukes", "Water Nukes", rules.waterNukes)}
        ${chk("doomsday", "Doomsday", rules.doomsdayEnabled)}
        <div class="field"><label for="${idPrefix}-doom-spd">Doom Speed</label>
          <select id="${idPrefix}-doom-spd">
            <option value="slow"${rules.doomsdaySpeed === "slow" ? " selected" : ""}>Slow</option>
            <option value="normal"${rules.doomsdaySpeed === "normal" ? " selected" : ""}>Normal</option>
            <option value="fast"${rules.doomsdaySpeed === "fast" ? " selected" : ""}>Fast</option>
            <option value="veryfast"${rules.doomsdaySpeed === "veryfast" ? " selected" : ""}>Very Fast</option>
          </select>
        </div>
        ${chk("overtime", "Overtime", rules.overtimeEnabled)}
        <div class="field"><label for="${idPrefix}-ot-min">OT Start (m)</label><input id="${idPrefix}-ot-min" type="number" min="1" max="120" value="${rules.overtimeStartMin}" /></div>
      </div>
    </details>
  `;
}

function readRulesControls(root: HTMLElement, idPrefix: string, base: RoomConfig): Partial<RoomConfig> {
  const checked = (id: string) => (root.querySelector(`#${idPrefix}-${id}`) as HTMLInputElement | null)?.checked;
  const num = (id: string, fb: number) => {
    const el = root.querySelector(`#${idPrefix}-${id}`) as HTMLInputElement | null;
    if (!el) return fb;
    const v = Number(el.value);
    return Number.isFinite(v) ? v : fb;
  };
  const sel = (id: string) => (root.querySelector(`#${idPrefix}-${id}`) as HTMLSelectElement | null)?.value;
  return {
    infiniteGold: checked("inf-gold") ?? base.infiniteGold,
    infiniteTroops: checked("inf-troops") ?? base.infiniteTroops,
    instantBuild: checked("inst-build") ?? base.instantBuild,
    randomSpawn: checked("rand-spawn") ?? base.randomSpawn,
    winThresholdPct: Math.max(10, Math.min(99, Math.round(num("win", base.winThresholdPct)))),
    goldMultiplier: Math.max(0.5, Math.min(100, num("gmult", base.goldMultiplier))),
    startingGold: Math.max(0, Math.min(100_000_000, Math.round(num("sgold", base.startingGold)))),
    peaceTimeSec: Math.max(0, Math.min(300, Math.round(num("peace", base.peaceTimeSec)))),
    disableAlliances: checked("no-ally") ?? base.disableAlliances,
    disableNukes: checked("no-nukes") ?? base.disableNukes,
    disableSams: checked("no-sams") ?? base.disableSams,
    waterNukes: checked("water-nukes") ?? base.waterNukes,
    doomsdayEnabled: checked("doomsday") ?? base.doomsdayEnabled,
    doomsdaySpeed: (sel("doom-spd") as DoomsdaySpeed | undefined) ?? base.doomsdaySpeed,
    overtimeEnabled: checked("overtime") ?? base.overtimeEnabled,
    overtimeStartMin: Math.max(1, Math.min(120, Math.round(num("ot-min", base.overtimeStartMin)))),
  };
}

export class HudView {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private settings: UserSettings;

  private startOverlay: HTMLDivElement;
  private spawnBanner: HTMLDivElement;
  private connBanner: HTMLDivElement;
  private topLeft: HTMLDivElement;
  private topRight: HTMLDivElement;
  private bottomHud: HTMLDivElement;
  private selUnitBar: HTMLDivElement;
  private tooltip: HTMLDivElement;
  private creditsPopover: HTMLDivElement;
  private diploPopover: HTMLDivElement;
  private chatPopover: HTMLDivElement;
  private allianceToast: HTMLDivElement;
  private infoToast: HTMLDivElement;
  private endOverlay: HTMLDivElement;
  private errorToast: HTMLDivElement;

  private startTab: "solo" | "mp" = "solo";
  private roomState: RoomStatePayload | null = null;
  private selfClientID = "";

  private troopsEl!: HTMLSpanElement;
  private goldEl!: HTMLSpanElement;
  private landEl!: HTMLSpanElement;
  private rulesChipsEl!: HTMLDivElement;
  private opsPanelEl!: HTMLDivElement;
  private pauseBtn!: HTMLButtonElement;
  private chatBtn!: HTMLButtonElement;
  private boatBtn!: HTMLButtonElement;
  private cloudsBtn!: HTMLButtonElement;
  private lightingBtn!: HTMLButtonElement;
  private sfxBtn!: HTMLButtonElement;
  private lbTeamsEl!: HTMLDivElement;
  private lbListEl!: HTMLDivElement;
  private lbVisible = true;
  private ratioSlider!: HTMLInputElement;
  private ratioValEl!: HTMLSpanElement;
  private buildButtons = {} as Record<BuildableKind, HTMLButtonElement>;
  private activeBuild: BuildableKind | null = null;
  private boatMode = false;
  private cloudSource: "live" | "static" | "loading" = "loading";
  private latestHud: HudSnapshot | null = null;
  private ownedBoats: UnitSummary[] = [];
  private diploTargetID: string | null = null;
  private infoToastTimer: number | null = null;
  private errorToastTimer: number | null = null;
  private chatOpen = false;
  private embargoAllActive = false;

  constructor(root: HTMLElement, initialSettings: UserSettings, callbacks: HudCallbacks) {
    this.root = root;
    this.settings = { ...initialSettings, rules: { ...initialSettings.rules } };
    this.callbacks = callbacks;

    this.startOverlay = document.createElement("div");
    this.spawnBanner = document.createElement("div");
    this.connBanner = document.createElement("div");
    this.topLeft = document.createElement("div");
    this.topRight = document.createElement("div");
    this.bottomHud = document.createElement("div");
    this.selUnitBar = document.createElement("div");
    this.tooltip = document.createElement("div");
    this.creditsPopover = document.createElement("div");
    this.diploPopover = document.createElement("div");
    this.chatPopover = document.createElement("div");
    this.allianceToast = document.createElement("div");
    this.infoToast = document.createElement("div");
    this.endOverlay = document.createElement("div");
    this.errorToast = document.createElement("div");

    const urlRoom = new URLSearchParams(window.location.search).get("room");
    if (urlRoom) this.startTab = "mp";

    this.renderStartOverlay();
    this.buildActiveHud();
    this.buildTooltipAndPopovers();
    this.root.append(
      this.startOverlay,
      this.spawnBanner,
      this.connBanner,
      this.topLeft,
      this.topRight,
      this.bottomHud,
      this.selUnitBar,
      this.tooltip,
      this.creditsPopover,
      this.diploPopover,
      this.chatPopover,
      this.allianceToast,
      this.infoToast,
      this.endOverlay,
      this.errorToast,
    );

    this.setMode("start");
  }

  public setSelfClientID(id: string): void {
    this.selfClientID = id;
  }

  public setRoomState(state: RoomStatePayload | null): void {
    this.roomState = state;
    if (state) this.startTab = "mp";
    this.renderStartOverlay();
  }

  public setConnectionBanner(text: string | null): void {
    if (!text) {
      this.connBanner.style.display = "none";
      return;
    }
    this.connBanner.textContent = text;
    this.connBanner.style.display = "block";
  }

  public setBoatMode(active: boolean): void {
    this.boatMode = active;
    this.boatBtn?.classList.toggle("is-active", active);
  }

  public toggleChat(): void {
    this.chatOpen = !this.chatOpen;
    if (this.chatOpen) this.renderQuickChat();
    else this.chatPopover.style.display = "none";
    this.chatBtn?.classList.toggle("is-active", this.chatOpen);
  }

  private renderStartOverlay(): void {
    this.startOverlay.className = "start-overlay";
    const urlRoom = (new URLSearchParams(window.location.search).get("room") ?? "").toUpperCase();

    if (this.roomState) {
      const rs = this.roomState;
      const isHost = rs.hostClientID === this.selfClientID;
      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${rs.roomCode}`;
      const playersHtml = rs.players
        .map((p) => {
          const badges = [
            p.isHost ? "👑" : "",
            rs.config.gameMode === "Teams" && p.teamIndex !== null ? `T${p.teamIndex + 1}` : "",
            !p.connected ? "offline" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return `<div class="lobby-player"><span>${escapeHtml(p.username)}</span><span style="color:var(--text-muted);font-size:11px">${escapeHtml(badges)}</span></div>`;
        })
        .join("");

      this.startOverlay.innerHTML = `
        <div class="start-card">
          <div>
            <div class="brand-title">Three<span>Front</span></div>
            <div class="brand-sub">Multiplayer Lobby · Up to ${rs.config.maxPlayers} players</div>
          </div>
          <div class="lobby-room-bar">
            <span>Room <span class="lobby-code">${escapeHtml(rs.roomCode)}</span></span>
            <button id="tf-copy-invite" class="icon-btn" style="padding:4px 8px;font-size:11px">Copy Link</button>
          </div>
          <div class="lobby-players">${playersHtml || `<div style="color:var(--text-muted);font-size:12px">Connecting...</div>`}</div>
          ${
            rs.config.gameMode === "Teams"
              ? `<div class="field"><label for="tf-my-team">Your Team</label><select id="tf-my-team">${Array.from(
                  { length: rs.config.teamCount },
                  (_, i) => `<option value="${i}">Team ${i + 1}</option>`,
                ).join("")}</select></div>`
              : ""
          }
          ${
            isHost
              ? `<div class="field-grid">
                  <div class="field"><label for="tf-mp-mode">Mode</label><select id="tf-mp-mode"><option value="FFA">FFA</option><option value="Teams">Teams</option></select></div>
                  <div class="field"><label for="tf-mp-teams">Teams</label><select id="tf-mp-teams"><option value="2">2</option><option value="3">3</option><option value="4">4</option></select></div>
                  <div class="field"><label for="tf-mp-diff">Difficulty</label>
                    <select id="tf-mp-diff">
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                      <option value="Impossible">Impossible</option>
                    </select>
                  </div>
                  <div class="field full"><label for="tf-mp-mapsize">Map Size</label>
                    <select id="tf-mp-mapsize">
                      <option value="compact">${MAP_SIZE_INFO.compact.label}</option>
                      <option value="large">${MAP_SIZE_INFO.large.label}</option>
                      <option value="huge">${MAP_SIZE_INFO.huge.label}</option>
                    </select>
                  </div>
                  <div class="field"><label for="tf-mp-nations">Nations</label><input id="tf-mp-nations" type="number" min="0" max="26" value="${rs.config.nationCount}" /></div>
                  <div class="field"><label for="tf-mp-bots">Bots</label><input id="tf-mp-bots" type="number" min="0" max="100" value="${rs.config.botCount}" /></div>
                </div>
                ${renderRulesControls(rs.config, "mp", false)}
                <button id="tf-mp-start" class="btn-primary">START MATCH</button>`
              : `${renderRulesControls(rs.config, "mp", true)}
                 <div class="start-foot">Waiting for host to start match...</div>`
          }
          <button id="tf-mp-leave" class="icon-btn" style="width:100%">Leave Room</button>
        </div>
      `;

      this.startOverlay.querySelector("#tf-copy-invite")?.addEventListener("click", () => {
        void navigator.clipboard?.writeText(inviteUrl);
        this.showInfo("Invite link copied!");
      });
      this.startOverlay.querySelector("#tf-mp-leave")?.addEventListener("click", () => {
        this.callbacks.onLeaveRoom();
      });
      const teamSel = this.startOverlay.querySelector("#tf-my-team") as HTMLSelectElement | null;
      if (teamSel) {
        const me = rs.players.find((p) => p.clientID === this.selfClientID);
        if (me?.teamIndex !== null && me?.teamIndex !== undefined) teamSel.value = String(me.teamIndex);
        teamSel.addEventListener("change", () => this.callbacks.onSetTeam(Number(teamSel.value)));
      }
      if (isHost) {
        const modeSel = this.startOverlay.querySelector("#tf-mp-mode") as HTMLSelectElement;
        const teamsSel = this.startOverlay.querySelector("#tf-mp-teams") as HTMLSelectElement;
        const diffSel = this.startOverlay.querySelector("#tf-mp-diff") as HTMLSelectElement;
        const sizeSel = this.startOverlay.querySelector("#tf-mp-mapsize") as HTMLSelectElement;
        const botsInp = this.startOverlay.querySelector("#tf-mp-bots") as HTMLInputElement;
        const nationsInp = this.startOverlay.querySelector("#tf-mp-nations") as HTMLInputElement;
        modeSel.value = rs.config.gameMode;
        teamsSel.value = String(rs.config.teamCount);
        diffSel.value = rs.config.difficulty;
        sizeSel.value = rs.config.mapSize;

        const push = () =>
          this.callbacks.onUpdateRoomConfig({
            ...readRulesControls(this.startOverlay, "mp", rs.config),
            mapSize: sizeSel.value as MapSizePreset,
            gameMode: modeSel.value as RoomGameMode,
            teamCount: Number(teamsSel.value) as 2 | 3 | 4,
            difficulty: diffSel.value as DifficultyName,
            botCount: Math.max(0, Math.min(100, Math.round(Number(botsInp.value) || 0))),
            nationCount: Math.max(0, Math.min(26, Math.round(Number(nationsInp.value) || 0))),
          });

        modeSel.addEventListener("change", push);
        teamsSel.addEventListener("change", push);
        diffSel.addEventListener("change", push);
        sizeSel.addEventListener("change", push);
        botsInp.addEventListener("change", push);
        nationsInp.addEventListener("change", push);
        this.startOverlay.querySelectorAll("[id^='mp-']").forEach((el) => {
          if (el.id.startsWith("tf-")) return;
          el.addEventListener("change", push);
        });
        this.startOverlay.querySelector("#tf-mp-start")?.addEventListener("click", () => {
          this.callbacks.onStartRoomGame();
        });
      }
      return;
    }

    this.startOverlay.innerHTML = `
      <div class="start-card">
        <div>
          <div class="brand-title">Three<span>Front</span></div>
          <div class="brand-sub">3D Earth conquest · OpenFrontIO engine</div>
        </div>
        <div class="mode-tabs">
          <button id="tf-tab-solo" class="mode-tab${this.startTab === "solo" ? " is-active" : ""}">Solo</button>
          <button id="tf-tab-mp" class="mode-tab${this.startTab === "mp" ? " is-active" : ""}">Multiplayer</button>
        </div>
        <div class="field">
          <label for="tf-username">Name</label>
          <input id="tf-username" type="text" maxlength="20" value="${escapeAttr(this.settings.username)}" />
        </div>
        ${
          this.startTab === "solo"
            ? `<div class="field-grid">
                <div class="field full">
                  <label for="tf-mapsize">Map Size</label>
                  <select id="tf-mapsize">
                    <option value="compact">${MAP_SIZE_INFO.compact.label}</option>
                    <option value="large">${MAP_SIZE_INFO.large.label}</option>
                    <option value="huge">${MAP_SIZE_INFO.huge.label}</option>
                  </select>
                </div>
                <div class="field">
                  <label for="tf-diff">Difficulty</label>
                  <select id="tf-diff">
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                    <option value="Impossible">Impossible</option>
                  </select>
                </div>
                <div class="field">
                  <label for="tf-bots">Bots</label>
                  <input id="tf-bots" type="number" min="0" max="120" value="${this.settings.botCount}" />
                </div>
                <div class="field">
                  <label for="tf-nations">Nations</label>
                  <input id="tf-nations" type="number" min="0" max="26" value="${this.settings.nationCount}" />
                </div>
                <div class="field">
                  <label for="tf-live-clouds">Clouds</label>
                  <select id="tf-live-clouds">
                    <option value="live">Live (fallback)</option>
                    <option value="static">Static bundled</option>
                  </select>
                </div>
              </div>
              ${renderRulesControls(this.settings.rules, "solo", false)}
              <button id="tf-play-btn" class="btn-primary">PLAY</button>`
            : `<button id="tf-create-room" class="btn-primary">Create Room</button>
              <div class="field-grid" style="grid-template-columns:1fr auto">
                <input id="tf-room-code" type="text" maxlength="8" placeholder="ROOM CODE" value="${escapeAttr(urlRoom)}" style="text-transform:uppercase;letter-spacing:0.08em" />
                <button id="tf-join-room" class="icon-btn">Join</button>
              </div>
              <div class="start-foot">Invite-link lobbies (Cloudflare Free Tier · max 16 players)</div>`
        }
        <div class="start-foot">Full parity: Warships · Rails · Nukes/MIRV · SAM · Alliances · Chill Rules</div>
      </div>
    `;

    this.startOverlay.querySelector("#tf-tab-solo")?.addEventListener("click", () => {
      this.startTab = "solo";
      this.renderStartOverlay();
    });
    this.startOverlay.querySelector("#tf-tab-mp")?.addEventListener("click", () => {
      this.startTab = "mp";
      this.renderStartOverlay();
    });

    const readName = () => {
      const el = this.startOverlay.querySelector("#tf-username") as HTMLInputElement | null;
      this.settings.username = el?.value.trim().slice(0, 20) || "Commander";
      return this.settings.username;
    };

    if (this.startTab === "solo") {
      const diffEl = this.startOverlay.querySelector("#tf-diff") as HTMLSelectElement;
      const sizeEl = this.startOverlay.querySelector("#tf-mapsize") as HTMLSelectElement;
      const cloudEl = this.startOverlay.querySelector("#tf-live-clouds") as HTMLSelectElement;
      diffEl.value = this.settings.difficulty;
      sizeEl.value = this.settings.rules.mapSize;
      cloudEl.value = this.settings.liveClouds ? "live" : "static";
      this.startOverlay.querySelector("#tf-play-btn")?.addEventListener("click", () => {
        readName();
        const botsInput = this.startOverlay.querySelector("#tf-bots") as HTMLInputElement;
        const nationsInput = this.startOverlay.querySelector("#tf-nations") as HTMLInputElement;
        const rulesPatch = readRulesControls(this.startOverlay, "solo", this.settings.rules);
        this.settings = {
          ...this.settings,
          difficulty: diffEl.value as DifficultyName,
          botCount: Math.max(0, Math.min(120, Math.round(Number(botsInput.value) || 0))),
          nationCount: Math.max(0, Math.min(26, Math.round(Number(nationsInput.value) || 0))),
          liveClouds: cloudEl.value === "live",
          rules: {
            ...this.settings.rules,
            ...rulesPatch,
            mapSize: sizeEl.value as MapSizePreset,
          },
        };
        this.callbacks.onStartSolo({ ...this.settings, rules: { ...this.settings.rules } });
      });
    } else {
      this.startOverlay.querySelector("#tf-create-room")?.addEventListener("click", () => {
        readName();
        this.callbacks.onCreateRoom({ ...this.settings, rules: { ...this.settings.rules } });
      });
      this.startOverlay.querySelector("#tf-join-room")?.addEventListener("click", () => {
        readName();
        const codeEl = this.startOverlay.querySelector("#tf-room-code") as HTMLInputElement;
        const code = codeEl.value.trim().toUpperCase();
        if (code.length < 4) {
          this.showError("Enter a valid 4-8 character room code.");
          return;
        }
        this.callbacks.onJoinRoom(code, { ...this.settings, rules: { ...this.settings.rules } });
      });
    }
  }

  private buildActiveHud(): void {
    this.spawnBanner.className = "panel spawn-banner";
    this.spawnBanner.textContent = "Click any land tile on Earth (including Antarctica) to deploy";
    this.connBanner.className = "panel conn-banner";
    this.connBanner.style.display = "none";

    // Top-left
    this.topLeft.className = "hud-top-left";
    const statsBar = document.createElement("div");
    statsBar.className = "panel stats-bar";
    statsBar.innerHTML = `
      <div class="stat"><span class="stat-label">Troops</span><span class="stat-value" id="tf-troops">0</span></div>
      <div class="stat"><span class="stat-label">Gold</span><span class="stat-value" id="tf-gold">0</span></div>
      <div class="stat"><span class="stat-label">Land</span><span class="stat-value" id="tf-land">0.0%</span></div>
    `;
    this.troopsEl = statsBar.querySelector("#tf-troops")!;
    this.goldEl = statsBar.querySelector("#tf-gold")!;
    this.landEl = statsBar.querySelector("#tf-land")!;

    const actionRow = document.createElement("div");
    actionRow.className = "action-row";
    actionRow.style.flexWrap = "wrap";
    this.pauseBtn = makeBtn("Pause", () => this.callbacks.onTogglePause());
    const homeBtn = makeBtn("Home", () => this.callbacks.onFocusHome());
    this.chatBtn = makeBtn("Chat", () => this.toggleChat());
    const restartBtn = makeBtn("Menu", () => this.callbacks.onRestart());
    actionRow.append(this.pauseBtn, homeBtn, this.chatBtn, restartBtn);

    this.rulesChipsEl = document.createElement("div");
    this.rulesChipsEl.className = "rules-chips";

    this.opsPanelEl = document.createElement("div");
    this.opsPanelEl.className = "panel ops-panel";
    this.opsPanelEl.style.display = "none";

    this.topLeft.append(statsBar, actionRow, this.rulesChipsEl, this.opsPanelEl);

    // Top-right
    this.topRight.className = "hud-top-right";
    const toggles = document.createElement("div");
    toggles.className = "toggle-strip";
    this.cloudsBtn = makeBtn("Clouds", () => this.callbacks.onToggleClouds());
    this.lightingBtn = makeBtn("Day/Night", () => this.callbacks.onToggleDayNight());
    this.sfxBtn = makeBtn("SFX", () => this.callbacks.onToggleSfx());
    const creditsBtn = makeBtn("Credits", () => {
      const hidden = this.creditsPopover.style.display === "none";
      this.creditsPopover.style.display = hidden ? "block" : "none";
    });
    toggles.append(this.cloudsBtn, this.lightingBtn, this.sfxBtn, creditsBtn);

    const lbPanel = document.createElement("div");
    lbPanel.className = "panel leaderboard";
    const lbHead = document.createElement("div");
    lbHead.className = "lb-header";
    const lbTitle = document.createElement("span");
    lbTitle.textContent = "Leaderboard";
    const lbActions = document.createElement("div");
    lbActions.style.display = "flex";
    lbActions.style.gap = "4px";
    const embAllBtn = makeBtn("Emb All", () => {
      this.embargoAllActive = !this.embargoAllActive;
      embAllBtn.classList.toggle("is-active", this.embargoAllActive);
      this.callbacks.onEmbargoAll(this.embargoAllActive ? "start" : "stop");
    });
    embAllBtn.style.padding = "2px 6px";
    embAllBtn.style.fontSize = "10px";
    const lbToggle = makeBtn("Hide", () => {
      this.lbVisible = !this.lbVisible;
      this.lbListEl.style.display = this.lbVisible ? "flex" : "none";
      this.lbTeamsEl.style.display = this.lbVisible && this.lbTeamsEl.childElementCount > 0 ? "flex" : "none";
      lbToggle.textContent = this.lbVisible ? "Hide" : "Show";
    });
    lbToggle.style.padding = "2px 6px";
    lbToggle.style.fontSize = "10px";
    lbActions.append(embAllBtn, lbToggle);
    this.lbTeamsEl = document.createElement("div");
    this.lbTeamsEl.className = "team-totals";
    this.lbTeamsEl.style.display = "none";
    this.lbListEl = document.createElement("div");
    this.lbListEl.style.display = "flex";
    this.lbListEl.style.flexDirection = "column";
    this.lbListEl.style.gap = "4px";
    lbHead.append(lbTitle, lbActions);
    lbPanel.append(lbHead, this.lbTeamsEl, this.lbListEl);

    this.topRight.append(toggles, lbPanel);

    // Bottom attack ratio + Boat Mode (touch friendly!) + full 10-item build strip
    this.bottomHud.className = "hud-bottom";
    const controlsRow = document.createElement("div");
    controlsRow.className = "bottom-controls";

    const ratioPanel = document.createElement("div");
    ratioPanel.className = "panel ratio-panel";
    const rLabel = document.createElement("span");
    rLabel.className = "ratio-label";
    rLabel.textContent = "Ratio";
    this.ratioSlider = document.createElement("input");
    this.ratioSlider.type = "range";
    this.ratioSlider.min = "1";
    this.ratioSlider.max = "100";
    this.ratioSlider.value = String(Math.round(this.settings.attackRatio * 100));
    this.ratioValEl = document.createElement("span");
    this.ratioValEl.className = "ratio-value";
    this.ratioValEl.textContent = `${this.ratioSlider.value}%`;
    this.ratioSlider.addEventListener("input", () => {
      const pct = Number(this.ratioSlider.value);
      this.ratioValEl.textContent = `${pct}%`;
      this.settings.attackRatio = pct / 100;
      this.callbacks.onRatioChange(this.settings.attackRatio);
    });
    this.boatBtn = makeBtn("Boat", () => this.callbacks.onToggleBoatMode());
    this.boatBtn.style.padding = "4px 8px";
    this.boatBtn.style.fontSize = "11px";
    ratioPanel.append(rLabel, this.ratioSlider, this.ratioValEl, this.boatBtn);

    const buildBar = document.createElement("div");
    buildBar.className = "panel build-bar";
    for (const kind of ALL_BUILDABLES) {
      const meta = BUILD_META[kind];
      const b = document.createElement("button");
      b.className = "build-btn";
      b.innerHTML = `<span class="build-key">${meta.key}</span><span>${meta.label}</span><span class="build-cost">—</span><span class="build-meta-badge" style="display:none"></span>`;
      b.addEventListener("click", () => {
        if (b.disabled) return;
        const next = this.activeBuild === kind ? null : kind;
        this.setActiveBuild(next);
        this.callbacks.onSelectBuild(next);
      });
      this.buildButtons[kind] = b;
      buildBar.appendChild(b);
    }

    controlsRow.append(ratioPanel, buildBar);

    const hints = document.createElement("div");
    hints.className = "key-hints";
    hints.textContent =
      "1-0: build · B: boat mode · Q: chat · H: home · R-click: boat/move ship · Esc: cancel · R: reset · C/L: clouds/lighting";
    this.bottomHud.append(controlsRow, hints);

    this.syncToggles(this.settings.showClouds, this.settings.showDayNight, this.settings.sfxEnabled);
  }

  private buildTooltipAndPopovers(): void {
    this.selUnitBar.className = "panel sel-unit-bar";
    this.selUnitBar.style.display = "none";

    this.tooltip.className = "hover-tooltip";
    this.tooltip.style.display = "none";

    this.creditsPopover.className = "panel credits-popover";
    this.creditsPopover.style.display = "none";
    this.creditsPopover.innerHTML = `
      <strong>ThreeFront</strong> · AGPL-3.0<br/>
      Source code: <a href="https://github.com/EbParsa/ThreeFront" target="_blank" rel="noreferrer">github.com/EbParsa/ThreeFront</a> (AGPL v3)<br/>
      Simulation: <a href="https://github.com/openfrontio/openfrontio" target="_blank" rel="noreferrer">OpenFrontIO</a> (AGPL v3)<br/>
      Textures: <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">Solar System Scope</a> (CC BY 4.0)<br/>
      Clouds: <a href="https://github.com/matteason/live-cloud-maps" target="_blank" rel="noreferrer">matteason/live-cloud-maps</a> (CC0)<br/>
      <em>Contains modified EUMETSAT data.</em> Base imagery: NASA.
    `;

    this.diploPopover.className = "panel diplo-popover";
    this.diploPopover.style.display = "none";

    this.chatPopover.className = "panel chat-popover";
    this.chatPopover.style.display = "none";

    this.allianceToast.className = "panel alliance-toast";
    this.allianceToast.style.display = "none";

    this.infoToast.className = "panel hud-toast";
    this.infoToast.style.display = "none";

    this.endOverlay.className = "end-overlay";
    this.endOverlay.style.display = "none";

    this.errorToast.className = "panel error-toast";
    this.errorToast.style.display = "none";
  }

  public setMode(mode: "start" | "playing" | "end"): void {
    this.startOverlay.style.display = mode === "start" ? "flex" : "none";
    const active = mode === "playing";
    this.topLeft.style.display = active ? "flex" : "none";
    this.topRight.style.display = active ? "flex" : "none";
    this.bottomHud.style.display = active ? "flex" : "none";
    if (!active) {
      this.spawnBanner.style.display = "none";
      this.tooltip.style.display = "none";
      this.creditsPopover.style.display = "none";
      this.diploPopover.style.display = "none";
      this.chatPopover.style.display = "none";
      this.selUnitBar.style.display = "none";
      this.allianceToast.style.display = "none";
      this.chatOpen = false;
      this.diploTargetID = null;
    }
    this.endOverlay.style.display = mode === "end" ? "flex" : "none";
  }

  public syncToggles(showClouds: boolean, showDayNight: boolean, sfxEnabled = this.settings.sfxEnabled): void {
    this.settings.showClouds = showClouds;
    this.settings.showDayNight = showDayNight;
    this.settings.sfxEnabled = sfxEnabled;
    this.cloudsBtn.classList.toggle("is-active", showClouds);
    const srcTag =
      this.cloudSource === "live" ? " · Live" : this.cloudSource === "static" ? " · Static" : "";
    this.cloudsBtn.textContent = `Clouds${showClouds ? srcTag : " Off"}`;
    this.lightingBtn.classList.toggle("is-active", showDayNight);
    this.lightingBtn.textContent = showDayNight ? "Day/Night" : "Full Lit";
    this.sfxBtn.classList.toggle("is-active", sfxEnabled);
    this.sfxBtn.textContent = sfxEnabled ? "SFX On" : "Muted";
  }

  public setCloudSource(source: "live" | "static"): void {
    this.cloudSource = source;
    this.syncToggles(this.settings.showClouds, this.settings.showDayNight, this.settings.sfxEnabled);
  }

  public setActiveBuild(kind: BuildableKind | null): void {
    this.activeBuild = kind;
    for (const k of ALL_BUILDABLES) {
      this.buildButtons[k]?.classList.toggle("is-active", k === kind);
    }
  }

  public setSelectedUnit(unit: UnitSummary | null, warshipCount = 0): void {
    if (warshipCount > 0) {
      this.selUnitBar.style.display = "flex";
      this.selUnitBar.innerHTML = `
        <span><strong>${warshipCount} Warship${warshipCount > 1 ? "s" : ""}</strong> selected · click ocean to move</span>
        <button id="tf-sel-clear" class="icon-btn" style="padding:3px 8px;font-size:11px">Clear</button>
      `;
      this.selUnitBar.querySelector("#tf-sel-clear")?.addEventListener("click", () => {
        this.callbacks.onClearSelection();
      });
      return;
    }
    if (!unit) {
      this.selUnitBar.style.display = "none";
      return;
    }
    const canUpgrade = UPGRADABLE_KINDS.has(unit.type) && !unit.underConstruction;
    this.selUnitBar.style.display = "flex";
    this.selUnitBar.innerHTML = `
      <span><strong>${escapeHtml(unit.type)}</strong> L${unit.level}</span>
      ${canUpgrade ? `<button id="tf-sel-upg" class="icon-btn is-active" style="padding:3px 8px;font-size:11px">Upgrade</button>` : ""}
      <button id="tf-sel-del" class="icon-btn" style="padding:3px 8px;font-size:11px;color:var(--danger)">Demolish</button>
      <button id="tf-sel-clear" class="icon-btn" style="padding:3px 8px;font-size:11px">✕</button>
    `;
    this.selUnitBar.querySelector("#tf-sel-upg")?.addEventListener("click", () => {
      this.callbacks.onUpgradeUnit(unit);
    });
    this.selUnitBar.querySelector("#tf-sel-del")?.addEventListener("click", () => {
      this.callbacks.onDemolishUnit(unit);
    });
    this.selUnitBar.querySelector("#tf-sel-clear")?.addEventListener("click", () => {
      this.callbacks.onClearSelection();
    });
  }

  public setOwnedBoats(boats: UnitSummary[]): void {
    this.ownedBoats = boats;
    this.renderOps();
  }

  private renderOps(): void {
    const attacks = this.latestHud?.outgoingAttacks ?? [];
    if (attacks.length === 0 && this.ownedBoats.length === 0) {
      this.opsPanelEl.style.display = "none";
      return;
    }
    this.opsPanelEl.style.display = "flex";
    this.opsPanelEl.innerHTML = `<div class="lb-header"><span>Active Ops</span><span>${attacks.length + this.ownedBoats.length}</span></div>`;
    for (const a of attacks.slice(0, 4)) {
      const row = document.createElement("div");
      row.className = "ops-row";
      row.innerHTML = `<span class="ops-name" style="color:${a.targetColor}">⚔ ${escapeHtml(a.targetName)} (${fmtNum(a.troops)})</span>`;
      const btn = makeBtn(a.retreating ? "…" : "Retreat", () => this.callbacks.onCancelAttack(a.id));
      btn.style.padding = "2px 6px";
      btn.style.fontSize = "10px";
      btn.disabled = a.retreating;
      row.appendChild(btn);
      this.opsPanelEl.appendChild(row);
    }
    for (const boat of this.ownedBoats.slice(0, 3)) {
      const row = document.createElement("div");
      row.className = "ops-row";
      row.innerHTML = `<span class="ops-name">⛵ Boat (${fmtNum(boat.troops)})</span>`;
      const btn = makeBtn(boat.isRetreating ? "…" : "Recall", () => this.callbacks.onCancelBoat(boat.id));
      btn.style.padding = "2px 6px";
      btn.style.fontSize = "10px";
      btn.disabled = Boolean(boat.isRetreating);
      row.appendChild(btn);
      this.opsPanelEl.appendChild(row);
    }
  }

  private renderQuickChat(): void {
    this.chatPopover.style.display = "flex";
    const cats = ["Greet", "Help", "Attack", "Warnings"] as const;
    this.chatPopover.innerHTML = `
      <div class="diplo-head">
        <span>Quick Chat</span>
        <button id="tf-chat-close" class="icon-btn" style="padding:2px 6px;font-size:10px">✕</button>
      </div>
      ${cats
        .map(
          (cat) => `
        <div class="chat-cat">${cat}</div>
        <div class="chat-grid">${QUICK_CHAT_ITEMS.filter((i) => i.category === cat)
          .map((i) => `<button class="icon-btn" style="padding:3px 7px;font-size:10px" data-qc="${i.key}">${escapeHtml(i.label)}</button>`)
          .join("")}</div>
      `,
        )
        .join("")}
    `;
    this.chatPopover.querySelector("#tf-chat-close")?.addEventListener("click", () => {
      this.toggleChat();
    });
    this.chatPopover.querySelectorAll("[data-qc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-qc");
        if (key) this.callbacks.onQuickChat(key, "*");
        this.toggleChat();
      });
    });
  }

  private updateBuildCosts(costs: BuildCosts, gold: number, hud: HudSnapshot): void {
    const infGold = hud.rulesSummary.includes("∞ Gold");
    for (const k of ALL_BUILDABLES) {
      const btn = this.buildButtons[k];
      if (!btn) continue;
      const disabled = hud.disabledUnits.includes(k);
      btn.disabled = disabled;
      btn.classList.toggle("is-disabled", disabled);
      const costEl = btn.querySelector(".build-cost") as HTMLSpanElement;
      const cost = costs[k];
      costEl.textContent = disabled ? "OFF" : infGold ? "∞" : fmtNum(cost);
      btn.classList.toggle("is-unaffordable", !disabled && !infGold && gold < cost);

      const badge = btn.querySelector(".build-meta-badge") as HTMLSpanElement;
      if (!disabled && NUKE_BUILDABLES.has(k)) {
        if (hud.siloTotalCount === 0) {
          badge.textContent = "No Silo";
          badge.style.display = "inline";
        } else if (hud.siloReadyCount > 0) {
          badge.textContent = `${hud.siloReadyCount}/${hud.siloTotalCount}`;
          badge.style.display = "inline";
        } else {
          badge.textContent = `${hud.siloNextReadySec}s`;
          badge.style.display = "inline";
        }
      } else {
        badge.style.display = "none";
      }
    }
  }

  public openDiplomacy(player: PlayerSummary): void {
    if (player.isSelf) return;
    this.diploTargetID = player.id;
    this.renderDiplomacy();
  }

  private renderDiplomacy(): void {
    if (!this.diploTargetID || !this.latestHud) {
      this.diploPopover.style.display = "none";
      return;
    }
    const target = this.latestHud.players.find((p) => p.id === this.diploTargetID);
    const self = this.latestHud.self;
    if (!target || !self || !target.isAlive) {
      this.diploTargetID = null;
      this.diploPopover.style.display = "none";
      return;
    }
    const isAlly = self.allyIDs.includes(target.id);
    const isEmbargo = target.embargoedBySelf;

    this.diploPopover.style.display = "flex";
    this.diploPopover.innerHTML = `
      <div class="diplo-head">
        <span style="color:${target.color}">${escapeHtml(target.displayName)}${target.isTraitor ? " ⚠️" : ""}</span>
        <button id="tf-diplo-close" class="icon-btn" style="padding:2px 6px;font-size:10px">✕</button>
      </div>
      <div style="font-size:11px;color:var(--text-muted)">Troops ${fmtNum(target.troops)} · Gold ${fmtNum(target.gold)}</div>
      <div class="diplo-grid">
        ${
          isAlly
            ? `<button class="icon-btn" data-d="extend">Extend Ally</button><button class="icon-btn" data-d="break" style="color:var(--danger)">Break Ally</button>`
            : `<button class="icon-btn" data-d="ally">Request Ally</button><button class="icon-btn" data-d="target">Target</button>`
        }
        <button class="icon-btn" data-d="donate_gold">Send 100K</button>
        <button class="icon-btn" data-d="donate_troops">Send 25%</button>
        <button class="icon-btn" data-d="embargo" style="grid-column:1 / -1">${isEmbargo ? "Lift Embargo" : "Embargo Trade"}</button>
      </div>
      <div class="emoji-row">${QUICK_EMOJIS.map((em) => `<button class="emoji-btn" data-em="${em}">${em}</button>`).join("")}</div>
    `;
    this.diploPopover.querySelector("#tf-diplo-close")?.addEventListener("click", () => {
      this.diploTargetID = null;
      this.diploPopover.style.display = "none";
    });
    this.diploPopover.querySelectorAll("[data-d]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.getAttribute("data-d") as
          | "ally" | "extend" | "break" | "donate_gold" | "donate_troops" | "embargo" | "target";
        this.callbacks.onDiplomacyAction(act, target.id);
      });
    });
    this.diploPopover.querySelectorAll("[data-em]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const em = btn.getAttribute("data-em") ?? "👋";
        this.callbacks.onDiplomacyAction("emoji", target.id, em);
      });
    });
  }

  public showAllianceRequest(fromID: string, fromName: string): void {
    this.allianceToast.style.display = "flex";
    this.allianceToast.innerHTML = `
      <span><strong>${escapeHtml(fromName)}</strong> requests an alliance</span>
      <button id="tf-ar-yes" class="icon-btn is-active" style="padding:4px 8px">Accept</button>
      <button id="tf-ar-no" class="icon-btn" style="padding:4px 8px">Reject</button>
    `;
    this.allianceToast.querySelector("#tf-ar-yes")?.addEventListener("click", () => {
      this.allianceToast.style.display = "none";
      this.callbacks.onAllianceReply(fromID, true);
    });
    this.allianceToast.querySelector("#tf-ar-no")?.addEventListener("click", () => {
      this.allianceToast.style.display = "none";
      this.callbacks.onAllianceReply(fromID, false);
    });
  }

  public showInfo(message: string): void {
    this.infoToast.textContent = message;
    this.infoToast.style.display = "block";
    if (this.infoToastTimer !== null) window.clearTimeout(this.infoToastTimer);
    this.infoToastTimer = window.setTimeout(() => {
      this.infoToast.style.display = "none";
    }, 3200);
  }

  public update(hud: HudSnapshot): void {
    this.latestHud = hud;
    this.spawnBanner.style.display = hud.inSpawnPhase && !hud.winner ? "block" : "none";
    this.pauseBtn.style.display = hud.isMultiplayer ? "none" : "inline-block";
    this.pauseBtn.textContent = hud.paused ? "Resume" : "Pause";
    this.pauseBtn.classList.toggle("is-active", hud.paused);

    this.rulesChipsEl.innerHTML = hud.rulesSummary
      .map((c) => `<span class="rule-chip">${escapeHtml(c)}</span>`)
      .join("");

    const self = hud.self;
    if (self) {
      this.troopsEl.textContent = hud.rulesSummary.includes("∞ Troops") ? "∞" : fmtNum(self.troops);
      this.goldEl.textContent = hud.rulesSummary.includes("∞ Gold") ? "∞" : fmtNum(self.gold);
      const pct = hud.totalLandAreaUnits > 0 ? (self.areaUnitsOwned / hud.totalLandAreaUnits) * 100 : 0;
      this.landEl.textContent = `${pct.toFixed(1)}%`;
      this.updateBuildCosts(hud.buildCosts, self.gold, hud);
    }

    // Team totals when in Teams mode
    this.lbTeamsEl.innerHTML = "";
    if (hud.teamTotals.length > 0 && this.lbVisible) {
      this.lbTeamsEl.style.display = "flex";
      for (const t of hud.teamTotals) {
        const pct = hud.totalLandAreaUnits > 0 ? (t.areaUnits / hud.totalLandAreaUnits) * 100 : 0;
        const row = document.createElement("div");
        row.className = "lb-row";
        row.innerHTML = `<span class="lb-dot" style="background:${t.color}"></span><span class="lb-name">${escapeHtml(t.team)} (${t.memberCount})</span><span class="lb-pct">${pct.toFixed(1)}%</span>`;
        this.lbTeamsEl.appendChild(row);
      }
    } else {
      this.lbTeamsEl.style.display = "none";
    }

    const top = hud.players.slice(0, 8);
    this.lbListEl.innerHTML = "";
    for (const p of top) {
      const row = document.createElement("div");
      row.className = `lb-row${p.isSelf ? " is-self" : ""}`;
      const dot = document.createElement("span");
      dot.className = "lb-dot";
      dot.style.background = p.color;
      const name = document.createElement("span");
      name.className = "lb-name";
      const allyTag = self?.allyIDs.includes(p.id) ? " 🤝" : "";
      const traitorTag = p.isTraitor ? " ⚠️" : "";
      const teamTag = p.team ? `[${p.team[0]}] ` : "";
      name.textContent = `${teamTag}${p.displayName}${allyTag}${traitorTag}`;
      const pctEl = document.createElement("span");
      pctEl.className = "lb-pct";
      const pct = hud.totalLandAreaUnits > 0 ? (p.areaUnitsOwned / hud.totalLandAreaUnits) * 100 : 0;
      pctEl.textContent = `${pct.toFixed(1)}%`;
      row.append(dot, name, pctEl);
      if (!p.isSelf) {
        row.addEventListener("click", () => this.openDiplomacy(p));
      }
      this.lbListEl.appendChild(row);
    }

    this.renderOps();
    if (this.diploTargetID) this.renderDiplomacy();
    if (hud.winner) this.showEnd(hud.winner.name, hud.winner.isSelf, hud.isMultiplayer);
  }

  public setTooltip(
    text: string | null,
    sub: string | null,
    clientX: number,
    clientY: number,
  ): void {
    if (!text) {
      this.tooltip.style.display = "none";
      return;
    }
    this.tooltip.style.display = "block";
    this.tooltip.style.left = `${clientX}px`;
    this.tooltip.style.top = `${clientY}px`;
    this.tooltip.innerHTML = "";
    this.tooltip.appendChild(document.createTextNode(text));
    if (sub) {
      const sp = document.createElement("span");
      sp.textContent = ` · ${sub}`;
      this.tooltip.appendChild(sp);
    }
  }

  public showError(message: string): void {
    this.errorToast.textContent = message;
    this.errorToast.style.display = "block";
    if (this.errorToastTimer !== null) window.clearTimeout(this.errorToastTimer);
    this.errorToastTimer = window.setTimeout(() => {
      this.errorToast.style.display = "none";
    }, 5200);
  }

  private showEnd(winnerName: string, isSelf: boolean, isMultiplayer: boolean): void {
    this.setMode("end");
    const isHost = isMultiplayer && this.roomState?.hostClientID === this.selfClientID;
    this.endOverlay.innerHTML = `
      <div class="panel end-card">
        <h2>${isSelf ? "Victory!" : "Match Ended"}</h2>
        <div style="font-size:14px;color:var(--text-muted)">
          ${isSelf ? "You conquered the globe." : `${escapeHtml(winnerName)} conquered the globe.`}
        </div>
        ${isHost ? `<button class="btn-primary" id="tf-rematch-btn">Return to Lobby</button>` : ""}
        <button class="icon-btn" id="tf-again-btn" style="width:100%">Back to Menu</button>
      </div>
    `;
    this.endOverlay.querySelector("#tf-rematch-btn")?.addEventListener("click", () => {
      this.callbacks.onReturnToLobby();
    });
    this.endOverlay.querySelector("#tf-again-btn")?.addEventListener("click", () => {
      this.callbacks.onRestart();
    });
  }
}

function makeBtn(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "icon-btn";
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
