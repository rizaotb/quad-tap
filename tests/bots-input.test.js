import test from 'node:test';
import assert from 'node:assert/strict';
import { InputManager } from '../src/core/input.js';
import { BotController } from '../src/core/bots.js';
import { loadSettings, sanitizeSettings, saveSettings } from '../src/core/storage.js';
import { BOT_DIFFICULTIES, SLOT_MODES } from '../src/core/config.js';
import { createTapRace } from '../src/games/tapRace.js';

test('InputManager tracks custom keys, ignores key repeat, and releases cleanly', () => {
  const events = [];
  const input = new InputManager({
    keyBindings: ['KeyA', 'KeyL', 'KeyZ', 'KeyM'],
    onPress: (id) => events.push(`down:${id}`),
    onRelease: (id) => events.push(`up:${id}`)
  });
  input.setPlayers([0, 1], [0, 1]);
  input.setEnabled(true);

  input._handleKeyDown({ code: 'KeyA', repeat: false });
  input._handleKeyDown({ code: 'KeyA', repeat: true });
  assert.equal(input.isHeld(0), true);
  input._handleKeyUp({ code: 'KeyA' });
  assert.equal(input.isHeld(0), false);

  assert.deepEqual(events, ['down:0', 'up:0']);
});

test('BotController scales tap rate from Easy to Hard', () => {
  const runSim = (difficulty) => {
    const game = createTapRace({ activePlayerIds: [0, 1], durationSeconds: 5 });
    const bot = new BotController(difficulty, () => 0.5);
    const actions = {
      press: (id) => game.onPress(id),
      release: (id) => game.onRelease(id)
    };
    for (let i = 0; i < 200; i += 1) {
      bot.update(game, [0], 0.025, actions);
      game.update(0.025);
    }
    return game.counts[0];
  };

  const easy = runSim(BOT_DIFFICULTIES.EASY);
  const medium = runSim(BOT_DIFFICULTIES.MEDIUM);
  const hard = runSim(BOT_DIFFICULTIES.HARD);

  assert.ok(easy > 0 && medium > easy && hard > medium, `Expected easy(${easy}) < medium(${medium}) < hard(${hard})`);
});

test('storage saves, loads, and sanitizes settings safely', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v)
  };

  saveSettings(
    {
      slots: [SLOT_MODES.HUMAN, SLOT_MODES.BOT, SLOT_MODES.OFF, SLOT_MODES.BOT],
      keyBindings: ['KeyW', 'KeyO', 'KeyS', 'KeyL'],
      botDifficulty: BOT_DIFFICULTIES.HARD,
      muted: true
    },
    mockStorage
  );

  const loaded = loadSettings(mockStorage);
  assert.equal(loaded.botDifficulty, BOT_DIFFICULTIES.HARD);
  assert.equal(loaded.muted, true);
  assert.deepEqual(loaded.keyBindings, ['KeyW', 'KeyO', 'KeyS', 'KeyL']);
  assert.equal(loaded.slots[1], SLOT_MODES.BOT);

  // Rejects fewer than 2 active slots by falling back to defaults
  const sanitized = sanitizeSettings({
    slots: [SLOT_MODES.HUMAN, SLOT_MODES.OFF, SLOT_MODES.OFF, SLOT_MODES.OFF]
  });
  assert.equal(sanitized.slots.filter((s) => s !== SLOT_MODES.OFF).length, 4);
});

test('storage handles throwing localStorage getter safely (sandboxed iframe)', () => {
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError: sandboxed iframe');
    }
  });
  try {
    const loaded = loadSettings();
    assert.equal(loaded.slots.length, 4);
    const saved = saveSettings(loaded);
    assert.equal(saved.slots.length, 4);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalDesc);
    } else {
      delete globalThis.localStorage;
    }
  }
});

test('storage persists and sanitizes cupMode (5 vs all)', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v)
  };

  saveSettings({ cupMode: 'all' }, mockStorage);
  assert.equal(loadSettings(mockStorage).cupMode, 'all');

  const sanitized = sanitizeSettings({ cupMode: 'invalid' });
  assert.equal(sanitized.cupMode, '5');
});

test('storage persists avatars, roundCount, theme, toggles, and local game records', async () => {
  const { updateGameRecord, loadRecords, clearRecords } = await import('../src/core/storage.js');
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v)
  };

  saveSettings(
    {
      avatars: ['🦊', '🐙', '🦄', '🦖'],
      roundCount: 7,
      theme: 'mint',
      screenShake: false,
      readyCheck: false
    },
    mockStorage
  );
  const loaded = loadSettings(mockStorage);
  assert.deepEqual(loaded.avatars, ['🦊', '🐙', '🦄', '🦖']);
  assert.equal(loaded.roundCount, 7);
  assert.equal(loaded.theme, 'mint');
  assert.equal(loaded.screenShake, false);
  assert.equal(loaded.readyCheck, false);

  // Records update only when beaten
  const r1 = updateGameRecord(
    'tapRace',
    { score: 52, metricLabel: '52 dokunuş', playerName: 'Kırmızı', avatar: '🦊' },
    true,
    mockStorage
  );
  assert.equal(r1.isNewRecord, true);

  const r2 = updateGameRecord(
    'tapRace',
    { score: 40, metricLabel: '40 dokunuş', playerName: 'Mavi', avatar: '🐙' },
    true,
    mockStorage
  );
  assert.equal(r2.isNewRecord, false);
  assert.equal(loadRecords(mockStorage).tapRace.score, 52);

  clearRecords(mockStorage);
  assert.deepEqual(loadRecords(mockStorage), {});
});

test('padSize persists and sanitizes invalid values, and all games define a controlTag', async () => {
  const { GAME_CONTROL_TAGS, PAD_SIZES } = await import('../src/core/config.js');
  const { getAvailableGameIds } = await import('../src/games/registry.js');
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v)
  };

  saveSettings({ padSize: PAD_SIZES.LARGE }, mockStorage);
  assert.equal(loadSettings(mockStorage).padSize, 'large');

  saveSettings({ padSize: PAD_SIZES.SMALL }, mockStorage);
  assert.equal(loadSettings(mockStorage).padSize, 'small');

  saveSettings({ padSize: 'giant-invalid' }, mockStorage);
  assert.equal(loadSettings(mockStorage).padSize, 'medium');

  for (const id of getAvailableGameIds()) {
    assert.equal(
      typeof GAME_CONTROL_TAGS[id],
      'string',
      `GAME_CONTROL_TAGS must include ${id}`
    );
    assert.ok(GAME_CONTROL_TAGS[id].trim().length > 4);
  }
});

test('SoundEngine.playUrgencyTick and ArenaRenderer tension/controlTag overlays run cleanly', async () => {
  const { SoundEngine } = await import('../src/core/audio.js');
  const { ArenaRenderer } = await import('../src/ui/renderer.js');

  const audio = new SoundEngine(false);
  audio.playUrgencyTick(3);
  audio.playUrgencyTick(2);
  audio.playUrgencyTick(1);

  const drawnTexts = [];
  const gradStub = { addColorStop() {} };
  const ctxStub = {
    save() {},
    restore() {},
    setTransform() {},
    translate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    arcTo() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    createRadialGradient: () => gradStub,
    createLinearGradient: () => gradStub,
    measureText: (t) => ({ width: String(t).length * 8 }),
    fillText: (t) => drawnTexts.push(String(t))
  };
  const canvasStub = {
    width: 800,
    height: 600,
    parentElement: { getBoundingClientRect: () => ({ width: 800, height: 600 }) },
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    getContext: () => ctxStub
  };

  const prevWin = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  try {
    const renderer = new ArenaRenderer(canvasStub, 'peach');
    renderer.renderGame(
      { render() {} },
      {
        active: true,
        phase: 'ready',
        icon: '🦘',
        title: 'Koşu Yarışı',
        rule: 'Engelleri aş!',
        controlTag: '🦘 TEK / ÇİFT ZIPLAMA',
        accent: '#FB923C',
        humanPlayers: [{ id: 0, color: '#FF4D6D', avatar: '🐱', keyLabel: 'Q' }],
        readyMap: {},
        elapsed: 0.4
      },
      0.016,
      null
    );
    assert.ok(
      drawnTexts.some((t) => t.includes('TEK / ÇİFT ZIPLAMA')),
      'Ready overlay must render controlTag pill text'
    );

    drawnTexts.length = 0;
    renderer.renderGame({ render() {} }, null, 0.016, 2.35);
    assert.ok(
      drawnTexts.some((t) => t.includes('SON 3!')),
      'Last-3s tension overlay must render countdown pill'
    );
  } finally {
    globalThis.window = prevWin;
  }
});
