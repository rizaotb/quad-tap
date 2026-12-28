import test from 'node:test';
import assert from 'node:assert/strict';
import { createHotPotato, hotPotatoMeta } from '../src/games/hotPotato.js';
import { BotController } from '../src/core/bots.js';
import { BOT_DIFFICULTIES } from '../src/core/config.js';
import { rankResults } from '../src/core/scoring.js';

test('Hot Potato metadata, evenly spaced spawns, 3 symmetric bumpers, and initial bomb assignment', () => {
  assert.equal(hotPotatoMeta.id, 'hotPotato');
  assert.equal(hotPotatoMeta.name, 'Sıcak Patates');
  assert.equal(hotPotatoMeta.icon, '💣');
  assert.equal(hotPotatoMeta.shortRule, 'Dokunarak atıl ve bombayı rakibe devret! Elinde patlayan elenir.');
  assert.equal(hotPotatoMeta.badge, 'BOMBA');
  assert.equal(hotPotatoMeta.accent, '#F97316');
  assert.equal(hotPotatoMeta.durationSeconds, 32);

  const active = [0, 1, 2, 3];
  const game = createHotPotato({ activePlayerIds: active, rng: () => 0.26 });

  assert.equal(game.isFinished, false);
  assert.ok(active.includes(game.bombHolderId), 'Initial bomb is assigned to an active player');
  assert.equal(game.bombHolderId, 1);
  assert.equal(game.fuseLeft, 5.5);
  assert.equal(game.fuseDuration, 5.5);
  assert.equal(game.passCooldown, 0);

  // 3 symmetric pinball bumpers cleanly separated from initial player spawns
  assert.equal(game.bumpers.length, 3, 'Arena has 3 pinball bumpers');
  for (const b of game.bumpers) {
    assert.equal(b.radius, 0.065);
    assert.equal(b.hitFlash, 0);
  }
  for (const subset of [[0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
    const g = createHotPotato({ activePlayerIds: subset, rng: () => 0 });
    for (const id of subset) {
      const p = g.players[id];
      for (const b of g.bumpers) {
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        assert.ok(
          d > p.radius + b.radius + 0.01,
          `Player ${id} spawn in [${subset}] must stay clear of bumper at (${b.x}, ${b.y}), dist=${d}`
        );
      }
    }
  }

  for (const id of active) {
    const p = game.players[id];
    assert.equal(p.alive, true);
    assert.ok(p.x > p.radius && p.x < 1 - p.radius, 'Player starts inside X bounds');
    assert.ok(p.y > p.radius && p.y < 1 - p.radius, 'Player starts inside Y bounds');
    const distFromCenter = Math.hypot(p.x - 0.5, p.y - 0.5);
    assert.ok(Math.abs(distFromCenter - 0.28) < 1e-6, 'Players start evenly spaced around center');
  }

  // Aim arrows continuously rotate at ~3.0 rad/s
  const angleBefore = game.players[0].angle;
  game.update(0.1);
  const delta = Math.atan2(
    Math.sin(game.players[0].angle - angleBefore),
    Math.cos(game.players[0].angle - angleBefore)
  );
  assert.ok(Math.abs(delta - 0.3) < 0.01, `Expected ~0.3 rad rotation in 0.1s, got ${delta}`);
});

test('onPress dashes in facing direction with +12% bomb-holder edge and bounces off arena walls', () => {
  const tapCalls = [];
  const mockAudio = {
    playTap: (id) => tapCalls.push(id)
  };

  // rng=0 assigns bomb to player 0
  const game = createHotPotato({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0 });
  assert.equal(game.bombHolderId, 0);

  const holder = game.players[0];
  const evader = game.players[1];

  // Place both near center facing straight right (+x)
  holder.x = 0.5;
  holder.y = 0.3;
  holder.angle = 0;
  evader.x = 0.5;
  evader.y = 0.7;
  evader.angle = 0;

  const particlesBefore = game.particles.length;
  game.onPress(0);
  game.onPress(1);

  assert.deepEqual(tapCalls, [0, 1]);
  assert.ok(game.particles.length > particlesBefore, 'Dash spawns trail sparks');

  assert.ok(holder.vx > 0 && Math.abs(holder.vy) < 1e-6, 'Bomb holder dashes along facing angle');
  assert.ok(evader.vx > 0 && Math.abs(evader.vy) < 1e-6, 'Non-holder dashes along facing angle');
  const speedRatio = holder.vx / evader.vx;
  assert.ok(
    Math.abs(speedRatio - 1.12) < 1e-4,
    `Expected +12% dash speed edge for bomb holder, got ratio ${speedRatio}`
  );

  // Move evader close to right wall heading right fast, verify crisp elastic wall bounce
  evader.x = 1 - evader.radius - 0.01;
  evader.y = 0.7;
  evader.vx = 1.2;
  evader.vy = 0;
  game.update(0.05);

  assert.ok(evader.x <= 1 - evader.radius + 1e-9, 'Player remains inside right wall');
  assert.ok(evader.x >= evader.radius - 1e-9, 'Player remains inside left wall');
  assert.ok(evader.vx < -0.5, `Expected elastic bounce reversing vx, got vx=${evader.vx}`);
});

test('Collision transfers bomb with knockback, spark burst, score sound, and enforces pass cooldown', () => {
  let scoreCalls = 0;
  const mockAudio = {
    playScore: () => {
      scoreCalls += 1;
    }
  };

  // rng=0 assigns bomb to player 0
  const game = createHotPotato({ activePlayerIds: [0, 1], audio: mockAudio, rng: () => 0 });
  assert.equal(game.bombHolderId, 0);

  const p0 = game.players[0];
  const p1 = game.players[1];

  // Put p0 hurtling rightward into stationary p1
  p0.x = 0.42;
  p0.y = 0.5;
  p0.vx = 1.1;
  p0.vy = 0;

  p1.x = 0.56;
  p1.y = 0.5;
  p1.vx = 0;
  p1.vy = 0;

  const particlesBefore = game.particles.length;
  game.update(0.04);

  assert.equal(game.bombHolderId, 1, 'Bomb transfers immediately on collision');
  assert.equal(scoreCalls, 1, 'Bomb pass plays score audio');
  assert.ok(game.passCooldown > 0.35 && game.passCooldown <= 0.45, 'Pass cooldown set to ~0.45s');
  assert.ok(p1.vx > 0.25 && p0.vx < 0.1, 'Knockback separates the two players');
  assert.ok(game.particles.length > particlesBefore, 'Bomb pass spawns spark burst');

  // Force another immediate collision during cooldown -> bomb must NOT transfer back
  p0.x = 0.45;
  p0.y = 0.5;
  p0.vx = 0.8;
  p1.x = 0.55;
  p1.y = 0.5;
  p1.vx = -0.8;
  game.update(0.04);

  assert.equal(game.bombHolderId, 1, 'Pass cooldown prevents immediate ping-pong re-transfer');
  assert.equal(scoreCalls, 1);

  // Advance past cooldown (0.45s), then collide again -> bomb transfers back to P0
  p0.x = 0.2;
  p0.y = 0.5;
  p0.vx = 0;
  p1.x = 0.8;
  p1.y = 0.5;
  p1.vx = 0;
  game.update(0.5);
  assert.equal(game.passCooldown, 0);

  p1.x = 0.56;
  p1.y = 0.5;
  p1.vx = -1.0;
  p0.x = 0.42;
  p0.y = 0.5;
  p0.vx = 0;
  game.update(0.04);

  assert.equal(game.bombHolderId, 0, 'Bomb transfers again once pass cooldown expires');
  assert.equal(scoreCalls, 2);
});

test('Fuse reaching 0 eliminates holder, shortens subsequent fuses, and ends with survivor #1', () => {
  const audioEvents = [];
  const mockAudio = {
    playEliminate: () => audioEvents.push('eliminate'),
    playBump: () => audioEvents.push('bump')
  };

  // Deterministic rng=0 picks index 0 of remaining alive players each time
  const game = createHotPotato({ activePlayerIds: [0, 1, 2], audio: mockAudio, rng: () => 0 });
  assert.equal(game.bombHolderId, 0);
  assert.equal(game.fuseLeft, 5.5);

  // Keep players separated so no accidental pass occurs
  game.players[0].x = 0.15;
  game.players[0].y = 0.15;
  game.players[1].x = 0.85;
  game.players[1].y = 0.15;
  game.players[2].x = 0.5;
  game.players[2].y = 0.85;

  // Let first bomb (5.5s) explode -> P0 eliminated, P1 gets 4.6s bomb
  game.update(5.52);

  assert.equal(game.players[0].alive, false);
  assert.deepEqual(game.eliminatedOrder, [0]);
  assert.equal(game.isFinished, false, 'Game continues while 2 players remain alive');
  assert.equal(game.bombHolderId, 1, 'Next bomb assigned to a remaining survivor');
  assert.ok(Math.abs(game.fuseDuration - 4.6) < 1e-6, `Expected 2nd fuse 4.6s, got ${game.fuseDuration}`);
  assert.ok(game.explosions.length >= 1, 'Explosion shockwave spawned');
  assert.deepEqual(audioEvents, ['eliminate']);

  // Let second bomb (4.6s) explode -> P1 eliminated, P2 wins immediately!
  game.update(4.65);

  assert.equal(game.players[1].alive, false);
  assert.equal(game.players[2].alive, true);
  assert.deepEqual(game.eliminatedOrder, [0, 1]);
  assert.equal(game.isFinished, true, 'Game finishes immediately when 1 survivor remains');
  assert.equal(game.winnerId, 2);
  assert.equal(game.bombHolderId, null);
  assert.deepEqual(audioEvents, ['eliminate', 'eliminate']);

  const res = game.getResult();
  assert.equal(res.higherIsBetter, true);
  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });

  assert.equal(ranked[0].playerId, 2);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].metricLabel, 'Kurtuldu!');

  assert.equal(ranked[1].playerId, 1);
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].metricLabel, '2. patladı');

  assert.equal(ranked[2].playerId, 0);
  assert.equal(ranked[2].rank, 3);
  assert.equal(ranked[2].metricLabel, '1. patladı');
});

test('4-player third fuse shortens to 3.8s and explosion falls back to playBump when playEliminate missing', () => {
  let bumpCalls = 0;
  const fallbackAudio = {
    playBump: () => {
      bumpCalls += 1;
    }
  };

  const game = createHotPotato({ activePlayerIds: [0, 1, 2, 3], audio: fallbackAudio, rng: () => 0 });
  // Keep players far apart
  game.players[0].x = 0.14;
  game.players[0].y = 0.14;
  game.players[1].x = 0.86;
  game.players[1].y = 0.14;
  game.players[2].x = 0.14;
  game.players[2].y = 0.86;
  game.players[3].x = 0.86;
  game.players[3].y = 0.86;

  // 1st explosion (5.5s) -> P0 out, fuse 4.6s
  game.update(5.52);
  assert.equal(game.fuseDuration, 4.6);
  assert.equal(bumpCalls, 1);

  // 2nd explosion (4.6s) -> P1 out, fuse 3.8s
  game.update(4.62);
  assert.equal(game.fuseDuration, 3.8);
  assert.equal(bumpCalls, 2);
  assert.equal(game.isFinished, false);
});

test('Timeout finishes cleanly and ranks alive non-holders above current bomb holder', () => {
  // Short match duration so match ends before first 5.5s fuse explodes
  const game = createHotPotato({ activePlayerIds: [0, 1, 2], durationSeconds: 3.0, rng: () => 0 });
  assert.equal(game.bombHolderId, 0);

  // Keep separated
  game.players[0].x = 0.15;
  game.players[0].y = 0.15;
  game.players[1].x = 0.85;
  game.players[1].y = 0.15;
  game.players[2].x = 0.5;
  game.players[2].y = 0.85;

  game.update(3.05);
  assert.equal(game.isFinished, true);

  const res = game.getResult();
  const ranked = rankResults(res.entries, { higherIsBetter: res.higherIsBetter });
  const holderEntry = ranked.find((r) => r.playerId === 0);
  const nonHolder1 = ranked.find((r) => r.playerId === 1);
  const nonHolder2 = ranked.find((r) => r.playerId === 2);

  assert.equal(nonHolder1.rank, 1);
  assert.equal(nonHolder2.rank, 1);
  assert.ok(holderEntry.rank > nonHolder1.rank, 'Alive non-holders outrank bomb holder on timeout');
  assert.equal(holderEntry.metricLabel, 'Kurtuldu!');
});

test('Bot stepBot dashes cleanly for both bomb holder and evading non-holder', () => {
  const game = createHotPotato({ activePlayerIds: [0, 1], durationSeconds: 20, rng: () => 0 });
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

  let maxHolderSpeed = 0;
  let maxEvaderSpeed = 0;

  for (let i = 0; i < 160 && !game.isFinished; i += 1) {
    bot.update(game, [0, 1], 0.02, actions);
    game.update(0.02);
    maxHolderSpeed = Math.max(maxHolderSpeed, Math.hypot(game.players[0].vx, game.players[0].vy));
    maxEvaderSpeed = Math.max(maxEvaderSpeed, Math.hypot(game.players[1].vx, game.players[1].vy));
  }

  const p0Presses = events.filter((e) => e === 'press:0').length;
  const p1Presses = events.filter((e) => e === 'press:1').length;

  assert.ok(p0Presses >= 1, `Expected bomb holder bot to dash at least once, got ${p0Presses}`);
  assert.ok(p1Presses >= 1, `Expected evader bot to dash at least once, got ${p1Presses}`);
  assert.ok(maxHolderSpeed > 0.5, `Expected holder dash velocity, got ${maxHolderSpeed}`);
  assert.ok(maxEvaderSpeed > 0.5, `Expected evader dash velocity, got ${maxEvaderSpeed}`);
});

test('Pinball bumpers bounce players elastically with extra impulse, hitFlash, neon sparks, playBump, and shake', () => {
  let bumpCalls = 0;
  const shakes = [];
  const game = createHotPotato({
    activePlayerIds: [0, 1],
    audio: { playBump: () => { bumpCalls += 1; } },
    effects: { shake: (intensity, duration) => shakes.push({ intensity, duration }) },
    rng: () => 0
  });

  const bumper = game.bumpers[0];
  const p = game.players[0];
  // Keep P1 out of the way
  game.players[1].x = 0.85;
  game.players[1].y = 0.85;

  // Launch P0 upward straight into the bottom of bumper 0
  p.x = bumper.x;
  p.y = bumper.y + bumper.radius + p.radius + 0.015;
  p.vx = 0;
  p.vy = -0.9;

  const particlesBefore = game.particles.length;
  game.update(0.03);

  assert.ok(p.vy > 0.7, `Expected crisp downward elastic bounce + extra impulse, got vy=${p.vy}`);
  assert.ok(
    Math.hypot(p.x - bumper.x, p.y - bumper.y) >= bumper.radius + p.radius - 1e-6,
    'Player is cleanly separated outside the bumper'
  );
  assert.ok(bumper.hitFlash > 0.7, `Expected bumper hitFlash to light up near 1, got ${bumper.hitFlash}`);
  assert.ok(game.particles.length > particlesBefore, 'Bumper hit spawns neon sparks');
  assert.ok(game.bumperRings.length >= 1, 'Bumper hit spawns expanding neon ring');
  assert.equal(bumpCalls, 1, 'Bumper collision calls audio.playBump');
  assert.deepEqual(shakes, [{ intensity: 4, duration: 0.1 }]);

  // Verify bumper hitFlash decays smoothly over time
  const flashAfterHit = bumper.hitFlash;
  game.update(0.25);
  assert.ok(bumper.hitFlash < flashAfterHit, 'Bumper hitFlash decays after impact');
});

test('Bomb explosion triggers strong screen shake via effects.shake(12, 0.28)', () => {
  const shakes = [];
  const game = createHotPotato({
    activePlayerIds: [0, 1, 2],
    effects: { shake: (intensity, duration) => shakes.push({ intensity, duration }) },
    rng: () => 0
  });

  // Keep players safely away from bumpers and each other
  game.players[0].x = 0.14;
  game.players[0].y = 0.14;
  game.players[1].x = 0.86;
  game.players[1].y = 0.14;
  game.players[2].x = 0.5;
  game.players[2].y = 0.86;

  game.update(5.52);

  assert.equal(game.players[0].alive, false);
  assert.ok(
    shakes.some((s) => s.intensity === 12 && s.duration === 0.28),
    `Expected strong explosion shake (12, 0.28), got ${JSON.stringify(shakes)}`
  );
});

test('render smoke test draws themed header, dark arena, glowing bumpers, players, bomb badge, and explosion rings', () => {
  const game = createHotPotato({
    activePlayerIds: [0, 1, 2],
    avatars: ['🐱', '🐶', '🦊'],
    rng: () => 0
  });
  const calls = [];
  const fillStyles = [];
  let currentFillStyle = '';
  const noop = () => {};
  const mockCtx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    clip: noop,
    arc: () => calls.push('arc'),
    arcTo: noop,
    moveTo: noop,
    lineTo: noop,
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    translate: noop,
    rotate: noop,
    fillText: (text) => {
      calls.push(`text:${text}`);
      fillStyles.push({ text, fillStyle: currentFillStyle });
    },
    createRadialGradient: () => ({ addColorStop: noop }),
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(v) {
      currentFillStyle = v;
    }
  };
  const arena = {
    x: 0,
    y: 0,
    width: 640,
    height: 480,
    theme: { headerInk: '#F8FAFC', headerUrgent: '#FF758F' }
  };

  // Light up a bumper and render normal state with dash trails and near-top bomb holder
  game.bumpers[0].hitFlash = 0.9;
  game.players[0].y = 0.1;
  game.onPress(0);
  game.update(0.05);
  game.render(mockCtx, arena);

  const normalHeader = fillStyles.find((f) => f.text.startsWith('Süre:'));
  assert.equal(normalHeader.fillStyle, '#F8FAFC', 'Uses arena.theme.headerInk for outer header');

  // Trigger an explosion and render shockwave + next bomb (and verify fallback theme without arena.theme)
  game.players[0].x = 0.15;
  game.players[0].y = 0.15;
  game.players[1].x = 0.85;
  game.players[1].y = 0.85;
  game.players[2].x = 0.85;
  game.players[2].y = 0.15;
  game.update(5.5);
  game.render(mockCtx, { x: 0, y: 0, width: 640, height: 480 });

  assert.ok(calls.includes('arc'), 'Expected circular players, bumpers, bomb, and rings to be drawn');
  assert.ok(
    calls.some((c) => c.startsWith('text:Süre:') && c.includes('BOMBA:')),
    'Expected header with match timer and bomb countdown'
  );
  assert.ok(
    calls.some((c) => /^text:\d+\.\ds$/.test(c)),
    'Expected live bomb countdown seconds badge on holder'
  );
});
