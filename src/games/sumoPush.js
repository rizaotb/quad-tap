import { PLAYERS } from '../core/config.js';

export const sumoPushMeta = Object.freeze({
  id: 'sumoPush',
  name: 'Sumo İtişme',
  icon: '🤼',
  shortRule: 'Basılı tutarak güç şarj et, bırakınca rakibini ringden it!',
  badge: 'ARENA',
  accent: '#FACC15',
  durationSeconds: 22
});

const INITIAL_RING_RADIUS = 1.0;
const MIN_RING_RADIUS = 0.55;
const SHRINK_START_SECONDS = 12;
const SHRINK_RATE = 0.045;

const SPAWN_RADIUS = 0.45;
const FIGHTER_RADIUS = 0.14;
const SPIN_SPEED = 2.8;
const CHARGE_SPIN_FACTOR = 0.25;
const CHARGE_DURATION = 0.85;

const BASE_IMPULSE = 0.9;
const CHARGE_BONUS_IMPULSE = 2.15;
const FRICTION = 2.8;
const ICE_FRICTION = 0.72;
const COLLISION_RESTITUTION = 1.2;
const HARD_COLLISION_SPEED = 1.0;
const MAX_SPEED = 4.6;
const MAX_SUBSTEP_DT = 0.02;

const POWERUP_SPAWN_INTERVAL = 5.5;
const POWERUP_MAX_SPAWN_RADIUS = 0.45;
const POWERUP_RADIUS = 0.085;
const GIANT_DURATION = 4.5;
const GIANT_RADIUS_MULT = 1.35;
const GIANT_MASS_MULT = 1.65;
const GIANT_KNOCKBACK_MULT = 1.15;
const ICE_DURATION = 4.5;

const POWERUP_TYPES = Object.freeze({
  giant: Object.freeze({
    type: 'giant',
    icon: '💪',
    label: 'Dev Sumo',
    color: '#FACC15',
    glow: 'rgba(250, 204, 21, 0.55)'
  }),
  ice: Object.freeze({
    type: 'ice',
    icon: '❄️',
    label: 'Kaygan Buz',
    color: '#38BDF8',
    glow: 'rgba(56, 189, 248, 0.55)'
  })
});

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function angleDiff(target, current) {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current));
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

export function createSumoPush({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  durationSeconds = sumoPushMeta.durationSeconds
}) {
  const spawnAngles = computeSpawnAngles(activePlayerIds);
  const fighters = {};
  const particles = [];
  const eliminatedOrder = [];

  for (const id of activePlayerIds) {
    const spawnAngle = spawnAngles[id] ?? 0;
    const x = Math.cos(spawnAngle) * SPAWN_RADIUS;
    const y = Math.sin(spawnAngle) * SPAWN_RADIUS;
    fighters[id] = {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: FIGHTER_RADIUS,
      mass: 1,
      giantTimer: 0,
      angle: Math.atan2(-y, -x),
      alive: true,
      charging: false,
      charge: 0,
      hitFlash: 0,
      dashFlash: 0,
      eliminatedAt: null
    };
  }

  let ringRadius = INITIAL_RING_RADIUS;
  let elapsed = 0;
  let timeLeft = durationSeconds;
  let isFinished = false;
  let winnerId = null;

  let powerUp = null;
  let powerUpTimer = POWERUP_SPAWN_INTERVAL;
  let iceTimer = 0;

  function clampSpeed(f) {
    const speed = Math.hypot(f.vx, f.vy);
    if (speed > MAX_SPEED) {
      const scale = MAX_SPEED / speed;
      f.vx *= scale;
      f.vy *= scale;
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

  function spawnPowerUp() {
    const angle = rng() * Math.PI * 2;
    const maxR = Math.min(POWERUP_MAX_SPAWN_RADIUS, Math.max(0.15, ringRadius - 0.16));
    const r = rng() * maxR;
    const type = rng() < 0.5 ? 'giant' : 'ice';
    const def = POWERUP_TYPES[type];
    powerUp = {
      type,
      icon: def.icon,
      label: def.label,
      color: def.color,
      glow: def.glow,
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
      radius: POWERUP_RADIUS,
      age: 0
    };
    spawnParticles(powerUp.x, powerUp.y, 8, def.color, 0, Math.PI * 2, 0.25, 0.85, 0.35, 3.5);
  }

  function applyPowerUp(fighter, orb) {
    if (orb.type === 'giant') {
      fighter.giantTimer = GIANT_DURATION;
      fighter.radius = FIGHTER_RADIUS * GIANT_RADIUS_MULT;
      fighter.mass = GIANT_MASS_MULT;
      spawnParticles(fighter.x, fighter.y, 14, '#FACC15', 0, Math.PI * 2, 0.4, 1.4, 0.42, 4.5);
      spawnParticles(fighter.x, fighter.y, 6, '#FEF08A', 0, Math.PI * 2, 0.3, 1.0, 0.32, 3.5);
    } else if (orb.type === 'ice') {
      iceTimer = ICE_DURATION;
      spawnParticles(orb.x, orb.y, 14, '#38BDF8', 0, Math.PI * 2, 0.45, 1.5, 0.45, 4.5);
      spawnParticles(orb.x, orb.y, 8, '#E0F2FE', 0, Math.PI * 2, 0.3, 1.1, 0.38, 3.5);
    }
    audio?.playScore?.();
  }

  function onPress(playerId) {
    if (isFinished) return;
    const f = fighters[playerId];
    if (!f || !f.alive || f.charging) return;

    f.charging = true;
    f.charge = 0;
    audio?.playCharge?.();
  }

  function onRelease(playerId) {
    if (isFinished) return;
    const f = fighters[playerId];
    if (!f || !f.alive || !f.charging) return;

    const power = Math.max(0, Math.min(1, f.charge));
    const impulse = BASE_IMPULSE + power * CHARGE_BONUS_IMPULSE;
    const dirX = Math.cos(f.angle);
    const dirY = Math.sin(f.angle);

    f.vx += dirX * impulse;
    f.vy += dirY * impulse;
    clampSpeed(f);

    f.charging = false;
    f.charge = 0;
    f.dashFlash = 1;

    const player = PLAYERS[playerId];
    const dustCount = 5 + Math.round(power * 6);
    const backAngle = f.angle + Math.PI;
    spawnParticles(
      f.x - dirX * f.radius * 0.7,
      f.y - dirY * f.radius * 0.7,
      dustCount,
      player ? player.colorBright : '#FACC15',
      backAngle,
      0.95,
      0.35 + power * 0.25,
      0.9 + power * 0.65,
      0.32,
      4.5
    );
    spawnParticles(
      f.x - dirX * f.radius * 0.6,
      f.y - dirY * f.radius * 0.6,
      3,
      '#E2E8F0',
      backAngle,
      0.7,
      0.25,
      0.6,
      0.26,
      3.5
    );
  }

  function resolveCollisions() {
    const aliveList = [];
    for (const id of activePlayerIds) {
      if (fighters[id].alive) aliveList.push(fighters[id]);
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

        const massA = a.mass || 1;
        const massB = b.mass || 1;
        const invMassA = 1 / massA;
        const invMassB = 1 / massB;
        const invMassSum = invMassA + invMassB;

        // Separate intersecting circles inversely proportional to mass
        a.x -= nx * overlap * (invMassA / invMassSum);
        a.y -= ny * overlap * (invMassA / invMassSum);
        b.x += nx * overlap * (invMassB / invMassSum);
        b.y += ny * overlap * (invMassB / invMassSum);

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const velAlongNormal = rvx * nx + rvy * ny;

        if (velAlongNormal < 0) {
          // Mass-weighted elastic impulse with stronger knockback for Giant mode
          const jImpulse = (-(1 + COLLISION_RESTITUTION) * velAlongNormal) / invMassSum;
          const aKnockMult = b.giantTimer > 0 && a.giantTimer <= 0 ? GIANT_KNOCKBACK_MULT : 1;
          const bKnockMult = a.giantTimer > 0 && b.giantTimer <= 0 ? GIANT_KNOCKBACK_MULT : 1;

          a.vx -= jImpulse * invMassA * aKnockMult * nx;
          a.vy -= jImpulse * invMassA * aKnockMult * ny;
          b.vx += jImpulse * invMassB * bKnockMult * nx;
          b.vy += jImpulse * invMassB * bKnockMult * ny;

          clampSpeed(a);
          clampSpeed(b);

          a.hitFlash = 1;
          b.hitFlash = 1;

          const midX = a.x + nx * a.radius;
          const midY = a.y + ny * a.radius;
          spawnParticles(midX, midY, 8, '#FACC15', 0, Math.PI * 2, 0.5, 1.5, 0.28, 4);
          spawnParticles(midX, midY, 4, '#FFFFFF', 0, Math.PI * 2, 0.4, 1.1, 0.22, 3);

          audio?.playBump?.();
          if (Math.abs(velAlongNormal) >= HARD_COLLISION_SPEED) {
            effects?.shake?.(8, 0.18);
          }
        }
      }
    }
  }

  function stepPhysics(subDt, nextElapsed) {
    elapsed = nextElapsed;
    timeLeft = Math.max(0, durationSeconds - elapsed);
    if (timeLeft <= 1e-9) timeLeft = 0;

    if (elapsed > SHRINK_START_SECONDS) {
      ringRadius = Math.max(
        MIN_RING_RADIUS,
        INITIAL_RING_RADIUS - (elapsed - SHRINK_START_SECONDS) * SHRINK_RATE
      );
    }

    if (iceTimer > 0) {
      iceTimer = Math.max(0, iceTimer - subDt);
    }

    const activeFriction = iceTimer > 0 ? ICE_FRICTION : FRICTION;
    const damp = Math.exp(-activeFriction * subDt);

    for (const id of activePlayerIds) {
      const f = fighters[id];
      if (!f.alive) continue;

      if (f.giantTimer > 0) {
        f.giantTimer = Math.max(0, f.giantTimer - subDt);
        if (f.giantTimer === 0) {
          f.radius = FIGHTER_RADIUS;
          f.mass = 1;
        } else {
          f.radius = FIGHTER_RADIUS * GIANT_RADIUS_MULT;
          f.mass = GIANT_MASS_MULT;
        }
      } else {
        f.radius = FIGHTER_RADIUS;
        f.mass = 1;
      }

      const spinRate = f.charging ? SPIN_SPEED * CHARGE_SPIN_FACTOR : SPIN_SPEED;
      f.angle = normalizeAngle(f.angle + spinRate * subDt);

      if (f.charging) {
        f.charge = Math.min(1, f.charge + subDt / CHARGE_DURATION);
      }

      f.x += f.vx * subDt;
      f.y += f.vy * subDt;
      f.vx *= damp;
      f.vy *= damp;

      if (Math.hypot(f.vx, f.vy) < 0.005) {
        f.vx = 0;
        f.vy = 0;
      }

      f.hitFlash = Math.max(0, f.hitFlash - subDt * 5);
      f.dashFlash = Math.max(0, f.dashFlash - subDt * 4.5);
    }

    // Ring power-up spawning and pickup (max 1 active orb at a time)
    if (!powerUp) {
      powerUpTimer -= subDt;
      if (powerUpTimer <= 0) {
        spawnPowerUp();
        powerUpTimer = POWERUP_SPAWN_INTERVAL;
      }
    } else {
      powerUp.age += subDt;
      let picker = null;
      let bestDist = Infinity;
      for (const id of activePlayerIds) {
        const f = fighters[id];
        if (!f.alive) continue;
        const d = Math.hypot(f.x - powerUp.x, f.y - powerUp.y);
        if (d <= f.radius + powerUp.radius && d < bestDist) {
          bestDist = d;
          picker = f;
        }
      }
      if (picker) {
        const pickedOrb = powerUp;
        powerUp = null;
        powerUpTimer = POWERUP_SPAWN_INTERVAL;
        applyPowerUp(picker, pickedOrb);
      }
    }

    resolveCollisions();

    // Check ring-out eliminations (center outside ringRadius)
    const newlyEliminated = [];
    for (const id of activePlayerIds) {
      const f = fighters[id];
      if (!f.alive) continue;
      const distFromCenter = Math.hypot(f.x, f.y);
      if (distFromCenter > ringRadius) {
        newlyEliminated.push({ fighter: f, dist: distFromCenter });
      }
    }

    if (newlyEliminated.length > 0) {
      // Fighter further outside crossed the ring boundary first
      newlyEliminated.sort((u, v) => v.dist - u.dist);
      for (const { fighter } of newlyEliminated) {
        fighter.alive = false;
        fighter.charging = false;
        fighter.charge = 0;
        fighter.giantTimer = 0;
        fighter.radius = FIGHTER_RADIUS;
        fighter.mass = 1;
        fighter.eliminatedAt = elapsed;
        eliminatedOrder.push(fighter.id);

        const player = PLAYERS[fighter.id];
        const outAngle = Math.atan2(fighter.y, fighter.x);
        spawnParticles(
          fighter.x,
          fighter.y,
          12,
          player ? player.colorBright : '#F8FAFC',
          outAngle,
          1.4,
          0.4,
          1.3,
          0.45,
          5
        );
      }
      effects?.shake?.(11, 0.24);
    }

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += subDt;
      p.x += p.vx * subDt;
      p.y += p.vy * subDt;
      p.vx *= Math.exp(-3.5 * subDt);
      p.vy *= Math.exp(-3.5 * subDt);
      if (p.age >= p.maxAge) {
        particles.splice(i, 1);
      }
    }

    const aliveIds = activePlayerIds.filter((id) => fighters[id].alive);
    if (aliveIds.length <= 1 || timeLeft <= 0) {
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
    if (!mem || !actions) return;
    const f = fighters[playerId];

    if (isFinished || !f || !f.alive) {
      if (mem.holding) {
        actions.release(playerId);
        mem.holding = false;
        mem.holdTimer = 0;
      }
      return;
    }

    if (typeof mem.cooldown !== 'number') mem.cooldown = 0;
    if (typeof mem.holding !== 'boolean') mem.holding = false;
    if (typeof mem.holdTimer !== 'number') mem.holdTimer = 0;

    // Resync if holding state got cleared externally
    if (mem.holding && !f.charging) {
      mem.holding = false;
      mem.holdTimer = 0;
    }

    // Locate nearest alive opponent
    let nearest = null;
    let nearestDist = Infinity;
    for (const id of activePlayerIds) {
      if (id === playerId) continue;
      const other = fighters[id];
      if (!other || !other.alive) continue;
      const d = Math.hypot(other.x - f.x, other.y - f.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = other;
      }
    }

    if (!nearest) return;

    const aimError = profile?.sumoAimError ?? 0.2;
    const reactionDelay = profile?.reactionDelay ?? 0.13;
    const targetAngle = Math.atan2(nearest.y - f.y, nearest.x - f.x);

    if (!mem.holding) {
      if (mem.cooldown > 0) {
        mem.cooldown -= dt;
        return;
      }

      if (typeof mem.sumoAimBias !== 'number') {
        mem.sumoAimBias = (botRng() * 2 - 1) * aimError;
        mem.sumoTargetHold = 0.3 + botRng() * 0.45;
      }

      // Lead slightly to compensate for slow rotation during charge
      const lead = SPIN_SPEED * CHARGE_SPIN_FACTOR * mem.sumoTargetHold * 0.75;
      const desiredStartAngle = normalizeAngle(targetAngle + mem.sumoAimBias - lead);
      const diff = Math.abs(angleDiff(desiredStartAngle, f.angle));
      const tolerance = Math.max(0.18, aimError + SPIN_SPEED * dt * 1.6);

      if (diff <= tolerance) {
        actions.press(playerId);
        mem.holding = true;
        mem.holdTimer = 0;
      }
      return;
    }

    // Currently charging: hold until desired charge duration or lined up cleanly
    mem.holdTimer += dt;
    const targetHold = mem.sumoTargetHold ?? 0.45;
    const alignedDiff = Math.abs(angleDiff(targetAngle + (mem.sumoAimBias ?? 0), f.angle));
    const shouldRelease =
      mem.holdTimer >= targetHold ||
      (mem.holdTimer >= 0.22 && alignedDiff <= Math.max(0.08, aimError * 0.6)) ||
      mem.holdTimer >= 0.9;

    if (shouldRelease) {
      actions.release(playerId);
      mem.holding = false;
      mem.holdTimer = 0;
      mem.sumoAimBias = null;
      mem.sumoTargetHold = null;
      mem.cooldown = reactionDelay + 0.12 + botRng() * 0.18;
    }
  }

  function getResult() {
    return {
      higherIsBetter: true,
      entries: activePlayerIds.map((playerId) => {
        const f = fighters[playerId];
        if (f.alive) {
          const distFromCenter = Math.hypot(f.x, f.y);
          // Survivors always outrank eliminated fighters; closer to center breaks ties
          const score = Number((100 + Math.max(0, 10 - distFromCenter * 10)).toFixed(4));
          return {
            playerId,
            score,
            metricLabel: 'Ringde kaldı!'
          };
        }

        const elimIdx = eliminatedOrder.indexOf(playerId);
        const pos = elimIdx >= 0 ? elimIdx + 1 : 1;
        return {
          playerId,
          score: pos,
          metricLabel: `${pos}. elendi`
        };
      })
    };
  }

  function render(ctx, arena) {
    const cx = arena.x + arena.width / 2;
    const cy = arena.y + arena.height / 2 + 14;
    const scale = Math.min(arena.width, arena.height - 46) * 0.44;
    const ringPx = ringRadius * scale;
    const isShrinking = elapsed >= SHRINK_START_SECONDS && ringRadius > MIN_RING_RADIUS;
    const isIcy = iceTimer > 0;
    const pulse = isShrinking ? 0.5 + 0.5 * Math.sin(elapsed * 10) : 0;

    const headerInk = arena.theme?.headerInk || '#2B1813';
    const headerUrgent = arena.theme?.headerUrgent || '#B91C1C';
    const guideStroke = arena.theme?.guideStroke || 'rgba(43, 24, 19, 0.22)';

    ctx.save();

    // Remaining timer, shrink warning, and icy ring status at top
    ctx.fillStyle = timeLeft <= 4 ? headerUrgent : headerInk;
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let headerText = `Süre: ${timeLeft.toFixed(1)} sn`;
    if (isShrinking) {
      headerText += '  •  RİNG DARALIYOR!';
    }
    if (isIcy) {
      headerText += '  •  ❄️ KAYGAN BUZ';
    }
    ctx.fillText(headerText, arena.x + arena.width / 2, arena.y + 8);

    // Original ring outline reference when shrunk
    if (ringRadius < INITIAL_RING_RADIUS - 0.005) {
      ctx.strokeStyle = guideStroke;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(cx, cy, INITIAL_RING_RADIUS * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Dark sumo ring platform
    const platformGrad = ctx.createRadialGradient(cx, cy, ringPx * 0.08, cx, cy, ringPx);
    platformGrad.addColorStop(0, '#1E293B');
    platformGrad.addColorStop(0.75, '#131B28');
    platformGrad.addColorStop(1, '#0D131D');
    ctx.fillStyle = platformGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, ringPx, 0, Math.PI * 2);
    ctx.fill();

    // Icy blue translucent sheen & frost sparkles when Kaygan Buz is active
    if (isIcy) {
      const iceFade = Math.min(1, iceTimer / 0.8);
      const iceGrad = ctx.createRadialGradient(
        cx - ringPx * 0.18,
        cy - ringPx * 0.2,
        ringPx * 0.06,
        cx,
        cy,
        ringPx
      );
      iceGrad.addColorStop(0, `rgba(224, 242, 254, ${(0.34 * iceFade).toFixed(3)})`);
      iceGrad.addColorStop(0.55, `rgba(56, 189, 248, ${(0.24 * iceFade).toFixed(3)})`);
      iceGrad.addColorStop(1, `rgba(14, 165, 233, ${(0.32 * iceFade).toFixed(3)})`);
      ctx.fillStyle = iceGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, ringPx, 0, Math.PI * 2);
      ctx.fill();

      // Twinkling frost sparkles across the ring
      for (let i = 0; i < 14; i += 1) {
        const ang = i * 2.39996 + elapsed * 0.18;
        const frac = 0.22 + ((i * 37) % 100) / 145;
        const sx = cx + Math.cos(ang) * ringPx * frac;
        const sy = cy + Math.sin(ang) * ringPx * frac;
        const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(elapsed * 7 + i * 1.7));
        const spSize = (2.8 + (i % 3) * 1.4) * twinkle;

        ctx.strokeStyle = `rgba(224, 242, 254, ${(0.75 * twinkle * iceFade).toFixed(3)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx - spSize, sy);
        ctx.lineTo(sx + spSize, sy);
        ctx.moveTo(sx, sy - spSize);
        ctx.lineTo(sx, sy + spSize);
        ctx.stroke();
      }
    }

    // Subtle interior dohyo markings
    ctx.strokeStyle = isIcy ? 'rgba(186, 230, 253, 0.28)' : 'rgba(250, 204, 21, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, ringPx * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - ringPx * 0.14, cy - ringPx * 0.08);
    ctx.lineTo(cx - ringPx * 0.14, cy + ringPx * 0.08);
    ctx.moveTo(cx + ringPx * 0.14, cy - ringPx * 0.08);
    ctx.lineTo(cx + ringPx * 0.14, cy + ringPx * 0.08);
    ctx.stroke();

    // Golden / icy dohyo boundary ring (pulsing warning when shrinking)
    ctx.save();
    ctx.strokeStyle = isShrinking
      ? pulse > 0.5
        ? '#FB7185'
        : '#FACC15'
      : isIcy
        ? '#7DD3FC'
        : '#FACC15';
    ctx.lineWidth = isShrinking ? 5 + pulse * 3 : 5;
    ctx.shadowColor = isShrinking
      ? 'rgba(251, 113, 133, 0.55)'
      : isIcy
        ? 'rgba(56, 189, 248, 0.55)'
        : 'rgba(250, 204, 21, 0.4)';
    ctx.shadowBlur = isShrinking ? 12 + pulse * 8 : 10;
    ctx.beginPath();
    ctx.arc(cx, cy, ringPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Active ring power-up orb
    if (powerUp) {
      const px = cx + powerUp.x * scale;
      const py = cy + powerUp.y * scale;
      const pr = powerUp.radius * scale;
      const bob = 1 + 0.08 * Math.sin(elapsed * 6.5);

      // Soft radial glow
      const orbGlow = ctx.createRadialGradient(px, py, pr * 0.2, px, py, pr * 1.9 * bob);
      orbGlow.addColorStop(0, powerUp.glow);
      orbGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = orbGlow;
      ctx.beginPath();
      ctx.arc(px, py, pr * 1.9 * bob, 0, Math.PI * 2);
      ctx.fill();

      // Orb core circle
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.beginPath();
      ctx.arc(px, py, pr * bob, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = powerUp.color;
      ctx.lineWidth = 2.8;
      ctx.stroke();

      // Power-up emoji icon
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.max(13, Math.round(pr * 1.15))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(powerUp.icon, px, py + 1);
    }

    // Particles (dust trails, collision sparks, ring-out bursts)
    for (const p of particles) {
      const t = Math.min(1, p.age / p.maxAge);
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(cx + p.x * scale, cy + p.y * scale, Math.max(1, p.size * (1 - t * 0.65)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Alive fighters
    for (const id of activePlayerIds) {
      const f = fighters[id];
      if (!f.alive) continue;

      const player = PLAYERS[id] || {
        color: '#F8FAFC',
        colorBright: '#FFFFFF',
        colorDark: '#1E293B',
        shortName: `O${id + 1}`
      };

      const fx = cx + f.x * scale;
      const fy = cy + f.y * scale;
      const fr = f.radius * scale;
      const isGiant = f.giantTimer > 0;

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.arc(fx, fy + fr * 0.18, fr * 1.02, 0, Math.PI * 2);
      ctx.fill();

      // Golden aura when Dev Sumo (Giant) mode is active
      if (isGiant) {
        const auraPulse = 1 + 0.08 * Math.sin(elapsed * 12);
        const auraR = fr * 1.45 * auraPulse;
        const auraGrad = ctx.createRadialGradient(fx, fy, fr * 0.75, fx, fy, auraR);
        auraGrad.addColorStop(0, 'rgba(250, 204, 21, 0.55)');
        auraGrad.addColorStop(0.65, 'rgba(250, 204, 21, 0.24)');
        auraGrad.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = auraGrad;
        ctx.beginPath();
        ctx.arc(fx, fy, auraR, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(fx, fy, fr + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Circular charge arc when charging
      if (f.charging) {
        const arcR = fr + 7;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(fx, fy, arcR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = f.charge > 0.8 ? '#FACC15' : player.colorBright;
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(fx, fy, arcR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f.charge);
        ctx.stroke();
      }

      // Directional aim arrow
      const arrowDist = fr + 9 + (f.charging ? f.charge * 8 : 0);
      const tipX = fx + Math.cos(f.angle) * (arrowDist + 9);
      const tipY = fy + Math.sin(f.angle) * (arrowDist + 9);
      const baseLeftX = fx + Math.cos(f.angle - 0.34) * arrowDist;
      const baseLeftY = fy + Math.sin(f.angle - 0.34) * arrowDist;
      const baseRightX = fx + Math.cos(f.angle + 0.34) * arrowDist;
      const baseRightY = fy + Math.sin(f.angle + 0.34) * arrowDist;

      ctx.fillStyle = f.charging || isGiant ? '#FACC15' : player.colorBright;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseLeftX, baseLeftY);
      ctx.lineTo(baseRightX, baseRightY);
      ctx.closePath();
      ctx.fill();

      // Fighter body
      ctx.fillStyle = f.hitFlash > 0.35 ? '#FFFFFF' : player.color;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = f.dashFlash > 0.25 ? '#FFFFFF' : isGiant ? '#FACC15' : player.colorDark;
      ctx.lineWidth = isGiant ? 3.5 : 3;
      ctx.stroke();

      // Sumo inner highlight rim
      ctx.strokeStyle = isGiant ? 'rgba(254, 240, 138, 0.45)' : 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(fx, fy, fr * 0.78, 0, Math.PI * 2);
      ctx.stroke();

      // Eyes & character detail oriented along facing angle
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(f.angle);

      const eyeOffsetX = fr * 0.36;
      const eyeOffsetY = fr * 0.28;
      const eyeR = Math.max(3, fr * 0.18);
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

        if (f.charging || isGiant) {
          // Determined eyebrow while charging or in giant mode
          ctx.strokeStyle = '#0D1117';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(eyeOffsetX + eyeR * 0.7, side * (eyeOffsetY - eyeR * 0.7));
          ctx.lineTo(eyeOffsetX - eyeR * 0.4, side * (eyeOffsetY + eyeR * 0.8));
          ctx.stroke();
        }
      }
      ctx.restore();

      // Compact player tag / avatar near back of fighter
      const tagX = fx - Math.cos(f.angle) * (fr * 0.36);
      const tagY = fy - Math.sin(f.angle) * (fr * 0.36);
      const avatarText = Array.isArray(avatars) && avatars[id] ? avatars[id] : player.shortName;
      ctx.fillStyle = '#0D1117';
      ctx.font = Array.isArray(avatars) && avatars[id]
        ? '700 12px system-ui, sans-serif'
        : '900 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(avatarText, tagX, tagY + 0.5);
    }

    ctx.restore();
  }

  return {
    id: sumoPushMeta.id,
    meta: sumoPushMeta,
    fighters,
    particles,
    eliminatedOrder,
    get powerUp() {
      return powerUp;
    },
    get iceTimer() {
      return iceTimer;
    },
    get ringRadius() {
      return ringRadius;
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
