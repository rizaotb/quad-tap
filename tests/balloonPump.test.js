import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRAVE_BONUS_MULTIPLIER,
  BRAVE_THRESHOLD,
  BURST_LIMIT_MAX,
  BURST_LIMIT_MIN,
  DEFAULT_HEATS,
  FINISH_BEAT_SECONDS,
  HEAT_DURATION_SECONDS,
  HEAT_PAUSE_SECONDS,
  INITIAL_SIZE,
  TENSION_THRESHOLD,
  balloonPumpMeta,
  createBalloonPump
} from '../src/games/balloonPump.js';
import { rankResults } from '../src/core/scoring.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';

function seededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

test('balloonPumpMeta and initial state initialize 2 heats and 2-4 bays with burstLimit in [0.58, 1.00]', () => {
  assert.equal(balloonPumpMeta.id, 'balloonPump');
  assert.equal(balloonPumpMeta.name, 'Balon Şişirme');
  assert.equal(balloonPumpMeta.icon, '🎈');
  assert.equal(balloonPumpMeta.badge, 'RİSK');
  assert.equal(balloonPumpMeta.accent, '#EC4899');
  assert.equal(balloonPumpMeta.durationSeconds, 20);
  assert.ok(balloonPumpMeta.shortRule.includes('Basılı tutarak'));

  const rng = seededRng(101);
  const game = createBalloonPump({ activePlayerIds: [0, 1, 2, 3], rng });
  assert.equal(game.id, 'balloonPump');
  assert.equal(game.isFinished, false);
  assert.equal(game.totalHeats, DEFAULT_HEATS);
  assert.equal(game.currentHeat, 1);
  assert.equal(game.inHeatPause, false);
  assert.equal(game.timeLeft, HEAT_DURATION_SECONDS);

  const limits = [];
  for (const id of [0, 1, 2, 3]) {
    const bay = game.bays[id];
    assert.ok(bay, `Bay for player ${id} should exist`);
    assert.equal(bay.size, INITIAL_SIZE);
    assert.equal(bay.holding, false);
    assert.equal(bay.locked, false);
    assert.equal(bay.popped, false);
    assert.equal(bay.braveBonus, false);
    assert.equal(bay.totalScore, 0);
    assert.ok(
      bay.burstLimit >= BURST_LIMIT_MIN && bay.burstLimit <= BURST_LIMIT_MAX,
      `burstLimit ${bay.burstLimit} must be in [${BURST_LIMIT_MIN}, ${BURST_LIMIT_MAX}]`
    );
    limits.push(bay.burstLimit);
  }

  // Independent per-player sampling should produce distinct burst limits
  assert.ok(new Set(limits).size >= 3, 'Players should have independent hidden burst limits');
});

test('holding inflates balloon, ignores zero-hold micro-release, and releasing locks score cleanly', () => {
  const sounds = [];
  const audio = {
    playCharge: () => sounds.push('charge'),
    playScore: () => sounds.push('score'),
    playEliminate: () => sounds.push('eliminate')
  };

  // Fixed high burstLimit (1.0) so moderate inflation stays strictly below 80% brave threshold
  const game = createBalloonPump({
    activePlayerIds: [0, 1],
    audio,
    heats: 1,
    rng: () => 1.0
  });

  // Zero-hold accidental tap release should NOT lock the balloon
  game.onPress(0);
  game.onRelease(0);
  assert.equal(game.bays[0].locked, false);
  assert.equal(game.bays[0].holding, false);
  assert.equal(game.bays[0].size, INITIAL_SIZE);
  assert.equal(sounds.includes('score'), false);

  // Hold to inflate well past 0.10 but safely below 0.80 brave threshold
  game.onPress(0);
  assert.equal(game.bays[0].holding, true);
  game.update(0.85);
  assert.ok(game.bays[0].size > 0.35 && game.bays[0].size < 0.75);
  assert.ok(sounds.includes('charge'), 'Holding should emit periodic charge ticks');

  // Release locks balloon, plays score sound, and spawns sparkles
  const sizeBeforeRelease = game.bays[0].size;
  game.onRelease(0);
  assert.equal(game.bays[0].locked, true);
  assert.equal(game.bays[0].holding, false);
  assert.equal(game.bays[0].popped, false);
  assert.equal(game.bays[0].braveBonus, false);
  assert.equal(game.bays[0].finalSize, sizeBeforeRelease);
  assert.ok(sounds.includes('score'), 'Locking balloon should call audio.playScore');
  assert.ok(
    game.particles.some((p) => p.playerId === 0 && p.kind === 'sparkle'),
    'Locking should spawn celebratory sparkles'
  );

  // Further presses after lock must be ignored
  game.onPress(0);
  assert.equal(game.bays[0].holding, false);

  const entry0 = game.getResult().entries.find((e) => e.playerId === 0);
  const expectedPts = Math.round(sizeBeforeRelease * 100);
  assert.equal(entry0.score, expectedPts);
  assert.equal(entry0.metricLabel, `${expectedPts} puan`);
});

test('Cesaret Bonusu (+15%) triggers when locking at size/burstLimit >= 0.80 and not below', () => {
  // Both players get burstLimit = 0.80 (rng = 0.5238 -> ~0.80)
  const game = createBalloonPump({
    activePlayerIds: [0, 1],
    heats: 1,
    rng: () => (0.8 - BURST_LIMIT_MIN) / (BURST_LIMIT_MAX - BURST_LIMIT_MIN)
  });

  // P0 locks safely below 80% of burstLimit (~0.50 / 0.80 = 62.5%)
  game.onPress(0);
  while (game.bays[0].size / game.bays[0].burstLimit < 0.62) {
    game.update(0.01);
  }
  const size0 = game.bays[0].size;
  game.onRelease(0);

  assert.equal(game.bays[0].locked, true);
  assert.equal(game.bays[0].braveBonus, false);
  assert.equal(game.bays[0].heatScore, Math.round(size0 * 100));

  // P1 pushes into >= 80% brave zone (~0.88 of burstLimit) and locks
  game.onPress(1);
  while (game.bays[1].size / game.bays[1].burstLimit < BRAVE_THRESHOLD + 0.06) {
    game.update(0.01);
  }
  const size1 = game.bays[1].size;
  assert.ok(size1 / game.bays[1].burstLimit >= BRAVE_THRESHOLD);
  game.onRelease(1);

  assert.equal(game.bays[1].locked, true);
  assert.equal(game.bays[1].popped, false);
  assert.equal(game.bays[1].braveBonus, true, 'Locking at >= 80% of burstLimit awards Cesaret Bonusu');
  assert.equal(game.bays[1].braveBonusCount, 1);
  assert.equal(
    game.bays[1].heatScore,
    Math.round(size1 * 100 * BRAVE_BONUS_MULTIPLIER),
    'Cesaret Bonusu applies +15% multiplier to heat score'
  );
  assert.ok(
    game.bays[1].heatScore > Math.round(size1 * 100),
    'Brave bonus score is strictly greater than base score'
  );
});

test('holding past burstLimit triggers tension cue, pops with score 0, and calls effects.shake(10, 0.24)', () => {
  const soundsA = [];
  const shakesA = [];
  const gameA = createBalloonPump({
    activePlayerIds: [0, 1],
    heats: 1,
    audio: {
      playCharge: () => soundsA.push('charge'),
      playEliminate: () => soundsA.push('eliminate'),
      playBump: () => soundsA.push('bump')
    },
    effects: {
      shake: (intensity, duration) => shakesA.push({ intensity, duration })
    },
    rng: seededRng(19)
  });

  // Inflate player 0 until entering tension zone (> 0.72 ratio) and then pop
  gameA.onPress(0);
  let sawTension = false;
  for (let i = 0; i < 200 && !gameA.bays[0].popped; i += 1) {
    gameA.update(0.02);
    const ratio = gameA.bays[0].size / gameA.bays[0].burstLimit;
    if (!gameA.bays[0].popped && ratio > TENSION_THRESHOLD) {
      assert.ok(gameA.bays[0].tension > 0, 'Tension must rise above 0.72 ratio');
      sawTension = true;
    }
  }

  assert.equal(sawTension, true, 'Should pass through visible tension zone before popping');
  assert.equal(gameA.bays[0].popped, true);
  assert.equal(gameA.bays[0].holding, false);
  assert.equal(gameA.bays[0].finalSize, 0);
  assert.equal(gameA.bays[0].heatScore, 0);
  assert.deepEqual(shakesA, [{ intensity: 10, duration: 0.24 }]);
  assert.ok(soundsA.includes('eliminate'), 'Pop should call playEliminate when available');
  assert.ok(
    gameA.particles.some((p) => p.playerId === 0 && p.kind === 'shard'),
    'Pop should spawn burst shard particles'
  );
  assert.ok(
    gameA.rings.some((r) => r.playerId === 0),
    'Pop should spawn shockwave ring'
  );

  const entry0 = gameA.getResult().entries.find((e) => e.playerId === 0);
  assert.equal(entry0.score, 0);
  assert.equal(entry0.metricLabel, 'PATLADI (0)');

  // Verify fallback to playBump when playEliminate is not provided
  const soundsB = [];
  const gameB = createBalloonPump({
    activePlayerIds: [0, 1],
    heats: 1,
    audio: { playBump: () => soundsB.push('bump') },
    rng: () => 0 // burstLimit = 0.58
  });
  gameB.onPress(0);
  gameB.update(3.0);
  assert.equal(gameB.bays[0].popped, true);
  assert.deepEqual(soundsB, ['bump']);
});

test('2 quick heats sum Heat 1 + Heat 2 points, allow pop recovery in Heat 2, and label double-pop as PATLADI (0)', () => {
  const shakes = [];
  const game = createBalloonPump({
    activePlayerIds: [0, 1, 2],
    effects: { shake: (intensity, duration) => shakes.push({ intensity, duration }) },
    rng: seededRng(2026)
  });

  assert.equal(game.totalHeats, 2);
  assert.equal(game.currentHeat, 1);
  const heat1Limits = [0, 1, 2].map((id) => game.bays[id].burstLimit);

  // HEAT 1:
  // P0 locks safely (~0.45)
  game.onPress(0);
  while (game.bays[0].size < 0.45) game.update(0.01);
  game.onRelease(0);
  const p0Heat1Score = game.bays[0].heatScore;
  assert.ok(p0Heat1Score >= 40);

  // P1 pops in Heat 1 -> gets 0 for Heat 1, triggers pop shake, but will recover in Heat 2!
  game.onPress(1);
  for (let i = 0; i < 200 && !game.bays[1].popped; i += 1) {
    game.update(0.02);
  }
  assert.equal(game.bays[1].popped, true);
  assert.equal(game.bays[1].heatScore, 0);
  assert.equal(shakes.length, 1);
  assert.deepEqual(shakes[0], { intensity: 10, duration: 0.24 });

  // P2 also pops in Heat 1
  game.onPress(2);
  for (let i = 0; i < 200 && !game.bays[2].popped; i += 1) {
    game.update(0.02);
  }
  assert.equal(game.bays[2].popped, true);

  // All players resolved in Heat 1 -> enters 0.9s inter-heat pause, NOT finished yet!
  assert.equal(game.isFinished, false);
  assert.equal(game.inHeatPause, true);
  assert.equal(game.currentHeat, 1);
  assert.ok(
    Math.abs(game.heatPauseLeft - HEAT_PAUSE_SECONDS) < 0.05,
    `Expected ~${HEAT_PAUSE_SECONDS}s pause between heats, got ${game.heatPauseLeft}`
  );

  // Inputs during inter-heat pause are ignored
  game.onPress(1);
  assert.equal(game.bays[1].holding, false);

  // Advance past 0.9s pause -> Heat 2 starts with fresh balloons & fresh burst limits!
  game.update(HEAT_PAUSE_SECONDS + 0.05);
  assert.equal(game.inHeatPause, false);
  assert.equal(game.currentHeat, 2);
  assert.equal(game.isFinished, false);

  const heat2Limits = [0, 1, 2].map((id) => game.bays[id].burstLimit);
  assert.ok(
    heat2Limits.some((lim, i) => Math.abs(lim - heat1Limits[i]) > 1e-4),
    'Heat 2 assigns fresh independent burst limits'
  );

  for (const id of [0, 1, 2]) {
    const bay = game.bays[id];
    assert.equal(bay.size, INITIAL_SIZE);
    assert.equal(bay.locked, false);
    assert.equal(bay.popped, false);
    assert.equal(bay.braveBonus, false);
    assert.ok(bay.burstLimit >= BURST_LIMIT_MIN && bay.burstLimit <= BURST_LIMIT_MAX);
  }

  // HEAT 2:
  // P0 locks again (~0.42)
  game.onPress(0);
  while (game.bays[0].size < 0.42) game.update(0.01);
  game.onRelease(0);
  const p0Heat2Score = game.bays[0].heatScore;

  // P1 recovers in Heat 2 and hits Cesaret Bonusu (>= 85% of burstLimit)!
  game.onPress(1);
  while (game.bays[1].size / game.bays[1].burstLimit < 0.85) {
    game.update(0.01);
  }
  game.onRelease(1);
  assert.equal(game.bays[1].locked, true);
  assert.equal(game.bays[1].popped, false);
  assert.equal(game.bays[1].braveBonus, true);
  const p1Heat2Score = game.bays[1].heatScore;
  assert.ok(p1Heat2Score > 0, 'P1 recovers with positive points in Heat 2 after popping in Heat 1');

  // P2 pops again in Heat 2 (double pop!)
  game.onPress(2);
  for (let i = 0; i < 200 && !game.bays[2].popped; i += 1) {
    game.update(0.02);
  }
  assert.equal(game.bays[2].popped, true);

  // Brief finish beat after Heat 2 resolves, then finished!
  assert.equal(game.isFinished, false);
  game.update(FINISH_BEAT_SECONDS + 0.05);
  assert.equal(game.isFinished, true);

  const result = game.getResult();
  assert.equal(result.higherIsBetter, true);

  const e0 = result.entries.find((e) => e.playerId === 0);
  const e1 = result.entries.find((e) => e.playerId === 1);
  const e2 = result.entries.find((e) => e.playerId === 2);

  assert.equal(e0.score, p0Heat1Score + p0Heat2Score);
  assert.deepEqual(e0.heatScores, [p0Heat1Score, p0Heat2Score]);
  assert.equal(e0.metricLabel, `${e0.score} puan (2 el)`);

  assert.equal(e1.score, p1Heat2Score);
  assert.deepEqual(e1.heatScores, [0, p1Heat2Score]);
  assert.equal(e1.popped, false);
  assert.equal(e1.braveBonusCount, 1);
  assert.equal(e1.metricLabel, `${e1.score} puan (2 el)`);

  assert.equal(e2.score, 0);
  assert.deepEqual(e2.heatScores, [0, 0]);
  assert.equal(e2.popped, true);
  assert.equal(e2.metricLabel, 'PATLADI (0)');

  const ranked = rankResults(result.entries, { higherIsBetter: true });
  assert.equal(ranked[ranked.length - 1].playerId, 2, 'Double-popped player ranks last');
});

test('heat timeout auto-locks unpopped balloons, transitions Heat 1 -> Heat 2, and finishes on final heat timeout', () => {
  // Single-heat timeout check
  const single = createBalloonPump({
    activePlayerIds: [0, 1],
    heats: 1,
    durationSeconds: 5,
    rng: seededRng(88)
  });

  single.onPress(0);
  single.update(0.6);
  const p0PartialSize = single.bays[0].size;
  single.onRelease(0);

  single.update(4.0);
  single.onPress(1);
  single.update(0.45); // crosses 5.0s deadline

  assert.equal(single.isFinished, true);
  assert.equal(single.timeLeft, 0);
  assert.equal(single.bays[1].locked, true);
  assert.equal(single.bays[1].holding, false);
  assert.ok(single.bays[1].finalSize > INITIAL_SIZE);
  assert.equal(single.bays[0].finalSize, p0PartialSize);

  // 2-heat default timeout check (10s per heat + 0.9s pause)
  const twoHeat = createBalloonPump({
    activePlayerIds: [0, 1],
    rng: seededRng(89)
  });
  twoHeat.onPress(0);
  twoHeat.update(0.5);
  twoHeat.onRelease(0);
  const p0H1 = twoHeat.bays[0].heatScore;

  // Let Heat 1 expire at 10s
  twoHeat.update(9.6);
  assert.equal(twoHeat.inHeatPause, true);
  assert.equal(twoHeat.bays[1].locked, true, 'Unresolved player auto-locked on Heat 1 timeout');
  assert.equal(twoHeat.isFinished, false);

  // Advance past 0.9s pause into Heat 2
  twoHeat.update(HEAT_PAUSE_SECONDS + 0.05);
  assert.equal(twoHeat.currentHeat, 2);
  assert.equal(twoHeat.inHeatPause, false);

  // Let Heat 2 expire at 10s -> finishes cleanly
  twoHeat.update(HEAT_DURATION_SECONDS + 0.1);
  assert.equal(twoHeat.isFinished, true);
  const entry0 = twoHeat.getResult().entries.find((e) => e.playerId === 0);
  assert.ok(entry0.score >= p0H1, 'Final score preserves Heat 1 score plus Heat 2 auto-lock');
});

test('stepBot plays both heats cleanly across Easy, Medium, and Hard difficulties', () => {
  for (const difficulty of [
    BOT_DIFFICULTIES.EASY,
    BOT_DIFFICULTIES.MEDIUM,
    BOT_DIFFICULTIES.HARD
  ]) {
    const game = createBalloonPump({
      activePlayerIds: [0, 1, 2, 3],
      rng: seededRng(300 + difficulty.length)
    });
    const bots = new BotController(difficulty, seededRng(400 + difficulty.length));
    const actions = {
      press: (id) => game.onPress(id),
      release: (id) => game.onRelease(id)
    };

    for (let i = 0; i < 1000 && !game.isFinished; i += 1) {
      bots.update(game, [0, 1, 2, 3], 0.025, actions);
      game.update(0.025);
    }

    assert.equal(
      game.isFinished,
      true,
      `Bots (${difficulty}) should resolve both heats and finish match cleanly`
    );
    assert.equal(game.currentHeat, 2, `Bots (${difficulty}) should complete Heat 2`);
    for (const id of [0, 1, 2, 3]) {
      const bay = game.bays[id];
      assert.ok(bay.locked || bay.popped, `Bot ${id} (${difficulty}) must end locked or popped`);
      assert.equal(bay.holding, false);
      assert.equal(bay.heatScores.length, 2, `Bot ${id} should have scores recorded for both heats`);
    }
  }

  // Hard bots should lock higher average 2-heat scores than Easy bots across multiple seeds
  function runAverageScore(difficulty) {
    let total = 0;
    const trials = 12;
    for (let t = 0; t < trials; t += 1) {
      const game = createBalloonPump({
        activePlayerIds: [0, 1],
        rng: seededRng(1000 + t * 17)
      });
      const bots = new BotController(difficulty, seededRng(2000 + t * 31));
      const actions = {
        press: (id) => game.onPress(id),
        release: (id) => game.onRelease(id)
      };
      for (let i = 0; i < 1000 && !game.isFinished; i += 1) {
        bots.update(game, [0, 1], 0.025, actions);
        game.update(0.025);
      }
      for (const e of game.getResult().entries) {
        total += e.score;
      }
    }
    return total / (trials * 2);
  }

  const easyAvg = runAverageScore(BOT_DIFFICULTIES.EASY);
  const hardAvg = runAverageScore(BOT_DIFFICULTIES.HARD);
  assert.ok(
    hardAvg > easyAvg,
    `Expected Hard bots (${hardAvg.toFixed(1)}) to outscore Easy bots (${easyAvg.toFixed(1)})`
  );
});

test('render smoke test draws themed El X/2 header, dark bays, Cesaret badge, status labels, and heat pause banner', () => {
  const game = createBalloonPump({
    activePlayerIds: [0, 1, 2, 3],
    avatars: ['🐱', '🐶', '🦊', '🐼'],
    rng: seededRng(55)
  });

  // Put all 4 bays into distinct visual states:
  // P0: locked with Cesaret Bonusu (>= 80% of burstLimit)
  game.onPress(0);
  while (game.bays[0].size / game.bays[0].burstLimit < 0.84 && !game.bays[0].popped) {
    game.update(0.01);
  }
  game.onRelease(0);
  assert.equal(game.bays[0].braveBonus, true);

  // P1: popped
  game.onPress(1);
  for (let i = 0; i < 160 && !game.bays[1].popped; i += 1) {
    game.update(0.02);
  }

  // P2: inflating in tension zone (> 0.72 ratio)
  game.onPress(2);
  while (game.bays[2].size / game.bays[2].burstLimit < 0.78 && !game.bays[2].popped) {
    game.update(0.01);
  }

  // P3: idle waiting

  const texts = [];
  const textFills = [];
  const fills = [];
  const noop = () => {};
  let currentFill = '';
  const mockCtx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    fill: () => fills.push(currentFill),
    stroke: noop,
    fillRect: noop,
    fillText: (text) => {
      texts.push(String(text));
      textFills.push({ text: String(text), fillStyle: currentFill });
    },
    translate: noop,
    rotate: noop,
    scale: noop,
    clip: noop,
    setLineDash: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(val) {
      currentFill = val;
    },
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1
  };

  const themedArena = {
    x: 0,
    y: 0,
    width: 760,
    height: 560,
    theme: {
      headerInk: '#F8FAFC',
      headerUrgent: '#FF758F',
      trackBg: 'rgba(255, 255, 255, 0.14)'
    }
  };

  assert.doesNotThrow(() => {
    game.render(mockCtx, themedArena);
  });

  assert.ok(fills.includes('#121822'), 'Should render dark rounded player bays (#121822)');
  assert.ok(fills.includes('rgba(255, 255, 255, 0.14)'), 'Should use arena.theme.trackBg');
  const headerEntry = textFills.find((t) => t.text.startsWith('El 1 / 2 • Süre:'));
  assert.ok(headerEntry, 'Should render El 1 / 2 • Süre: Y.Y sn header');
  assert.equal(headerEntry.fillStyle, '#F8FAFC', 'Should use arena.theme.headerInk');
  assert.ok(
    texts.includes('🔥 CESARET +%15!'),
    'Should render golden 🔥 CESARET +%15! badge for brave lock'
  );
  assert.ok(texts.includes('KİLİTLENDİ'), 'Should render KİLİTLENDİ status for locked player');
  assert.ok(texts.includes('PATLADI!'), 'Should render PATLADI! status for popped player');
  assert.ok(texts.includes('ŞİŞİRİYOR...'), 'Should render ŞİŞİRİYOR... status for inflating player');

  // Resolve remaining players to render inter-heat pause banner
  game.onRelease(2);
  game.onPress(3);
  game.update(0.4);
  game.onRelease(3);
  assert.equal(game.inHeatPause, true);
  game.render(mockCtx, { x: 0, y: 0, width: 760, height: 560 });
  assert.ok(
    texts.some((t) => t.includes('EL 1 BİTTİ')),
    'Should render inter-heat transition banner during pause'
  );

  // Also test minimal mockCtx (without optional ellipse/gradient/scale/quadraticCurveTo)
  const minimalCtx = {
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
    clip: noop
  };
  assert.doesNotThrow(() => {
    game.render(minimalCtx, { x: 0, y: 0, width: 640, height: 480 });
  });
});
