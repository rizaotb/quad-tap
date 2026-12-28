import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUSHI_TYPES,
  TARGET_LINE_Y,
  computeLaneStats,
  createSushiStack,
  findUnstableLayer,
  sushiStackMeta
} from '../src/games/sushiStack.js';
import { rankResults } from '../src/core/scoring.js';
import { createCupState, recordCupRound } from '../src/core/cup.js';
import { getAvailableGameIds, getMiniGameById } from '../src/games/registry.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';

function seededRng(seed = 101) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function dropAtX(game, playerId, x) {
  const lane = game.lanes[playerId];
  assert.ok(lane.carrier, `Player ${playerId} must have a carrier piece ready`);
  lane.carrier.x = x;
  game.onPress(playerId);
  // Step physics until falling finishes (lands or falls out)
  for (let i = 0; i < 160 && lane.falling; i += 1) {
    game.update(0.016);
  }
}

test('sushiStackMeta and 4 sushi types have distinct dimensions and are registered', () => {
  assert.equal(sushiStackMeta.id, 'sushiStack');
  assert.equal(sushiStackMeta.durationSeconds, 45);
  assert.equal(SUSHI_TYPES.length, 4);

  const uniqueWidths = new Set(SUSHI_TYPES.map((t) => t.w));
  const uniqueHeights = new Set(SUSHI_TYPES.map((t) => t.h));
  assert.equal(uniqueWidths.size, 4, 'All 4 sushi types should have distinct widths');
  assert.equal(uniqueHeights.size, 4, 'All 4 sushi types should have distinct heights');

  assert.ok(getAvailableGameIds().includes('sushiStack'));
  assert.equal(getMiniGameById('sushiStack')?.id, 'sushiStack');
});

test('centered drops stack cleanly onto plate via AABB and cross the fixed target line', () => {
  const sounds = [];
  const audio = {
    playTap: (id) => sounds.push(`tap:${id}`),
    playScore: () => sounds.push('score'),
    playBump: () => sounds.push('bump')
  };

  const game = createSushiStack({
    activePlayerIds: [0, 1],
    audio,
    rng: seededRng(11)
  });

  // Drop 9 pieces dead center for Player 0
  for (let i = 0; i < 9; i += 1) {
    dropAtX(game, 0, 0.5);
  }

  const stats0 = game.computeLaneStats(0);
  const stats1 = game.computeLaneStats(1);

  assert.equal(stats0.settledCount, 9);
  assert.ok(stats0.peakHeight > TARGET_LINE_Y, `Expected tower peak (${stats0.peakHeight}) > target (${TARGET_LINE_Y})`);
  assert.ok(stats0.aboveLineCount >= 2, `Expected multiple pieces above target line, got ${stats0.aboveLineCount}`);
  assert.equal(stats1.settledCount, 0);
  assert.ok(sounds.includes('tap:0'));
  assert.ok(sounds.includes('score'));
});

test('off-center drop and cumulative COM imbalance topple unstable pieces and ignore fallen ones', () => {
  const bumps = [];
  const game = createSushiStack({
    activePlayerIds: [0, 1],
    audio: { playBump: () => bumps.push(1) },
    rng: seededRng(21)
  });

  // Direct unit check on findUnstableLayer: leaning sub-tower COM exceeds base right edge
  const leaningStack = [
    { x: 0.5, y: 0, w: 0.24, h: 0.08, mass: 1 },        // [0.38, 0.62]
    { x: 0.6, y: 0.08, w: 0.24, h: 0.08, mass: 1 },     // barely on right edge
    { x: 0.68, y: 0.16, w: 0.24, h: 0.08, mass: 1.3 }   // shifts combined COM past 0.62 -> topples!
  ];
  const instability = findUnstableLayer(leaningStack);
  assert.ok(instability, 'Leaning sub-tower should be detected as unstable');
  assert.equal(instability.index, 1);
  assert.equal(instability.dir, 1);

  // Live simulation: place stable base at center, then drop far over the right edge
  dropAtX(game, 0, 0.5);
  assert.equal(game.lanes[0].stack.length, 1);

  const baseRight = 0.5 + game.lanes[0].stack[0].w / 2;
  // Drop a piece hanging far off the right edge so its center is outside base support
  dropAtX(game, 0, Math.min(0.92, baseRight + 0.06));

  // Let toppling physics run until fallen pieces clear out of bounds
  for (let i = 0; i < 120; i += 1) {
    game.update(0.016);
  }

  assert.ok(game.lanes[0].toppleCount >= 1 || game.lanes[0].missCount >= 1);
  assert.equal(game.lanes[0].toppling.length, 0, 'Fallen pieces should be cleaned up');
  assert.equal(game.lanes[0].stack.length, 1, 'Fallen piece must NOT be counted in settled stack');
  assert.ok(bumps.length >= 1);
});

test('winner is determined by pieces above target line, with highest peak breaking ties', () => {
  const game = createSushiStack({
    activePlayerIds: [0, 1, 2, 3],
    rng: seededRng(33)
  });

  // Manually verify exact scoring/tie-break contract across all 4 players:
  // P0: 2 pieces above line, peak 0.72
  game.lanes[0].stack = [
    { type: 'tamago', w: 0.27, h: 0.50, mass: 1, x: 0.5, y: 0, settleAnim: 0 },
    { type: 'nigiri', w: 0.34, h: 0.10, mass: 1, x: 0.5, y: 0.50, settleAnim: 0 }, // top 0.60 > 0.56
    { type: 'maki', w: 0.21, h: 0.12, mass: 1, x: 0.5, y: 0.60, settleAnim: 0 }    // top 0.72 > 0.56
  ];
  // P1: 2 pieces above line, peak 0.78 (wins tie-breaker over P0!)
  game.lanes[1].stack = [
    { type: 'tamago', w: 0.27, h: 0.52, mass: 1, x: 0.5, y: 0, settleAnim: 0 },
    { type: 'nigiri', w: 0.34, h: 0.12, mass: 1, x: 0.5, y: 0.52, settleAnim: 0 }, // top 0.64 > 0.56
    { type: 'tamago', w: 0.27, h: 0.14, mass: 1, x: 0.5, y: 0.64, settleAnim: 0 }  // top 0.78 > 0.56
  ];
  // P2: 0 pieces above line, peak 0.48 (beats P3 via peak height)
  game.lanes[2].stack = [
    { type: 'tamago', w: 0.27, h: 0.48, mass: 1, x: 0.5, y: 0, settleAnim: 0 }
  ];
  // P3: 0 pieces above line, peak 0.30
  game.lanes[3].stack = [
    { type: 'tamago', w: 0.27, h: 0.30, mass: 1, x: 0.5, y: 0, settleAnim: 0 }
  ];

  // Add a toppling piece to P3 that happens to be high -> MUST be ignored!
  game.lanes[3].toppling = [
    { type: 'nigiri', w: 0.34, h: 0.08, mass: 1, x: 0.5, y: 0.9, vx: 0.3, vy: 0, angle: 0.5, omega: 3 }
  ];

  const result = game.getResult();
  const ranked = rankResults(result.entries, { higherIsBetter: result.higherIsBetter });
  assert.deepEqual(
    ranked.map((r) => ({ id: r.playerId, rank: r.rank })),
    [
      { id: 1, rank: 1 },
      { id: 0, rank: 2 },
      { id: 2, rank: 3 },
      { id: 3, rank: 4 }
    ]
  );

  // Verify Cup integration awards 3-2-1-0 correctly
  const cup = createCupState({
    activePlayerIds: [0, 1, 2, 3],
    availableGameIds: getAvailableGameIds(),
    rng: seededRng(44)
  });
  const { lastRoundPoints } = recordCupRound(cup, result, seededRng(45));
  assert.deepEqual(lastRoundPoints, { 1: 3, 0: 2, 2: 1, 3: 0 });
});

test('game finishes at 45 seconds, bots stack pieces, and render runs cleanly', () => {
  const game = createSushiStack({
    activePlayerIds: [0, 1, 2, 3],
    rng: seededRng(55),
    durationSeconds: 45
  });
  const bots = new BotController(BOT_DIFFICULTIES.HARD, seededRng(56));
  const actions = {
    press: (id) => game.onPress(id),
    release: (id) => game.onRelease(id)
  };

  // Run 6 seconds of bot play
  for (let i = 0; i < 240; i += 1) {
    bots.update(game, [0, 1, 2, 3], 0.025, actions);
    game.update(0.025);
  }
  assert.equal(game.isFinished, false);
  const totalStacked = [0, 1, 2, 3].reduce((acc, id) => acc + computeLaneStats(game.lanes[id]).settledCount, 0);
  assert.ok(totalStacked >= 8, `Expected hard bots to stack at least 8 pieces across 4 lanes, got ${totalStacked}`);

  // Fast-forward remaining time to verify clean 45s completion
  game.update(40);
  assert.equal(game.isFinished, true);
  assert.equal(game.timeLeft, 0);

  // Canvas render smoke test
  const noop = () => {};
  const mockCtx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    fillText: noop,
    translate: noop,
    rotate: noop,
    clip: noop,
    setLineDash: noop
  };
  assert.doesNotThrow(() => {
    game.render(mockCtx, { x: 0, y: 0, width: 760, height: 580 });
  });
});

test('sushiStackMeta has sushi icon and every 5th piece is a Golden Sushi worth 2 above target line', () => {
  assert.equal(sushiStackMeta.icon, '🍣');

  const game = createSushiStack({
    activePlayerIds: [0, 1],
    rng: seededRng(77)
  });

  // Drop 15 pieces for P0 so pieceSequence populates through index 14
  for (let i = 0; i < 15; i += 1) {
    dropAtX(game, 0, 0.5);
  }

  for (let idx = 0; idx < 15; idx += 1) {
    const spec = game.pieceSequence[idx];
    const expectGolden = (idx + 1) % 5 === 0;
    assert.equal(spec.golden, expectGolden, `Index ${idx} golden flag should be ${expectGolden}`);
    assert.equal(spec.value, expectGolden ? 2 : 1, `Index ${idx} value should be ${expectGolden ? 2 : 1}`);
  }

  // Verify Golden Sushi settled above TARGET_LINE_Y counts as 2 toward aboveLineCount
  game.lanes[1].stack = [
    { type: 'tamago', w: 0.27, h: 0.50, mass: 1, x: 0.5, y: 0, golden: false, value: 1, settleAnim: 0 },
    { type: 'nigiri', w: 0.34, h: 0.10, mass: 1, x: 0.5, y: 0.50, golden: false, value: 1, settleAnim: 0 },
    { type: 'maki', w: 0.21, h: 0.10, mass: 1, x: 0.5, y: 0.60, golden: true, value: 2, settleAnim: 0 }
  ];

  const stats1 = game.computeLaneStats(1);
  assert.equal(stats1.settledCount, 3);
  assert.equal(stats1.aboveLineCount, 3, '1 normal + 1 golden above target line should equal 3');

  const entry1 = game.getResult().entries.find((e) => e.playerId === 1);
  assert.equal(entry1.score, 3);
});

test('perfect alignment combo increments, grants sticky-rice balance bonus at x2+, displays MÜKEMMEL flash, and resets on off-center drop', () => {
  const game = createSushiStack({
    activePlayerIds: [0, 1],
    rng: seededRng(88)
  });
  const lane = game.lanes[0];

  // Drop 1: dead center -> combo 1 (no sticky yet)
  dropAtX(game, 0, 0.5);
  assert.equal(lane.combo, 1);
  assert.equal(lane.stack[0].sticky, false);

  // Drop 2: within 0.028 of support center -> combo 2, sticky bonus + MÜKEMMEL x2!
  dropAtX(game, 0, 0.515);
  assert.equal(lane.combo, 2);
  assert.equal(lane.stack[1].sticky, true);
  assert.equal(lane.perfectText, 'MÜKEMMEL x2!');
  assert.ok(lane.perfectFlash > 0);

  // Drop 3: within 0.028 of previous piece center (0.515) -> combo 3 + MÜKEMMEL x3!
  dropAtX(game, 0, 0.52);
  assert.equal(lane.combo, 3);
  assert.equal(lane.stack[2].sticky, true);
  assert.equal(lane.perfectText, 'MÜKEMMEL x3!');

  // Drop 4: off-center (> 0.028 away from 0.52) -> resets combo to 0
  dropAtX(game, 0, 0.46);
  assert.equal(lane.combo, 0);
  assert.equal(lane.stack[3].sticky, false);

  // Direct check on findUnstableLayer: sticky piece halves heightMargin (0.01 -> 0.005)
  // Base piece [0.38, 0.62], top piece COM at 0.613 (0.007 inside right edge):
  // Normal heightMargin is 0.01 -> unstable; with sticky: true heightMargin is 0.005 -> stable!
  const nonStickyStack = [
    { x: 0.5, y: 0, w: 0.24, h: 0.08, mass: 1, sticky: false },
    { x: 0.613, y: 0.08, w: 0.24, h: 0.08, mass: 1, sticky: false }
  ];
  const stickyStack = [
    { x: 0.5, y: 0, w: 0.24, h: 0.08, mass: 1, sticky: false },
    { x: 0.613, y: 0.08, w: 0.24, h: 0.08, mass: 1, sticky: true }
  ];
  assert.ok(findUnstableLayer(nonStickyStack), 'Non-sticky edge piece should topple under full heightMargin');
  assert.equal(findUnstableLayer(stickyStack), null, 'Sticky-rice bonus should halve heightMargin and hold balance');
});

test('side wind activates in last 15 seconds, drifts falling pieces horizontally, renders wind indicator & theme colors', () => {
  const game = createSushiStack({
    activePlayerIds: [0, 1],
    rng: seededRng(99),
    durationSeconds: 45
  });

  // Before last 15s (elapsed = 5s, timeLeft = 40s), wind must be 0
  game.update(5);
  assert.equal(game.windForce, 0);

  // Advance into final 15s (elapsed = 32s, timeLeft = 13s)
  game.update(27);
  assert.ok(game.timeLeft <= 15);
  assert.ok(Math.abs(game.windForce) > 0.01, `Expected non-zero windForce in final 15s, got ${game.windForce}`);
  assert.ok(Math.abs(game.windForce) <= 0.14 + 1e-6, `Wind force should stay within ±0.14, got ${game.windForce}`);

  // Drop piece at x = 0.5 and verify wind gently drifts it horizontally during descent
  const lane = game.lanes[0];
  lane.carrier.x = 0.5;
  game.onPress(0);
  for (let i = 0; i < 160 && lane.falling; i += 1) {
    game.update(0.016);
  }
  assert.equal(lane.stack.length, 1);
  assert.ok(
    Math.abs(lane.stack[0].x - 0.5) > 0.005,
    `Expected falling piece to drift horizontally under side wind (landed at ${lane.stack[0].x})`
  );

  // Render during wind and verify animated wind indicator and theme colors are used
  const drawnTexts = [];
  const fillStyles = [];
  const noop = () => {};
  const mockCtx = {
    _fillStyle: '',
    get fillStyle() {
      return this._fillStyle;
    },
    set fillStyle(val) {
      this._fillStyle = val;
      if (typeof val === 'string') fillStyles.push(val);
    },
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    fillText: (t) => drawnTexts.push(String(t)),
    strokeText: noop,
    translate: noop,
    rotate: noop,
    clip: noop,
    setLineDash: noop
  };

  game.render(mockCtx, {
    x: 0,
    y: 0,
    width: 760,
    height: 580,
    theme: { headerInk: '#112233', headerUrgent: '#991122', trackBg: 'rgba(10,20,30,0.25)' }
  });

  assert.ok(drawnTexts.some((t) => t.includes('💨 RÜZGAR')), 'Draws animated wind indicator in header');
  assert.ok(fillStyles.includes('#112233'), 'Uses arena.theme.headerInk for outer header');
  assert.ok(fillStyles.includes('rgba(10,20,30,0.25)'), 'Uses arena.theme.trackBg for timer track');

  // Short-duration rounds (< 20s) do not activate wind
  const shortGame = createSushiStack({
    activePlayerIds: [0, 1],
    rng: seededRng(100),
    durationSeconds: 15
  });
  shortGame.update(5);
  assert.equal(shortGame.windForce, 0);
});

test('triggerTopple invokes effects.shake(8, 0.22)', () => {
  const shakes = [];
  const game = createSushiStack({
    activePlayerIds: [0, 1],
    effects: {
      shake: (intensity, duration) => shakes.push({ intensity, duration })
    },
    rng: seededRng(21)
  });

  // Place a stable base at center, then drop far over the right edge so it lands & topples
  dropAtX(game, 0, 0.5);
  const basePiece = game.lanes[0].stack[0];
  const baseRight = basePiece.x + basePiece.w / 2;
  // Drop piece overlapping right edge by ~0.04 so it lands on basePiece but COM is outside support -> topples!
  const fallingW = game.lanes[0].carrier.w;
  const overhangX = Math.min(0.9, baseRight + fallingW / 2 - 0.04);
  dropAtX(game, 0, overhangX);

  assert.ok(game.lanes[0].toppleCount >= 1, 'Expected overhang drop to trigger topple');
  assert.ok(
    shakes.some((s) => s.intensity === 8 && s.duration === 0.22),
    `Expected effects.shake(8, 0.22) on topple, got ${JSON.stringify(shakes)}`
  );
});

