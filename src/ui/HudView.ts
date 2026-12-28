import type {
  BuildableKind,
  BuildCosts,
  DifficultyKey,
  HudSnapshot,
} from "../transport/GameTransport";
import type { UserSettings } from "./SettingsStore";

export interface HudCallbacks {
  onStartMatch: (settings: UserSettings) => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onRatioChange: (ratio: number) => void;
  onToggleClouds: () => void;
  onToggleDayNight: () => void;
  onSelectBuild: (kind: BuildableKind | null) => void;
}

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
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
  private endOverlay: HTMLDivElement;
  private errorToast: HTMLDivElement;

  private troopsEl!: HTMLSpanElement;
  private goldEl!: HTMLSpanElement;
  private landEl!: HTMLSpanElement;
  private pauseBtn!: HTMLButtonElement;
  private cloudsBtn!: HTMLButtonElement;
  private lightingBtn!: HTMLButtonElement;
  private lbListEl!: HTMLDivElement;
  private lbVisible = true;
  private ratioSlider!: HTMLInputElement;
  private ratioValEl!: HTMLSpanElement;
  private buildButtons!: Record<BuildableKind, HTMLButtonElement>;
  private activeBuild: BuildableKind | null = null;
  private cloudSource: "live" | "static" | "loading" = "loading";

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
    this.endOverlay = document.createElement("div");
    this.errorToast = document.createElement("div");

    this.buildStartOverlay();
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
      this.endOverlay,
      this.errorToast,
    );

    this.setMode("start");
  }

  private buildStartOverlay(): void {
    this.startOverlay.className = "start-overlay";
    this.startOverlay.innerHTML = `
      <div class="start-card">
        <div>
          <div class="brand-title">Three<span>Front</span></div>
          <div class="brand-sub">3D realistic Earth conquest · powered by OpenFrontIO</div>
        </div>
        <div class="field-grid">
          <div class="field full">
            <label for="tf-username">Name</label>
            <input id="tf-username" type="text" maxlength="20" value="${escapeAttr(this.settings.username)}" />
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
            <label for="tf-live-clouds">Clouds Source</label>
            <select id="tf-live-clouds">
              <option value="live">Live (fallback)</option>
              <option value="static">Static bundled</option>
            </select>
          </div>
        </div>
        <button id="tf-play-btn" class="btn-primary">PLAY</button>
        <div class="start-foot">v1 Core Conquest · Drag to orbit · Scroll to zoom · Click to attack</div>
      </div>
    `;
    const diffEl = this.startOverlay.querySelector("#tf-diff") as HTMLSelectElement;
    diffEl.value = this.settings.difficulty;
    const cloudEl = this.startOverlay.querySelector("#tf-live-clouds") as HTMLSelectElement;
    cloudEl.value = this.settings.liveClouds ? "live" : "static";

    const playBtn = this.startOverlay.querySelector("#tf-play-btn") as HTMLButtonElement;
    playBtn.addEventListener("click", () => {
      const nameInput = this.startOverlay.querySelector("#tf-username") as HTMLInputElement;
      const botsInput = this.startOverlay.querySelector("#tf-bots") as HTMLInputElement;
      const nationsInput = this.startOverlay.querySelector("#tf-nations") as HTMLInputElement;
      this.settings = {
        ...this.settings,
        username: nameInput.value.trim().slice(0, 20) || "Commander",
        difficulty: diffEl.value as DifficultyKey,
        botCount: Math.max(0, Math.min(120, Math.round(Number(botsInput.value) || 0))),
        nationCount: Math.max(0, Math.min(26, Math.round(Number(nationsInput.value) || 0))),
        liveClouds: cloudEl.value === "live",
      };
      this.callbacks.onStartMatch({ ...this.settings });
    });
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
    const restartBtn = makeBtn("New Match", () => this.callbacks.onRestart());
    actionRow.append(this.pauseBtn, restartBtn);
    this.topLeft.append(statsBar, actionRow);

    // Top-right
    this.topRight.className = "hud-top-right";
    const toggles = document.createElement("div");
    toggles.className = "toggle-strip";
    this.cloudsBtn = makeBtn("Clouds", () => this.callbacks.onToggleClouds());
    this.lightingBtn = makeBtn("Day/Night", () => this.callbacks.onToggleDayNight());
    const creditsBtn = makeBtn("Credits", () => {
      const hidden = this.creditsPopover.style.display === "none";
      this.creditsPopover.style.display = hidden ? "block" : "none";
    });
    toggles.append(this.cloudsBtn, this.lightingBtn, creditsBtn);

    const lbPanel = document.createElement("div");
    lbPanel.className = "panel leaderboard";
    const lbHead = document.createElement("div");
    lbHead.className = "lb-header";
    const lbTitle = document.createElement("span");
    lbTitle.textContent = "Leaderboard";
    const lbToggle = document.createElement("button");
    lbToggle.className = "icon-btn";
    lbToggle.style.padding = "2px 6px";
    lbToggle.style.fontSize = "10px";
    lbToggle.textContent = "Hide";
    this.lbListEl = document.createElement("div");
    this.lbListEl.style.display = "flex";
    this.lbListEl.style.flexDirection = "column";
    this.lbListEl.style.gap = "5px";
    lbToggle.addEventListener("click", () => {
      this.lbVisible = !this.lbVisible;
      this.lbListEl.style.display = this.lbVisible ? "flex" : "none";
      lbToggle.textContent = this.lbVisible ? "Hide" : "Show";
    });
    lbHead.append(lbTitle, lbToggle);
    lbPanel.append(lbHead, this.lbListEl);

    this.topRight.append(toggles, lbPanel);

    // Bottom attack ratio + build bar
    this.bottomHud.className = "hud-bottom";
    const controlsRow = document.createElement("div");
    controlsRow.className = "bottom-controls";

    const ratioPanel = document.createElement("div");
    ratioPanel.className = "panel ratio-panel";
    const rLabel = document.createElement("span");
    rLabel.className = "ratio-label";
    rLabel.textContent = "Attack Ratio";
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
    const mkBuildBtn = (kind: BuildableKind, label: string, key: string): HTMLButtonElement => {
      const b = document.createElement("button");
      b.className = "build-btn";
      b.innerHTML = `<span class="build-key">${key}</span><span>${label}</span><span class="build-cost">—</span>`;
      b.addEventListener("click", () => {
        const next = this.activeBuild === kind ? null : kind;
        this.setActiveBuild(next);
        this.callbacks.onSelectBuild(next);
      });
      return b;
    };
    this.buildButtons = {
      City: mkBuildBtn("City", "City", "1"),
      DefensePost: mkBuildBtn("DefensePost", "Defense", "2"),
      Port: mkBuildBtn("Port", "Port", "3"),
    };
    buildBar.append(this.buildButtons.City, this.buildButtons.DefensePost, this.buildButtons.Port);

    controlsRow.append(ratioPanel, buildBar);

    const hints = document.createElement("div");
    hints.className = "key-hints";
    hints.textContent =
      "Left-click: attack/upgrade · Right-click: boat · 1-3: build · Esc: cancel · Space: Pause · C: Clouds · L: Lighting · R: Reset";
    this.bottomHud.append(controlsRow, hints);

    this.syncToggles(this.settings.showClouds, this.settings.showDayNight);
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
    }
    this.endOverlay.style.display = mode === "end" ? "flex" : "none";
  }

  public syncToggles(showClouds: boolean, showDayNight: boolean): void {
    this.settings.showClouds = showClouds;
    this.settings.showDayNight = showDayNight;
    this.cloudsBtn.classList.toggle("is-active", showClouds);
    const srcTag =
      this.cloudSource === "live" ? " · Live" : this.cloudSource === "static" ? " · Static" : "";
    this.cloudsBtn.textContent = `Clouds${showClouds ? srcTag : " Off"}`;
    this.lightingBtn.classList.toggle("is-active", showDayNight);
    this.lightingBtn.textContent = showDayNight ? "Day/Night" : "Full Lit";
  }

  public setCloudSource(source: "live" | "static"): void {
    this.cloudSource = source;
    this.syncToggles(this.settings.showClouds, this.settings.showDayNight);
  }

  public setActiveBuild(kind: BuildableKind | null): void {
    this.activeBuild = kind;
    (["City", "DefensePost", "Port"] as BuildableKind[]).forEach((k) => {
      this.buildButtons[k].classList.toggle("is-active", k === kind);
    });
  }

  private updateBuildCosts(costs: BuildCosts, gold: number): void {
    (["City", "DefensePost", "Port"] as BuildableKind[]).forEach((k) => {
      const btn = this.buildButtons[k];
      const costEl = btn.querySelector(".build-cost") as HTMLSpanElement;
      const cost = costs[k];
      costEl.textContent = fmtNum(cost);
      btn.classList.toggle("is-unaffordable", gold < cost);
    });
  }

  public update(hud: HudSnapshot): void {
    this.spawnBanner.style.display = hud.inSpawnPhase && !hud.winner ? "block" : "none";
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
      name.textContent = p.displayName;
      const pctEl = document.createElement("span");
      pctEl.className = "lb-pct";
      const pct = hud.totalLandAreaUnits > 0 ? (p.areaUnitsOwned / hud.totalLandAreaUnits) * 100 : 0;
      pctEl.textContent = `${pct.toFixed(1)}%`;
      row.append(dot, name, pctEl);
      this.lbListEl.appendChild(row);
    }

    if (hud.winner) {
      this.showEnd(hud.winner.name, hud.winner.isSelf);
    }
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
    const main = document.createTextNode(text);
    this.tooltip.appendChild(main);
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
        <button class="btn-primary" id="tf-again-btn">Play Again</button>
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
