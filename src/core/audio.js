/**
 * Zero-dependency Web Audio API procedural arcade sound engine.
 * Synthesizes crisp, playful, non-clipping arcade effects using oscillators,
 * frequency/gain envelopes, an optional master dynamics compressor, and a
 * cached short noise buffer for percussive thuds and UI textures.
 * Completely safe in headless Node.js environments where AudioContext is absent.
 */

const MIN_GAIN = 0.0001;
const MASTER_GAIN = 0.8;

// Bright G-major pentatonic / 6th intervals so simultaneous 4-player taps harmonize
const PLAYER_TAP_FREQS = Object.freeze([392.0, 493.88, 587.33, 659.25]);

// Ascending tension pitches for countdown steps 3 -> 2 -> 1
const COUNTDOWN_FREQS = Object.freeze({
  3: 440.0, // A4
  2: 493.88, // B4
  1: 587.33 // D5
});

export class SoundEngine {
  constructor(muted = false) {
    this.muted = Boolean(muted);
    this.ctx = null;
    this._masterGain = null;
    this._compressor = null;
    this._noiseBuffer = null;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this._masterGain && this.ctx) {
      const now = this.ctx.currentTime || 0;
      const target = this.muted ? MIN_GAIN : MASTER_GAIN;
      if (typeof this._masterGain.gain?.setValueAtTime === 'function') {
        this._masterGain.gain.setValueAtTime(target, now);
      } else if (this._masterGain.gain) {
        this._masterGain.gain.value = target;
      }
    }
  }

  isMuted() {
    return this.muted;
  }

  unlock() {
    if (this.muted) return;

    if (!this.ctx && typeof globalThis !== 'undefined') {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (AudioCtx) {
        try {
          this.ctx = new AudioCtx();
          this._initMasterBus();
        } catch {
          this.ctx = null;
          this._masterGain = null;
          this._compressor = null;
        }
      }
    }

    if (this.ctx && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      try {
        const res = this.ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore autoplay resume rejections in restricted environments
      }
    }
  }

  _initMasterBus() {
    if (!this.ctx) return;
    if (typeof this.ctx.createGain !== 'function') return;

    const master = this.ctx.createGain();
    const now = this.ctx.currentTime || 0;
    const initialGain = this.muted ? MIN_GAIN : MASTER_GAIN;
    if (typeof master.gain?.setValueAtTime === 'function') {
      master.gain.setValueAtTime(initialGain, now);
    } else if (master.gain) {
      master.gain.value = initialGain;
    }

    if (typeof this.ctx.createDynamicsCompressor === 'function') {
      try {
        const comp = this.ctx.createDynamicsCompressor();
        this._setParam(comp.threshold, -14, now);
        this._setParam(comp.knee, 18, now);
        this._setParam(comp.ratio, 6, now);
        this._setParam(comp.attack, 0.004, now);
        this._setParam(comp.release, 0.12, now);
        master.connect(comp);
        comp.connect(this.ctx.destination);
        this._compressor = comp;
        this._masterGain = master;
        return;
      } catch {
        // Fall through to direct destination connection
      }
    }

    master.connect(this.ctx.destination);
    this._masterGain = master;
  }

  _getOutputNode() {
    if (!this.ctx) return null;
    return this._masterGain || this.ctx.destination;
  }

  _setParam(param, value, time) {
    if (!param) return;
    if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(value, time);
    } else {
      param.value = value;
    }
  }

  _rampParam(param, value, endTime, exponential = true) {
    if (!param) return;
    const safeVal = exponential ? Math.max(MIN_GAIN, value) : value;
    if (exponential && typeof param.exponentialRampToValueAtTime === 'function') {
      param.exponentialRampToValueAtTime(safeVal, endTime);
    } else if (typeof param.linearRampToValueAtTime === 'function') {
      param.linearRampToValueAtTime(safeVal, endTime);
    } else if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(safeVal, endTime);
    } else {
      param.value = safeVal;
    }
  }

  _ensureReady() {
    if (this.muted) return false;
    this.unlock();
    return Boolean(this.ctx);
  }

  _getNoiseBuffer() {
    if (!this.ctx) return null;
    if (this._noiseBuffer) return this._noiseBuffer;
    if (typeof this.ctx.createBuffer !== 'function') return null;

    try {
      const sampleRate = this.ctx.sampleRate || 44100;
      const length = Math.max(1, Math.floor(sampleRate * 0.25));
      const buffer = this.ctx.createBuffer(1, length, sampleRate);
      if (buffer && typeof buffer.getChannelData === 'function') {
        const data = buffer.getChannelData(0);
        // Deterministic-feeling soft pink-ish decay noise (no harsh DC offset)
        let last = 0;
        for (let i = 0; i < data.length; i += 1) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.35 * white) / 1.35;
          data[i] = last * 1.4;
        }
      }
      this._noiseBuffer = buffer;
      return buffer;
    } catch {
      return null;
    }
  }

  /**
   * Schedule a shaped oscillator tone on the Web Audio timeline.
   */
  _tone({
    freq,
    freqEnd = null,
    type = 'triangle',
    duration = 0.09,
    delay = 0,
    attack = 0.006,
    gain = 0.14,
    filterFreq = null,
    filterType = 'lowpass'
  }) {
    if (!this.ctx || typeof this.ctx.createOscillator !== 'function') return;

    const now = (this.ctx.currentTime || 0) + Math.max(0, delay);
    const dur = Math.max(0.015, duration);
    const atk = Math.min(Math.max(0.002, attack), dur * 0.45);
    const peak = Math.max(MIN_GAIN, gain);

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();

    osc.type = type;
    this._setParam(osc.frequency, Math.max(20, freq), now);
    if (freqEnd !== null && freqEnd !== freq) {
      this._rampParam(osc.frequency, Math.max(20, freqEnd), now + dur, true);
    }

    this._setParam(env.gain, MIN_GAIN, now);
    this._rampParam(env.gain, peak, now + atk, false);
    this._rampParam(env.gain, MIN_GAIN, now + dur, true);

    const out = this._getOutputNode();
    if (filterFreq && typeof this.ctx.createBiquadFilter === 'function') {
      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      this._setParam(filter.frequency, filterFreq, now);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(out);

    osc.start(now);
    osc.stop(now + dur + 0.015);
  }

  /**
   * Schedule a short filtered noise burst for percussive thuds, clicks, and impacts.
   */
  _noise({
    duration = 0.07,
    delay = 0,
    gain = 0.12,
    filterType = 'lowpass',
    filterFreq = 700,
    filterFreqEnd = null,
    q = 1.0
  }) {
    if (!this.ctx || typeof this.ctx.createBufferSource !== 'function') return;
    const buffer = this._getNoiseBuffer();
    if (!buffer) return;

    const now = (this.ctx.currentTime || 0) + Math.max(0, delay);
    const dur = Math.max(0.012, duration);
    const peak = Math.max(MIN_GAIN, gain);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const env = this.ctx.createGain();
    this._setParam(env.gain, MIN_GAIN, now);
    this._rampParam(env.gain, peak, now + 0.004, false);
    this._rampParam(env.gain, MIN_GAIN, now + dur, true);

    const out = this._getOutputNode();
    if (typeof this.ctx.createBiquadFilter === 'function') {
      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      this._setParam(filter.frequency, filterFreq, now);
      if (filterFreqEnd !== null) {
        this._rampParam(filter.frequency, Math.max(40, filterFreqEnd), now + dur, true);
      }
      this._setParam(filter.Q, q, now);
      src.connect(filter);
      filter.connect(env);
    } else {
      src.connect(env);
    }
    env.connect(out);

    src.start(now);
    src.stop(now + dur + 0.015);
  }

  /**
   * Per-player snappy arcade tap pop (harmonized across all 4 players).
   */
  playTap(playerId = 0) {
    if (!this._ensureReady()) return;
    const idx = Math.abs(Math.trunc(Number(playerId) || 0)) % PLAYER_TAP_FREQS.length;
    const base = PLAYER_TAP_FREQS[idx];

    this._tone({
      freq: base * 0.92,
      freqEnd: base * 1.18,
      type: 'triangle',
      duration: 0.06,
      attack: 0.004,
      gain: 0.13
    });
    this._tone({
      freq: base * 2,
      freqEnd: base * 2.15,
      type: 'sine',
      duration: 0.038,
      attack: 0.003,
      gain: 0.045
    });
  }

  /**
   * Crisp tactile UI click for menu buttons and toggles.
   */
  playClick() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 720,
      freqEnd: 460,
      type: 'sine',
      duration: 0.036,
      attack: 0.003,
      gain: 0.095
    });
    this._noise({
      duration: 0.018,
      gain: 0.035,
      filterType: 'bandpass',
      filterFreq: 2400,
      q: 1.4
    });
  }

  /**
   * Clean escalating countdown beep (steps 3, 2, 1).
   */
  playCountdown(step) {
    if (!this._ensureReady()) return;
    const freq = COUNTDOWN_FREQS[step] || (step === 1 ? 587.33 : 440.0);

    this._tone({
      freq: freq * 0.98,
      freqEnd: freq,
      type: 'triangle',
      duration: 0.125,
      attack: 0.006,
      gain: 0.14
    });
    this._tone({
      freq: freq * 2,
      type: 'sine',
      duration: 0.09,
      attack: 0.005,
      gain: 0.045
    });
  }

  /**
   * Bright energetic "GO!" launch chord.
   */
  playGo() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 587.33, // D5
      freqEnd: 659.25,
      type: 'triangle',
      duration: 0.1,
      delay: 0,
      attack: 0.005,
      gain: 0.14
    });
    this._tone({
      freq: 880.0, // A5
      type: 'triangle',
      duration: 0.24,
      delay: 0.045,
      attack: 0.006,
      gain: 0.16
    });
    this._tone({
      freq: 1174.66, // D6 sparkle
      type: 'sine',
      duration: 0.22,
      delay: 0.055,
      attack: 0.006,
      gain: 0.09
    });
  }

  /**
   * Sparkly two-note arcade point / coin chime.
   */
  playScore() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 659.25, // E5
      type: 'triangle',
      duration: 0.085,
      delay: 0,
      attack: 0.004,
      gain: 0.13
    });
    this._tone({
      freq: 987.77, // B5
      type: 'triangle',
      duration: 0.15,
      delay: 0.055,
      attack: 0.005,
      gain: 0.15
    });
    this._tone({
      freq: 1318.51, // E6 overtone
      type: 'sine',
      duration: 0.13,
      delay: 0.06,
      attack: 0.005,
      gain: 0.06
    });
  }

  /**
   * Punchy, playful collision thud combining sub pitch-drop + filtered noise.
   */
  playBump() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 175,
      freqEnd: 52,
      type: 'sine',
      duration: 0.13,
      attack: 0.004,
      gain: 0.22
    });
    this._tone({
      freq: 230,
      freqEnd: 92,
      type: 'triangle',
      duration: 0.075,
      attack: 0.004,
      gain: 0.11,
      filterFreq: 650
    });
    this._noise({
      duration: 0.085,
      gain: 0.15,
      filterType: 'lowpass',
      filterFreq: 540,
      filterFreqEnd: 160,
      q: 0.9
    });
  }

  /**
   * Bouncy rising arcade jump/hop sweep.
   */
  playJump() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 250,
      freqEnd: 690,
      type: 'sine',
      duration: 0.125,
      attack: 0.005,
      gain: 0.14
    });
    this._tone({
      freq: 375,
      freqEnd: 920,
      type: 'triangle',
      duration: 0.095,
      delay: 0.01,
      attack: 0.005,
      gain: 0.065
    });
  }

  /**
   * Subtle rising energy pulse for hold-to-charge mechanics.
   */
  playCharge() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 270,
      freqEnd: 390,
      type: 'sine',
      duration: 0.065,
      attack: 0.008,
      gain: 0.075
    });
    this._tone({
      freq: 540,
      freqEnd: 720,
      type: 'triangle',
      duration: 0.05,
      delay: 0.008,
      attack: 0.006,
      gain: 0.032
    });
  }

  /**
   * Celebratory major arpeggio + warm victory chord (sample-accurate scheduling).
   */
  playWin() {
    if (!this._ensureReady()) return;
    const notes = [
      { freq: 523.25, delay: 0.0, dur: 0.13, gain: 0.14 }, // C5
      { freq: 659.25, delay: 0.085, dur: 0.13, gain: 0.145 }, // E5
      { freq: 783.99, delay: 0.17, dur: 0.14, gain: 0.15 }, // G5
      { freq: 1046.5, delay: 0.26, dur: 0.36, gain: 0.17 } // C6
    ];

    for (const n of notes) {
      this._tone({
        freq: n.freq,
        type: 'triangle',
        duration: n.dur,
        delay: n.delay,
        attack: 0.006,
        gain: n.gain
      });
    }

    // Warm harmonic shimmer on the final resolving beat
    this._tone({
      freq: 659.25,
      type: 'sine',
      duration: 0.34,
      delay: 0.26,
      attack: 0.012,
      gain: 0.075
    });
    this._tone({
      freq: 783.99,
      type: 'sine',
      duration: 0.34,
      delay: 0.26,
      attack: 0.012,
      gain: 0.075
    });
  }

  /**
   * Dramatic ascending sudden-death / tiebreaker stinger.
   */
  playTiebreaker() {
    if (!this._ensureReady()) return;
    const stabs = [
      { freq: 392.0, delay: 0.0, dur: 0.095, gain: 0.14 }, // G4
      { freq: 466.16, delay: 0.095, dur: 0.095, gain: 0.15 }, // Bb4
      { freq: 587.33, delay: 0.19, dur: 0.1, gain: 0.16 }, // D5
      { freq: 783.99, delay: 0.29, dur: 0.32, gain: 0.175 } // G5
    ];

    for (const s of stabs) {
      this._tone({
        freq: s.freq,
        type: 'triangle',
        duration: s.dur,
        delay: s.delay,
        attack: 0.005,
        gain: s.gain
      });
    }

    // Urgent octave pulse + crisp snare-like accent on impact
    this._tone({
      freq: 392.0,
      freqEnd: 783.99,
      type: 'sawtooth',
      duration: 0.28,
      delay: 0.29,
      attack: 0.008,
      gain: 0.06,
      filterFreq: 1600
    });
    this._noise({
      duration: 0.055,
      delay: 0.0,
      gain: 0.08,
      filterType: 'bandpass',
      filterFreq: 1200,
      q: 1.2
    });
    this._noise({
      duration: 0.11,
      delay: 0.29,
      gain: 0.12,
      filterType: 'bandpass',
      filterFreq: 1500,
      filterFreqEnd: 700,
      q: 1.0
    });
  }

  /**
   * Expressive descending arcade elimination / KO drop.
   */
  playEliminate() {
    if (!this._ensureReady()) return;
    this._tone({
      freq: 440,
      freqEnd: 230,
      type: 'triangle',
      duration: 0.13,
      delay: 0,
      attack: 0.005,
      gain: 0.15
    });
    this._tone({
      freq: 246.94,
      freqEnd: 88,
      type: 'sawtooth',
      duration: 0.24,
      delay: 0.08,
      attack: 0.008,
      gain: 0.11,
      filterFreq: 820
    });
    this._tone({
      freq: 140,
      freqEnd: 58,
      type: 'sine',
      duration: 0.22,
      delay: 0.08,
      attack: 0.006,
      gain: 0.16
    });
    this._noise({
      duration: 0.12,
      delay: 0.04,
      gain: 0.12,
      filterType: 'lowpass',
      filterFreq: 680,
      filterFreqEnd: 180,
      q: 0.8
    });
  }

  /**
   * Crisp rising tick-tock urgency cue for the final 3 seconds of timed games.
   */
  playUrgencyTick(secondsRemaining = 3) {
    if (!this._ensureReady()) return;
    const step = Math.max(1, Math.min(3, Math.round(secondsRemaining)));
    const freqs = { 3: 659.25, 2: 783.99, 1: 987.77 };
    const freq = freqs[step] || 659.25;

    this._tone({
      freq,
      freqEnd: freq * 1.06,
      type: 'triangle',
      duration: 0.075,
      delay: 0,
      attack: 0.003,
      gain: 0.14
    });
    this._tone({
      freq: freq * 0.5,
      type: 'sine',
      duration: 0.06,
      delay: 0.09,
      attack: 0.003,
      gain: 0.08
    });
    this._noise({
      duration: 0.025,
      delay: 0,
      gain: 0.06,
      filterType: 'highpass',
      filterFreq: 1800,
      q: 1.1
    });
  }
}
