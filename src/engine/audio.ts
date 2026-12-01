class SpaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineNoiseGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  public muted = false;
  private initialized = false;

  public unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.45;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Create 2-second looping brown-ish rocket roar noise buffer
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + 0.06 * white) / 1.06;
        lastOut = output[i];
        output[i] *= 3.2;
      }

      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuffer;
      noiseSrc.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      filter.Q.value = 1.2;

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0;

      noiseSrc.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(master);
      noiseSrc.start();

      // Deep sub-bass rumble oscillator
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sawtooth';
      subOsc.frequency.value = 48;
      const subFilter = ctx.createBiquadFilter();
      subFilter.type = 'lowpass';
      subFilter.frequency.value = 120;
      const subGain = ctx.createGain();
      subGain.gain.value = 0;
      subOsc.connect(subFilter);
      subFilter.connect(subGain);
      subGain.connect(master);
      subOsc.start();

      this.engineFilter = filter;
      this.engineNoiseGain = noiseGain;
      this.subOsc = subOsc;
      this.subGain = subGain;
      this.initialized = true;
    } catch {
      // Ignore audio failures in restricted environments
    }
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.45, this.ctx.currentTime, 0.05);
    }
  }

  public updateEngineSound(
    thrustFraction: number,
    atmoDensity: number,
    isFlight: boolean
  ) {
    if (!this.initialized || !this.ctx || !this.engineNoiseGain || !this.engineFilter || !this.subGain || !this.subOsc) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!isFlight || thrustFraction <= 0.005) {
      this.engineNoiseGain.gain.setTargetAtTime(0, now, 0.08);
      this.subGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const atmoFactor = 0.25 + 0.75 * Math.min(1, atmoDensity / 0.8);
    const roarGain = Math.min(0.85, thrustFraction * 0.75 * atmoFactor);
    const cutoff = 140 + thrustFraction * 780 * atmoFactor;

    this.engineNoiseGain.gain.setTargetAtTime(roarGain, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.06);
    this.subGain.gain.setTargetAtTime(thrustFraction * 0.24, now, 0.05);
    this.subOsc.frequency.setTargetAtTime(38 + thrustFraction * 26, now, 0.08);
  }

  public playDecouple() {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.55, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playChute() {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.28);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  public playClick() {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playExplosion() {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(22, now + 0.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.75, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.9);
  }
}

export const spaceAudio = new SpaceAudioEngine();
