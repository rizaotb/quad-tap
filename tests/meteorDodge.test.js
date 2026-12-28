import test from 'node:test';
import assert from 'node:assert/strict';
import { createMeteorDodge, meteorDodgeMeta } from '../src/games/meteorDodge.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';
import { rankResults } from '../src/core/scoring.js';

test('Meteor Dodge metadata and initial staggered player layout', () => {
  assert.equal(meteorDodgeMeta.id, 'meteorDodge');
  assert.equal(meteorDodgeMeta.name, 'Meteor Yağmuru');
  assert.equal(
    meteorDodgeMeta.shortRule,
    'Tek dokunuşla yön değiştir, düşen meteorlardan en uzun süre kaç!'
  );
  assert.equal(meteorDodgeMeta.badge, 'HAYATTA KAL');
  assert.equal(meteorDodgeMeta.accent, '#EF4444');
  assert.equal(meteorDodgeMeta.durationSeconds, 25);

  const game = createMeteorDodge({ activePlayerIds: [0, 1, 2, 3], rng: () => 0.5 });
  assert.equal(game.id, 'meteorDodge');
  assert.equal(game.isFinished, false);
  assert.equal(game.timeLeft, 25);

  const yValues = new Set();
  for (const id of [0, 1, 2, 3]) {
    const p = game.players[id];
    assert.ok(p, `Player ${id} exists`);
    assert.equal(p.alive, true);
    assert.ok(p.x > p.radius && p.x < 1 - p.radius, `Player ${id} starts within [0, 1]`);
    assert.ok(p.y >= 0.84 - 1e-6 && p.y <= 0.90 + 1e-6, `Player ${id} y in [0.84, 0.90], got ${p.y}`);
    assert.ok(p.dir === 1 || p.dir === -1);
    yValues.add(Number(p.y.toFixed(4)));
  }
  assert.equal(yValues.size, 4, 'All 4 players have distinct staggered y coordinates');
});

test('onPress flips direction with dash burst, spawns sparks, plays tap sound, and walls bounce inside [0, 1]', () => {
  const tapIds = [];
  const mockAudio = {
    playTap: (id) => tapIds.push(id)
  };

  const game = createMeteorDodge({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0.5 });
  const p0 = game.players[0];
  const p1 = game.players[1];

  // Put both at same x and dir so we can measure dash burst directly
  p0.x = 0.5;
  p0.dir = 1;
  p1.x = 0.5;
  p1.dir = -1;

  const particlesBefore = game.particles.length;
  game.onPress(0);

  assert.equal(p0.dir, -1, 'onPress immediately flips horizontal direction');
  assert.ok(p0.dashTimer > 0, 'onPress activates brief dash burst');
  assert.ok(game.particles.length > particlesBefore, 'onPress spawns trail spark particles');
  assert.deepEqual(tapIds, [0]);

  // Advance 0.1s (before first meteor drops): p0 should travel further than non-dashing p1
  game.update(0.1);
  const p0Dist = Math.abs(p0.x - 0.5);
  const p1Dist = Math.abs(p1.x - 0.5);
  assert.ok(p0Dist > p1Dist * 1.25, `Dashing player (${p0Dist}) should outpace cruising player (${p1Dist})`);

  // Test right wall bounce
  p0.x = 1 - p0.radius - 0.01;
  p0.dir = 1;
  p0.dashTimer = 0;
  game.meteors.length = 0;
  game.update(0.12);
  assert.equal(p0.dir, -1, 'Player bounces off right wall to dir = -1');
  assert.ok(p0.x >= p0.radius && p0.x <= 1 - p0.radius, 'Player stays strictly inside [0, 1] after right bounce');

  // Test left wall bounce
  p0.x = p0.radius + 0.01;
  p0.dir = -1;
  game.meteors.length = 0;
  game.update(0.12);
  assert.equal(p0.dir, 1, 'Player bounces off left wall to dir = 1');
  assert.ok(p0.x >= p0.radius && p0.x <= 1 - p0.radius, 'Player stays strictly inside [0, 1] after left bounce');
});

test('Meteor telegraphing transitions to falling, collision eliminates players, plays audio, and ranks accurately', () => {
  const audioLog = [];
  const mockAudio = {
    playEliminate: () => audioLog.push('eliminate'),
    playBump: () => audioLog.push('bump')
  };

  const game = createMeteorDodge({ activePlayerIds: [0, 1, 2], audio: mockAudio, rng: () => 0.5 });

  // Advance enough for first meteor to spawn and verify 0.38s telegraph phase
  game.update(0.32);
  assert.ok(game.meteors.length >= 1, 'Meteor spawns after initial delay');
  assert.ok(game.meteors[0].warningTimer > 0, 'Freshly spawned meteor starts in warning telegraph phase');
  assert.equal(game.meteors[0].falling, false);

  // Clear natural meteors and place deterministic threats to eliminate P0 early, then P1 later
  game.meteors.length = 0;
  game.players[2].x = 0.85;
  game.players[2].dir = -1;

  game.players[0].x = 0.25;
  game.players[0].dir = 1;
  game.meteors.push({
    id: 901,
    x: 0.25,
    y: game.players[0].y - 0.02,
    vy: 0.5,
    radius: 0.045,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 2
  });

  const particlesBeforeHit = game.particles.length;
  game.update(0.02);

  assert.equal(game.players[0].alive, false, 'P0 eliminated on meteor impact');
  assert.ok(game.players[0].survivalTime > 0.3, 'Records survival time on elimination');
  assert.deepEqual(game.eliminatedOrder, [0]);
  assert.equal(game.isFinished, false, 'Game continues while 2 players remain alive');
  assert.ok(game.particles.length > particlesBeforeHit, 'Explosion particles spawned on elimination');
  assert.deepEqual(audioLog, ['eliminate']);

  // Advance safely for ~1 second before eliminating P1
  game.meteors.length = 0;
  game.update(0.2);
  game.meteors.length = 0;
  game.players[1].x = 0.4;
  game.players[1].dir = 1;
  game.players[2].x = 0.85;
  game.players[2].dir = -1;
  game.meteors.push({
    id: 902,
    x: 0.4,
    y: game.players[1].y - 0.015,
    vy: 0.5,
    radius: 0.045,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: -2
  });

  game.update(0.02);

  assert.equal(game.players[1].alive, false, 'P1 eliminated on second meteor impact');
  assert.deepEqual(game.eliminatedOrder, [0, 1]);
  assert.equal(game.isFinished, true, 'Game finishes when <= 1 survivor remains');
  assert.equal(game.winnerId, 2);

  const res = game.getResult();
  assert.equal(res.higherIsBetter, true);
  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });

  assert.equal(ranked[0].playerId, 2);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].score, 26);
  assert.equal(ranked[0].metricLabel, 'Hayatta kaldı!');

  assert.equal(ranked[1].playerId, 1);
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].metricLabel, `${game.players[1].survivalTime.toFixed(1)} sn`);

  assert.equal(ranked[2].playerId, 0);
  assert.equal(ranked[2].rank, 3);
  assert.equal(ranked[2].metricLabel, `${game.players[0].survivalTime.toFixed(1)} sn`);
  assert.ok(ranked[1].score > ranked[2].score, 'Later eliminated player ranks higher than earlier one');

  // Verify fallback to audio.playBump() when playEliminate is absent
  let bumpCalled = 0;
  const fallbackGame = createMeteorDodge({
    activePlayerIds: [0, 1],
    audio: { playBump: () => { bumpCalled += 1; } },
    rng: () => 0.5
  });
  fallbackGame.meteors.push({
    id: 999,
    x: fallbackGame.players[0].x,
    y: fallbackGame.players[0].y,
    vy: 0.5,
    radius: 0.05,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });
  fallbackGame.update(0.02);
  assert.equal(bumpCalled, 1, 'Falls back to audio.playBump() when playEliminate is unavailable');
});

test('Timeout finishes cleanly when multiple players survive and ties survivors above eliminated players', () => {
  const game = createMeteorDodge({
    activePlayerIds: [0, 1, 2],
    durationSeconds: 3,
    rng: () => 0.5
  });

  // Eliminate P2 early, keep P0 and P1 safely away from all meteors until timeout
  game.meteors.push({
    id: 500,
    x: game.players[2].x,
    y: game.players[2].y,
    vy: 0.5,
    radius: 0.05,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 0
  });
  game.update(0.05);
  assert.equal(game.players[2].alive, false);
  assert.equal(game.isFinished, false);

  // Step through remaining duration while keeping meteors clear of P0 & P1
  for (let i = 0; i < 65 && !game.isFinished; i += 1) {
    game.meteors.length = 0;
    game.update(0.05);
  }

  assert.equal(game.isFinished, true);
  assert.equal(game.timeLeft, 0);
  assert.equal(game.winnerId, null, 'Multiple survivors means shared tie (winnerId === null)');

  const res = game.getResult();
  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].rank, 1);
  assert.equal(ranked[0].score, 4);
  assert.equal(ranked[1].score, 4);
  assert.equal(ranked[0].metricLabel, 'Hayatta kaldı!');
  assert.equal(ranked[1].metricLabel, 'Hayatta kaldı!');

  assert.equal(ranked[2].playerId, 2);
  assert.equal(ranked[2].rank, 3);
  assert.ok(ranked[2].score < 1);
  assert.match(ranked[2].metricLabel, /^\d+\.\d sn$/);
});

test('Bot stepBot detects threatening incoming meteor, flips away, and respects reactionDelay', () => {
  const game = createMeteorDodge({ activePlayerIds: [0, 1], rng: () => 0.5 });
  const botPlayer = game.players[0];
  botPlayer.x = 0.4;
  botPlayer.dir = 1; // Moving right toward x = 0.58

  // Place a threatening meteor right in the bot's upcoming path
  game.meteors.length = 0;
  game.meteors.push({
    id: 700,
    x: 0.57,
    y: botPlayer.y - 0.30,
    vy: 0.60, // arrives in ~0.50s, right when bot moving at 0.34 reaches ~0.57
    radius: 0.045,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });

  const presses = [];
  const actions = {
    press: (id) => {
      presses.push(id);
      game.onPress(id);
    },
    release: () => {}
  };

  const hardMem = { cooldown: 0 };
  game.stepBot(0, { reactionDelay: 0.05 }, hardMem, 0.02, actions, () => 0.5);

  assert.deepEqual(presses, [0], 'Bot flips direction to dodge meteor threatening its corridor');
  assert.equal(botPlayer.dir, -1, 'Bot flipped away from incoming meteor');
  assert.ok(hardMem.cooldown > 0 && hardMem.cooldown < 0.1, 'Hard bot sets short cooldown scaled by reactionDelay');

  // Verify Easy profile yields longer reaction cooldown
  const easyGame = createMeteorDodge({ activePlayerIds: [0, 1], rng: () => 0.5 });
  easyGame.players[0].x = 0.4;
  easyGame.players[0].dir = 1;
  easyGame.meteors.push({
    id: 701,
    x: 0.57,
    y: easyGame.players[0].y - 0.30,
    vy: 0.60,
    radius: 0.045,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });
  const easyMem = { cooldown: 0 };
  easyGame.stepBot(
    0,
    { reactionDelay: 0.24 },
    easyMem,
    0.02,
    { press: (id) => easyGame.onPress(id), release: () => {} },
    () => 0.5
  );
  assert.ok(
    easyMem.cooldown > hardMem.cooldown * 2,
    `Easy cooldown (${easyMem.cooldown}) should be significantly longer than hard cooldown (${hardMem.cooldown})`
  );

  // Also verify integration via BotController
  const ctrlGame = createMeteorDodge({ activePlayerIds: [0, 1], rng: () => 0.5 });
  const botCtrl = new BotController(BOT_DIFFICULTIES.HARD, () => 0.5);
  let ctrlPresses = 0;
  const ctrlActions = {
    press: (id) => {
      ctrlPresses += 1;
      ctrlGame.onPress(id);
    },
    release: (id) => ctrlGame.onRelease(id)
  };
  for (let i = 0; i < 180 && !ctrlGame.isFinished; i += 1) {
    botCtrl.update(ctrlGame, [0], 0.02, ctrlActions);
    ctrlGame.update(0.02);
  }
  assert.ok(ctrlPresses >= 1, `BotController should actively dodge meteors (presses=${ctrlPresses})`);
});

test('render draws espresso header, dark cosmic box, warning chevrons, fiery meteors, capsules, and particles', () => {
  const game = createMeteorDodge({ activePlayerIds: [0, 1, 2, 3], rng: () => 0.5 });
  const drawnTexts = [];
  const fillStyles = [];
  let arcCount = 0;
  let fillRectCount = 0;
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
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: () => {
      arcCount += 1;
    },
    fill: noop,
    stroke: noop,
    clip: noop,
    translate: noop,
    rotate: noop,
    fillRect: () => {
      fillRectCount += 1;
    },
    fillText: (text) => drawnTexts.push(String(text)),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop })
  };

  const arena = { x: 0, y: 0, width: 640, height: 480 };

  // Inject one warning meteor, one falling meteor, trigger a dash + explosion
  game.onPress(0);
  game.meteors.push(
    {
      id: 1,
      x: 0.3,
      y: -0.04,
      vy: 0.55,
      radius: 0.04,
      warningTimer: 0.25,
      falling: false,
      rotation: 0,
      spin: 2,
      craters: [{ ox: -0.2, oy: -0.1, r: 0.2 }]
    },
    {
      id: 2,
      x: 0.65,
      y: 0.45,
      vy: 0.65,
      radius: 0.045,
      warningTimer: 0,
      falling: true,
      rotation: 1.1,
      spin: -2,
      craters: [{ ox: 0.2, oy: 0.1, r: 0.2 }]
    }
  );
  // Trigger an explosion on P3
  game.meteors.push({
    id: 3,
    x: game.players[3].x,
    y: game.players[3].y,
    vy: 0.6,
    radius: 0.04,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });
  game.update(0.02);

  game.render(mockCtx, arena);

  assert.ok(arcCount > 10, 'Expected stars, meteors, halos, and particles to render via arc');
  assert.ok(fillRectCount >= 2, 'Expected warning lane and floor elements to render via fillRect');
  assert.ok(fillStyles.includes('#2B1813'), 'Uses dark espresso header text on warm backdrop');
  assert.ok(
    drawnTexts.some((t) => t.includes('Süre:') && t.includes('Hayatta')),
    'Draws Turkish timer & alive count header'
  );
  assert.ok(drawnTexts.includes('O1'), 'Draws player shortName on capsule');
  assert.ok(drawnTexts.includes('O2'), 'Draws player shortName on capsule');
  assert.ok(drawnTexts.includes('O3'), 'Draws player shortName on capsule');

  // Verify urgent red header when timeLeft <= 5
  const urgentGame = createMeteorDodge({ activePlayerIds: [0, 1], durationSeconds: 4, rng: () => 0.5 });
  fillStyles.length = 0;
  urgentGame.render(mockCtx, arena);
  assert.ok(fillStyles.includes('#B91C1C'), 'Uses urgent crimson header text when <= 5s remain');

  // Verify arena.theme.headerInk override
  fillStyles.length = 0;
  game.render(mockCtx, { ...arena, theme: { headerInk: '#123456', headerUrgent: '#991122' } });
  assert.ok(fillStyles.includes('#123456'), 'Respects arena.theme.headerInk when provided');
});

test('meteorDodgeMeta has comet icon and diagonal meteors spawn after 6s, travel diagonally, and bots dodge them', () => {
  assert.equal(meteorDodgeMeta.icon, '☄️');

  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const game = createMeteorDodge({ activePlayerIds: [0, 1], durationSeconds: 25, rng });

  // Before 6s elapsed, all spawned meteors should fall straight (vx === 0)
  for (let i = 0; i < 55; i += 1) {
    game.update(0.1);
    for (const m of game.meteors) {
      assert.equal(m.vx, 0, 'Meteors spawned before 6s should have vx === 0');
    }
    // Keep players safe while sampling spawns
    game.meteors.length = 0;
  }

  // After 6s elapsed, sample many spawns and confirm diagonal meteors appear with vx in [-0.24, +0.24]
  let diagonalCount = 0;
  let totalObserved = 0;
  const seenIds = new Set();
  for (let i = 0; i < 120; i += 1) {
    game.update(0.1);
    for (const m of game.meteors) {
      if (!seenIds.has(m.id)) {
        seenIds.add(m.id);
        totalObserved += 1;
        assert.ok(Math.abs(m.vx) <= 0.24 + 1e-6, `Diagonal vx (${m.vx}) must stay within [-0.24, +0.24]`);
        if (Math.abs(m.vx) > 0.05) {
          diagonalCount += 1;
        }
      }
    }
    // Remove meteors before they reach player height so round doesn't finish early
    for (let j = game.meteors.length - 1; j >= 0; j -= 1) {
      if (game.meteors[j].y > 0.5) game.meteors.splice(j, 1);
    }
  }
  assert.ok(totalObserved >= 15, `Expected plenty of meteor spawns after 6s, got ${totalObserved}`);
  assert.ok(diagonalCount >= 3, `Expected diagonal meteors after 6s, got ${diagonalCount}/${totalObserved}`);

  // Verify diagonal meteor physics updates both x and y cleanly
  const physGame = createMeteorDodge({ activePlayerIds: [0, 1], rng: () => 0.5 });
  physGame.meteors.length = 0;
  physGame.meteors.push({
    id: 801,
    x: 0.3,
    y: 0.1,
    vx: 0.2,
    vy: 0.5,
    radius: 0.04,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });
  physGame.update(0.2);
  const m = physGame.meteors.find((item) => item.id === 801);
  assert.ok(m, 'Diagonal meteor remains active');
  assert.ok(Math.abs(m.x - 0.34) < 1e-4, `Expected diagonal meteor x to advance to ~0.34, got ${m.x}`);
  assert.ok(Math.abs(m.y - 0.20) < 1e-4, `Expected diagonal meteor y to advance to ~0.20, got ${m.y}`);

  // Verify stepBot accounts for diagonal meteor vx trajectory
  const botGame = createMeteorDodge({ activePlayerIds: [0, 1], rng: () => 0.5 });
  const botPlayer = botGame.players[0];
  botPlayer.x = 0.45;
  botPlayer.dir = 1; // Moving right: in 0.5s reaches ~0.62
  botGame.meteors.length = 0;
  // Meteor currently at x = 0.52 (would NOT hit x=0.62 if straight),
  // but with vx = +0.20 over 0.5s it arrives right at x = 0.62!
  botGame.meteors.push({
    id: 802,
    x: 0.52,
    y: botPlayer.y - 0.30,
    vx: 0.20,
    vy: 0.60,
    radius: 0.045,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });

  const presses = [];
  botGame.stepBot(
    0,
    { reactionDelay: 0.05 },
    { cooldown: 0 },
    0.02,
    { press: (id) => { presses.push(id); botGame.onPress(id); }, release: () => {} },
    () => 0.5
  );
  assert.deepEqual(presses, [0], 'Bot should predict diagonal vx trajectory and flip away from impact');
});

test('Energy Shield pickup grants shield, absorbs 1 meteor hit with score audio & shake(6, 0.16), and keeps player alive', () => {
  const audioLog = [];
  const shakes = [];
  const game = createMeteorDodge({
    activePlayerIds: [0, 1],
    audio: {
      playScore: () => audioLog.push('score'),
      playEliminate: () => audioLog.push('eliminate')
    },
    effects: {
      shake: (intensity, duration) => shakes.push({ intensity, duration })
    },
    rng: () => 0.5
  });

  // Confirm a shield orb spawns naturally by 6.6s
  for (let i = 0; i < 66; i += 1) {
    game.meteors.length = 0;
    game.update(0.1);
  }
  assert.ok(game.shields.length >= 1, 'Shield orb should spawn after ~6.5s');

  // Position a shield orb directly onto P0 and collect it
  const p0 = game.players[0];
  game.shields.length = 0;
  game.shields.push({ id: 50, x: p0.x, y: p0.y, vy: 0.18, radius: 0.032, phase: 0 });
  game.meteors.length = 0;
  audioLog.length = 0;
  game.update(0.02);

  assert.equal(p0.shield, true, 'Touching shield orb grants energy shield');
  assert.equal(game.shields.length, 0, 'Collected shield orb is removed');
  assert.ok(audioLog.includes('score'), 'Collecting shield plays score sound');

  // Hit shielded P0 with a meteor -> shield absorbs hit, destroys meteor, keeps P0 alive!
  audioLog.length = 0;
  shakes.length = 0;
  game.meteors.length = 0;
  game.meteors.push({
    id: 950,
    x: p0.x,
    y: p0.y,
    vx: 0,
    vy: 0.5,
    radius: 0.045,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });
  const particlesBefore = game.particles.length;
  game.update(0.02);

  assert.equal(p0.alive, true, 'Shielded player survives meteor hit');
  assert.equal(p0.shield, false, 'Shield is consumed on absorbing hit');
  assert.equal(game.meteors.find((m) => m.id === 950), undefined, 'Absorbed meteor is destroyed');
  assert.equal(game.eliminatedOrder.length, 0, 'Player is NOT added to eliminatedOrder');
  assert.ok(game.particles.length > particlesBefore, 'Shattering shield spawns cyan spark particles');
  assert.ok(audioLog.includes('score'), 'Shield absorption plays audio.playScore()');
  assert.ok(!audioLog.includes('eliminate'), 'Shield absorption does NOT play eliminate sound');
  assert.deepEqual(shakes, [{ intensity: 6, duration: 0.16 }], 'Shield absorption calls effects.shake(6, 0.16)');
});

test('Player elimination triggers effects.shake(10, 0.22)', () => {
  const shakes = [];
  const game = createMeteorDodge({
    activePlayerIds: [0, 1],
    effects: {
      shake: (intensity, duration) => shakes.push({ intensity, duration })
    },
    rng: () => 0.5
  });

  game.meteors.push({
    id: 990,
    x: game.players[0].x,
    y: game.players[0].y,
    vx: 0,
    vy: 0.5,
    radius: 0.05,
    warningTimer: 0,
    falling: true,
    rotation: 0,
    spin: 1
  });
  game.update(0.02);

  assert.equal(game.players[0].alive, false);
  assert.deepEqual(shakes, [{ intensity: 10, duration: 0.22 }]);
});

