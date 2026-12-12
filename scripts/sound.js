const RAIN_PROFILES = {
  rain: { volume: 0.10, cutoff: 1600 },
  storm: { volume: 0.27, cutoff: 2300 }
};
const SHELTERED_RAIN_VOLUME = 0.25;
const SHELTERED_RAIN_CUTOFF = 680;
const RAIN_FADE_OUT_MS = 150;

/**
 * 游戏内置音效合成器（基于浏览器 Web Audio API）
 * 不需要外部 MP3/WAV 文件即可实时播放挥剑、命中、受伤、方块和昼夜切换音效。
 */
export class SoundFX {
  #muted = false;
  #ctx = null;
  #output = null;
  #rainBuffer = null;
  #rain = null;

  constructor() {
    const unlockAudio = () => {
      if (this.#ctx?.state !== 'running') this.#getContext();
    };
    document.addEventListener('pointerup', unlockAudio, true);
    document.addEventListener('keydown', unlockAudio, true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.#stopRain();
    });
  }

  get muted() {
    return this.#muted;
  }

  set muted(muted) {
    this.#muted = muted;
    this.#output?.gain.setValueAtTime(muted ? 0 : 1, this.#ctx.currentTime);
    if (muted) this.#stopRain();
  }

  /**
   * 懒加载 AudioContext，防止浏览器在用户未交互前报错
   * @returns {AudioContext | null}
   */
  #getContext() {
    if (this.muted) return null;
    try {
      if (!this.#ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.#ctx = new AudioCtx();
        this.#output = this.#ctx.createGain();
        this.#output.connect(this.#ctx.destination);
      }
      if (this.#ctx.state === 'suspended') {
        this.#ctx.resume().catch(() => {});
      }
      return this.#ctx;
    } catch {
      return null;
    }
  }

  /**
   * 切换静音状态
   * @returns {boolean} 切换后的静音状态
   */
  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  setRain(phase, sheltered, active) {
    if (!active || document.hidden || this.muted || (phase !== 'rain' && phase !== 'storm')) {
      this.#stopRain();
      return;
    }

    const ctx = this.#ctx;
    if (ctx?.state !== 'running') return;
    if (!this.#rain) this.#startRain(ctx);

    const rain = this.#rain;
    if (rain.stopTimer !== null) {
      clearTimeout(rain.stopTimer);
      rain.stopTimer = null;
    }

    const profile = RAIN_PROFILES[phase];
    const volume = profile.volume * (sheltered ? SHELTERED_RAIN_VOLUME : 1);
    const cutoff = sheltered ? SHELTERED_RAIN_CUTOFF : profile.cutoff;
    if (rain.volume !== volume) {
      rain.volume = volume;
      rain.gain.gain.setTargetAtTime(volume, ctx.currentTime, 0.15);
    }
    if (rain.cutoff !== cutoff) {
      rain.cutoff = cutoff;
      rain.filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.15);
    }
  }

  #startRain(ctx) {
    if (!this.#rainBuffer) {
      this.#rainBuffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const samples = this.#rainBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }

    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.#rainBuffer;
    source.loop = true;
    filter.type = 'lowpass';
    gain.gain.value = 0;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.#output);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    source.start();
    this.#rain = { source, filter, gain, volume: 0, cutoff: null, stopTimer: null };
  }

  #stopRain() {
    const rain = this.#rain;
    if (!rain || rain.stopTimer !== null) return;

    rain.volume = 0;
    rain.gain.gain.setTargetAtTime(0, this.#ctx.currentTime, 0.03);
    // Reuse the fading loop if rain resumes before it has gone quiet.
    rain.stopTimer = setTimeout(() => {
      this.#rain = null;
      rain.source.stop();
    }, RAIN_FADE_OUT_MS);
  }

  playThunder(sheltered = false) {
    if (document.hidden) return;
    const volume = sheltered ? 0.4 : 1;
    this.#playNoise({ duration: 0.42, filterFreq: sheltered ? 390 : 950, gain: 0.16 * volume });
    this.#playNoise({ duration: 1.2, filterFreq: 175, gain: 0.24 * volume, delay: 0.08 });
    this.#playTone({ freqStart: 76, freqEnd: 35, duration: 0.88, gain: 0.1 * volume, delay: 0.06 });
  }

  #playTone({
    freqStart = 440,
    freqEnd = 220,
    duration = 0.12,
    type = 'sine',
    gain = 0.12,
    delay = 0
  }) {
    const ctx = this.#getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.linearRampToValueAtTime(gain, now + 0.01);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gainNode);
    gainNode.connect(this.#output);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  #playNoise({ duration = 0.08, filterFreq = 900, gain = 0.08, delay = 0 }) {
    const ctx = this.#getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterFreq, now);

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(gain, now);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.#output);

    source.start(now);
  }

  playSwing() {
    this.#playTone({ freqStart: 380, freqEnd: 130, duration: 0.11, type: 'triangle', gain: 0.11 });
    this.#playNoise({ duration: 0.08, filterFreq: 1600, gain: 0.05 });
  }

  playHit() {
    this.#playTone({ freqStart: 210, freqEnd: 75, duration: 0.11, type: 'square', gain: 0.14 });
    this.#playNoise({ duration: 0.06, filterFreq: 1200, gain: 0.09 });
  }

  playMobDeath() {
    this.#playTone({ freqStart: 280, freqEnd: 65, duration: 0.22, type: 'sawtooth', gain: 0.13 });
    this.#playTone({ freqStart: 420, freqEnd: 180, duration: 0.16, type: 'triangle', gain: 0.1, delay: 0.08 });
  }

  playPlayerHurt() {
    this.#playTone({ freqStart: 160, freqEnd: 55, duration: 0.18, type: 'sawtooth', gain: 0.18 });
    this.#playNoise({ duration: 0.09, filterFreq: 700, gain: 0.1 });
  }

  playBowShoot() {
    this.#playTone({ freqStart: 760, freqEnd: 260, duration: 0.09, type: 'triangle', gain: 0.09 });
  }

  playBlockBreak() {
    this.#playNoise({ duration: 0.07, filterFreq: 850, gain: 0.08 });
    this.#playTone({ freqStart: 150, freqEnd: 85, duration: 0.06, type: 'square', gain: 0.06 });
  }

  playBlockPlace() {
    this.#playTone({ freqStart: 220, freqEnd: 330, duration: 0.06, type: 'sine', gain: 0.08 });
  }

  playNightFall() {
    this.#playTone({ freqStart: 220, freqEnd: 196, duration: 0.38, type: 'triangle', gain: 0.13 });
    this.#playTone({ freqStart: 165, freqEnd: 130, duration: 0.55, type: 'sine', gain: 0.15, delay: 0.22 });
  }

  playDawn() {
    this.#playTone({ freqStart: 523.25, freqEnd: 523.25, duration: 0.16, type: 'triangle', gain: 0.09 });
    this.#playTone({ freqStart: 659.25, freqEnd: 659.25, duration: 0.18, type: 'triangle', gain: 0.09, delay: 0.12 });
    this.#playTone({ freqStart: 783.99, freqEnd: 783.99, duration: 0.28, type: 'triangle', gain: 0.11, delay: 0.24 });
  }

  playPickup() {
    this.#playTone({ freqStart: 660, freqEnd: 880, duration: 0.08, type: 'sine', gain: 0.12 });
  }

  playUpgrade() {
    this.#playTone({ freqStart: 440, freqEnd: 440, duration: 0.12, type: 'triangle', gain: 0.14 });
    this.#playTone({ freqStart: 554, freqEnd: 554, duration: 0.12, type: 'triangle', gain: 0.14, delay: 0.1 });
    this.#playTone({ freqStart: 659, freqEnd: 659, duration: 0.14, type: 'triangle', gain: 0.14, delay: 0.2 });
    this.#playTone({ freqStart: 880, freqEnd: 880, duration: 0.45, type: 'triangle', gain: 0.18, delay: 0.32 });
    this.#playTone({ freqStart: 1320, freqEnd: 1320, duration: 0.38, type: 'sine', gain: 0.1, delay: 0.34 });
  }

  playCritHit() {
    this.#playTone({ freqStart: 320, freqEnd: 95, duration: 0.14, type: 'sawtooth', gain: 0.18 });
    this.#playTone({ freqStart: 880, freqEnd: 440, duration: 0.12, type: 'triangle', gain: 0.12, delay: 0.02 });
    this.#playNoise({ duration: 0.09, filterFreq: 1800, gain: 0.11 });
  }

  playCraft() {
    this.#playTone({ freqStart: 520, freqEnd: 780, duration: 0.09, type: 'triangle', gain: 0.12 });
    this.#playTone({ freqStart: 780, freqEnd: 1040, duration: 0.12, type: 'sine', gain: 0.1, delay: 0.07 });
  }

  playDoorToggle() {
    this.#playTone({ freqStart: 190, freqEnd: 120, duration: 0.08, type: 'triangle', gain: 0.11 });
    this.#playNoise({ duration: 0.05, filterFreq: 650, gain: 0.07 });
  }

  playFuse() {
    this.#playNoise({ duration: 0.35, filterFreq: 2600, gain: 0.1 });
    this.#playTone({ freqStart: 880, freqEnd: 420, duration: 0.18, type: 'sine', gain: 0.06 });
  }

  playExplosion() {
    this.#playTone({ freqStart: 130, freqEnd: 28, duration: 0.48, type: 'sawtooth', gain: 0.24 });
    this.#playNoise({ duration: 0.45, filterFreq: 480, gain: 0.22 });
    this.#playNoise({ duration: 0.28, filterFreq: 1200, gain: 0.15, delay: 0.04 });
  }
}
