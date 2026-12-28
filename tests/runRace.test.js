import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunRace, runRaceMeta } from '../src/games/runRace.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';
import { rankResults } from '../src/core/scoring.js';

function createSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('runRaceMeta exports expected metadata and generates fair identical hurdles across lanes', () => {
  assert.equal(runRaceMeta.id, 'runRace');
  assert.equal(runRaceMeta.name, 'Koşu Yarışı');
  assert.equal(runRaceMeta.icon, '🏃');
  assert.equal(runRaceMeta.badge, 'HIZ');
  assert.equal(runRaceMeta.accent, '#FB923C');
  assert.equal(runRaceMeta.trackLength, 1000);
  assert.equal(runRaceMeta.durationSeconds, 18);

  const game = createRunRace({
    activePlayerIds: [0, 1, 2, 3],
    rng: createSeededRng(123)
  });

  assert.ok(
    game.hurdlePositions.length >= 7 && game.hurdlePositions.length <= 8,
    `Expected 7-8 hurdles, got ${game.hurdlePositions.length}`
  );

  for (const hx of game.hurdlePositions) {
    assert.ok(hx >= 150 && hx <= 910, `Hurdle x=${hx} should be in [150, 910]`);
  }

  // First hurdle is never tall; ~30% of hurdles are tall (height 66 vs standard 42)
  assert.equal(game.runners[0].hurdles[0].tall, false);
  assert.equal(game.runners[0].hurdles[0].height, 42);
  const tallHurdles = game.runners[0].hurdles.filter((h) => h.tall);
  assert.ok(tallHurdles.length >= 1, 'Expected at least one tall hurdle on the track');
  for (const th of tallHurdles) {
    assert.equal(th.height, 66);
  }

  // 3 turbo pads shared identically across lanes
  assert.equal(game.turboPads.length, 3);

  // Every lane has the exact same hurdle & turbo pad layout
  const baseLayout = game.runners[0].hurdles.map((h) => ({ x: h.x, tall: h.tall, height: h.height }));
  const basePads = game.runners[0].turboPads.map((p) => p.x);
  for (const id of [1, 2, 3]) {
    assert.deepEqual(
      game.runners[id].hurdles.map((h) => ({ x: h.x, tall: h.tall, height: h.height })),
      baseLayout
    );
    assert.deepEqual(
      game.runners[id].turboPads.map((p) => p.x),
      basePads
    );
  }
});

test('Automatic running advances all active players forward without input', () => {
  const game = createRunRace({
    activePlayerIds: [0, 1, 2],
    rng: () => 0.5
  });

  game.update(0.5);

  assert.equal(game.isFinished, false);
  for (const id of [0, 1, 2]) {
    const r = game.runners[id];
    assert.ok(r.x > 60 && r.x < 75, `Expected runner ${id} around ~67.5 units, got ${r.x}`);
    assert.equal(r.y, 0);
  }
  assert.ok(Math.abs(game.runners[0].x - game.runners[1].x) < 1e-6);
  assert.ok(Math.abs(game.runners[1].x - game.runners[2].x) < 1e-6);
});

test('Jumping clears a hurdle cleanly without stumbling, calls playJump, and grants speed boost', () => {
  const audioEvents = [];
  const audio = {
    playJump: (id) => audioEvents.push(`jump:${id}`),
    playBump: (id) => audioEvents.push(`bump:${id}`)
  };

  const game = createRunRace({
    activePlayerIds: [0, 1],
    audio,
    rng: () => 0.5
  });

  const firstHurdleX = game.hurdlePositions[0];
  // Run until ~44 units (~0.33s) before the first hurdle
  while (game.runners[0].x < firstHurdleX - 44) {
    game.update(1 / 60);
  }

  // Player 0 jumps cleanly over the first hurdle
  game.onPress(0);
  assert.ok(audioEvents.includes('jump:0'));
  assert.ok(game.runners[0].vy > 0);

  let boostSeen = false;
  while (game.runners[0].x < firstHurdleX + 35) {
    game.update(1 / 60);
    if (game.runners[0].boostTimer > 0) {
      boostSeen = true;
    }
  }

  assert.equal(game.runners[0].stumbles, 0);
  assert.equal(game.runners[0].stumbleTimer, 0);
  assert.equal(game.runners[0].hurdles[0].hit, false);
  assert.equal(game.runners[0].hurdles[0].cleared, true);
  assert.equal(game.runners[0].clearedHurdles, 1);
  assert.equal(boostSeen, true, 'Expected clean hurdle clear to trigger boostTimer');
  assert.equal(audioEvents.includes('bump:0'), false);
});

test('Jump input buffer triggers an immediate jump on landing when pressed just before touchdown', () => {
  const game = createRunRace({
    activePlayerIds: [0, 1],
    rng: () => 0.5
  });

  game.onPress(0);
  assert.equal(game.runners[0].jumpCount, 1);

  // Advance ~0.61s into the ~0.667s jump arc (just ~0.055s before landing)
  game.update(0.61);
  assert.ok(game.runners[0].y > 0, 'Runner should still be airborne shortly before landing');

  // Tap while airborne within 0.1s buffer window
  game.onPress(0);
  assert.equal(game.runners[0].jumpCount, 1);

  // Advance past touchdown -> buffered jump should fire automatically
  game.update(0.08);
  assert.equal(game.runners[0].jumpCount, 2);
  assert.ok(game.runners[0].y > 0 && game.runners[0].vy > 0);
});

test('Not jumping collides with hurdle, triggers stumble, calls playBump, and slows runner relative to a jumper', () => {
  const bumps = [];
  const audio = {
    playJump: () => {},
    playBump: (id) => bumps.push(id)
  };

  const game = createRunRace({
    activePlayerIds: [0, 1],
    audio,
    rng: () => 0.5
  });

  const firstHurdleX = game.hurdlePositions[0];

  // Advance until ideal jump window before first hurdle
  while (game.runners[0].x < firstHurdleX - 44) {
    game.update(1 / 60);
  }

  // Player 0 jumps; Player 1 does NOT jump
  game.onPress(0);

  // Advance 0.9s so P0 clears & boosts while P1 hits hurdle & suffers stumble penalty
  for (let i = 0; i < 54; i += 1) {
    game.update(1 / 60);
  }

  assert.equal(game.runners[1].hurdles[0].hit, true);
  assert.equal(game.runners[1].stumbles, 1);
  assert.ok(bumps.includes(1), 'Expected audio.playBump to be called on hurdle hit');
  assert.equal(game.runners[0].stumbles, 0);
  assert.ok(
    game.runners[0].x > game.runners[1].x + 35,
    `Expected jumper (${game.runners[0].x.toFixed(1)}) to pull well ahead of stumbler (${game.runners[1].x.toFixed(1)})`
  );
});

test('Reaching trackLength finishes the race immediately and ranks leader #1 with Turkish labels', () => {
  const game = createRunRace({
    activePlayerIds: [0, 1, 2],
    rng: () => 0.5,
    trackLength: 600,
    durationSeconds: 18
  });

  const bot = new BotController(BOT_DIFFICULTIES.HARD, () => 0.5);
  const actions = {
    press: (id) => game.onPress(id),
    release: (id) => game.onRelease(id)
  };

  // Drive Player 2 cleanly with Hard bot while P0 & P1 never jump (stumbling on hurdles)
  for (let i = 0; i < 600 && !game.isFinished; i += 1) {
    bot.update(game, [2], 1 / 60, actions);
    game.update(1 / 60);
  }

  assert.equal(game.isFinished, true);
  assert.equal(game.winnerId, 2);
  assert.equal(game.runners[2].x, 600);
  assert.equal(game.runners[2].finished, true);

  const res = game.getResult();
  assert.equal(res.higherIsBetter, true);

  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });
  assert.equal(ranked[0].playerId, 2);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].score, 600);
  assert.equal(ranked[0].metricLabel, 'Bitişe ulaştı!');

  // Trailing players show %XX parkur label and lower score
  for (const loser of ranked.slice(1)) {
    assert.ok(loser.score < 600);
    assert.match(loser.metricLabel, /^%\d{1,2} parkur$/);
  }
});

test('Race also finishes cleanly when durationSeconds expires', () => {
  const game = createRunRace({
    activePlayerIds: [0, 1],
    rng: () => 0.5,
    trackLength: 1000,
    durationSeconds: 1.0
  });

  game.update(0.5);
  assert.equal(game.isFinished, false);
  game.update(0.6);
  assert.equal(game.isFinished, true);
  assert.equal(game.winnerId, null);

  const res = game.getResult();
  for (const entry of res.entries) {
    assert.match(entry.metricLabel, /^%\d{1,2} parkur$/);
  }
});

test('Bot stepBot detects and jumps cleanly over upcoming hurdles and scales with difficulty', () => {
  // Deterministic Hard bot clears all hurdles cleanly
  const game = createRunRace({
    activePlayerIds: [0, 1],
    rng: () => 0.5
  });

  const hardBot = new BotController(BOT_DIFFICULTIES.HARD, () => 0.5);
  const actions = {
    press: (id) => game.onPress(id),
    release: (id) => game.onRelease(id)
  };

  for (let i = 0; i < 600 && !game.isFinished; i += 1) {
    hardBot.update(game, [0], 1 / 60, actions);
    game.update(1 / 60);
  }

  assert.equal(game.isFinished, true);
  assert.equal(game.winnerId, 0);
  assert.equal(game.runners[0].stumbles, 0);
  assert.equal(game.runners[0].clearedHurdles, game.hurdlePositions.length);
  assert.ok(game.runners[0].jumpCount >= game.hurdlePositions.length);
  assert.ok(game.runners[1].stumbles > 0);

  // Verify Hard bot consistently outperforms Easy bot with randomized jitter
  let hardWins = 0;
  for (let trial = 0; trial < 8; trial += 1) {
    const g = createRunRace({
      activePlayerIds: [0, 1],
      rng: createSeededRng(100 + trial)
    });
    const hardCtrl = new BotController(BOT_DIFFICULTIES.HARD, createSeededRng(200 + trial));
    const easyCtrl = new BotController(BOT_DIFFICULTIES.EASY, createSeededRng(300 + trial));
    const act = {
      press: (id) => g.onPress(id),
      release: (id) => g.onRelease(id)
    };
    for (let step = 0; step < 700 && !g.isFinished; step += 1) {
      hardCtrl.update(g, [0], 1 / 60, act);
      easyCtrl.update(g, [1], 1 / 60, act);
      g.update(1 / 60);
    }
    if (g.runners[0].x >= g.runners[1].x) {
      hardWins += 1;
    }
  }
  assert.ok(hardWins >= 6, `Expected Hard bot to beat Easy bot in >= 6/8 races, got ${hardWins}/8`);
});

test('render executes cleanly across active states without throwing', () => {
  const game = createRunRace({
    activePlayerIds: [0, 1, 2, 3],
    rng: () => 0.5
  });

  // Trigger jump, stumble, and boost states
  const firstHurdleX = game.hurdlePositions[0];
  while (game.runners[0].x < firstHurdleX - 44) {
    game.update(1 / 60);
  }
  game.onPress(0);
  game.update(0.35);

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
    ellipse: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    fillText: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    clip: noop,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1
  };

  assert.doesNotThrow(() => {
    game.render(mockCtx, { x: 0, y: 0, width: 800, height: 500 });
  });
});

test('Double jump performs crisp mid-air hop, spawns ring puff, calls playJump, and clears tall hurdle while single jump hits it', () => {
  const jumpEvents = [];
  const audio = {
    playJump: (id) => jumpEvents.push(id),
    playBump: () => {},
    playScore: () => {}
  };

  const game = createRunRace({
    activePlayerIds: [0, 1],
    audio,
    rng: createSeededRng(77)
  });

  const tallIdx = game.runners[0].hurdles.findIndex((h) => h.tall);
  assert.ok(tallIdx > 0, 'Expected a tall hurdle after index 0');
  const tallX = game.runners[0].hurdles[tallIdx].x;

  // Position both runners cleanly before the tall hurdle and mark earlier hurdles cleared
  for (const id of [0, 1]) {
    const r = game.runners[id];
    r.x = tallX - 66;
    r.y = 0;
    r.vy = 0;
    r.jumpsUsed = 0;
    r.boostTimer = 0;
    r.stumbleTimer = 0;
    r.hurdles.forEach((h, i) => {
      if (i < tallIdx) h.cleared = true;
    });
    r.turboPads.forEach((p) => {
      if (p.x < tallX) p.triggered = true;
    });
  }

  // Player 0 performs first jump from ground
  game.onPress(0);
  assert.equal(game.runners[0].jumpsUsed, 1);
  assert.equal(jumpEvents.filter((id) => id === 0).length, 1);

  // Advance ~0.22s until airborne near apex, then double jump for Player 0
  for (let i = 0; i < 13; i += 1) {
    game.update(1 / 60);
    // Player 1 performs only a single jump at standard lead distance (~44 units before hurdle)
    if (game.runners[1].jumpCount === 0 && game.runners[1].x >= tallX - 44) {
      game.onPress(1);
    }
  }

  assert.ok(game.runners[0].y > 30, 'Player 0 should be airborne before double jump');
  game.onPress(0);

  assert.equal(game.runners[0].jumpsUsed, 2);
  assert.ok(Math.abs(game.runners[0].vy - 320 * 0.86) < 1e-6, 'Double jump sets vy = JUMP_VELOCITY * 0.86');
  assert.equal(jumpEvents.filter((id) => id === 0).length, 2, 'Double jump invokes audio.playJump()');
  assert.ok(
    game.runners[0].particles.some((p) => p.isRing),
    'Double jump spawns a mid-air ring puff'
  );

  // Advance both runners past the tall hurdle
  while (game.runners[0].x < tallX + 35) {
    game.update(1 / 60);
  }

  assert.equal(game.runners[0].hurdles[tallIdx].cleared, true, 'Double jump clears tall hurdle cleanly');
  assert.equal(game.runners[0].hurdles[tallIdx].hit, false);
  assert.equal(game.runners[0].stumbles, 0);

  assert.equal(game.runners[1].hurdles[tallIdx].hit, true, 'Single jump cannot clear tall hurdle (height 66)');
  assert.equal(game.runners[1].stumbles, 1);
});

test('Turbo pad grants 0.65s +28% speed boost and calls playScore only when grounded', () => {
  const scoreEvents = [];
  const audio = {
    playJump: () => {},
    playBump: () => {},
    playScore: (id) => scoreEvents.push(id)
  };

  const game = createRunRace({
    activePlayerIds: [0, 1],
    audio,
    rng: () => 0.5
  });

  assert.equal(game.turboPads.length, 3);
  const padX = game.turboPads[0].x;

  // Place both runners just before the first turbo pad (mark earlier hurdles cleared)
  for (const id of [0, 1]) {
    const r = game.runners[id];
    r.x = padX - 28;
    r.y = 0;
    r.vy = 0;
    r.boostTimer = 0;
    r.stumbleTimer = 0;
    r.hurdles.forEach((h) => {
      if (h.x < padX) h.cleared = true;
    });
  }

  // Player 1 jumps over the turbo pad; Player 0 stays grounded to cross it
  game.onPress(1);

  let p0TriggeredAt = null;
  for (let i = 0; i < 20; i += 1) {
    game.update(1 / 60);
    if (p0TriggeredAt === null && game.runners[0].turboPads[0].triggered) {
      p0TriggeredAt = game.runners[0].boostTimer;
    }
  }

  assert.equal(game.runners[0].turboPads[0].triggered, true);
  assert.ok(p0TriggeredAt > 0.6 && p0TriggeredAt <= 0.65, `Expected ~0.65s turbo boost, got ${p0TriggeredAt}`);
  assert.ok(scoreEvents.includes(0), 'Crossing turbo pad calls audio.playScore()');

  // Airborne Player 1 should NOT have triggered the turbo pad
  assert.equal(game.runners[1].turboPads[0].triggered, false);
  assert.equal(scoreEvents.includes(1), false);

  // Measure Player 0 speed during turbo boost (+28% over BASE_SPEED = 135 -> ~172.8)
  const xBefore = game.runners[0].x;
  game.update(0.1);
  const speed = (game.runners[0].x - xBefore) / 0.1;
  assert.ok(
    Math.abs(speed - 135 * 1.28) < 1.0,
    `Expected turbo speed ~${(135 * 1.28).toFixed(1)}, got ${speed.toFixed(1)}`
  );
  assert.ok(
    game.runners[0].x > game.runners[1].x + 10,
    'Turbo-boosted runner pulls ahead of runner who skipped the turbo pad'
  );
});

test('Hurdle stumble collision triggers effects.shake(6, 0.14)', () => {
  const shakes = [];
  const effects = {
    shake: (intensity, duration) => shakes.push({ intensity, duration })
  };

  const game = createRunRace({
    activePlayerIds: [0, 1],
    effects,
    rng: () => 0.5
  });

  const firstHurdleX = game.hurdlePositions[0];
  while (game.runners[0].x < firstHurdleX + 20) {
    game.update(1 / 60);
  }

  assert.equal(game.runners[0].stumbles, 1);
  assert.ok(
    shakes.some((s) => s.intensity === 6 && s.duration === 0.14),
    `Expected stumble shake(6, 0.14), got ${JSON.stringify(shakes)}`
  );
});

