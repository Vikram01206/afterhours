/**
 * Zero-bandwidth procedural Web Audio ambient bed generator:
 * - Warm vinyl crackle & subtle dust surface hiss
 * - Soft filtered night rain
 */
export type AmbientMode = 'off' | 'vinyl' | 'rain';

class AmbientBedSynth {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private mode: AmbientMode = 'off';
  private volume = 0.25;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private buildBuffer(ctx: AudioContext, mode: 'vinyl' | 'rain'): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 4;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    if (mode === 'vinyl') {
      let last = 0;
      for (let i = 0; i < length; i++) {
        // Warm pink-ish surface hiss
        const white = Math.random() * 2 - 1;
        last = (last + 0.04 * white) / 1.04;
        let sample = last * 0.22;
        // Occasional soft vinyl dust crackle impulse
        if (Math.random() < 0.00055) {
          sample += (Math.random() * 2 - 1) * 0.55;
        }
        data[i] = sample;
      }
    } else {
      // Soft pink/brown rain bed
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2) * 0.38;
      }
    }
    return buffer;
  }

  private stopSource(): void {
    try {
      this.source?.stop();
    } catch {
      // Already stopped
    }
    this.source?.disconnect();
    this.source = null;
  }

  setMode(mode: AmbientMode, volume = this.volume): void {
    this.volume = Math.min(1, Math.max(0, volume));
    if (mode === 'off') {
      this.mode = 'off';
      if (this.gain && this.ctx) {
        this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
      }
      setTimeout(() => {
        if (this.mode === 'off') this.stopSource();
      }, 400);
      return;
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') void ctx.resume();

    if (this.mode !== mode || !this.source) {
      this.stopSource();
      const src = ctx.createBufferSource();
      src.buffer = this.buildBuffer(ctx, mode);
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = mode === 'vinyl' ? 'bandpass' : 'lowpass';
      filter.frequency.value = mode === 'vinyl' ? 1800 : 1200;
      filter.Q.value = mode === 'vinyl' ? 0.55 : 0.7;

      src.connect(filter);
      filter.connect(this.gain!);
      src.start();
      this.source = src;
      this.mode = mode;
    }

    this.gain!.gain.setTargetAtTime(this.volume * 0.28, ctx.currentTime, 0.18);
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.mode !== 'off' && this.gain && this.ctx) {
      this.gain.gain.setTargetAtTime(this.volume * 0.28, this.ctx.currentTime, 0.08);
    }
  }
}

export const ambientBed = new AmbientBedSynth();
