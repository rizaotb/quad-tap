import test from 'node:test';
import assert from 'node:assert/strict';
import { createSumoPush, sumoPushMeta } from '../src/games/sumoPush.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';
import { rankResults } from '../src/core/scoring.js';

test('Sumo Push metadata and initial symmetric fighter layout', () => {
  assert.equal(sumoPushMeta.id, 'sumoPush');
  assert.equal(sumoPushMeta.name, 'Sumo İtişme');
  assert.equal(sumoPushMeta.icon, '🤼');
  assert.equal(sumoPushMeta.badge, 'ARENA');
  assert.equal(sumoPushMeta.accent, '#FACC15');
  assert.equal(sumoPushMeta.durationSeconds, 22);

  const game = createSumoPush({ activePlayerIds: [0, 1, 2, 3], rng: () => 0.5 });
  assert.equal(game.ringRadius, 1.0);
  assert.equal(game.isFinished, false);

  for (const id of [0, 1, 2, 3]) {
    const f = game.fighters[id];
    assert.ok(Math.abs(Math.hypot(f.x, f.y) - 0.45) < 1e-6, 'Fighters start at radius 0.45');
    assert.equal(f.radius, 0.14);
    assert.equal(f.alive, true);
    // Facing inward toward origin (0, 0)
    const inwardAngle = Math.atan2(-f.y, -f.x);
    const diff = Math.abs(Math.atan2(Math.sin(f.angle - inwardAngle), Math.cos(f.angle - inwardAngle)));
    assert.ok(diff < 1e-6, 'Fighters start facing inward');
  }
});

test('Charge and release slows spin, builds charge, and launches fighter in facing direction', () => {
  const audioEvents = [];
  const mockAudio = {
    playCharge: () => audioEvents.push('charge'),
    playBump: () => audioEvents.push('bump')
  };

  // Compare low-charge vs full-charge launch
  const game = createSumoPush({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0.5 });
  const f0 = game.fighters[0];
  const f1 = game.fighters[1];

  // Put them far enough apart and aim straight along +x / -x
  f0.x = -0.3;
  f0.y = -0.25;
  f0.angle = 0;
  f1.x = -0.3;
  f1.y = 0.25;
  f1.angle = 0;

  // Press P0 to begin charging while P1 spins freely
  game.onPress(0);
  assert.equal(f0.charging, true);
  assert.deepEqual(audioEvents, ['charge']);

  const angle0Before = f0.angle;
  const angle1Before = f1.angle;
  game.update(0.425); // ~50% of 0.85s charge time

  // Rotation while charging is 25% of normal spin speed
  const d0 = Math.atan2(Math.sin(f0.angle - angle0Before), Math.cos(f0.angle - angle0Before));
  const d1 = Math.atan2(Math.sin(f1.angle - angle1Before), Math.cos(f1.angle - angle1Before));
  assert.ok(Math.abs(d0 / d1 - 0.25) < 0.02, `Expected charging spin ratio ~0.25, got ${d0 / d1}`);
  assert.ok(f0.charge > 0.45 && f0.charge < 0.55, `Expected ~0.5 charge after 0.425s, got ${f0.charge}`);

  // Charge to full (1.0)
  game.update(0.5);
  assert.equal(f0.charge, 1);

  const launchAngle = f0.angle;
  const particlesBefore = game.particles.length;
  game.onRelease(0);

  assert.equal(f0.charging, false);
  assert.equal(f0.charge, 0);
  assert.ok(game.particles.length > particlesBefore, 'Release spawns trail/dust particles');

  const speedFull = Math.hypot(f0.vx, f0.vy);
  const velocityAngle = Math.atan2(f0.vy, f0.vx);
  const angleErr = Math.abs(Math.atan2(Math.sin(velocityAngle - launchAngle), Math.cos(velocityAngle - launchAngle)));
  assert.ok(angleErr < 1e-6, 'Launch velocity aligns with facing angle');

  // Compare with quick low-charge tap on P1
  game.onPress(1);
  game.update(0.05);
  game.onRelease(1);
  const speedLow = Math.hypot(f1.vx, f1.vy);

  assert.ok(speedFull > speedLow * 2, `Full charge (${speedFull}) should launch much faster than low charge (${speedLow})`);

  // Fighter advances along facing direction and decelerates smoothly via friction
  const xBefore = f0.x;
  const yBefore = f0.y;
  game.update(0.05);
  const movedAlongDir = (f0.x - xBefore) * Math.cos(launchAngle) + (f0.y - yBefore) * Math.sin(launchAngle);
  assert.ok(movedAlongDir > 0.05, 'Fighter moves forward along facing direction');
  assert.ok(Math.hypot(f0.vx, f0.vy) < speedFull, 'Friction damps fighter speed over time');
});

test('Collision transfers knockback between fighters, spawns sparks, and plays bump sound', () => {
  let bumpCalls = 0;
  const mockAudio = {
    playBump: () => {
      bumpCalls += 1;
    }
  };

  const game = createSumoPush({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0.5 });
  const striker = game.fighters[0];
  const target = game.fighters[1];

  // Position striker just left of stationary target, hurtling rightward
  striker.x = -0.32;
  striker.y = 0;
  striker.vx = 2.6;
  striker.vy = 0;

  target.x = 0.0;
  target.y = 0;
  target.vx = 0;
  target.vy = 0;

  const particlesBefore = game.particles.length;
  game.update(0.05);

  assert.ok(bumpCalls >= 1, 'Collision triggers audio.playBump()');
  assert.ok(target.vx > 1.5, `Expected strong rightward knockback on target, got vx=${target.vx}`);
  assert.ok(striker.vx < 0.5, `Expected striker to lose forward momentum on impact, got vx=${striker.vx}`);
  assert.ok(game.particles.length > particlesBefore, 'Collision spawns impact sparks');
  assert.ok(Math.hypot(target.x - striker.x, target.y - striker.y) >= striker.radius + target.radius - 1e-4);
});

test('Ring-out elimination finishes game with survivor winning and proper elimination ranking', () => {
  const game = createSumoPush({ activePlayerIds: [0, 1, 2], rng: () => 0.5 });

  // Keep P2 safely at center
  game.fighters[2].x = 0;
  game.fighters[2].y = 0;
  game.fighters[2].vx = 0;
  game.fighters[2].vy = 0;

  // Send P0 out of ring first
  game.fighters[0].x = 0.92;
  game.fighters[0].y = 0;
  game.fighters[0].vx = 2.2;
  game.fighters[0].vy = 0;

  // Keep P1 inside initially
  game.fighters[1].x = -0.5;
  game.fighters[1].y = 0;
  game.fighters[1].vx = 0;
  game.fighters[1].vy = 0;

  game.update(0.1);
  assert.equal(game.fighters[0].alive, false);
  assert.deepEqual(game.eliminatedOrder, [0]);
  assert.equal(game.isFinished, false, 'Game continues while 2 fighters remain alive');

  // Now knock P1 out of ring
  game.fighters[1].x = -0.92;
  game.fighters[1].vx = -2.2;
  game.update(0.1);

  assert.equal(game.fighters[1].alive, false);
  assert.deepEqual(game.eliminatedOrder, [0, 1]);
  assert.equal(game.isFinished, true, 'Game finishes when <= 1 fighter remains alive');
  assert.equal(game.winnerId, 2);

  const res = game.getResult();
  assert.equal(res.higherIsBetter, true);

  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });
  assert.equal(ranked[0].playerId, 2);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].metricLabel, 'Ringde kaldı!');

  assert.equal(ranked[1].playerId, 1);
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].metricLabel, '2. elendi');

  assert.equal(ranked[2].playerId, 0);
  assert.equal(ranked[2].rank, 3);
  assert.equal(ranked[2].metricLabel, '1. elendi');
});

test('Ring shrinks after 12s down to 0.55 and timeout tiebreaks survivors by closeness to center', () => {
  const game = createSumoPush({ activePlayerIds: [0, 1, 2], durationSeconds: 22, rng: () => 0.5 });

  // Place P0 near center, P1 closer to edge, eliminate P2 early
  game.fighters[0].x = 0.08;
  game.fighters[0].y = 0;
  game.fighters[1].x = 0.42;
  game.fighters[1].y = 0;
  game.fighters[2].x = 0.98;
  game.fighters[2].y = 0;
  game.fighters[2].vx = 1.5;

  // Advance 12s: ring should not have shrunk yet
  game.update(12.0);
  assert.equal(game.fighters[2].alive, false);
  assert.ok(Math.abs(game.ringRadius - 1.0) < 1e-6, 'Ring stays 1.0 until 12s');
  assert.equal(game.isFinished, false);

  // Advance remaining 10s to timeout
  game.update(10.0);
  assert.equal(game.isFinished, true);
  assert.ok(Math.abs(game.ringRadius - 0.55) < 1e-3, `Expected ring to shrink to 0.55, got ${game.ringRadius}`);

  const res = game.getResult();
  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });
  assert.equal(ranked[0].playerId, 0, 'Survivor closest to center ranks 1st');
  assert.equal(ranked[0].metricLabel, 'Ringde kaldı!');
  assert.equal(ranked[1].playerId, 1, 'Further survivor ranks 2nd');
  assert.equal(ranked[1].metricLabel, 'Ringde kaldı!');
  assert.equal(ranked[2].playerId, 2, 'Eliminated fighter ranks below all survivors');
  assert.equal(ranked[2].metricLabel, '1. elendi');
});

test('Bot stepBot charges and releases cleanly via BotController', () => {
  const game = createSumoPush({ activePlayerIds: [0, 1], durationSeconds: 22, rng: () => 0.5 });
  const bot = new BotController(BOT_DIFFICULTIES.HARD, () => 0.5);

  const events = [];
  const actions = {
    press: (id) => {
      events.push(`press:${id}`);
      game.onPress(id);
    },
    release: (id) => {
      events.push(`release:${id}`);
      game.onRelease(id);
    }
  };

  let sawCharging = false;
  let maxBotSpeed = 0;

  for (let i = 0; i < 200 && !game.isFinished; i += 1) {
    bot.update(game, [0], 0.02, actions);
    game.update(0.02);
    if (game.fighters[0].charging) sawCharging = true;
    maxBotSpeed = Math.max(maxBotSpeed, Math.hypot(game.fighters[0].vx, game.fighters[0].vy));
  }

  const presses = events.filter((e) => e === 'press:0').length;
  const releases = events.filter((e) => e === 'release:0').length;

  assert.ok(presses >= 1, `Expected bot to press at least once, got ${presses}`);
  assert.ok(releases >= 1, `Expected bot to release at least once, got ${releases}`);
  assert.equal(sawCharging, true, 'Bot entered charging state');
  assert.ok(maxBotSpeed > 1.0, `Expected bot release to launch fighter, maxSpeed=${maxBotSpeed}`);
});

test('render draws ring, fighters, charge arc, particles, and shrinking warning without error', () => {
  const game = createSumoPush({ activePlayerIds: [0, 1, 2], rng: () => 0.5 });
  const calls = [];
  const noop = () => {};
  const mockCtx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    arc: () => calls.push('arc'),
    moveTo: noop,
    lineTo: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    translate: noop,
    rotate: noop,
    fillText: (text) => calls.push(`text:${text}`),
    createRadialGradient: () => ({ addColorStop: noop })
  };
  const arena = { x: 0, y: 0, width: 640, height: 480 };

  game.onPress(0);
  game.update(0.4);
  game.onPress(1);
  game.update(0.2);
  game.onRelease(1);
  game.render(mockCtx, arena);

  // Advance into shrink phase and re-render
  game.update(13.0);
  game.render(mockCtx, arena);

  assert.ok(calls.includes('arc'), 'Expected circular ring and fighters to be drawn');
  assert.ok(
    calls.some((c) => c.includes('RİNG DARALIYOR!')),
    'Expected shrinking ring warning text during shrink phase'
  );
});

test('Dev Sumo (giant) ring power-up spawns after ~5.5s, enlarges fighter, boosts mass/knockback, and expires after 4.5s', () => {
  let scoreCalls = 0;
  const mockAudio = {
    playScore: () => {
      scoreCalls += 1;
    }
  };

  // rng = 0.2 picks type 'giant' (< 0.5) and spawns inside radius <= 0.45
  const game = createSumoPush({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0.2 });
  // Keep fighters away from spawn location initially
  game.fighters[0].x = -0.6;
  game.fighters[0].y = -0.5;
  game.fighters[1].x = 0.6;
  game.fighters[1].y = 0.5;

  assert.equal(game.powerUp, null);
  game.update(5.6);

  assert.ok(game.powerUp, 'Power-up orb should spawn after ~5.5s');
  assert.equal(game.powerUp.type, 'giant');
  assert.equal(game.powerUp.icon, '💪');
  assert.ok(Math.hypot(game.powerUp.x, game.powerUp.y) <= 0.45 + 1e-6);

  // Move fighter 0 onto the orb to pick it up
  const orb = game.powerUp;
  game.fighters[0].x = orb.x;
  game.fighters[0].y = orb.y;
  game.update(0.02);

  assert.equal(game.powerUp, null, 'Orb is consumed upon pickup');
  assert.equal(scoreCalls, 1, 'Pickup calls audio.playScore()');
  assert.ok(game.fighters[0].giantTimer > 4.4 && game.fighters[0].giantTimer <= 4.5);
  assert.ok(Math.abs(game.fighters[0].radius - 0.14 * 1.35) < 1e-6, 'Giant radius is +35%');
  assert.ok(Math.abs(game.fighters[0].mass - 1.65) < 1e-6, 'Giant mass is +65%');

  // Compare knockback: Giant striker hitting normal target vs normal striker hitting normal target
  const normalGame = createSumoPush({ activePlayerIds: [0, 1], rng: () => 0.5 });
  normalGame.fighters[0].x = -0.25;
  normalGame.fighters[0].y = 0;
  normalGame.fighters[0].vx = 2.4;
  normalGame.fighters[0].vy = 0;
  normalGame.fighters[1].x = 0.05;
  normalGame.fighters[1].y = 0;
  normalGame.fighters[1].vx = 0;
  normalGame.fighters[1].vy = 0;
  normalGame.update(0.04);

  game.fighters[0].x = -0.28;
  game.fighters[0].y = 0;
  game.fighters[0].vx = 2.4;
  game.fighters[0].vy = 0;
  game.fighters[1].x = 0.05;
  game.fighters[1].y = 0;
  game.fighters[1].vx = 0;
  game.fighters[1].vy = 0;
  game.update(0.04);

  assert.ok(
    game.fighters[1].vx > normalGame.fighters[1].vx,
    `Giant knockback (${game.fighters[1].vx.toFixed(3)}) should exceed normal (${normalGame.fighters[1].vx.toFixed(3)})`
  );

  // Advance past 4.5s giant duration -> fighter returns to normal size & mass
  game.fighters[0].x = -0.25;
  game.fighters[0].vx = 0;
  game.fighters[1].x = 0.25;
  game.fighters[1].vx = 0;
  game.update(4.6);
  assert.equal(game.fighters[0].giantTimer, 0);
  assert.equal(game.fighters[0].radius, 0.14);
  assert.equal(game.fighters[0].mass, 1);
});

test('Kaygan Buz (ice) ring power-up turns the ring icy for 4.5s and reduces fighter friction', () => {
  let scoreCalls = 0;
  const mockAudio = {
    playScore: () => {
      scoreCalls += 1;
    }
  };

  // rng = 0.8 picks type 'ice' (>= 0.5)
  const iceGame = createSumoPush({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0.8 });
  iceGame.fighters[0].x = -0.6;
  iceGame.fighters[0].y = -0.5;
  iceGame.fighters[1].x = 0.6;
  iceGame.fighters[1].y = 0.5;

  iceGame.update(5.6);
  assert.ok(iceGame.powerUp);
  assert.equal(iceGame.powerUp.type, 'ice');
  assert.equal(iceGame.powerUp.icon, '❄️');

  iceGame.fighters[0].x = iceGame.powerUp.x;
  iceGame.fighters[0].y = iceGame.powerUp.y;
  iceGame.update(0.02);

  assert.equal(iceGame.powerUp, null);
  assert.equal(scoreCalls, 1);
  assert.ok(iceGame.iceTimer > 4.4 && iceGame.iceTimer <= 4.5);

  // Compare sliding distance on icy ring vs normal ring
  const normalGame = createSumoPush({ activePlayerIds: [0, 1], rng: () => 0.5 });
  iceGame.fighters[0].x = -0.4;
  iceGame.fighters[0].y = 0;
  iceGame.fighters[0].vx = 1.6;
  iceGame.fighters[0].vy = 0;
  iceGame.fighters[1].x = 0.4;
  iceGame.fighters[1].y = 0.5;

  normalGame.fighters[0].x = -0.4;
  normalGame.fighters[0].y = 0;
  normalGame.fighters[0].vx = 1.6;
  normalGame.fighters[0].vy = 0;
  normalGame.fighters[1].x = 0.4;
  normalGame.fighters[1].y = 0.5;

  iceGame.update(0.35);
  normalGame.update(0.35);

  assert.ok(
    iceGame.fighters[0].vx > normalGame.fighters[0].vx * 1.5,
    `Fighter should keep higher velocity on ice (${iceGame.fighters[0].vx.toFixed(3)}) vs normal (${normalGame.fighters[0].vx.toFixed(3)})`
  );
  assert.ok(
    iceGame.fighters[0].x > normalGame.fighters[0].x + 0.08,
    'Fighter should slide further on icy ring'
  );
});

test('Hard fighter collisions and ring-out eliminations invoke effects.shake callbacks', () => {
  const shakes = [];
  const effects = {
    shake: (intensity, duration) => shakes.push({ intensity, duration })
  };

  const game = createSumoPush({ activePlayerIds: [0, 1, 2], effects, rng: () => 0.5 });
  game.fighters[0].x = -0.32;
  game.fighters[0].y = 0;
  game.fighters[0].vx = 2.8;
  game.fighters[0].vy = 0;

  game.fighters[1].x = 0.0;
  game.fighters[1].y = 0;
  game.fighters[1].vx = 0;
  game.fighters[1].vy = 0;

  game.fighters[2].x = 0;
  game.fighters[2].y = 0.5;
  game.fighters[2].vx = 0;
  game.fighters[2].vy = 0;

  game.update(0.05);
  assert.ok(
    shakes.some((s) => s.intensity === 8 && s.duration === 0.18),
    `Expected hard collision shake(8, 0.18), got ${JSON.stringify(shakes)}`
  );

  // Trigger ring-out elimination
  shakes.length = 0;
  game.fighters[0].x = 0.96;
  game.fighters[0].y = 0;
  game.fighters[0].vx = 2.0;
  game.update(0.08);

  assert.equal(game.fighters[0].alive, false);
  assert.ok(
    shakes.some((s) => s.intensity === 11 && s.duration === 0.24),
    `Expected ring-out shake(11, 0.24), got ${JSON.stringify(shakes)}`
  );
});

