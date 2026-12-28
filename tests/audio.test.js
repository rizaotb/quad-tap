import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundEngine } from '../src/core/audio.js';
import { MenuAnimator } from '../src/ui/menuEffects.js';

function createParamTracker(initial = 0) {
  return {
    value: initial,
    events: [],
    setValueAtTime(v, t) {
      this.value = v;
      this.events.push({ kind: 'set', v, t });
    },
    linearRampToValueAtTime(v, t) {
      this.value = v;
      this.events.push({ kind: 'linear', v, t });
    },
    exponentialRampToValueAtTime(v, t) {
      if (v <= 0) {
        throw new RangeError('exponentialRampToValueAtTime requires positive value');
      }
      this.value = v;
      this.events.push({ kind: 'exp', v, t });
    }
  };
}

function createMockAudioContextClass({ minimal = false } = {}) {
  const instances = [];

  class MockAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.sampleRate = 44100;
      this.state = 'suspended';
      this.destination = { id: 'destination' };
      this.oscillators = [];
      this.bufferSources = [];
      this.gains = [];
      this.filters = [];
      this.compressors = [];
      this.buffersCreated = 0;
      this.resumeCalls = 0;
      instances.push(this);
    }

    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }

    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: createParamTracker(440),
        connectedTo: [],
        startedAt: null,
        stoppedAt: null,
        connect(node) {
          this.connectedTo.push(node);
          return node;
        },
        start(t = 0) {
          this.startedAt = t;
        },
        stop(t = 0) {
          this.stoppedAt = t;
        }
      };
      this.oscillators.push(osc);
      return osc;
    }

    createGain() {
      const gainNode = {
        gain: createParamTracker(1),
        connectedTo: [],
        connect(node) {
          this.connectedTo.push(node);
          return node;
        }
      };
      this.gains.push(gainNode);
      return gainNode;
    }
  }

  if (!minimal) {
    MockAudioContext.prototype.createDynamicsCompressor = function () {
      const comp = {
        threshold: createParamTracker(-24),
        knee: createParamTracker(30),
        ratio: createParamTracker(12),
        attack: createParamTracker(0.003),
        release: createParamTracker(0.25),
        connectedTo: [],
        connect(node) {
          this.connectedTo.push(node);
          return node;
        }
      };
      this.compressors.push(comp);
      return comp;
    };

    MockAudioContext.prototype.createBiquadFilter = function () {
      const filter = {
        type: 'lowpass',
        frequency: createParamTracker(1000),
        Q: createParamTracker(1),
        connectedTo: [],
        connect(node) {
          this.connectedTo.push(node);
          return node;
        }
      };
      this.filters.push(filter);
      return filter;
    };

    MockAudioContext.prototype.createBuffer = function (channels, length, sampleRate) {
      this.buffersCreated += 1;
      const channelData = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: () => channelData
      };
    };

    MockAudioContext.prototype.createBufferSource = function () {
      const src = {
        buffer: null,
        connectedTo: [],
        startedAt: null,
        stoppedAt: null,
        connect(node) {
          this.connectedTo.push(node);
          return node;
        },
        start(t = 0) {
          this.startedAt = t;
        },
        stop(t = 0) {
          this.stoppedAt = t;
        }
      };
      this.bufferSources.push(src);
      return src;
    };
  }

  return { MockAudioContext, instances };
}

function invokeAllSoundMethods(engine) {
  engine.unlock();
  engine.playTap(0);
  engine.playTap(1);
  engine.playTap(2);
  engine.playTap(3);
  engine.playClick();
  engine.playCountdown(3);
  engine.playCountdown(2);
  engine.playCountdown(1);
  engine.playGo();
  engine.playScore();
  engine.playBump();
  engine.playJump();
  engine.playCharge();
  engine.playWin();
  engine.playTiebreaker();
  engine.playEliminate();
}

test('SoundEngine tracks initial muted state and toggles cleanly', () => {
  const defaultEngine = new SoundEngine();
  assert.equal(defaultEngine.isMuted(), false);

  defaultEngine.setMuted(true);
  assert.equal(defaultEngine.isMuted(), true);

  defaultEngine.setMuted(false);
  assert.equal(defaultEngine.isMuted(), false);

  const mutedEngine = new SoundEngine(true);
  assert.equal(mutedEngine.isMuted(), true);
  mutedEngine.setMuted(0);
  assert.equal(mutedEngine.isMuted(), false);
  mutedEngine.setMuted(1);
  assert.equal(mutedEngine.isMuted(), true);
});

test('SoundEngine safely runs all sound methods in headless Node without AudioContext', (t) => {
  const prevAudioCtx = globalThis.AudioContext;
  const prevWebkitCtx = globalThis.webkitAudioContext;
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;

  t.after(() => {
    if (prevAudioCtx !== undefined) globalThis.AudioContext = prevAudioCtx;
    else delete globalThis.AudioContext;
    if (prevWebkitCtx !== undefined) globalThis.webkitAudioContext = prevWebkitCtx;
    else delete globalThis.webkitAudioContext;
  });

  const engine = new SoundEngine(false);
  assert.doesNotThrow(() => {
    invokeAllSoundMethods(engine);
    engine.playTap(-2);
    engine.playTap();
  });
  assert.equal(engine.ctx, null);
});

test('SoundEngine schedules oscillators when unmuted and suppresses all scheduling when muted', (t) => {
  const prevAudioCtx = globalThis.AudioContext;
  const prevWebkitCtx = globalThis.webkitAudioContext;
  const { MockAudioContext, instances } = createMockAudioContextClass();
  globalThis.AudioContext = MockAudioContext;
  delete globalThis.webkitAudioContext;

  t.after(() => {
    if (prevAudioCtx !== undefined) globalThis.AudioContext = prevAudioCtx;
    else delete globalThis.AudioContext;
    if (prevWebkitCtx !== undefined) globalThis.webkitAudioContext = prevWebkitCtx;
    else delete globalThis.webkitAudioContext;
  });

  // 1. Starting muted should never instantiate AudioContext or schedule anything
  const initiallyMuted = new SoundEngine(true);
  invokeAllSoundMethods(initiallyMuted);
  assert.equal(instances.length, 0);

  // 2. Unmuted engine schedules oscillators for every sound method
  const engine = new SoundEngine(false);
  const methods = [
    ['playTap', [0]],
    ['playTap', [3]],
    ['playClick', []],
    ['playCountdown', [3]],
    ['playCountdown', [1]],
    ['playGo', []],
    ['playScore', []],
    ['playBump', []],
    ['playJump', []],
    ['playCharge', []],
    ['playWin', []],
    ['playTiebreaker', []],
    ['playEliminate', []]
  ];

  for (const [name, args] of methods) {
    const beforeCount = instances[0]?.oscillators.length || 0;
    engine[name](...args);
    assert.equal(instances.length, 1, `expected single AudioContext after ${name}`);
    const ctx = instances[0];
    assert.ok(
      ctx.oscillators.length > beforeCount,
      `expected ${name} to schedule at least one oscillator`
    );

    const newOscs = ctx.oscillators.slice(beforeCount);
    for (const osc of newOscs) {
      assert.equal(typeof osc.startedAt, 'number', `${name} oscillator must call start()`);
      assert.equal(typeof osc.stoppedAt, 'number', `${name} oscillator must call stop()`);
      assert.ok(
        osc.stoppedAt > osc.startedAt,
        `${name} oscillator stop time must be after start time`
      );
      assert.ok(osc.connectedTo.length > 0, `${name} oscillator must connect to audio graph`);
    }
  }

  const ctx = instances[0];
  assert.equal(ctx.resumeCalls, 1);
  assert.equal(ctx.compressors.length, 1);
  assert.equal(ctx.buffersCreated, 1, 'noise buffer should be generated once and cached');
  assert.ok(ctx.bufferSources.length >= 4, 'percussive effects should schedule noise bursts');

  // 3. Muting mid-session prevents any further oscillators or noise bursts
  const oscCountBeforeMute = ctx.oscillators.length;
  const noiseCountBeforeMute = ctx.bufferSources.length;
  engine.setMuted(true);
  invokeAllSoundMethods(engine);
  assert.equal(ctx.oscillators.length, oscCountBeforeMute);
  assert.equal(ctx.bufferSources.length, noiseCountBeforeMute);

  // 4. Unmuting resumes scheduling
  engine.setMuted(false);
  engine.playScore();
  assert.ok(ctx.oscillators.length > oscCountBeforeMute);
});

test('SoundEngine degrades gracefully with a minimal AudioContext mock', (t) => {
  const prevAudioCtx = globalThis.AudioContext;
  const { MockAudioContext, instances } = createMockAudioContextClass({ minimal: true });
  globalThis.AudioContext = MockAudioContext;

  t.after(() => {
    if (prevAudioCtx !== undefined) globalThis.AudioContext = prevAudioCtx;
    else delete globalThis.AudioContext;
  });

  const engine = new SoundEngine(false);
  assert.doesNotThrow(() => invokeAllSoundMethods(engine));
  assert.equal(instances.length, 1);
  assert.ok(instances[0].oscillators.length > 10);
});

test('MenuAnimator handles resize, render, burst, start/stop cleanly on a mock canvas', () => {
  const drawCalls = [];
  const mockCtx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    save() {},
    restore() {},
    setTransform() {},
    clearRect(...args) {
      drawCalls.push(['clearRect', ...args]);
    },
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    fill() {
      drawCalls.push(['fill']);
    },
    stroke() {
      drawCalls.push(['stroke']);
    }
  };

  const mockCanvas = {
    width: 0,
    height: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    getContext: () => mockCtx
  };

  const animator = new MenuAnimator(mockCanvas);
  assert.equal(animator.width, 800);
  assert.equal(animator.height, 600);
  assert.ok(animator.tokens.length >= 20);

  animator.burst(320, 240, '#FF4D6D');
  assert.ok(animator.bursts.length > 0);
  assert.equal(animator.rings.length, 1);

  animator.render(0.016);
  assert.ok(drawCalls.some((c) => c[0] === 'clearRect'));
  assert.ok(drawCalls.some((c) => c[0] === 'fill' || c[0] === 'stroke'));

  // Advance enough frames for burst particles & rings to naturally expire
  for (let i = 0; i < 40; i += 1) {
    animator.render(0.03);
  }
  assert.equal(animator.bursts.length, 0);
  assert.equal(animator.rings.length, 0);

  animator.start();
  assert.equal(animator.running, true);
  animator.stop();
  assert.equal(animator.running, false);

  // Null canvas should be a safe no-op
  const noop = new MenuAnimator(null);
  assert.doesNotThrow(() => {
    noop.resize();
    noop.burst(10, 10, '#38BDF8');
    noop.render(0.016);
    noop.start();
    noop.stop();
  });
});
