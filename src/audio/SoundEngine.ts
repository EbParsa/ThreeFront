/**
 * Zero-asset Web Audio API synthesizer for lightweight tactical SFX.
 * Unlocks automatically on the first user gesture and respects the mute toggle.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    endFreq: number,
    durationSec: number,
    gainVal: number,
    type: OscillatorType = "triangle",
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + durationSec);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public click(): void {
    this.tone(520, 320, 0.045, 0.04, "sine");
  }

  public build(): void {
    this.tone(360, 580, 0.11, 0.06, "triangle");
  }

  public boat(): void {
    this.tone(180, 120, 0.18, 0.05, "sine");
  }

  public nukeLaunch(): void {
    this.tone(140, 480, 0.35, 0.07, "sawtooth");
  }

  public nukeImpact(): void {
    this.tone(95, 28, 0.55, 0.12, "sawtooth");
  }

  public ally(): void {
    this.tone(440, 660, 0.16, 0.05, "sine");
  }

  public samIntercept(): void {
    this.tone(920, 1480, 0.12, 0.05, "triangle");
  }

  public error(): void {
    this.tone(175, 130, 0.11, 0.05, "square");
  }

  public win(isSelf: boolean): void {
    if (isSelf) {
      this.tone(440, 660, 0.25, 0.07, "triangle");
      window.setTimeout(() => this.tone(660, 880, 0.35, 0.07, "triangle"), 180);
    } else {
      this.tone(240, 140, 0.45, 0.06, "sine");
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
