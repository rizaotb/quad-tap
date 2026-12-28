import { PLAYERS } from '../core/config.js';

export const meteorDodgeMeta = Object.freeze({
  id: 'meteorDodge',
  name: 'Meteor Yağmuru',
  icon: '☄️',
  shortRule: 'Tek dokunuşla yön değiştir, düşen meteorlardan en uzun süre kaç!',
  badge: 'HAYATTA KAL',
  accent: '#EF4444',
  durationSeconds: 25
});

const PLAYER_RADIUS = 0.036;
const PLAYER_BASE_SPEED = 0.34;
const DASH_BONUS_SPEED = 0.28;
const DASH_DURATION = 0.22;

const WARNING_DURATION = 0.38;
const INITIAL_SPAWN_DELAY = 0.28;
const INITIAL_SPAWN_INTERVAL = 0.72;
const MIN_SPAWN_INTERVAL = 0.24;
const INITIAL_METEOR_SPEED = 0.42;
const MAX_METEOR_SPEED_BONUS = 0.38;
const METEOR_SPEED_VARIANCE = 0.16;
const METEOR_RADIUS_MIN = 0.032;
const METEOR_RADIUS_MAX = 0.05;

const DIAGONAL_START_TIME = 6;
const DIAGONAL_CHANCE = 0.4;
const DIAGONAL_VX_MIN = 0.12;
const DIAGONAL_VX_MAX = 0.24;

const SHIELD_SPAWN_INTERVAL = 6.5;
const SHIELD_RADIUS = 0.032;
const SHIELD_FALL_SPEED = 0.18;

const MAX_SUBSTEP_DT = 0.02;
const MAX_PARTICLES = 180;
const STAR_COUNT = 36;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function drawRoundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Predicts a player's horizontal position after `time` seconds including wall bounces
 * and optional dash burst, used by bot AI for dodge evaluation.
 */
function predictHorizontalX(startX, startDir, radius, time, withDash = false, currentDashTimer = 0) {
  const minX = radius;
  const maxX = 1 - radius;
  const span = Math.max(1e-4, maxX - minX);

  let dist = PLAYER_BASE_SPEED * Math.max(0, time);
  const dashTime = withDash ? DASH_DURATION : Math.max(0, currentDashTimer);
  if (dashTime > 0 && time > 0) {
    const activeDash = Math.min(time, dashTime);
    const startFrac = dashTime / DASH_DURATION;
    const endFrac = Math.max(0, (dashTime - activeDash) / DASH_DURATION);
    const avgDashSpeed = DASH_BONUS_SPEED * ((startFrac + endFrac) * 0.5);
    dist += avgDashSpeed * activeDash;
  }

  // Unbounded displacement reflected cleanly between [minX, maxX]
  let offset = startX - minX + startDir * dist;
  const period = span * 2;
  offset = ((offset % period) + period) % period;
  if (offset > span) {
    offset = period - offset;
  }
  return clamp(minX + offset, minX, maxX);
}

export function createMeteorDodge({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  durationSeconds = meteorDodgeMeta.durationSeconds
}) {
  const players = {};
  const meteors = [];
  const shields = [];
  const particles = [];
  const eliminatedOrder = [];
  const stars = [];

  const count = activePlayerIds.length;
  activePlayerIds.forEach((id, idx) => {
    const xFrac = count === 1 ? 0.5 : (idx + 0.5) / count;
    const x = 0.14 + xFrac * 0.72;
    const y = count === 1 ? 0.87 : 0.84 + (idx / (count - 1)) * 0.06;

    players[id] = {
      id,
      x,
      y,
      radius: PLAYER_RADIUS,
      dir: idx % 2 === 0 ? 1 : -1,
      alive: true,
      shield: false,
      shieldHitFlash: 0,
      dashTimer: 0,
      flipFlash: 0,
      survivalTime: null,
      eliminatedAt: null
    };
  });

  for (let i = 0; i < STAR_COUNT; i += 1) {
    stars.push({
      x: 0.03 + rng() * 0.94,
      y: 0.04 + rng() * 0.92,
      r: 0.8 + rng() * 1.4,
      phase: rng() * Math.PI * 2,
      twinkleSpeed: 1.5 + rng() * 3.0,
      baseAlpha: 0.16 + rng() * 0.34
    });
  }

  let nextMeteorId = 1;
  let nextShieldId = 1;
  let spawnTimer = INITIAL_SPAWN_DELAY;
  let shieldSpawnTimer = SHIELD_SPAWN_INTERVAL;
  let elapsed = 0;
  let timeLeft = durationSeconds;
  let isFinished = false;
  let winnerId = null;
  let screenShake = 0;

  function pushParticle(p) {
    if (particles.length >= MAX_PARTICLES) {
      particles.shift();
    }
    particles.push(p);
  }

  function spawnSparkBurst(x, y, countSparks, color, baseAngle, spread, speedMin, speedMax, maxAge, size = 3.5) {
    for (let i = 0; i < countSparks; i += 1) {
      const ang = baseAngle + (rng() - 0.5) * spread;
      const spd = speedMin + rng() * (speedMax - speedMin);
      pushParticle({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        age: 0,
        maxAge: maxAge * (0.75 + rng() * 0.5),
        size: size * (0.8 + rng() * 0.45),
        ring: false
      });
    }
  }

  function spawnExplosion(x, y, playerColor) {
    // Expanding shockwave ring
    pushParticle({
      x,
      y,
      vx: 0,
      vy: 0,
      color: '#FDE047',
      age: 0,
      maxAge: 0.36,
      size: 0.095,
      ring: true
    });

    spawnSparkBurst(x, y, 12, '#EF4444', 0, Math.PI * 2, 0.16, 0.55, 0.48, 4.8);
    spawnSparkBurst(x, y, 10, '#FB923C', 0, Math.PI * 2, 0.12, 0.44, 0.4, 4.0);
    spawnSparkBurst(x, y, 8, playerColor || '#F8FAFC', 0, Math.PI * 2, 0.14, 0.48, 0.46, 4.2);
    spawnSparkBurst(x, y, 5, '#FFFFFF', 0, Math.PI * 2, 0.08, 0.3, 0.24, 3.0);
  }

  function spawnShieldShatter(x, y) {
    pushParticle({
      x,
      y,
      vx: 0,
      vy: 0,
      color: '#22D3EE',
      age: 0,
      maxAge: 0.32,
      size: 0.09,
      ring: true
    });
    spawnSparkBurst(x, y, 14, '#22D3EE', 0, Math.PI * 2, 0.14, 0.5, 0.42, 4.0);
    spawnSparkBurst(x, y, 8, '#A5F3FC', 0, Math.PI * 2, 0.1, 0.34, 0.3, 3.0);
    spawnSparkBurst(x, y, 5, '#FFFFFF', 0, Math.PI * 2, 0.08, 0.26, 0.22, 2.5);
  }

  function spawnMeteor() {
    const progress = durationSeconds > 0 ? clamp(elapsed / durationSeconds, 0, 1) : 1;
    const radius = METEOR_RADIUS_MIN + rng() * (METEOR_RADIUS_MAX - METEOR_RADIUS_MIN);
    const margin = radius + 0.02;
    const x = margin + rng() * Math.max(0.01, 1 - margin * 2);
    const vy = INITIAL_METEOR_SPEED + progress * MAX_METEOR_SPEED_BONUS + rng() * METEOR_SPEED_VARIANCE;

    let vx = 0;
    if (elapsed >= DIAGONAL_START_TIME && rng() < DIAGONAL_CHANCE) {
      const mag = DIAGONAL_VX_MIN + rng() * (DIAGONAL_VX_MAX - DIAGONAL_VX_MIN);
      let dir;
      if (x < 0.25) {
        dir = 1;
      } else if (x > 0.75) {
        dir = -1;
      } else {
        dir = rng() < 0.5 ? -1 : 1;
      }
      vx = dir * mag;
    }

    const craters = [
      { ox: -0.28 + rng() * 0.16, oy: -0.22 + rng() * 0.18, r: 0.22 + rng() * 0.1 },
      { ox: 0.14 + rng() * 0.22, oy: 0.06 + rng() * 0.22, r: 0.16 + rng() * 0.1 }
    ];

    meteors.push({
      id: nextMeteorId,
      x,
      y: -radius,
      vx,
      vy,
      radius,
      warningTimer: WARNING_DURATION,
      falling: false,
      rotation: rng() * Math.PI * 2,
      spin: (rng() < 0.5 ? -1 : 1) * (1.8 + rng() * 2.6),
      craters
    });
    nextMeteorId += 1;
  }

  function spawnShield() {
    const margin = SHIELD_RADIUS + 0.08;
    const x = margin + rng() * Math.max(0.01, 1 - margin * 2);
    shields.push({
      id: nextShieldId,
      x,
      y: -SHIELD_RADIUS,
      vy: SHIELD_FALL_SPEED,
      radius: SHIELD_RADIUS,
      phase: rng() * Math.PI * 2
    });
    nextShieldId += 1;
  }

  function onPress(playerId) {
    if (isFinished) return;
    const p = players[playerId];
    if (!p || !p.alive) return;

    p.dir *= -1;
    p.dashTimer = DASH_DURATION;
    p.flipFlash = 1;

    const info = PLAYERS[playerId];
    const trailAngle = p.dir > 0 ? Math.PI : 0;
    spawnSparkBurst(
      p.x - p.dir * p.radius * 0.85,
      p.y,
      6,
      info ? info.colorBright : '#F8FAFC',
      trailAngle,
      0.9,
      0.14,
      0.38,
      0.26,
      3.5
    );
    spawnSparkBurst(
      p.x - p.dir * p.radius * 0.65,
      p.y,
      2,
      '#FFFFFF',
      trailAngle,
      0.6,
      0.1,
      0.26,
      0.18,
      2.6
    );

    audio?.playTap?.(playerId);
  }

  function onRelease() {
    // One-tap directional flip; release is a no-op
  }

  function stepPhysics(subDt, nextElapsed) {
    elapsed = nextElapsed;
    timeLeft = Math.max(0, durationSeconds - elapsed);
    if (timeLeft <= 1e-9) timeLeft = 0;

    screenShake = Math.max(0, screenShake - subDt * 1.4);

    // Move alive players and bounce cleanly off left/right walls
    for (const id of activePlayerIds) {
      const p = players[id];
      if (!p.alive) continue;

      const dashFrac = p.dashTimer > 0 ? p.dashTimer / DASH_DURATION : 0;
      const speed = PLAYER_BASE_SPEED + DASH_BONUS_SPEED * dashFrac;
      p.x += p.dir * speed * subDt;

      const minX = p.radius;
      const maxX = 1 - p.radius;
      if (p.x <= minX) {
        p.x = minX + (minX - p.x);
        p.dir = 1;
      } else if (p.x >= maxX) {
        p.x = maxX - (p.x - maxX);
        p.dir = -1;
      }
      p.x = clamp(p.x, minX, maxX);

      if (p.dashTimer > 0 && rng() < subDt * 26) {
        const info = PLAYERS[id];
        pushParticle({
          x: p.x - p.dir * p.radius * 0.9,
          y: p.y + (rng() - 0.5) * p.radius * 0.5,
          vx: -p.dir * (0.06 + rng() * 0.08),
          vy: (rng() - 0.5) * 0.04,
          color: info ? info.colorBright : '#F8FAFC',
          age: 0,
          maxAge: 0.2,
          size: 2.6,
          ring: false
        });
      }

      p.dashTimer = Math.max(0, p.dashTimer - subDt);
      p.flipFlash = Math.max(0, p.flipFlash - subDt * 5);
      p.shieldHitFlash = Math.max(0, (p.shieldHitFlash || 0) - subDt * 4);
    }

    // Spawn incoming meteors with ramping frequency
    const progress = durationSeconds > 0 ? clamp(elapsed / durationSeconds, 0, 1) : 1;
    spawnTimer -= subDt;
    while (spawnTimer <= 0) {
      spawnMeteor();
      const baseInterval =
        INITIAL_SPAWN_INTERVAL - progress * (INITIAL_SPAWN_INTERVAL - MIN_SPAWN_INTERVAL);
      const jitter = 0.82 + rng() * 0.36;
      spawnTimer += Math.max(0.16, baseInterval * jitter);
    }

    // Spawn glowing cyan Energy Shield pickups every ~6.5s
    shieldSpawnTimer -= subDt;
    while (shieldSpawnTimer <= 0) {
      spawnShield();
      shieldSpawnTimer += SHIELD_SPAWN_INTERVAL;
    }

    // Update shield orbs and check player pickups
    for (let i = shields.length - 1; i >= 0; i -= 1) {
      const sh = shields[i];
      sh.y += (sh.vy || SHIELD_FALL_SPEED) * subDt;
      let collected = false;

      for (const id of activePlayerIds) {
        const p = players[id];
        if (!p.alive) continue;
        const dist = Math.hypot(p.x - sh.x, p.y - sh.y);
        if (dist < p.radius + sh.radius) {
          p.shield = true;
          collected = true;
          spawnSparkBurst(sh.x, sh.y, 10, '#22D3EE', 0, Math.PI * 2, 0.1, 0.34, 0.34, 3.6);
          spawnSparkBurst(sh.x, sh.y, 5, '#E0F2FE', 0, Math.PI * 2, 0.08, 0.24, 0.24, 2.8);
          audio?.playScore?.();
          break;
        }
      }

      if (collected || sh.y - sh.radius > 1.1) {
        shields.splice(i, 1);
      }
    }

    // Update meteors (telegraph countdown -> falling descent)
    for (let i = meteors.length - 1; i >= 0; i -= 1) {
      const m = meteors[i];
      if (m.warningTimer > 0) {
        m.warningTimer = Math.max(0, m.warningTimer - subDt);
        if (m.warningTimer <= 0) {
          m.falling = true;
        }
      } else {
        m.falling = true;
        const mvx = m.vx || 0;
        const mvy = m.vy || INITIAL_METEOR_SPEED;
        m.x += mvx * subDt;
        m.y += mvy * subDt;
        m.rotation += (m.spin || 0) * subDt;

        if (rng() < subDt * 18) {
          const spd = Math.hypot(mvx, mvy) || 1;
          const nx = mvx / spd;
          const ny = mvy / spd;
          pushParticle({
            x: m.x - nx * m.radius * 0.5 + (rng() - 0.5) * m.radius * 0.85,
            y: m.y - ny * m.radius * 0.5 + (rng() - 0.5) * m.radius * 0.35,
            vx: -nx * (0.08 + rng() * 0.12) + (rng() - 0.5) * 0.05,
            vy: -ny * (0.08 + rng() * 0.12) + (rng() - 0.5) * 0.05,
            color: rng() < 0.45 ? '#FDE047' : '#F97316',
            age: 0,
            maxAge: 0.24 + rng() * 0.12,
            size: 2.6 + rng() * 1.8,
            ring: false
          });
        }
      }

      if (m.y - m.radius > 1.12 || m.x + m.radius < -0.15 || m.x - m.radius > 1.15) {
        meteors.splice(i, 1);
      }
    }

    // Circle-circle collision detection between alive players and falling meteors
    const shatteredMeteorIndices = new Set();
    for (const id of activePlayerIds) {
      const p = players[id];
      if (!p.alive) continue;

      for (let i = 0; i < meteors.length; i += 1) {
        if (shatteredMeteorIndices.has(i)) continue;
        const m = meteors[i];
        if (m.warningTimer > 0) continue;

        const dx = p.x - m.x;
        const dy = p.y - m.y;
        const dist = Math.hypot(dx, dy);
        if (dist < p.radius + m.radius) {
          shatteredMeteorIndices.add(i);

          // Energy Shield absorbs 1 hit, destroys meteor, shatters with cyan sparks, keeps player alive
          if (p.shield) {
            p.shield = false;
            p.shieldHitFlash = 1;
            spawnShieldShatter(p.x, p.y);
            screenShake = Math.max(screenShake, 0.14);
            audio?.playScore?.();
            effects?.shake?.(6, 0.16);
            continue;
          }

          p.alive = false;
          p.survivalTime = elapsed;
          p.eliminatedAt = elapsed;
          p.dashTimer = 0;
          eliminatedOrder.push(p.id);

          const info = PLAYERS[p.id];
          spawnExplosion(p.x, p.y, info ? info.colorBright : '#F8FAFC');
          screenShake = Math.max(screenShake, 0.22);
          effects?.shake?.(10, 0.22);

          if (typeof audio?.playEliminate === 'function') {
            audio.playEliminate();
          } else {
            audio?.playBump?.();
          }
          break;
        }
      }
    }

    if (shatteredMeteorIndices.size > 0) {
      const sortedIndices = [...shatteredMeteorIndices].sort((a, b) => b - a);
      for (const idx of sortedIndices) {
        meteors.splice(idx, 1);
      }
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const pt = particles[i];
      pt.age += subDt;
      pt.x += pt.vx * subDt;
      pt.y += pt.vy * subDt;
      if (!pt.ring) {
        const drag = Math.exp(-3.2 * subDt);
        pt.vx *= drag;
        pt.vy *= drag;
      }
      if (pt.age >= pt.maxAge) {
        particles.splice(i, 1);
      }
    }

    // Check finish conditions: <= 1 alive player remains OR timer hits 0
    const aliveIds = activePlayerIds.filter((id) => players[id].alive);
    const lastSurvivorDone = activePlayerIds.length > 1 ? aliveIds.length <= 1 : aliveIds.length === 0;
    if (lastSurvivorDone || timeLeft <= 0) {
      isFinished = true;
      winnerId = aliveIds.length === 1 ? aliveIds[0] : null;
    }
  }

  function update(dt) {
    if (isFinished || !Number.isFinite(dt) || dt <= 0) return;
    const startElapsed = elapsed;
    const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP_DT));
    const subDt = dt / steps;
    for (let s = 0; s < steps; s += 1) {
      if (isFinished) break;
      const nextElapsed = s === steps - 1 ? startElapsed + dt : startElapsed + subDt * (s + 1);
      stepPhysics(subDt, nextElapsed);
    }
  }

  function stepBot(playerId, profile, mem, dt, actions, botRng = rng) {
    if (!mem || !actions || isFinished) return;
    const p = players[playerId];
    if (!p || !p.alive) return;

    if (typeof mem.cooldown !== 'number') mem.cooldown = 0;
    if (mem.cooldown > 0) {
      mem.cooldown = Math.max(0, mem.cooldown - dt);
      if (mem.cooldown > 0) return;
    }

    const reactionDelay = profile?.reactionDelay ?? 0.13;
    const lookahead = clamp(1.35 - reactionDelay * 1.4, 0.75, 1.35);
    const extraMargin = 0.042 + Math.max(0, 0.18 - reactionDelay) * 0.08;

    let stayDanger = 0;
    let flipDanger = 0;

    for (const m of meteors) {
      if (m.y - m.radius > p.y + p.radius) continue;

      const warnWait = m.warningTimer > 0 ? m.warningTimer : 0;
      const fallDist = Math.max(0, p.y - m.y);
      const fallTime = fallDist / Math.max(0.12, m.vy || INITIAL_METEOR_SPEED);
      const timeToImpact = warnWait + fallTime;

      if (timeToImpact > lookahead) continue;

      // Predict horizontal impact position accounting for diagonal velocity vx
      const mvx = m.vx || 0;
      const meteorXAtImpact = m.x + mvx * fallTime;

      const safeDist = p.radius + m.radius + extraMargin;
      const urgency = 1 / (0.18 + timeToImpact);

      const xStay = predictHorizontalX(p.x, p.dir, p.radius, timeToImpact, false, p.dashTimer);
      const xFlip = predictHorizontalX(p.x, -p.dir, p.radius, timeToImpact, true, 0);

      const distStay = Math.abs(xStay - meteorXAtImpact);
      const distFlip = Math.abs(xFlip - meteorXAtImpact);

      if (distStay < safeDist) {
        stayDanger += urgency * (1 + ((safeDist - distStay) / safeDist) * 2.2);
      }
      if (distFlip < safeDist) {
        flipDanger += urgency * (1 + ((safeDist - distFlip) / safeDist) * 2.2);
      }

      // Also check near-term corridor sweep so bot doesn't glide right underneath an imminent drop
      if (timeToImpact < 0.55) {
        const halfT = timeToImpact * 0.5;
        const halfFallT = Math.max(0, halfT - warnWait);
        const meteorXAtHalf = m.x + mvx * halfFallT;
        const midStay = predictHorizontalX(p.x, p.dir, p.radius, halfT, false, p.dashTimer);
        const midFlip = predictHorizontalX(p.x, -p.dir, p.radius, halfT, true, 0);
        if (Math.abs(midStay - meteorXAtHalf) < safeDist * 0.85) {
          stayDanger += urgency * 0.65;
        }
        if (Math.abs(midFlip - meteorXAtHalf) < safeDist * 0.85) {
          flipDanger += urgency * 0.65;
        }
      }
    }

    if (stayDanger > 0 && flipDanger < stayDanger * 0.92) {
      actions.press(playerId);
      actions.release?.(playerId);
      mem.cooldown = Math.max(0.06, reactionDelay * (0.85 + botRng() * 0.5));
    }
  }

  function getResult() {
    const survivorScore = Number((durationSeconds + 1).toFixed(3));
    return {
      higherIsBetter: true,
      entries: activePlayerIds.map((playerId) => {
        const p = players[playerId];
        if (p.alive) {
          return {
            playerId,
            score: survivorScore,
            metricLabel: 'Hayatta kaldı!'
          };
        }
        const survived = p.survivalTime ?? 0;
        return {
          playerId,
          score: Number(survived.toFixed(3)),
          metricLabel: `${survived.toFixed(1)} sn`
        };
      })
    };
  }

  function render(ctx, arena) {
    const aliveCount = activePlayerIds.reduce((acc, id) => acc + (players[id].alive ? 1 : 0), 0);
    const padX = Math.max(10, Math.min(20, arena.width * 0.03));
    const headerH = 34;
    const padBottom = 10;

    const shakeAmp = screenShake > 0 ? screenShake * 10 : 0;
    const shakeX = shakeAmp > 0 ? Math.sin(elapsed * 85) * shakeAmp : 0;
    const shakeY = shakeAmp > 0 ? Math.cos(elapsed * 73) * shakeAmp * 0.6 : 0;

    const boxX = arena.x + padX + shakeX;
    const boxY = arena.y + headerH + shakeY;
    const boxW = Math.max(120, arena.width - padX * 2);
    const boxH = Math.max(120, arena.height - headerH - padBottom);
    const scale = Math.min(boxW, boxH);

    const toX = (nx) => boxX + nx * boxW;
    const toY = (ny) => boxY + ny * boxH;
    const toR = (nr) => Math.max(4, nr * scale);

    const headerInk = arena.theme?.headerInk || '#2B1813';
    const headerUrgent = arena.theme?.headerUrgent || '#B91C1C';

    ctx.save();

    // Outer theme header on warm backdrop
    const isUrgent = timeLeft <= 5;
    ctx.fillStyle = isUrgent ? headerUrgent : headerInk;
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const headerText = `Süre: ${timeLeft.toFixed(1)} sn  •  ${aliveCount} Hayatta`;
    ctx.fillText(headerText, arena.x + arena.width / 2, arena.y + 8);

    // Sleek rounded dark space playfield container (#121822)
    drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 16);
    if (typeof ctx.createLinearGradient === 'function') {
      const bgGrad = ctx.createLinearGradient(boxX, boxY, boxX, boxY + boxH);
      bgGrad.addColorStop(0, '#0C111B');
      bgGrad.addColorStop(0.55, '#121822');
      bgGrad.addColorStop(1, '#182130');
      ctx.fillStyle = bgGrad;
    } else {
      ctx.fillStyle = '#121822';
    }
    ctx.fill();

    // Clip contents inside dark cosmic arena
    ctx.save();
    drawRoundedRectPath(ctx, boxX + 1, boxY + 1, boxW - 2, boxH - 2, 15);
    if (typeof ctx.clip === 'function') {
      ctx.clip();
    }

    // Subtle twinkling starfield
    for (const s of stars) {
      const twinkle = 0.65 + 0.35 * Math.sin(elapsed * s.twinkleSpeed + s.phase);
      ctx.globalAlpha = s.baseAlpha * twinkle;
      ctx.fillStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.arc(toX(s.x), toY(s.y), s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Subtle glide corridor floor band at bottom
    const floorTop = toY(0.81);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.fillRect(boxX, floorTop, boxW, boxY + boxH - floorTop);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(boxX + 12, floorTop);
    ctx.lineTo(boxX + boxW - 12, floorTop);
    ctx.stroke();

    // Warning telegraph chevrons & drop lanes for incoming meteors (angled for diagonal meteors)
    for (const m of meteors) {
      if (!(m.warningTimer > 0)) continue;
      const mx = toX(m.x);
      const mr = toR(m.radius);
      const warnFrac = 1 - clamp(m.warningTimer / WARNING_DURATION, 0, 1);
      const blink = 0.55 + 0.45 * Math.sin(elapsed * 32);
      const mvx = m.vx || 0;
      const mvy = m.vy || INITIAL_METEOR_SPEED;
      const screenVx = mvx * boxW;
      const screenVy = Math.max(1, mvy * boxH);
      const travelAngle = Math.atan2(-screenVx, screenVy);

      // Subtle danger lane preview (angled corridor for diagonal meteors)
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.06 + warnFrac * 0.12).toFixed(3)})`;
      if (Math.abs(mvx) < 1e-4) {
        ctx.fillRect(mx - mr * 0.72, boxY, mr * 1.44, boxH);
      } else {
        const endMx = mx + (screenVx / screenVy) * boxH;
        ctx.beginPath();
        ctx.moveTo(mx - mr * 0.72, boxY);
        ctx.lineTo(mx + mr * 0.72, boxY);
        ctx.lineTo(endMx + mr * 0.72, boxY + boxH);
        ctx.lineTo(endMx - mr * 0.72, boxY + boxH);
        ctx.closePath();
        ctx.fill();
      }

      // Glowing top edge marker pill
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.45 + blink * 0.5).toFixed(3)})`;
      ctx.fillRect(mx - mr * 0.85, boxY + 2, mr * 1.7, 4);

      // Pulsing warning chevrons rotated along meteor entry direction
      const chevY = boxY + 14 + warnFrac * 5;
      const chevW = Math.max(8, mr * 0.72);
      ctx.save();
      ctx.translate(mx, chevY);
      if (travelAngle) ctx.rotate(travelAngle);
      ctx.strokeStyle = warnFrac > 0.6 ? '#FDE047' : '#EF4444';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.65 + blink * 0.35;

      for (let c = 0; c < 2; c += 1) {
        const cy = c * 7;
        ctx.beginPath();
        ctx.moveTo(-chevW, cy);
        ctx.lineTo(0, cy + 7);
        ctx.lineTo(chevW, cy);
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // Glowing cyan Energy Shield (🛡️) pickup orbs drifting down
    for (const sh of shields) {
      const sx = toX(sh.x);
      const sy = toY(sh.y);
      const sr = toR(sh.radius);
      const pulse = 0.85 + 0.15 * Math.sin(elapsed * 7 + (sh.phase || 0));

      // Outer pulsing cyan aura
      ctx.fillStyle = `rgba(34, 211, 238, ${(0.22 * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr * (1.45 + 0.15 * pulse), 0, Math.PI * 2);
      ctx.fill();

      // Core glowing cyan orb
      if (typeof ctx.createRadialGradient === 'function') {
        const orbGrad = ctx.createRadialGradient(-sr * 0.25 + sx, -sr * 0.25 + sy, sr * 0.1, sx, sy, sr);
        orbGrad.addColorStop(0, '#ECFEFF');
        orbGrad.addColorStop(0.5, '#22D3EE');
        orbGrad.addColorStop(1, '#0891B2');
        ctx.fillStyle = orbGrad;
      } else {
        ctx.fillStyle = '#22D3EE';
      }
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#A5F3FC';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Shield emblem
      ctx.fillStyle = '#083344';
      ctx.font = `700 ${Math.max(11, Math.round(sr * 1.1))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🛡️', sx, sy + 0.5);
    }

    // Falling fiery meteors with velocity-aligned luminous tails
    for (const m of meteors) {
      if (m.warningTimer > 0) continue;
      const mx = toX(m.x);
      const my = toY(m.y);
      const mr = toR(m.radius);
      const mvx = m.vx || 0;
      const mvy = m.vy || INITIAL_METEOR_SPEED;
      const speedMag = Math.hypot(mvx, mvy);
      const tailLen = mr * (2.4 + clamp(speedMag * 1.4, 0.4, 1.8));
      const screenVx = mvx * boxW;
      const screenVy = Math.max(1, mvy * boxH);
      const travelAngle = Math.atan2(-screenVx, screenVy);

      // Velocity-aligned fiery tail
      ctx.save();
      ctx.translate(mx, my);
      if (travelAngle) ctx.rotate(travelAngle);

      // Outer crimson-orange flame tail
      if (typeof ctx.createLinearGradient === 'function') {
        const tailGrad = ctx.createLinearGradient(0, -tailLen, 0, mr * 0.4);
        tailGrad.addColorStop(0, 'rgba(239, 68, 68, 0)');
        tailGrad.addColorStop(0.55, 'rgba(249, 115, 22, 0.55)');
        tailGrad.addColorStop(1, 'rgba(253, 224, 71, 0.92)');
        ctx.fillStyle = tailGrad;
      } else {
        ctx.fillStyle = 'rgba(249, 115, 22, 0.75)';
      }

      ctx.beginPath();
      ctx.moveTo(-mr * 0.92, -mr * 0.1);
      ctx.lineTo(0, -tailLen);
      ctx.lineTo(mr * 0.92, -mr * 0.1);
      ctx.closePath();
      ctx.fill();

      // Inner bright yellow flame core
      ctx.fillStyle = 'rgba(254, 240, 138, 0.78)';
      ctx.beginPath();
      ctx.moveTo(-mr * 0.45, -mr * 0.1);
      ctx.lineTo(0, -tailLen * 0.58);
      ctx.lineTo(mr * 0.45, -mr * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Meteor glowing halo
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
      ctx.beginPath();
      ctx.arc(mx, my, mr * 1.32, 0, Math.PI * 2);
      ctx.fill();

      // Rocky meteor body
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(m.rotation || 0);

      if (typeof ctx.createRadialGradient === 'function') {
        const rockGrad = ctx.createRadialGradient(-mr * 0.25, mr * 0.2, mr * 0.12, 0, 0, mr);
        rockGrad.addColorStop(0, '#FDBA74');
        rockGrad.addColorStop(0.45, '#DC2626');
        rockGrad.addColorStop(1, '#451A1A');
        ctx.fillStyle = rockGrad;
      } else {
        ctx.fillStyle = '#EF4444';
      }

      ctx.beginPath();
      ctx.arc(0, 0, mr, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Surface craters
      ctx.fillStyle = 'rgba(24, 10, 12, 0.48)';
      for (const cr of m.craters || []) {
        ctx.beginPath();
        ctx.arc(cr.ox * mr, cr.oy * mr, Math.max(1.5, cr.r * mr), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Sparks, thruster embers, and explosion particles
    for (const pt of particles) {
      const t = clamp(pt.age / pt.maxAge, 0, 1);
      ctx.globalAlpha = Math.max(0, 1 - t);
      if (pt.ring) {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = Math.max(1.5, 4 * (1 - t));
        ctx.beginPath();
        ctx.arc(toX(pt.x), toY(pt.y), Math.max(3, pt.size * scale * (0.3 + t * 1.15)), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(toX(pt.x), toY(pt.y), Math.max(1, pt.size * (1 - t * 0.6)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // Alive player ships / capsules
    for (const id of activePlayerIds) {
      const p = players[id];
      if (!p.alive) continue;

      const info = PLAYERS[id] || {
        color: '#F8FAFC',
        colorBright: '#FFFFFF',
        colorDark: '#1E293B',
        shortName: `O${id + 1}`
      };

      const px = toX(p.x);
      const py = toY(p.y);
      const pr = toR(p.radius);
      const capsuleW = pr * 2.35;
      const capsuleH = pr * 1.55;

      // Soft colored underglow
      ctx.fillStyle = `${info.color}33`;
      ctx.beginPath();
      ctx.arc(px, py, pr * 1.42, 0, Math.PI * 2);
      ctx.fill();

      // Thruster flame behind movement direction
      const flameLen = pr * (0.75 + (p.dashTimer > 0 ? (p.dashTimer / DASH_DURATION) * 1.15 : 0));
      const tailX = px - p.dir * (capsuleW * 0.46);
      ctx.fillStyle = p.dashTimer > 0 ? '#FDE047' : info.colorBright;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(tailX, py - capsuleH * 0.28);
      ctx.lineTo(tailX - p.dir * flameLen, py);
      ctx.lineTo(tailX, py + capsuleH * 0.28);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;

      // Capsule hull
      drawRoundedRectPath(ctx, px - capsuleW / 2, py - capsuleH / 2, capsuleW, capsuleH, capsuleH / 2);
      ctx.fillStyle = p.flipFlash > 0.4 ? '#FFFFFF' : info.color;
      ctx.fill();
      ctx.strokeStyle = p.dashTimer > 0 ? '#FFFFFF' : info.colorDark;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Top glossy highlight stripe
      drawRoundedRectPath(
        ctx,
        px - capsuleW * 0.34,
        py - capsuleH * 0.34,
        capsuleW * 0.68,
        capsuleH * 0.22,
        capsuleH * 0.11
      );
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.fill();

      // Direction chevron pointing ahead of ship
      const chevCenterX = px + p.dir * (capsuleW * 0.5 + 7);
      const chevSize = Math.max(4.5, pr * 0.36);
      ctx.fillStyle = info.colorBright;
      ctx.beginPath();
      ctx.moveTo(chevCenterX + p.dir * chevSize, py);
      ctx.lineTo(chevCenterX - p.dir * (chevSize * 0.55), py - chevSize * 0.85);
      ctx.lineTo(chevCenterX - p.dir * (chevSize * 0.55), py + chevSize * 0.85);
      ctx.closePath();
      ctx.fill();

      // High-contrast player shortName label
      ctx.fillStyle = '#0D1117';
      ctx.font = `900 ${Math.max(10, Math.round(pr * 0.72))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.shortName, px, py + 0.5);

      if (avatars?.[id]) {
        ctx.font = `${Math.max(10, Math.round(pr * 0.78))}px system-ui, sans-serif`;
        ctx.fillText(avatars[id], px, py - capsuleH * 0.95);
      }

      // Pulsing cyan Energy Shield bubble around shielded ship
      if (p.shield) {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 8 + id);
        const bubbleR = pr * (1.42 + pulse * 0.1);
        ctx.save();
        ctx.fillStyle = `rgba(34, 211, 238, ${(0.16 + pulse * 0.08).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, bubbleR, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(103, 232, 249, ${(0.68 + pulse * 0.3).toFixed(3)})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();

    // Sleek dark container border rim
    drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 16);
    ctx.strokeStyle = isUrgent ? 'rgba(239, 68, 68, 0.65)' : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }

  return {
    id: meteorDodgeMeta.id,
    meta: meteorDodgeMeta,
    players,
    meteors,
    shields,
    particles,
    eliminatedOrder,
    get elapsed() {
      return elapsed;
    },
    get timeLeft() {
      return timeLeft;
    },
    get isFinished() {
      return isFinished;
    },
    get winnerId() {
      return winnerId;
    },
    onPress,
    onRelease,
    update,
    stepBot,
    render,
    getResult
  };
}
