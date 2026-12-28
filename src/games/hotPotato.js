import { PLAYERS } from '../core/config.js';

export const hotPotatoMeta = Object.freeze({
  id: 'hotPotato',
  name: 'Sıcak Patates',
  icon: '💣',
  shortRule: 'Dokunarak atıl ve bombayı rakibe devret! Elinde patlayan elenir.',
  badge: 'BOMBA',
  accent: '#F97316',
  durationSeconds: 32
});

const PLAYER_RADIUS = 0.062;
const SPAWN_RADIUS = 0.28;
const SPIN_SPEED = 3.0;
const GENTLE_DRIFT_SPEED = 0.055;

const DASH_IMPULSE = 0.95;
const HOLDER_DASH_MULTIPLIER = 1.12;
const FRICTION = 2.4;
const MAX_SPEED = 1.65;
const WALL_RESTITUTION = 0.88;
const COLLISION_RESTITUTION = 1.05;
const PASS_KNOCKBACK = 0.78;

const BUMPER_RADIUS = 0.065;
const BUMPER_IMPULSE = 0.85;
const BUMPER_RESTITUTION = 1.08;

const FUSE_SCHEDULE = Object.freeze([5.5, 4.6, 3.8]);
const PASS_COOLDOWN = 0.45;
const MAX_SUBSTEP_DT = 0.02;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function angleDiff(target, current) {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current));
}

function pickRandomItem(list, rng) {
  if (!list || list.length === 0) return null;
  const raw = rng();
  const r = clamp(Number.isFinite(raw) ? raw : 0, 0, 0.9999999);
  return list[Math.floor(r * list.length)];
}

function computeSpawnAngles(activePlayerIds) {
  const angles = {};
  const count = activePlayerIds.length;
  const cornerAngles = {
    0: (-3 * Math.PI) / 4, // top-left
    1: -Math.PI / 4,       // top-right
    2: (3 * Math.PI) / 4,  // bottom-left
    3: Math.PI / 4         // bottom-right
  };

  if (count === 2) {
    const [a, b] = activePlayerIds;
    const angleA = cornerAngles[a] ?? (-3 * Math.PI) / 4;
    angles[a] = angleA;
    angles[b] = normalizeAngle(angleA + Math.PI);
    return angles;
  }

  if (count === 3) {
    const sorted = [...activePlayerIds].sort((u, v) => u - v);
    const missing = [0, 1, 2, 3].find((id) => !sorted.includes(id));
    const missingAngle = cornerAngles[missing] ?? Math.PI / 4;
    const oppositeAngle = missingAngle + Math.PI;
    const targets = [
      oppositeAngle,
      oppositeAngle + (2 * Math.PI) / 3,
      oppositeAngle - (2 * Math.PI) / 3
    ];
    const used = new Set();
    for (const id of sorted) {
      let bestIdx = 0;
      let bestDiff = Infinity;
      targets.forEach((ang, idx) => {
        if (used.has(idx)) return;
        const diff = Math.abs(angleDiff(ang, cornerAngles[id] ?? 0));
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = idx;
        }
      });
      used.add(bestIdx);
      angles[id] = normalizeAngle(targets[bestIdx]);
    }
    return angles;
  }

  if (count === 4) {
    for (const id of activePlayerIds) {
      angles[id] = cornerAngles[id] ?? 0;
    }
    return angles;
  }

  activePlayerIds.forEach((id, idx) => {
    angles[id] = normalizeAngle((-3 * Math.PI) / 4 + (idx * Math.PI * 2) / Math.max(1, count));
  });
  return angles;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  if (typeof ctx.arcTo === 'function') {
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
  } else {
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function createHotPotato({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  durationSeconds = hotPotatoMeta.durationSeconds
}) {
  const spawnAngles = computeSpawnAngles(activePlayerIds);
  const players = {};
  const particles = [];
  const explosions = [];
  const bumperRings = [];
  const eliminatedOrder = [];

  // 3 symmetric pinball bumpers placed cleanly away from all 2/3/4-player initial spawns
  const bumpers = [
    { x: 0.5, y: 0.25, radius: BUMPER_RADIUS, hitFlash: 0, color: '#22D3EE' },
    { x: 0.2, y: 0.58, radius: BUMPER_RADIUS, hitFlash: 0, color: '#A855F7' },
    { x: 0.8, y: 0.58, radius: BUMPER_RADIUS, hitFlash: 0, color: '#EC4899' }
  ];

  for (const id of activePlayerIds) {
    const spawnAngle = spawnAngles[id] ?? 0;
    const x = 0.5 + Math.cos(spawnAngle) * SPAWN_RADIUS;
    const y = 0.5 + Math.sin(spawnAngle) * SPAWN_RADIUS;
    players[id] = {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: PLAYER_RADIUS,
      angle: Math.atan2(0.5 - y, 0.5 - x),
      alive: true,
      hitFlash: 0,
      dashFlash: 0,
      passFlash: 0,
      eliminatedAt: null
    };
  }

  let bombHolderId = null;
  let fuseDuration = FUSE_SCHEDULE[0];
  let fuseLeft = fuseDuration;
  let passCooldown = 0;
  let fuseSparkAccum = 0;
  let shakeTimer = 0;

  let elapsed = 0;
  let timeLeft = durationSeconds;
  let isFinished = false;
  let winnerId = null;

  if (activePlayerIds.length > 0) {
    const idx = Math.floor(clamp(rng(), 0, 0.9999999) * activePlayerIds.length);
    bombHolderId = activePlayerIds[idx];
  }

  function clampSpeed(p) {
    const limit = p.id === bombHolderId ? MAX_SPEED * HOLDER_DASH_MULTIPLIER : MAX_SPEED;
    const speed = Math.hypot(p.vx, p.vy);
    if (speed > limit) {
      const scale = limit / speed;
      p.vx *= scale;
      p.vy *= scale;
    }
  }

  function spawnParticles(x, y, count, color, baseAngle, spread, speedMin, speedMax, maxAge, size = 4) {
    for (let i = 0; i < count; i += 1) {
      const ang = baseAngle + (rng() - 0.5) * spread;
      const spd = speedMin + rng() * (speedMax - speedMin);
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        age: 0,
        maxAge: maxAge * (0.75 + rng() * 0.5),
        size: size * (0.8 + rng() * 0.45)
      });
    }
  }

  function onPress(playerId) {
    if (isFinished) return;
    const p = players[playerId];
    if (!p || !p.alive) return;

    const isHolder = playerId === bombHolderId;
    const impulse = isHolder ? DASH_IMPULSE * HOLDER_DASH_MULTIPLIER : DASH_IMPULSE;
    const dirX = Math.cos(p.angle);
    const dirY = Math.sin(p.angle);

    p.vx += dirX * impulse;
    p.vy += dirY * impulse;
    clampSpeed(p);
    p.dashFlash = 1;

    const playerMeta = PLAYERS[playerId];
    const backAngle = p.angle + Math.PI;
    spawnParticles(
      p.x - dirX * p.radius * 0.8,
      p.y - dirY * p.radius * 0.8,
      isHolder ? 8 : 6,
      isHolder ? '#FB923C' : playerMeta ? playerMeta.colorBright : '#F8FAFC',
      backAngle,
      0.9,
      0.22,
      0.62,
      0.3,
      isHolder ? 4.4 : 3.8
    );
    spawnParticles(
      p.x - dirX * p.radius * 0.65,
      p.y - dirY * p.radius * 0.65,
      3,
      '#FEF08A',
      backAngle,
      0.65,
      0.16,
      0.42,
      0.22,
      3.0
    );

    audio?.playTap?.(playerId);
  }

  function onRelease() {}

  function bounceWalls(p) {
    const minB = p.radius;
    const maxB = 1 - p.radius;

    if (p.x < minB) {
      p.x = minB;
      if (p.vx < 0) {
        const impact = Math.abs(p.vx);
        p.vx = impact * WALL_RESTITUTION;
        if (impact > 0.28) {
          spawnParticles(0.01, p.y, 4, '#CBD5E1', 0, 1.3, 0.14, 0.36, 0.2, 2.8);
        }
      }
    } else if (p.x > maxB) {
      p.x = maxB;
      if (p.vx > 0) {
        const impact = Math.abs(p.vx);
        p.vx = -impact * WALL_RESTITUTION;
        if (impact > 0.28) {
          spawnParticles(0.99, p.y, 4, '#CBD5E1', Math.PI, 1.3, 0.14, 0.36, 0.2, 2.8);
        }
      }
    }

    if (p.y < minB) {
      p.y = minB;
      if (p.vy < 0) {
        const impact = Math.abs(p.vy);
        p.vy = impact * WALL_RESTITUTION;
        if (impact > 0.28) {
          spawnParticles(p.x, 0.01, 4, '#CBD5E1', Math.PI / 2, 1.3, 0.14, 0.36, 0.2, 2.8);
        }
      }
    } else if (p.y > maxB) {
      p.y = maxB;
      if (p.vy > 0) {
        const impact = Math.abs(p.vy);
        p.vy = -impact * WALL_RESTITUTION;
        if (impact > 0.28) {
          spawnParticles(p.x, 0.99, 4, '#CBD5E1', -Math.PI / 2, 1.3, 0.14, 0.36, 0.2, 2.8);
        }
      }
    }
  }

  function resolveBumperCollisions() {
    for (const b of bumpers) {
      for (const id of activePlayerIds) {
        const p = players[id];
        if (!p || !p.alive) continue;

        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const dist = Math.hypot(dx, dy);
        const minDist = p.radius + b.radius;

        if (dist >= minDist) continue;

        const nx = dist > 1e-6 ? dx / dist : 1;
        const ny = dist > 1e-6 ? dy / dist : 0;

        // Separate cleanly outside the bumper while staying inside arena bounds
        p.x = clamp(b.x + nx * minDist, p.radius, 1 - p.radius);
        p.y = clamp(b.y + ny * minDist, p.radius, 1 - p.radius);

        // Elastic reflection along bumper normal + crisp extra outward impulse
        const velAlongNormal = p.vx * nx + p.vy * ny;
        if (velAlongNormal < 0) {
          p.vx -= (1 + BUMPER_RESTITUTION) * velAlongNormal * nx;
          p.vy -= (1 + BUMPER_RESTITUTION) * velAlongNormal * ny;
        }
        p.vx += nx * BUMPER_IMPULSE;
        p.vy += ny * BUMPER_IMPULSE;
        clampSpeed(p);

        p.hitFlash = Math.max(p.hitFlash, 0.85);
        b.hitFlash = 1;

        const hitX = b.x + nx * b.radius;
        const hitY = b.y + ny * b.radius;
        const hitAngle = Math.atan2(ny, nx);
        spawnParticles(hitX, hitY, 9, b.color, hitAngle, Math.PI * 1.4, 0.24, 0.78, 0.3, 4.0);
        spawnParticles(hitX, hitY, 5, '#FEF08A', hitAngle, Math.PI, 0.2, 0.56, 0.22, 3.0);
        bumperRings.push({
          x: b.x,
          y: b.y,
          startRadius: b.radius,
          endRadius: b.radius * 2.5,
          color: b.color,
          age: 0,
          maxAge: 0.34
        });

        audio?.playBump?.();
        effects?.shake?.(4, 0.1);
      }
    }
  }

  function resolveCollisions() {
    const aliveList = [];
    for (const id of activePlayerIds) {
      if (players[id].alive) aliveList.push(players[id]);
    }

    for (let i = 0; i < aliveList.length; i += 1) {
      for (let j = i + 1; j < aliveList.length; j += 1) {
        const a = aliveList[i];
        const b = aliveList[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;

        if (dist >= minDist) continue;

        const nx = dist > 1e-6 ? dx / dist : 1;
        const ny = dist > 1e-6 ? dy / dist : 0;
        const overlap = minDist - dist;

        // Separate intersecting players symmetrically and keep inside arena bounds
        a.x = clamp(a.x - nx * overlap * 0.5, a.radius, 1 - a.radius);
        a.y = clamp(a.y - ny * overlap * 0.5, a.radius, 1 - a.radius);
        b.x = clamp(b.x + nx * overlap * 0.5, b.radius, 1 - b.radius);
        b.y = clamp(b.y + ny * overlap * 0.5, b.radius, 1 - b.radius);

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const velAlongNormal = rvx * nx + rvy * ny;

        const aHasBomb = a.id === bombHolderId;
        const bHasBomb = b.id === bombHolderId;
        const canTransfer = (aHasBomb || bHasBomb) && passCooldown <= 0;

        if (canTransfer) {
          bombHolderId = aHasBomb ? b.id : a.id;
          passCooldown = PASS_COOLDOWN;

          // Ensure crisp knockback separation on bomb transfer
          const elasticImpulse = velAlongNormal < 0 ? (-(1 + COLLISION_RESTITUTION) * velAlongNormal) / 2 : 0;
          const sepImpulse = Math.max(PASS_KNOCKBACK * 0.5, elasticImpulse + PASS_KNOCKBACK * 0.35);

          a.vx -= nx * sepImpulse;
          a.vy -= ny * sepImpulse;
          b.vx += nx * sepImpulse;
          b.vy += ny * sepImpulse;
          clampSpeed(a);
          clampSpeed(b);

          a.hitFlash = 1;
          b.hitFlash = 1;
          players[bombHolderId].passFlash = 1;

          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5;
          spawnParticles(midX, midY, 12, '#F97316', 0, Math.PI * 2, 0.28, 0.85, 0.34, 4.4);
          spawnParticles(midX, midY, 7, '#FEF08A', 0, Math.PI * 2, 0.22, 0.65, 0.26, 3.4);
          spawnParticles(midX, midY, 4, '#FFFFFF', 0, Math.PI * 2, 0.18, 0.48, 0.2, 2.8);

          audio?.playScore?.();
        } else if (velAlongNormal < 0) {
          const impulseMag = (-(1 + COLLISION_RESTITUTION) * velAlongNormal) / 2;
          a.vx -= nx * impulseMag;
          a.vy -= ny * impulseMag;
          b.vx += nx * impulseMag;
          b.vy += ny * impulseMag;
          clampSpeed(a);
          clampSpeed(b);

          if (-velAlongNormal > 0.22) {
            a.hitFlash = Math.max(a.hitFlash, 0.65);
            b.hitFlash = Math.max(b.hitFlash, 0.65);
            const midX = (a.x + b.x) * 0.5;
            const midY = (a.y + b.y) * 0.5;
            spawnParticles(midX, midY, 6, '#E2E8F0', 0, Math.PI * 2, 0.16, 0.45, 0.22, 3.0);
            audio?.playBump?.();
          }
        }
      }
    }
  }

  function triggerExplosion() {
    if (bombHolderId === null) return;
    const holder = players[bombHolderId];
    if (!holder || !holder.alive) return;

    holder.alive = false;
    holder.vx = 0;
    holder.vy = 0;
    holder.eliminatedAt = elapsed;
    eliminatedOrder.push(holder.id);

    const playerMeta = PLAYERS[holder.id];
    explosions.push({
      x: holder.x,
      y: holder.y,
      age: 0,
      maxAge: 0.72,
      maxRadius: 0.36,
      color: playerMeta ? playerMeta.colorBright : '#F97316'
    });
    shakeTimer = 0.34;
    effects?.shake?.(12, 0.28);

    // Big fiery explosion burst
    spawnParticles(holder.x, holder.y, 20, '#F97316', 0, Math.PI * 2, 0.25, 1.15, 0.55, 5.5);
    spawnParticles(holder.x, holder.y, 14, '#EF4444', 0, Math.PI * 2, 0.18, 0.95, 0.5, 5.0);
    spawnParticles(holder.x, holder.y, 12, '#FACC15', 0, Math.PI * 2, 0.2, 0.85, 0.42, 4.2);
    spawnParticles(holder.x, holder.y, 8, '#FFFFFF', 0, Math.PI * 2, 0.12, 0.55, 0.26, 3.6);
    spawnParticles(holder.x, holder.y, 8, '#94A3B8', 0, Math.PI * 2, 0.08, 0.4, 0.65, 6.2);

    if (typeof audio?.playEliminate === 'function') {
      audio.playEliminate();
    } else {
      audio?.playBump?.();
    }

    const aliveIds = activePlayerIds.filter((id) => players[id].alive);
    if (aliveIds.length <= 1) {
      bombHolderId = null;
      fuseLeft = 0;
      isFinished = true;
      winnerId = aliveIds.length === 1 ? aliveIds[0] : null;
      return;
    }

    // Assign next bomb with a progressively shorter fuse
    bombHolderId = pickRandomItem(aliveIds, rng);
    const scheduleIdx = Math.min(eliminatedOrder.length, FUSE_SCHEDULE.length - 1);
    fuseDuration = FUSE_SCHEDULE[scheduleIdx];
    fuseLeft = fuseDuration;
    passCooldown = 0;
    if (bombHolderId !== null && players[bombHolderId]) {
      players[bombHolderId].passFlash = 1;
    }
  }

  function stepPhysics(subDt, nextElapsed) {
    elapsed = nextElapsed;
    timeLeft = Math.max(0, durationSeconds - elapsed);
    if (timeLeft <= 1e-9) timeLeft = 0;

    passCooldown = Math.max(0, passCooldown - subDt);
    shakeTimer = Math.max(0, shakeTimer - subDt);

    for (const b of bumpers) {
      b.hitFlash = Math.max(0, b.hitFlash - subDt * 4.5);
    }

    const damp = Math.exp(-FRICTION * subDt);

    for (const id of activePlayerIds) {
      const p = players[id];
      if (!p.alive) continue;

      p.angle = normalizeAngle(p.angle + SPIN_SPEED * subDt);

      const driftX = Math.cos(p.angle) * GENTLE_DRIFT_SPEED;
      const driftY = Math.sin(p.angle) * GENTLE_DRIFT_SPEED;
      p.x += (p.vx + driftX) * subDt;
      p.y += (p.vy + driftY) * subDt;

      p.vx *= damp;
      p.vy *= damp;
      if (Math.hypot(p.vx, p.vy) < 0.004) {
        p.vx = 0;
        p.vy = 0;
      }

      bounceWalls(p);

      p.hitFlash = Math.max(0, p.hitFlash - subDt * 5);
      p.dashFlash = Math.max(0, p.dashFlash - subDt * 4.5);
      p.passFlash = Math.max(0, p.passFlash - subDt * 3.5);
    }

    resolveBumperCollisions();
    resolveCollisions();

    // Update bomb fuse and sizzling sparks
    if (bombHolderId !== null && players[bombHolderId]?.alive) {
      fuseLeft = Math.max(0, fuseLeft - subDt);
      if (fuseLeft <= 1e-9) fuseLeft = 0;

      const holder = players[bombHolderId];
      const urgency = 1 - clamp(fuseLeft / Math.max(0.1, fuseDuration), 0, 1);
      fuseSparkAccum += subDt * (10 + urgency * 18);
      while (fuseSparkAccum >= 1) {
        fuseSparkAccum -= 1;
        spawnParticles(
          holder.x + holder.radius * 0.25,
          holder.y - holder.radius * 1.05,
          1,
          urgency > 0.65 ? '#FEF08A' : '#FB923C',
          -Math.PI / 2,
          Math.PI * 1.4,
          0.12,
          0.38,
          0.22,
          2.6
        );
      }

      if (fuseLeft <= 0) {
        triggerExplosion();
      }
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const pt = particles[i];
      pt.age += subDt;
      pt.x += pt.vx * subDt;
      pt.y += pt.vy * subDt;
      pt.vx *= Math.exp(-3.2 * subDt);
      pt.vy *= Math.exp(-3.2 * subDt);
      if (pt.age >= pt.maxAge) {
        particles.splice(i, 1);
      }
    }

    // Update bumper neon shockwave rings
    for (let i = bumperRings.length - 1; i >= 0; i -= 1) {
      const br = bumperRings[i];
      br.age += subDt;
      if (br.age >= br.maxAge) {
        bumperRings.splice(i, 1);
      }
    }

    // Update explosion shockwave rings
    for (let i = explosions.length - 1; i >= 0; i -= 1) {
      const ex = explosions[i];
      ex.age += subDt;
      if (ex.age >= ex.maxAge) {
        explosions.splice(i, 1);
      }
    }

    // Check overall match timeout
    if (!isFinished && timeLeft <= 0) {
      isFinished = true;
      const aliveNonHolders = activePlayerIds.filter(
        (id) => players[id].alive && id !== bombHolderId
      );
      winnerId = aliveNonHolders.length === 1 ? aliveNonHolders[0] : null;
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
      mem.cooldown -= dt;
      return;
    }

    const aimError = profile?.sumoAimError ?? 0.2;
    const reactionDelay = profile?.reactionDelay ?? 0.13;

    if (typeof mem.hotPotatoAimBias !== 'number') {
      mem.hotPotatoAimBias = (botRng() * 2 - 1) * aimError;
    }

    const isHolder = playerId === bombHolderId;
    let targetAngle = null;
    let urgencyFactor = 1;

    if (isHolder) {
      // Aim toward nearest alive opponent and dash when aligned
      let nearest = null;
      let nearestDist = Infinity;
      for (const id of activePlayerIds) {
        if (id === playerId) continue;
        const other = players[id];
        if (!other || !other.alive) continue;
        const d = Math.hypot(other.x - p.x, other.y - p.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = other;
        }
      }
      if (!nearest) return;
      targetAngle = Math.atan2(nearest.y - p.y, nearest.x - p.x);
      if (fuseLeft <= 2.0) urgencyFactor = 0.65;
    } else {
      // Aim away from the bomb holder (with gentle wall avoidance) and dash to evade
      const holder = bombHolderId !== null ? players[bombHolderId] : null;
      if (!holder || !holder.alive) return;

      const awayX = p.x - holder.x;
      const awayY = p.y - holder.y;
      const dist = Math.hypot(awayX, awayY) || 1e-4;

      let steerX = awayX / dist;
      let steerY = awayY / dist;

      // Soft wall repulsion so evaders orbit around instead of pinning into corners
      const wallMargin = 0.2;
      if (p.x < wallMargin) steerX += (wallMargin - p.x) * 3.0;
      if (p.x > 1 - wallMargin) steerX -= (p.x - (1 - wallMargin)) * 3.0;
      if (p.y < wallMargin) steerY += (wallMargin - p.y) * 3.0;
      if (p.y > 1 - wallMargin) steerY -= (p.y - (1 - wallMargin)) * 3.0;

      if (Math.hypot(steerX, steerY) < 1e-4) {
        steerX = 0.5 - p.x;
        steerY = 0.5 - p.y;
      }

      targetAngle = Math.atan2(steerY, steerX);
      urgencyFactor = dist < 0.3 ? 0.72 : 1.15;
    }

    const desiredAngle = normalizeAngle(targetAngle + mem.hotPotatoAimBias);
    const diff = Math.abs(angleDiff(desiredAngle, p.angle));
    const tolerance = Math.max(0.24, aimError + SPIN_SPEED * dt * 1.8);

    if (diff <= tolerance) {
      actions.press(playerId);
      actions.release?.(playerId);
      mem.hotPotatoAimBias = null;
      mem.cooldown = (reactionDelay + 0.1 + botRng() * 0.16) * urgencyFactor;
    }
  }

  function getResult() {
    return {
      higherIsBetter: true,
      entries: activePlayerIds.map((playerId) => {
        const p = players[playerId];
        if (p.alive) {
          // Alive non-holders outrank the current bomb holder on timeout
          const score = playerId === bombHolderId ? 100 : 200;
          return {
            playerId,
            score,
            metricLabel: 'Kurtuldu!'
          };
        }

        const elimIdx = eliminatedOrder.indexOf(playerId);
        const pos = elimIdx >= 0 ? elimIdx + 1 : 1;
        return {
          playerId,
          score: pos,
          metricLabel: `${pos}. patladı`
        };
      })
    };
  }

  function renderBombOnHolder(ctx, fx, fy, fr, ny) {
    const ratio = clamp(fuseLeft / Math.max(0.1, fuseDuration), 0, 1);
    const urgent = fuseLeft <= 1.6;
    const pulseRate = urgent ? 18 : 8;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * pulseRate);
    const nearTop = ny < 0.22;

    const bombR = Math.max(8, fr * 0.46);
    const bx = fx;
    const by = nearTop
      ? fy + fr * 0.62 + pulse * (urgent ? 2 : 0.8)
      : fy - fr * 0.9 - pulse * (urgent ? 3 : 1.2);

    // Warm orange/red danger glow behind the bomb
    const glowGrad = ctx.createRadialGradient(bx, by, bombR * 0.15, bx, by, bombR * 2.4);
    glowGrad.addColorStop(0, urgent ? 'rgba(239, 68, 68, 0.72)' : 'rgba(249, 115, 22, 0.55)');
    glowGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(bx, by, bombR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Fuse stem & curved cord
    const fuseTipX = bx + bombR * 0.95;
    const fuseTipY = by - bombR * 1.12;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = Math.max(2, bombR * 0.22);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx + bombR * 0.2, by - bombR * 0.85);
    ctx.lineTo(bx + bombR * 0.62, by - bombR * 1.25);
    ctx.lineTo(fuseTipX, fuseTipY);
    ctx.stroke();

    // Sizzling spark at fuse tip
    const sparkR = Math.max(3.5, bombR * (0.36 + pulse * 0.24));
    ctx.fillStyle = pulse > 0.45 ? '#FEF08A' : '#F97316';
    ctx.beginPath();
    ctx.arc(fuseTipX, fuseTipY, sparkR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(fuseTipX, fuseTipY, sparkR * 0.48, 0, Math.PI * 2);
    ctx.fill();

    // Bomb cap/collar
    ctx.fillStyle = '#475569';
    roundRectPath(ctx, bx - bombR * 0.34, by - bombR * 1.08, bombR * 0.68, bombR * 0.34, 2);
    ctx.fill();

    // Bomb sphere body (flashes red/orange as fuse gets critical)
    ctx.fillStyle = urgent && pulse > 0.55 ? '#991B1B' : '#1E2430';
    ctx.beginPath();
    ctx.arc(bx, by, bombR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = urgent ? '#F87171' : '#F97316';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Glossy specular highlight on bomb
    ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.beginPath();
    ctx.arc(bx - bombR * 0.32, by - bombR * 0.3, bombR * 0.26, 0, Math.PI * 2);
    ctx.fill();

    // Live countdown seconds badge (flips below when near top wall so it stays visible)
    const badgeW = Math.max(38, bombR * 3.4);
    const badgeH = Math.max(16, bombR * 1.35);
    const badgeX = bx - badgeW / 2;
    const badgeY = nearTop ? by + bombR + 5 : by - bombR - badgeH - 7;

    ctx.fillStyle = urgent ? '#DC2626' : '#0F172A';
    roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
    ctx.fill();

    ctx.strokeStyle = urgent ? '#FEF08A' : '#F97316';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = urgent ? '#FFFFFF' : ratio < 0.45 ? '#FDE047' : '#FFF7ED';
    ctx.font = `900 ${Math.round(clamp(badgeH * 0.68, 10, 14))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${fuseLeft.toFixed(1)}s`, bx, badgeY + badgeH / 2 + 0.5);
  }

  function render(ctx, arena) {
    const headerH = Math.max(36, Math.min(44, arena.height * 0.095));
    const padX = Math.max(10, arena.width * 0.025);
    const padBottom = Math.max(8, arena.height * 0.02);
    const availW = Math.max(120, arena.width - padX * 2);
    const availH = Math.max(120, arena.height - headerH - padBottom);
    const boxSize = Math.min(availW, availH);

    const shakeMag = shakeTimer > 0 ? (shakeTimer / 0.34) * 6 : 0;
    const shakeX = shakeMag > 0 ? Math.sin(elapsed * 75) * shakeMag : 0;
    const shakeY = shakeMag > 0 ? Math.cos(elapsed * 63) * shakeMag : 0;

    const boxX = arena.x + (arena.width - boxSize) / 2 + shakeX;
    const boxY = arena.y + headerH + (availH - boxSize) / 2 + shakeY;

    const toPxX = (nx) => boxX + nx * boxSize;
    const toPxY = (ny) => boxY + ny * boxSize;

    const hasActiveBomb = bombHolderId !== null && players[bombHolderId]?.alive;
    const isUrgent = timeLeft <= 5 || (hasActiveBomb && fuseLeft <= 1.6);

    ctx.save();

    // Outer header using arena.theme colors with warm espresso fallbacks
    const headerInk = arena.theme?.headerInk || '#2B1813';
    const headerUrgent = arena.theme?.headerUrgent || '#B91C1C';
    ctx.fillStyle = isUrgent ? headerUrgent : headerInk;
    ctx.font = `800 ${Math.round(clamp(arena.height * 0.04, 14, 19))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const headerText = hasActiveBomb
      ? `Süre: ${timeLeft.toFixed(1)} sn  •  BOMBA: ${fuseLeft.toFixed(1)} sn`
      : `Süre: ${timeLeft.toFixed(1)} sn`;
    ctx.fillText(headerText, arena.x + arena.width / 2, arena.y + 8);

    // Subtle shadow beneath dark arena container
    ctx.fillStyle = 'rgba(43, 24, 19, 0.22)';
    roundRectPath(ctx, boxX + 2, boxY + 5, boxSize, boxSize, 18);
    ctx.fill();

    // Sleek dark rounded arena container (#141B26)
    roundRectPath(ctx, boxX, boxY, boxSize, boxSize, 18);
    ctx.fillStyle = '#141B26';
    ctx.fill();

    // Subtle interior radial vignette & tactical grid
    const floorGrad = ctx.createRadialGradient(
      boxX + boxSize * 0.5,
      boxY + boxSize * 0.5,
      boxSize * 0.05,
      boxX + boxSize * 0.5,
      boxY + boxSize * 0.5,
      boxSize * 0.72
    );
    floorGrad.addColorStop(0, 'rgba(30, 41, 59, 0.65)');
    floorGrad.addColorStop(1, 'rgba(13, 19, 29, 0.85)');
    ctx.fillStyle = floorGrad;
    ctx.fill();

    ctx.save();
    if (typeof ctx.clip === 'function') {
      roundRectPath(ctx, boxX + 1, boxY + 1, boxSize - 2, boxSize - 2, 17);
      ctx.clip();
    }

    // Subtle grid inside arena
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    const gridSteps = 6;
    for (let g = 1; g < gridSteps; g += 1) {
      const gx = boxX + (boxSize * g) / gridSteps;
      const gy = boxY + (boxSize * g) / gridSteps;
      ctx.beginPath();
      ctx.moveTo(gx, boxY);
      ctx.lineTo(gx, boxY + boxSize);
      ctx.moveTo(boxX, gy);
      ctx.lineTo(boxX + boxSize, gy);
      ctx.stroke();
    }

    // Center hazard circle emblem
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(boxX + boxSize * 0.5, boxY + boxSize * 0.5, boxSize * 0.16, 0, Math.PI * 2);
    ctx.stroke();

    // Bumper neon ring shockwaves
    for (const br of bumperRings) {
      const t = clamp(br.age / br.maxAge, 0, 1);
      const ease = 1 - (1 - t) * (1 - t);
      const rad = (br.startRadius + (br.endRadius - br.startRadius) * ease) * boxSize;
      ctx.save();
      ctx.globalAlpha = clamp((1 - t) * 0.9, 0, 1);
      ctx.strokeStyle = br.color;
      ctx.lineWidth = Math.max(1.5, (1 - t) * 5.5);
      ctx.beginPath();
      ctx.arc(toPxX(br.x), toPxY(br.y), rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Glowing ringed arcade pinball bumpers
    for (const b of bumpers) {
      const bx = toPxX(b.x);
      const by = toPxY(b.y);
      const flash = b.hitFlash;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 4.5 + b.x * 10);
      const br = b.radius * boxSize * (1 + flash * 0.15);

      // Ambient neon halo
      if (typeof ctx.createRadialGradient === 'function') {
        const halo = ctx.createRadialGradient(bx, by, br * 0.3, bx, by, br * (1.85 + flash * 0.65));
        halo.addColorStop(0, flash > 0.15 ? 'rgba(254, 240, 138, 0.65)' : 'rgba(56, 189, 248, 0.28)');
        halo.addColorStop(0.55, flash > 0.15 ? 'rgba(236, 72, 153, 0.25)' : 'rgba(168, 85, 247, 0.12)');
        halo.addColorStop(1, 'rgba(15, 23, 42, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(bx, by, br * (1.85 + flash * 0.65), 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer dark metallic housing
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();

      // Glowing outer neon ring
      ctx.strokeStyle = flash > 0.2 ? '#FEF08A' : b.color;
      ctx.lineWidth = 3.2 + flash * 2.2;
      ctx.beginPath();
      ctx.arc(bx, by, br * 0.96, 0, Math.PI * 2);
      ctx.stroke();

      // Secondary inner neon ring
      ctx.strokeStyle = flash > 0.2 ? '#FFFFFF' : 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(bx, by, br * 0.66, 0, Math.PI * 2);
      ctx.stroke();

      // Arcade dome cap
      ctx.fillStyle = flash > 0.15 ? '#FFFFFF' : b.color;
      ctx.globalAlpha = flash > 0.15 ? 0.96 : 0.72 + pulse * 0.22;
      ctx.beginPath();
      ctx.arc(bx, by, br * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Specular highlight dot
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.beginPath();
      ctx.arc(bx - br * 0.16, by - br * 0.18, Math.max(2, br * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }

    // Explosion shockwave rings
    for (const ex of explosions) {
      const t = clamp(ex.age / ex.maxAge, 0, 1);
      const exX = toPxX(ex.x);
      const exY = toPxY(ex.y);
      const rad = ex.maxRadius * boxSize * (0.15 + 0.85 * t);

      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = '#F97316';
      ctx.lineWidth = Math.max(2, (1 - t) * 10);
      ctx.beginPath();
      ctx.arc(exX, exY, rad, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = Math.max(1.5, (1 - t) * 5);
      ctx.beginPath();
      ctx.arc(exX, exY, rad * 0.72, 0, Math.PI * 2);
      ctx.stroke();

      if (t < 0.35) {
        ctx.globalAlpha = (1 - t / 0.35) * 0.55;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(exX, exY, rad * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Particles
    for (const pt of particles) {
      const t = clamp(pt.age / pt.maxAge, 0, 1);
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(toPxX(pt.x), toPxY(pt.y), Math.max(1, pt.size * (1 - t * 0.6)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Alive players (draw non-holders first so bomb holder pops on top)
    const drawOrder = activePlayerIds
      .filter((id) => players[id].alive)
      .sort((a, b) => (a === bombHolderId ? 1 : b === bombHolderId ? -1 : a - b));

    for (const id of drawOrder) {
      const p = players[id];
      const isHolder = id === bombHolderId;
      const playerMeta = PLAYERS[id] || {
        color: '#F8FAFC',
        colorBright: '#FFFFFF',
        colorDark: '#1E293B',
        shortName: `O${id + 1}`
      };

      const fx = toPxX(p.x);
      const fy = toPxY(p.y);
      const fr = p.radius * boxSize;

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.arc(fx, fy + fr * 0.18, fr * 1.04, 0, Math.PI * 2);
      ctx.fill();

      // Bomb holder danger aura ring
      if (isHolder) {
        const urgent = fuseLeft <= 1.6;
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * (urgent ? 18 : 9));
        const auraR = fr + 6 + pulse * 5;

        ctx.strokeStyle = urgent
          ? `rgba(239, 68, 68, ${0.55 + pulse * 0.4})`
          : `rgba(249, 115, 22, ${0.45 + pulse * 0.4})`;
        ctx.lineWidth = urgent ? 4.5 : 3.5;
        ctx.beginPath();
        ctx.arc(fx, fy, auraR, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle pass cooldown indicator ring
        if (passCooldown > 0) {
          const cdRatio = clamp(passCooldown / PASS_COOLDOWN, 0, 1);
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.75)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(fx, fy, fr + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cdRatio);
          ctx.stroke();
        }
      }

      // Directional aim arrow
      const arrowDist = fr + 7;
      const tipX = fx + Math.cos(p.angle) * (arrowDist + 9);
      const tipY = fy + Math.sin(p.angle) * (arrowDist + 9);
      const leftX = fx + Math.cos(p.angle - 0.35) * arrowDist;
      const leftY = fy + Math.sin(p.angle - 0.35) * arrowDist;
      const rightX = fx + Math.cos(p.angle + 0.35) * arrowDist;
      const rightY = fy + Math.sin(p.angle + 0.35) * arrowDist;

      ctx.fillStyle = isHolder ? '#FB923C' : playerMeta.colorBright;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(leftX, leftY);
      ctx.lineTo(rightX, rightY);
      ctx.closePath();
      ctx.fill();

      // Player body circle
      ctx.fillStyle = p.hitFlash > 0.35 ? '#FFFFFF' : playerMeta.color;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle =
        p.dashFlash > 0.25
          ? '#FFFFFF'
          : isHolder
            ? '#F97316'
            : playerMeta.colorDark;
      ctx.lineWidth = isHolder ? 3.5 : 2.8;
      ctx.stroke();

      // Inner highlight rim
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(fx, fy, fr * 0.78, 0, Math.PI * 2);
      ctx.stroke();

      // Eyes oriented along facing angle
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(p.angle);

      const eyeOffsetX = fr * 0.36;
      const eyeOffsetY = fr * 0.29;
      const eyeR = Math.max(2.6, fr * (isHolder ? 0.21 : 0.18));
      const pupilR = eyeR * 0.52;

      for (const side of [-1, 1]) {
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(eyeOffsetX, side * eyeOffsetY, eyeR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#0D1117';
        ctx.beginPath();
        ctx.arc(eyeOffsetX + eyeR * 0.28, side * eyeOffsetY, pupilR, 0, Math.PI * 2);
        ctx.fill();

        if (isHolder) {
          // Urgent furrowed brow on bomb holder
          ctx.strokeStyle = '#0D1117';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(eyeOffsetX + eyeR * 0.65, side * (eyeOffsetY - eyeR * 0.75));
          ctx.lineTo(eyeOffsetX - eyeR * 0.35, side * (eyeOffsetY + eyeR * 0.75));
          ctx.stroke();
        }
      }
      ctx.restore();

      // Compact player avatar or shortName tag
      const tagX = fx - Math.cos(p.angle) * (fr * 0.35);
      const tagY = fy - Math.sin(p.angle) * (fr * 0.35);
      const tagLabel = avatars?.[id] || playerMeta.shortName;
      ctx.fillStyle = '#0D1117';
      ctx.font = `900 ${Math.round(clamp(fr * 0.45, 9, 12))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagLabel, tagX, tagY + 0.5);

      if (isHolder) {
        renderBombOnHolder(ctx, fx, fy, fr, p.y);
      }
    }

    ctx.restore();

    // Glowing rounded arena border
    const borderUrgent = hasActiveBomb && fuseLeft <= 1.6;
    const borderPulse = borderUrgent ? 0.5 + 0.5 * Math.sin(elapsed * 16) : 0;
    roundRectPath(ctx, boxX, boxY, boxSize, boxSize, 18);
    ctx.strokeStyle = borderUrgent
      ? borderPulse > 0.5
        ? '#EF4444'
        : '#F97316'
      : 'rgba(249, 115, 22, 0.42)';
    ctx.lineWidth = borderUrgent ? 3.5 : 2.5;
    ctx.stroke();

    ctx.restore();
  }

  return {
    id: hotPotatoMeta.id,
    meta: hotPotatoMeta,
    players,
    bumpers,
    bumperRings,
    particles,
    explosions,
    eliminatedOrder,
    get bombHolderId() {
      return bombHolderId;
    },
    get fuseLeft() {
      return fuseLeft;
    },
    get fuseDuration() {
      return fuseDuration;
    },
    get passCooldown() {
      return passCooldown;
    },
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
