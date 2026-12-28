import type { RoomConfig, RoomGameMode, RoomStatePayload } from "../shared/protocol";
import type {
  BuildableKind,
  BuildCosts,
  DifficultyKey,
  HudSnapshot,
  PlayerSummary,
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
  onTogglePause: () => void;
  onRestart: () => void;
  onRatioChange: (ratio: number) => void;
  onToggleClouds: () => void;
  onToggleDayNight: () => void;
  onToggleSfx: () => void;
  onSelectBuild: (kind: BuildableKind | null) => void;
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

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.floor(n));
}

export class HudView {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private settings: UserSettings;

  private startOverlay: HTMLDivElement;
  private spawnBanner: HTMLDivElement;
  private topLeft: HTMLDivElement;
  private topRight: HTMLDivElement;
  private bottomHud: HTMLDivElement;
  private tooltip: HTMLDivElement;
  private creditsPopover: HTMLDivElement;
  private diploPopover: HTMLDivElement;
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
  private pauseBtn!: HTMLButtonElement;
  private cloudsBtn!: HTMLButtonElement;
  private lightingBtn!: HTMLButtonElement;
  private sfxBtn!: HTMLButtonElement;
  private lbListEl!: HTMLDivElement;
  private lbVisible = true;
  private ratioSlider!: HTMLInputElement;
  private ratioValEl!: HTMLSpanElement;
  private buildButtons = {} as Record<BuildableKind, HTMLButtonElement>;
  private activeBuild: BuildableKind | null = null;
  private cloudSource: "live" | "static" | "loading" = "loading";
  private latestHud: HudSnapshot | null = null;
  private diploTargetID: string | null = null;
  private infoToastTimer: number | null = null;

  constructor(root: HTMLElement, initialSettings: UserSettings, callbacks: HudCallbacks) {
    this.root = root;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;

    this.startOverlay = document.createElement("div");
    this.spawnBanner = document.createElement("div");
    this.topLeft = document.createElement("div");
    this.topRight = document.createElement("div");
    this.bottomHud = document.createElement("div");
    this.tooltip = document.createElement("div");
    this.creditsPopover = document.createElement("div");
    this.diploPopover = document.createElement("div");
    this.allianceToast = document.createElement("div");
    this.infoToast = document.createElement("div");
    this.endOverlay = document.createElement("div");
    this.errorToast = document.createElement("div");

    // Auto-switch to Multiplayer tab when opened with ?room=XXXXXX invite link
    const urlRoom = new URLSearchParams(window.location.search).get("room");
    if (urlRoom) this.startTab = "mp";

    this.renderStartOverlay();
    this.buildActiveHud();
    this.buildTooltipAndPopovers();
    this.root.append(
      this.startOverlay,
      this.spawnBanner,
      this.topLeft,
      this.topRight,
      this.bottomHud,
      this.tooltip,
      this.creditsPopover,
      this.diploPopover,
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
                  <div class="field"><label for="tf-mp-bots">Bots</label><input id="tf-mp-bots" type="number" min="0" max="100" value="${rs.config.botCount}" /></div>
                  <div class="field"><label for="tf-mp-nations">Nations</label><input id="tf-mp-nations" type="number" min="0" max="26" value="${rs.config.nationCount}" /></div>
                </div>
                <button id="tf-mp-start" class="btn-primary">START MATCH</button>`
              : `<div class="start-foot">Waiting for host to start match...</div>`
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
        const botsInp = this.startOverlay.querySelector("#tf-mp-bots") as HTMLInputElement;
        const nationsInp = this.startOverlay.querySelector("#tf-mp-nations") as HTMLInputElement;
        modeSel.value = rs.config.gameMode;
        teamsSel.value = String(rs.config.teamCount);
        const push = () =>
          this.callbacks.onUpdateRoomConfig({
            gameMode: modeSel.value as RoomGameMode,
            teamCount: Number(teamsSel.value) as 2 | 3 | 4,
            botCount: Math.max(0, Math.min(100, Math.round(Number(botsInp.value) || 0))),
            nationCount: Math.max(0, Math.min(26, Math.round(Number(nationsInp.value) || 0))),
          });
        modeSel.addEventListener("change", push);
        teamsSel.addEventListener("change", push);
        botsInp.addEventListener("change", push);
        nationsInp.addEventListener("change", push);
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
              <button id="tf-play-btn" class="btn-primary">PLAY</button>`
            : `<button id="tf-create-room" class="btn-primary">Create Room</button>
              <div class="field-grid" style="grid-template-columns:1fr auto">
                <input id="tf-room-code" type="text" maxlength="8" placeholder="ROOM CODE" value="${escapeAttr(urlRoom)}" style="text-transform:uppercase;letter-spacing:0.08em" />
                <button id="tf-join-room" class="icon-btn">Join</button>
              </div>
              <div class="start-foot">Invite-link beta lobbies (Cloudflare Free Tier · max 16 players)</div>`
        }
        <div class="start-foot">Full parity: Warships · Rails · Nukes/MIRV · SAM · Alliances · SFX</div>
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
      const cloudEl = this.startOverlay.querySelector("#tf-live-clouds") as HTMLSelectElement;
      diffEl.value = this.settings.difficulty;
      cloudEl.value = this.settings.liveClouds ? "live" : "static";
      this.startOverlay.querySelector("#tf-play-btn")?.addEventListener("click", () => {
        readName();
        const botsInput = this.startOverlay.querySelector("#tf-bots") as HTMLInputElement;
        const nationsInput = this.startOverlay.querySelector("#tf-nations") as HTMLInputElement;
        this.settings = {
          ...this.settings,
          difficulty: diffEl.value as DifficultyKey,
          botCount: Math.max(0, Math.min(120, Math.round(Number(botsInput.value) || 0))),
          nationCount: Math.max(0, Math.min(26, Math.round(Number(nationsInput.value) || 0))),
          liveClouds: cloudEl.value === "live",
        };
        this.callbacks.onStartSolo({ ...this.settings });
      });
    } else {
      this.startOverlay.querySelector("#tf-create-room")?.addEventListener("click", () => {
        readName();
        this.callbacks.onCreateRoom({ ...this.settings });
      });
      this.startOverlay.querySelector("#tf-join-room")?.addEventListener("click", () => {
        readName();
        const codeEl = this.startOverlay.querySelector("#tf-room-code") as HTMLInputElement;
        const code = codeEl.value.trim().toUpperCase();
        if (code.length < 4) {
          this.showError("Enter a valid 4-8 character room code.");
          return;
        }
        this.callbacks.onJoinRoom(code, { ...this.settings });
      });
    }
  }

  private buildActiveHud(): void {
    this.spawnBanner.className = "panel spawn-banner";
    this.spawnBanner.textContent = "Click any land tile on Earth (including Antarctica) to deploy";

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
    this.pauseBtn = makeBtn("Pause", () => this.callbacks.onTogglePause());
    const restartBtn = makeBtn("Menu", () => this.callbacks.onRestart());
    actionRow.append(this.pauseBtn, restartBtn);
    this.topLeft.append(statsBar, actionRow);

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
    lbTitle.textContent = "Leaderboard (click: diplo)";
    const lbToggle = document.createElement("button");
    lbToggle.className = "icon-btn";
    lbToggle.style.padding = "2px 6px";
    lbToggle.style.fontSize = "10px";
    lbToggle.textContent = "Hide";
    this.lbListEl = document.createElement("div");
    this.lbListEl.style.display = "flex";
    this.lbListEl.style.flexDirection = "column";
    this.lbListEl.style.gap = "4px";
    lbToggle.addEventListener("click", () => {
      this.lbVisible = !this.lbVisible;
      this.lbListEl.style.display = this.lbVisible ? "flex" : "none";
      lbToggle.textContent = this.lbVisible ? "Hide" : "Show";
    });
    lbHead.append(lbTitle, lbToggle);
    lbPanel.append(lbHead, this.lbListEl);

    this.topRight.append(toggles, lbPanel);

    // Bottom attack ratio + full 10-item build strip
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
    ratioPanel.append(rLabel, this.ratioSlider, this.ratioValEl);

    const buildBar = document.createElement("div");
    buildBar.className = "panel build-bar";
    for (const kind of ALL_BUILDABLES) {
      const meta = BUILD_META[kind];
      const b = document.createElement("button");
      b.className = "build-btn";
      b.innerHTML = `<span class="build-key">${meta.key}</span><span>${meta.label}</span><span class="build-cost">—</span>`;
      b.addEventListener("click", () => {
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
      "1-0: build · Right-click: boat / move warship · Click leaderboard: diplomacy · Esc: cancel · R: Reset · C: Clouds · L: Lighting";
    this.bottomHud.append(controlsRow, hints);

    this.syncToggles(this.settings.showClouds, this.settings.showDayNight, this.settings.sfxEnabled);
  }

  private buildTooltipAndPopovers(): void {
    this.tooltip.className = "hover-tooltip";
    this.tooltip.style.display = "none";

    this.creditsPopover.className = "panel credits-popover";
    this.creditsPopover.style.display = "none";
    this.creditsPopover.innerHTML = `
      <strong>ThreeFront</strong> · AGPL-3.0<br/>
      Simulation: <a href="https://github.com/openfrontio/openfrontio" target="_blank" rel="noreferrer">OpenFrontIO</a> (AGPL v3)<br/>
      Textures: <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">Solar System Scope</a> (CC BY 4.0)<br/>
      Clouds: <a href="https://github.com/matteason/live-cloud-maps" target="_blank" rel="noreferrer">matteason/live-cloud-maps</a> (CC0)<br/>
      <em>Contains modified EUMETSAT data.</em> Base imagery: NASA.
    `;

    this.diploPopover.className = "panel diplo-popover";
    this.diploPopover.style.display = "none";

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
      this.allianceToast.style.display = "none";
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

  private updateBuildCosts(costs: BuildCosts, gold: number): void {
    for (const k of ALL_BUILDABLES) {
      const btn = this.buildButtons[k];
      if (!btn) continue;
      const costEl = btn.querySelector(".build-cost") as HTMLSpanElement;
      const cost = costs[k];
      costEl.textContent = fmtNum(cost);
      btn.classList.toggle("is-unaffordable", gold < cost);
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

    const self = hud.self;
    if (self) {
      this.troopsEl.textContent = fmtNum(self.troops);
      this.goldEl.textContent = fmtNum(self.gold);
      const pct = hud.totalLandAreaUnits > 0 ? (self.areaUnitsOwned / hud.totalLandAreaUnits) * 100 : 0;
      this.landEl.textContent = `${pct.toFixed(1)}%`;
      this.updateBuildCosts(hud.buildCosts, self.gold);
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
      name.textContent = `${p.displayName}${allyTag}${traitorTag}`;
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

    if (this.diploTargetID) this.renderDiplomacy();
    if (hud.winner) this.showEnd(hud.winner.name, hud.winner.isSelf);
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
    window.setTimeout(() => {
      this.errorToast.style.display = "none";
    }, 6000);
  }

  private showEnd(winnerName: string, isSelf: boolean): void {
    this.setMode("end");
    this.endOverlay.innerHTML = `
      <div class="panel end-card">
        <h2>${isSelf ? "Victory!" : "Match Ended"}</h2>
        <div style="font-size:14px;color:var(--text-muted)">
          ${isSelf ? "You conquered the globe." : `${escapeHtml(winnerName)} conquered the globe.`}
        </div>
        <button class="btn-primary" id="tf-again-btn">Back to Menu</button>
      </div>
    `;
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
