import test from 'node:test';
import assert from 'node:assert/strict';
import { createTapRace, tapRaceMeta } from '../src/games/tapRace.js';
import { createTimingBar, timingBarMeta } from '../src/games/timingBar.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';

function createSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('Tap Race counts taps per player and finishes when duration expires', () => {
  assert.equal(tapRaceMeta.icon, '👆');
  const game = createTapRace({ activePlayerIds: [0, 1, 2], durationSeconds: 2 });
  assert.equal(game.isTrapActive, false);
  assert.equal(game.isFeverActive, false);

  for (let i = 0; i < 8; i += 1) game.onPress(1);
  for (let i = 0; i < 3; i += 1) game.onPress(0);

  game.update(1.0);
  assert.equal(game.isFinished, false);
  assert.equal(game.isFeverActive, false);
  game.update(1.1);
  assert.equal(game.isFinished, true);

  // Presses after finish are ignored
  game.onPress(0);
  const res = game.getResult();
  assert.equal(res.higherIsBetter, true);
  assert.equal(res.entries.find((e) => e.playerId === 1).score, 8);
  assert.equal(res.entries.find((e) => e.playerId === 0).score, 3);
  assert.equal(res.entries.find((e) => e.playerId === 2).score, 0);
});

test('Tap Race awards 2x points during Fever in last 3 seconds', () => {
  const game = createTapRace({ activePlayerIds: [0, 1], durationSeconds: 10 });

  // Normal phase (elapsed = 1.0s, timeLeft = 9.0s)
  game.update(1.0);
  assert.equal(game.isFeverActive, false);
  game.onPress(0);
  game.onPress(0);
  assert.equal(game.counts[0], 2);

  // Advance into Fever phase (elapsed = 7.2s, timeLeft = 2.8s <= 3.0s)
  game.update(6.2);
  assert.equal(game.isTrapActive, false);
  assert.equal(game.isFeverActive, true);

  // Each tap in Fever awards +2
  game.onPress(0);
  game.onPress(0);
  game.onPress(1);
  assert.equal(game.counts[0], 6); // 2 + 2 + 2
  assert.equal(game.counts[1], 2); // 0 + 2
});

test('Tap Race activates Red Trap with warning, -3 penalty clamped at 0, bump audio, and screen shake', () => {
  let bumpCalls = 0;
  const shakes = [];
  const audio = {
    playTap: () => {},
    playBump: () => {
      bumpCalls += 1;
    }
  };
  const effects = {
    shake: (intensity, duration) => {
      shakes.push({ intensity, duration });
    }
  };

  const game = createTapRace({
    activePlayerIds: [0, 1],
    audio,
    effects,
    durationSeconds: 10
  });

  // Build up initial scores before warning
  for (let i = 0; i < 5; i += 1) game.onPress(0);
  game.onPress(1);
  assert.equal(game.counts[0], 5);
  assert.equal(game.counts[1], 1);

  // Advance into 0.6s yellow warning (elapsed = 3.1s)
  game.update(3.1);
  assert.equal(game.isTrapWarning, true);
  assert.equal(game.isTrapActive, false);
  // Tapping during warning still gives +1
  game.onPress(0);
  assert.equal(game.counts[0], 6);

  // Advance into active 1.5s Red Trap (elapsed = 3.8s)
  game.update(0.7);
  assert.equal(game.isTrapWarning, false);
  assert.equal(game.isTrapActive, true);

  // Tapping during Red Trap subtracts 3 (clamped at 0) and shakes screen
  game.onPress(0);
  assert.equal(game.counts[0], 3);
  game.onPress(1);
  assert.equal(game.counts[1], 0); // 1 - 3 clamped at 0
  assert.equal(bumpCalls, 2);
  assert.deepEqual(shakes, [
    { intensity: 6, duration: 0.16 },
    { intensity: 6, duration: 0.16 }
  ]);

  // After Red Trap ends (elapsed = 5.2s), tapping awards +1 again
  game.update(1.4);
  assert.equal(game.isTrapActive, false);
  game.onPress(0);
  assert.equal(game.counts[0], 4);
});

test('Tap Race Hard bot pauses cleanly during Red Trap and taps during Fever', () => {
  let bumps = 0;
  const game = createTapRace({
    activePlayerIds: [0, 1],
    audio: { playBump: () => { bumps += 1; } },
    durationSeconds: 10
  });
  const bot = new BotController(BOT_DIFFICULTIES.HARD, createSeededRng(7));
  const actions = {
    press: (id) => game.onPress(id),
    release: (id) => game.onRelease(id)
  };

  let countBeforeTrap = 0;
  let countAfterTrap = 0;
  for (let step = 0; step < 400; step += 1) {
    const dt = 0.025;
    bot.update(game, [0], dt, actions);
    game.update(dt);
    if (step === 138) countBeforeTrap = game.counts[0]; // ~3.475s
    if (step === 200) countAfterTrap = game.counts[0]; // ~5.025s
  }

  assert.equal(bumps, 0, 'Hard bot should not tap during Red Trap');
  assert.equal(countAfterTrap, countBeforeTrap, 'Hard bot score should remain unchanged across Red Trap');
  assert.ok(game.counts[0] > countAfterTrap + 20, 'Hard bot should keep tapping eagerly through Fever');
});

test('Timing Bar completes 3 sub-rounds and ranks lowest average center error highest', () => {
  assert.equal(timingBarMeta.icon, '🎯');
  const game = createTimingBar({
    activePlayerIds: [0, 1],
    rng: () => 0.5
  });

  // Across all 3 sub-rounds, P0 stops near 0.50 and P1 stops further away
  for (let round = 0; round < 3; round += 1) {
    game.lanes[0].cursor = 0.51;
    game.onPress(0);
    game.lanes[1].cursor = 0.85;
    game.onPress(1);
    // Advance past intermission
    game.update(0.5);
    game.update(0.5);
  }

  assert.equal(game.isFinished, true);
  const res = game.getResult();
  assert.equal(res.higherIsBetter, false);
  const p0 = res.entries.find((e) => e.playerId === 0);
  const p1 = res.entries.find((e) => e.playerId === 1);
  assert.ok(p0.score < p1.score);
  assert.ok(p0.score <= 0.02);
});

test('Timing Bar randomizes targetCenter in sub-rounds 2 & 3, narrows target zone, and ranks relative to lane.targetCenter', () => {
  const rng = createSeededRng(12345);
  const game = createTimingBar({
    activePlayerIds: [0, 1],
    rng
  });

  // Sub-round 0: centered at 0.50 with perfectWidth 0.055
  assert.equal(game.lanes[0].targetCenter, 0.5);
  assert.equal(game.lanes[1].targetCenter, 0.5);
  assert.equal(game.perfectWidth, 0.055);

  const recordedTargets = [[game.lanes[0].targetCenter, game.lanes[1].targetCenter]];
  const expectedWidths = [0.055, 0.044, 0.036];

  for (let round = 0; round < 3; round += 1) {
    assert.equal(game.perfectWidth, expectedWidths[round]);
    if (round > 0) {
      recordedTargets.push([game.lanes[0].targetCenter, game.lanes[1].targetCenter]);
      for (const id of [0, 1]) {
        const tc = game.lanes[id].targetCenter;
        assert.ok(tc >= 0.22 && tc <= 0.78, `Expected targetCenter ${tc} within [0.22, 0.78]`);
      }
    }

    // P0 hits its own lane.targetCenter accurately; P1 stops far from its lane.targetCenter
    game.lanes[0].cursor = game.lanes[0].targetCenter + 0.005;
    game.onPress(0);
    const farPos = game.lanes[1].targetCenter > 0.5 ? 0.1 : 0.9;
    game.lanes[1].cursor = farPos;
    game.onPress(1);

    game.update(0.5);
    game.update(0.5);
  }

  // Ensure sub-rounds 2 & 3 actually shifted off 0.50 with the seeded RNG
  assert.ok(
    recordedTargets[1][0] !== 0.5 || recordedTargets[2][0] !== 0.5,
    'Sub-rounds 2 & 3 should randomize targetCenter away from 0.50'
  );

  assert.equal(game.isFinished, true);
  const res = game.getResult();
  const p0 = res.entries.find((e) => e.playerId === 0);
  const p1 = res.entries.find((e) => e.playerId === 1);
  assert.ok(p0.score <= 0.01, `Expected P0 avg error <= 0.01, got ${p0.score}`);
  assert.ok(p1.score >= 0.3, `Expected P1 avg error >= 0.3, got ${p1.score}`);
  assert.ok(p0.score < p1.score);
});

test('Timing Bar triggers golden sparks, playScore, and screen shake on MÜKEMMEL! hit only', () => {
  let scoreCalls = 0;
  let tapCalls = 0;
  const shakes = [];

  const game = createTimingBar({
    activePlayerIds: [0, 1],
    audio: {
      playScore: () => {
        scoreCalls += 1;
      },
      playTap: () => {
        tapCalls += 1;
      }
    },
    effects: {
      shake: (intensity, duration) => {
        shakes.push({ intensity, duration });
      }
    },
    rng: () => 0.5
  });

  // P0 lands right in the perfect zone -> MÜKEMMEL!
  game.lanes[0].cursor = game.lanes[0].targetCenter + 0.005;
  game.onPress(0);
  assert.equal(game.lanes[0].lastFeedback.text, 'MÜKEMMEL!');
  assert.equal(scoreCalls, 1);
  assert.deepEqual(shakes, [{ intensity: 5, duration: 0.14 }]);
  assert.ok(game.sparks.length > 0, 'Expected golden celebratory sparks on MÜKEMMEL! hit');

  // P1 misses wide -> no additional score sound or shake
  const sparksAfterP0 = game.sparks.length;
  game.lanes[1].cursor = 0.92;
  game.onPress(1);
  assert.equal(game.lanes[1].lastFeedback.text, 'KAÇTI');
  assert.equal(scoreCalls, 1);
  assert.equal(tapCalls, 1);
  assert.equal(shakes.length, 1);
  assert.equal(game.sparks.length, sparksAfterP0);
});

test('Timing Bar stepBot tracks randomized lane.targetCenter accurately', () => {
  const rng = createSeededRng(999);
  const game = createTimingBar({
    activePlayerIds: [0, 1],
    rng
  });
  const bot = new BotController(BOT_DIFFICULTIES.HARD, createSeededRng(321));
  const actions = {
    press: (id) => game.onPress(id),
    release: (id) => game.onRelease(id)
  };

  for (let i = 0; i < 600 && !game.isFinished; i += 1) {
    bot.update(game, [0, 1], 0.02, actions);
    game.update(0.02);
  }

  assert.equal(game.isFinished, true);
  const res = game.getResult();
  for (const entry of res.entries) {
    assert.ok(
      entry.score < 0.08,
      `Expected Hard bot aiming at randomized targetCenter to have low avg error, got ${entry.score}`
    );
  }
});

