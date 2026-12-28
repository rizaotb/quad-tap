import { PLAYERS } from '../core/config.js';

export const runRaceMeta = Object.freeze({
  id: 'runRace',
  name: 'Koşu Yarışı',
  icon: '🏃',
  shortRule: 'Otomatik koş, tek/çift zıplamayla engelleri aş!',
  badge: 'HIZ',
  accent: '#FB923C',
  trackLength: 1000,
  durationSeconds: 18
});

const BASE_SPEED = 135;
const JUMP_VELOCITY = 320;
const DOUBLE_JUMP_FACTOR = 0.86;
const GRAVITY = -960;
const JUMP_BUFFER_SECONDS = 0.1;
const PRE_LANDING_BUFFER_MAX_Y = 18;

const HURDLE_HEIGHT = 42;
const TALL_HURDLE_HEIGHT = 66;
const HURDLE_HIT_HALF_W = 10;

const STUMBLE_DURATION = 0.55;
const STUMBLE_SPEED_FACTOR = 0.35;

const BOOST_DURATION = 0.35;
const BOOST_SPEED_FACTOR = 1.18;

const TURBO_BOOST_DURATION = 0.65;
const TURBO_BOOST_SPEED_FACTOR = 1.28;
const TURBO_PAD_HALF_W = 16;

const IDEAL_BOT_LEAD_TIME = 0.33;
const IDEAL_BOT_TALL_LEAD_TIME = 0.48;
const IDEAL_BOT_DOUBLE_LEAD_TIME = 0.25;
const MAX_SUBSTEP = 0.02;

function generateHurdleSpec(trackLength, rng) {
  const startX = Math.min(150, trackLength * 0.25);
  const endX = Math.max(startX, trackLength - 90);
  const span = endX - startX;

  if (span <= 40) {
    return [{ x: Math.round(startX), tall: false, height: HURDLE_HEIGHT }];
  }

  const count = Math.max(2, Math.min(8, Math.round(span / 126) + 1));
  const spacing = span / (count - 1);
  const maxJitter = Math.min(9, spacing * 0.08);
  const positions = [];

  for (let i = 0; i < count; i += 1) {
    const base = startX + i * spacing;
    const jitter = (rng() - 0.5) * 2 * maxJitter;
    const clamped = Math.max(startX, Math.min(endX, base + jitter));
    positions.push(Number(clamped.toFixed(2)));
  }

  // ~30% of hurdles (never the very first hurdle) are high hurdles (tall: true)
  const tallFlags = new Array(positions.length).fill(false);
  if (positions.length >= 3) {
    const targetTall = Math.max(1, Math.round(positions.length * 0.3));
    const candidates = [];
    for (let i = 1; i < positions.length; i += 1) {
      candidates.push(i);
    }
    for (let i = candidates.length - 1; i > 0; i -= 1) {
      const j = Math.min(i, Math.floor(rng() * (i + 1)));
      const tmp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = tmp;
    }

    let picked = 0;
    for (const idx of candidates) {
      if (picked >= targetTall) break;
      if (tallFlags[idx - 1] || tallFlags[idx + 1]) continue;
      tallFlags[idx] = true;
      picked += 1;
    }
    for (const idx of candidates) {
      if (picked >= targetTall) break;
      if (!tallFlags[idx]) {
        tallFlags[idx] = true;
        picked += 1;
      }
    }
  }

  return positions.map((x, idx) => ({
    x,
    tall: tallFlags[idx],
    height: tallFlags[idx] ? TALL_HURDLE_HEIGHT : HURDLE_HEIGHT
  }));
}

function generateTurboPads(hurdlePositions, trackLength) {
  const gaps = [];
  for (let i = 0; i < hurdlePositions.length - 1; i += 1) {
    const mid = (hurdlePositions[i] + hurdlePositions[i + 1]) / 2;
    if (mid > 85 && mid < trackLength - 35) {
      gaps.push(Number(mid.toFixed(2)));
    }
  }

  const xs = [];
  if (gaps.length >= 3) {
    const startIdx = gaps.length >= 4 ? 1 : 0;
    const endIdx = gaps.length - 1;
    const span = endIdx - startIdx;
    for (let k = 0; k < 3; k += 1) {
      const idx = startIdx + Math.round((k * span) / 2);
      xs.push(gaps[idx]);
    }
  } else {
    for (let k = 0; k < 3; k += 1) {
      const x = trackLength * (0.3 + k * 0.25);
      xs.push(Number(Math.min(trackLength - 30, Math.max(90, x)).toFixed(2)));
    }
  }

  return xs.map((x) => ({ x, width: TURBO_PAD_HALF_W * 2 }));
}

export function createRunRace({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  trackLength = runRaceMeta.trackLength,
  durationSeconds = runRaceMeta.durationSeconds
}) {
  const hurdleSpecs = generateHurdleSpec(trackLength, rng);
  const hurdlePositions = hurdleSpecs.map((h) => h.x);
  const turboPads = generateTurboPads(hurdlePositions, trackLength);
  const runners = {};

  for (const id of activePlayerIds) {
    runners[id] = {
      x: 0,
      y: 0,
      vy: 0,
      jumpsUsed: 0,
      jumpBuffer: 0,
      stumbleTimer: 0,
      boostTimer: 0,
      boostFactor: BOOST_SPEED_FACTOR,
      runCycle: rng() * Math.PI * 2,
      jumpCount: 0,
      clearedHurdles: 0,
      stumbles: 0,
      finished: false,
      hurdles: hurdleSpecs.map((h) => ({
        x: h.x,
        tall: h.tall,
        height: h.height,
        hit: false,
        cleared: false,
        tipProgress: 0
      })),
      turboPads: turboPads.map((pad) => ({
        x: pad.x,
        width: pad.width,
        triggered: false
      })),
      particles: []
    };
  }

  let elapsed = 0;
  let timeLeft = durationSeconds;
  let isFinished = false;
  let winnerId = null;

  function getRunnerSpeed(runner) {
    if (runner.stumbleTimer > 0) {
      return BASE_SPEED * STUMBLE_SPEED_FACTOR;
    }
    if (runner.boostTimer > 0) {
      return BASE_SPEED * (runner.boostFactor || BOOST_SPEED_FACTOR);
    }
    return BASE_SPEED;
  }

  function spawnParticles(runner, count, kind, color) {
    if (kind === 'doubleRing') {
      runner.particles.push({
        isRing: true,
        x: runner.x,
        y: Math.max(4, runner.y),
        vx: -18,
        vy: 0,
        radius: 6,
        maxRadius: 22,
        size: 6,
        color: color || '#38BDF8',
        age: 0,
        maxAge: 0.28
      });
      return;
    }

    for (let i = 0; i < count; i += 1) {
      const spread = rng() - 0.5;
      if (kind === 'dust') {
        runner.particles.push({
          x: runner.x + spread * 8,
          y: Math.max(2, runner.y + rng() * 14),
          vx: -25 - rng() * 55,
          vy: 25 + rng() * 65,
          size: 3 + rng() * 3.5,
          color: color || '#CBD5E1',
          age: 0,
          maxAge: 0.32 + rng() * 0.16
        });
      } else if (kind === 'takeoff') {
        runner.particles.push({
          x: runner.x - 4 + spread * 6,
          y: 2,
          vx: -20 - rng() * 30,
          vy: 15 + rng() * 35,
          size: 2.5 + rng() * 2,
          color: '#E2E8F0',
          age: 0,
          maxAge: 0.22 + rng() * 0.1
        });
      } else if (kind === 'doubleJump') {
        runner.particles.push({
          x: runner.x + spread * 10,
          y: Math.max(4, runner.y),
          vx: -30 + spread * 40,
          vy: -25 - rng() * 30,
          size: 2.5 + rng() * 2,
          color: color || '#7DD3FC',
          age: 0,
          maxAge: 0.24 + rng() * 0.1
        });
      } else if (kind === 'boost' || kind === 'turbo') {
        runner.particles.push({
          x: runner.x - 6,
          y: 10 + rng() * 18,
          vx: -70 - rng() * 55,
          vy: (rng() - 0.5) * 20,
          size: kind === 'turbo' ? 3 + rng() * 2.5 : 2.5 + rng() * 2,
          color: color || (kind === 'turbo' ? '#38BDF8' : '#4ADE80'),
          age: 0,
          maxAge: kind === 'turbo' ? 0.3 + rng() * 0.14 : 0.24 + rng() * 0.12
        });
      }
    }
  }

  function executeJump(playerId, runner) {
    runner.vy = JUMP_VELOCITY;
    runner.jumpBuffer = 0;
    runner.jumpsUsed = 1;
    runner.jumpCount += 1;
    spawnParticles(runner, 4, 'takeoff');
    audio?.playJump?.(playerId);
  }

  function executeDoubleJump(playerId, runner) {
    runner.vy = JUMP_VELOCITY * DOUBLE_JUMP_FACTOR;
    runner.jumpBuffer = 0;
    runner.jumpsUsed = 2;
    runner.jumpCount += 1;
    spawnParticles(runner, 1, 'doubleRing', '#38BDF8');
    spawnParticles(runner, 4, 'doubleJump', '#E0F2FE');
    audio?.playJump?.(playerId);
  }

  function onPress(playerId) {
    if (isFinished) return;
    const runner = runners[playerId];
    if (!runner) return;

    if (runner.y === 0) {
      executeJump(playerId, runner);
    } else if (
      runner.jumpsUsed < 2 &&
      !(runner.vy < 0 && runner.y <= PRE_LANDING_BUFFER_MAX_Y)
    ) {
      executeDoubleJump(playerId, runner);
    } else {
      runner.jumpBuffer = JUMP_BUFFER_SECONDS;
    }
  }

  function onRelease() {}

  function stepSingle(dt) {
    if (isFinished || dt <= 0) return;

    elapsed += dt;
    timeLeft = Math.max(0, durationSeconds - elapsed);

    const stepMeta = {};
    let earliestFinishFrac = Infinity;

    for (const id of activePlayerIds) {
      const runner = runners[id];
      const player = PLAYERS[id];
      const prevX = runner.x;
      const speed = getRunnerSpeed(runner);

      stepMeta[id] = { prevX, speed };

      // Tick jump buffer
      if (runner.jumpBuffer > 0) {
        runner.jumpBuffer = Math.max(0, runner.jumpBuffer - dt);
      }

      // Vertical jump integration (exact quadratic midpoint for consistent arc)
      if (runner.y > 0 || runner.vy > 0) {
        runner.y += runner.vy * dt + 0.5 * GRAVITY * dt * dt;
        runner.vy += GRAVITY * dt;
        if (runner.y <= 0) {
          runner.y = 0;
          runner.vy = 0;
          runner.jumpsUsed = 0;
          if (runner.jumpBuffer > 0) {
            executeJump(id, runner);
          }
        }
      }

      // Horizontal sprint
      runner.x += speed * dt;

      // Running leg cadence scales with speed
      if (runner.y === 0) {
        runner.runCycle += dt * (speed / BASE_SPEED) * 16;
      }

      // Tick status timers
      if (runner.stumbleTimer > 0) {
        runner.stumbleTimer = Math.max(0, runner.stumbleTimer - dt);
      }
      if (runner.boostTimer > 0) {
        runner.boostTimer = Math.max(0, runner.boostTimer - dt);
        if (runner.boostTimer === 0) {
          runner.boostFactor = BOOST_SPEED_FACTOR;
        }
      }

      // Check turbo speed strips (only when grounded)
      for (const pad of runner.turboPads) {
        if (pad.triggered) continue;
        const padLeft = pad.x - TURBO_PAD_HALF_W;
        const padRight = pad.x + TURBO_PAD_HALF_W;
        if (runner.y === 0 && runner.x >= padLeft && prevX <= padRight) {
          pad.triggered = true;
          runner.boostTimer = Math.max(runner.boostTimer, TURBO_BOOST_DURATION);
          runner.boostFactor = TURBO_BOOST_SPEED_FACTOR;
          spawnParticles(runner, 5, 'turbo', '#22D3EE');
          spawnParticles(runner, 3, 'turbo', '#FACC15');
          audio?.playScore?.(id);
        }
      }

      // Check hurdles
      for (const h of runner.hurdles) {
        if (h.hit) {
          if (h.tipProgress < 1) {
            h.tipProgress = Math.min(1, h.tipProgress + dt * 4.8);
          }
          continue;
        }
        if (h.cleared) continue;

        const hitLeft = h.x - HURDLE_HIT_HALF_W;
        const hitRight = h.x + HURDLE_HIT_HALF_W;
        const hurdleHeight = h.height ?? (h.tall ? TALL_HURDLE_HEIGHT : HURDLE_HEIGHT);

        if (runner.x >= hitLeft && prevX <= hitRight) {
          if (runner.y < hurdleHeight) {
            h.hit = true;
            runner.stumbleTimer = STUMBLE_DURATION;
            runner.boostTimer = 0;
            runner.boostFactor = BOOST_SPEED_FACTOR;
            runner.stumbles += 1;
            spawnParticles(runner, 8, 'dust', '#FB923C');
            audio?.playBump?.(id);
            effects?.shake?.(6, 0.14);
            continue;
          }
        }

        if (runner.x > hitRight) {
          h.cleared = true;
          runner.clearedHurdles += 1;
          if (runner.boostTimer < BOOST_DURATION) {
            runner.boostTimer = BOOST_DURATION;
          }
          if (runner.boostFactor < BOOST_SPEED_FACTOR) {
            runner.boostFactor = BOOST_SPEED_FACTOR;
          }
          spawnParticles(runner, 5, 'boost', player?.colorBright || '#4ADE80');
        }
      }

      // Update particles
      for (let i = runner.particles.length - 1; i >= 0; i -= 1) {
        const p = runner.particles[i];
        p.age += dt;
        p.x += p.vx * dt;
        if (!p.isRing) {
          p.y = Math.max(0, p.y + p.vy * dt);
          p.vy -= 220 * dt;
        }
        if (p.age >= p.maxAge) {
          runner.particles.splice(i, 1);
        }
      }

      // Track if this runner crossed the finish line during this substep
      if (runner.x >= trackLength) {
        const frac =
          speed > 0 ? Math.max(0, Math.min(1, (trackLength - prevX) / (speed * dt))) : 1;
        if (frac < earliestFinishFrac) {
          earliestFinishFrac = frac;
        }
      }
    }

    // Rewind positions to the exact instant the first finisher touched trackLength
    if (earliestFinishFrac <= 1) {
      for (const id of activePlayerIds) {
        const runner = runners[id];
        const { prevX, speed } = stepMeta[id];
        const exactX = prevX + speed * (earliestFinishFrac * dt);
        if (exactX >= trackLength - 1e-4) {
          runner.x = trackLength;
          runner.finished = true;
          if (winnerId === null) {
            winnerId = id;
          }
        } else {
          runner.x = Math.max(0, exactX);
        }
      }
      isFinished = true;
      return;
    }

    if (timeLeft <= 0) {
      isFinished = true;
    }
  }

  function update(dt) {
    if (isFinished || !Number.isFinite(dt) || dt <= 0) return;

    let remaining = dt;
    while (remaining > 0 && !isFinished) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      stepSingle(step);
      remaining -= step;
    }
  }

  function estimateTimeToX(runner, targetX) {
    let dist = targetX - runner.x;
    if (dist <= 0) return dist / BASE_SPEED;

    let t = 0;
    if (runner.stumbleTimer > 0) {
      const spd = BASE_SPEED * STUMBLE_SPEED_FACTOR;
      const d = spd * runner.stumbleTimer;
      if (dist <= d) return dist / spd;
      dist -= d;
      t += runner.stumbleTimer;
    } else if (runner.boostTimer > 0) {
      const spd = BASE_SPEED * (runner.boostFactor || BOOST_SPEED_FACTOR);
      const d = spd * runner.boostTimer;
      if (dist <= d) return dist / spd;
      dist -= d;
      t += runner.boostTimer;
    }
    return t + dist / BASE_SPEED;
  }

  function stepBot(playerId, profile, mem, dt, actions, botRng = Math.random) {
    if (isFinished || !actions || typeof actions.press !== 'function') return;
    const runner = runners[playerId];
    if (!runner) return;

    // Locate the nearest upcoming unresolved hurdle
    let nextIdx = -1;
    let nextHurdle = null;
    for (let i = 0; i < runner.hurdles.length; i += 1) {
      const h = runner.hurdles[i];
      if (!h.hit && !h.cleared && h.x + HURDLE_HIT_HALF_W >= runner.x) {
        nextIdx = i;
        nextHurdle = h;
        break;
      }
    }
    if (!nextHurdle) return;

    const slotMem = mem || {};
    if (slotMem.runRaceHurdleIdx !== nextIdx) {
      slotMem.runRaceHurdleIdx = nextIdx;
      slotMem.runRaceDoubleJumpedIdx = -1;
      const margin = profile?.jumpLeadMargin ?? 0.12;
      const jitter = (botRng() * 2 - 1) * margin * 1.4;
      const idealLead = nextHurdle.tall ? IDEAL_BOT_TALL_LEAD_TIME : IDEAL_BOT_LEAD_TIME;
      slotMem.runRaceLeadTime = Math.max(0.04, idealLead + jitter);
      slotMem.runRaceDoubleLeadTime = Math.max(
        0.06,
        IDEAL_BOT_DOUBLE_LEAD_TIME + (botRng() * 2 - 1) * margin * 0.85
      );
      slotMem.runRaceWillDoubleJump = nextHurdle.tall
        ? botRng() > Math.max(0, (margin - 0.12) * 1.4)
        : false;
    }

    const timeToHurdle = estimateTimeToX(runner, nextHurdle.x);

    // First jump when reaching planned lead time (allow tiny pre-landing buffer window)
    if (slotMem.runRaceJumpedIdx !== nextIdx) {
      const canQueueJump = runner.y === 0 || (runner.vy < 0 && runner.y <= 14);
      if (canQueueJump && timeToHurdle <= slotMem.runRaceLeadTime && timeToHurdle >= -0.02) {
        actions.press(playerId);
        actions.release?.(playerId);
        slotMem.runRaceJumpedIdx = nextIdx;
      }
      return;
    }

    // Second mid-air jump for tall hurdles
    if (
      nextHurdle.tall &&
      slotMem.runRaceWillDoubleJump &&
      slotMem.runRaceDoubleJumpedIdx !== nextIdx &&
      runner.jumpsUsed === 1 &&
      runner.y >= 29 &&
      timeToHurdle <= slotMem.runRaceDoubleLeadTime &&
      timeToHurdle >= -0.02
    ) {
      actions.press(playerId);
      actions.release?.(playerId);
      slotMem.runRaceDoubleJumpedIdx = nextIdx;
    }
  }

  function getResult() {
    const entries = activePlayerIds
      .map((playerId) => {
        const r = runners[playerId];
        const dist = Math.min(trackLength, Math.max(0, r.x));
        const rawPct = Math.round((dist / trackLength) * 100);
        const pct = r.finished ? 100 : Math.max(0, Math.min(99, rawPct));
        return {
          playerId,
          score: Number(dist.toFixed(2)),
          metricLabel: r.finished ? 'Bitişe ulaştı!' : `%${pct} parkur`
        };
      })
      .sort((a, b) => {
        if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
        return a.playerId - b.playerId;
      });

    return {
      higherIsBetter: true,
      entries
    };
  }

  function render(ctx, arena) {
    const { x, y, width, height } = arena;
    const padX = Math.max(14, width * 0.04);
    const innerW = Math.max(120, width - padX * 2);
    const headerH = 54;

    const headerInk = arena.theme?.headerInk || '#2B1813';
    const headerUrgent = arena.theme?.headerUrgent || '#B91C1C';

    ctx.save();

    // Leader calculation for HUD crowns
    let leaderDist = -1;
    for (const id of activePlayerIds) {
      if (runners[id].x > leaderDist) leaderDist = runners[id].x;
    }

    // Header: countdown timer
    ctx.fillStyle = timeLeft <= 3 ? headerUrgent : headerInk;
    ctx.font = '800 17px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`Süre: ${timeLeft.toFixed(1)} sn`, x + width / 2, y + 6);

    // Full-course race progress bar (minimap)
    const barX = x + padX;
    const barY = y + 30;
    const barW = innerW;
    const barH = 14;

    ctx.fillStyle = '#1E2633';
    roundRect(ctx, barX, barY, barW, barH, 7);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle turbo strip markers on overview bar
    ctx.fillStyle = 'rgba(34, 211, 238, 0.55)';
    for (const pad of turboPads) {
      const tx = barX + (pad.x / trackLength) * (barW - 10);
      ctx.fillRect(tx - 2, barY + barH - 4, 4, 2.5);
    }

    // Subtle hurdle ticks on the overview bar (brighter red-orange for tall hurdles)
    for (const hs of hurdleSpecs) {
      const tx = barX + (hs.x / trackLength) * (barW - 10);
      if (hs.tall) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.72)';
        ctx.fillRect(tx, barY + 2, 2.5, barH - 4);
      } else {
        ctx.fillStyle = 'rgba(251, 146, 60, 0.35)';
        ctx.fillRect(tx, barY + 3, 2, barH - 6);
      }
    }

    // Mini checkered stripe at finish of overview bar
    const miniFinishX = barX + barW - 10;
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        ctx.fillStyle = (row + col) % 2 === 0 ? '#F8FAFC' : '#0F172A';
        ctx.fillRect(miniFinishX + col * 4, barY + 3 + row * 4, 4, 4);
      }
    }

    // Player dots on overview progress bar
    for (const id of activePlayerIds) {
      const player = PLAYERS[id];
      const frac = Math.max(0, Math.min(1, runners[id].x / trackLength));
      const dx = barX + 6 + frac * (barW - 18);
      const dy = barY + barH / 2;
      const isLeader = leaderDist > 0 && Math.abs(runners[id].x - leaderDist) < 0.5;
      ctx.fillStyle = player.color;
      ctx.beginPath();
      ctx.arc(dx, dy, isLeader ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0D1117';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Parallel horizontal running lanes
    const n = activePlayerIds.length;
    const laneGap = Math.max(8, Math.min(14, height * 0.02));
    const lanesTop = y + headerH + 4;
    const lanesAvailH = Math.max(80, height - headerH - 14);
    const laneH = Math.max(46, (lanesAvailH - laneGap * (n - 1)) / n);
    const viewWorldW = Math.min(trackLength, Math.max(290, Math.min(430, innerW * 0.72)));

    activePlayerIds.forEach((playerId, idx) => {
      const player = PLAYERS[playerId];
      const runner = runners[playerId];
      const laneX = x + padX;
      const laneY = lanesTop + idx * (laneH + laneGap);
      const isTurboBoost = runner.boostTimer > 0 && runner.boostFactor > BOOST_SPEED_FACTOR + 0.01;

      // Lane background card
      ctx.fillStyle = '#151B24';
      roundRect(ctx, laneX, laneY, innerW, laneH, 12);
      ctx.fill();

      // Dynamic border tint for stumble / turbo / boost / normal
      if (runner.stumbleTimer > 0) {
        ctx.strokeStyle = 'rgba(255, 77, 109, 0.75)';
        ctx.lineWidth = 2;
      } else if (isTurboBoost) {
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';
        ctx.lineWidth = 2.2;
      } else if (runner.boostTimer > 0) {
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.75)';
        ctx.lineWidth = 2;
      } else {
        ctx.strokeStyle = `${player.color}55`;
        ctx.lineWidth = 1.5;
      }
      ctx.stroke();

      // Clip contents to lane bounds
      ctx.save();
      roundRect(ctx, laneX + 1, laneY + 1, innerW - 2, laneH - 2, 11);
      ctx.clip();

      // Per-lane scrolling camera
      const maxCamX = Math.max(0, trackLength - viewWorldW * 0.84);
      const camX = Math.max(0, Math.min(maxCamX, runner.x - viewWorldW * 0.24));
      const toScreenX = (wx) => laneX + ((wx - camX) / viewWorldW) * innerW;

      const groundH = Math.max(10, laneH * 0.2);
      const groundY = laneY + laneH - groundH;
      const yScale = Math.max(0.38, Math.min(0.84, (laneH - groundH - 16) / 86));

      // Ground track surface
      ctx.fillStyle = '#1B2432';
      ctx.fillRect(laneX, groundY, innerW, groundH);
      ctx.fillStyle = `${player.color}44`;
      ctx.fillRect(laneX, groundY, innerW, 2.5);

      // Scrolling sprint speed dashes on the track
      const dashStep = 50;
      const firstDash = Math.floor(camX / dashStep) * dashStep;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      for (let wx = firstDash; wx <= camX + viewWorldW + dashStep; wx += dashStep) {
        if (wx < 0 || wx > trackLength) continue;
        const sx = toScreenX(wx);
        ctx.fillRect(sx - 6, groundY + groundH * 0.45, 12, 2);
      }

      // Embedded glowing cyan-gold Turbo Arrow speed strips
      for (const pad of runner.turboPads) {
        const leftSx = toScreenX(pad.x - TURBO_PAD_HALF_W);
        const rightSx = toScreenX(pad.x + TURBO_PAD_HALF_W);
        if (rightSx < laneX - 16 || leftSx > laneX + innerW + 16) continue;

        const padW = Math.max(18, rightSx - leftSx);
        const stripH = Math.max(6, groundH * 0.62);
        const stripY = groundY + (groundH - stripH) * 0.35;
        const glowPulse = 0.65 + 0.35 * Math.sin(elapsed * 9);

        // Glowing cyan pad base
        ctx.fillStyle = pad.triggered
          ? 'rgba(34, 211, 238, 0.22)'
          : `rgba(34, 211, 238, ${(0.34 * glowPulse).toFixed(3)})`;
        roundRect(ctx, leftSx, stripY, padW, stripH, 3);
        ctx.fill();

        // Top gold-cyan accent rim
        ctx.fillStyle = pad.triggered ? 'rgba(250, 204, 21, 0.45)' : '#22D3EE';
        ctx.fillRect(leftSx + 1, groundY, Math.max(4, padW - 2), 2.5);

        // 3 animated forward chevron arrows (>>>)
        const arrowMidY = stripY + stripH * 0.5;
        const chevH = Math.max(2.5, stripH * 0.36);
        for (let a = 0; a < 3; a += 1) {
          const phase = ((elapsed * 4 - a * 0.32) % 1 + 1) % 1;
          const ax = leftSx + padW * (0.24 + a * 0.26);
          ctx.strokeStyle = phase > 0.5 ? '#FACC15' : '#67E8F9';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(ax - 3, arrowMidY - chevH);
          ctx.lineTo(ax + 2, arrowMidY);
          ctx.lineTo(ax - 3, arrowMidY + chevH);
          ctx.stroke();
        }
      }

      // Checkered finish line + flag when in view
      const finishSx = toScreenX(trackLength);
      if (finishSx >= laneX - 24 && finishSx <= laneX + innerW + 24) {
        const cellSize = Math.max(5, Math.min(8, (groundY - laneY) / 7));
        const cols = 2;
        const rows = Math.ceil((groundY - laneY) / cellSize);
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            ctx.fillStyle = (r + c) % 2 === 0 ? '#F8FAFC' : '#0F172A';
            ctx.fillRect(
              finishSx + c * cellSize,
              laneY + r * cellSize,
              cellSize,
              Math.min(cellSize, groundY - (laneY + r * cellSize))
            );
          }
        }
        // Checkered flag pennant at top of finish pole
        ctx.fillStyle = '#FB923C';
        ctx.beginPath();
        ctx.moveTo(finishSx, laneY + 4);
        ctx.lineTo(finishSx + 18, laneY + 10);
        ctx.lineTo(finishSx, laneY + 16);
        ctx.closePath();
        ctx.fill();
      }

      // Hurdles (standard orange & high double-bar red-orange)
      for (const h of runner.hurdles) {
        const hsx = toScreenX(h.x);
        if (hsx < laneX - 36 || hsx > laneX + innerW + 36) continue;

        const hurdleH = h.height ?? (h.tall ? TALL_HURDLE_HEIGHT : HURDLE_HEIGHT);
        const hPix = hurdleH * yScale;
        ctx.save();
        ctx.translate(hsx, groundY);
        if (h.hit) {
          ctx.rotate(h.tipProgress * 1.38);
          ctx.globalAlpha = 0.7;
        }

        // Hurdle base foot & leg
        ctx.fillStyle = h.tall ? '#CBD5E1' : '#94A3B8';
        ctx.fillRect(h.tall ? -9 : -7, -3, h.tall ? 18 : 14, 3);
        ctx.fillRect(-2.5, -hPix, 5, hPix);

        if (h.tall) {
          // Tall double-bar red-orange hurdle
          const barW = 15;
          const barH = Math.max(6, hPix * 0.22);
          const primaryColor = h.hit ? '#FF4D6D' : h.cleared ? '#4ADE80' : '#EF4444';
          const secondaryColor = h.hit ? '#FB7185' : h.cleared ? '#86EFAC' : '#F97316';

          // Upper crossbar
          ctx.fillStyle = primaryColor;
          roundRect(ctx, -barW / 2, -hPix, barW, barH, 2);
          ctx.fill();
          ctx.fillStyle = '#FEF2F2';
          ctx.fillRect(-barW / 2 + 2, -hPix + 2, barW - 4, Math.max(2, barH * 0.34));

          // Second lower crossbar
          const midBarY = -hPix * 0.56;
          ctx.fillStyle = secondaryColor;
          roundRect(ctx, -barW / 2, midBarY, barW, barH * 0.9, 2);
          ctx.fill();
          ctx.fillStyle = '#FFF7ED';
          ctx.fillRect(-barW / 2 + 2, midBarY + 2, barW - 4, Math.max(2, barH * 0.3));
        } else {
          // Standard single-bar hurdle
          const barTopW = 12;
          const barTopH = Math.max(6, hPix * 0.3);
          ctx.fillStyle = h.hit ? '#FF4D6D' : h.cleared ? '#4ADE80' : '#FB923C';
          roundRect(ctx, -barTopW / 2, -hPix, barTopW, barTopH, 2);
          ctx.fill();

          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(-barTopW / 2 + 2, -hPix + 2, barTopW - 4, Math.max(2, barTopH * 0.35));
        }

        ctx.restore();
      }

      // Dust, boost, turbo & mid-air double-jump ring puff particles
      for (const p of runner.particles) {
        const t = p.age / p.maxAge;
        ctx.globalAlpha = Math.max(0, 1 - t);
        if (p.isRing) {
          const rxRing = p.radius + (p.maxRadius - p.radius) * t;
          const ryRing = Math.max(2.5, rxRing * 0.34);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, 2.8 * (1 - t * 0.6));
          ctx.beginPath();
          ctx.ellipse(toScreenX(p.x), groundY - p.y * yScale, rxRing, ryRing, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(toScreenX(p.x), groundY - p.y * yScale, p.size * (1 - t * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // Runner position in screen space
      const rx = toScreenX(runner.x);
      const ry = groundY - runner.y * yScale;

      // Speed boost / turbo lines behind runner
      if (runner.boostTimer > 0) {
        const maxDur = isTurboBoost ? TURBO_BOOST_DURATION : BOOST_DURATION;
        ctx.strokeStyle = isTurboBoost ? '#22D3EE' : player.colorBright;
        ctx.lineWidth = isTurboBoost ? 2.6 : 2;
        ctx.globalAlpha = Math.min(1, runner.boostTimer / maxDur);
        for (let l = 0; l < 3; l += 1) {
          const ly = ry - 8 - l * 7;
          ctx.beginPath();
          ctx.moveTo(rx - 14 - l * 4, ly);
          ctx.lineTo(rx - (isTurboBoost ? 38 : 30) - l * 6, ly);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Ground shadow under runner
      const jumpFrac = Math.min(1, runner.y / 84);
      ctx.fillStyle = `rgba(0, 0, 0, ${(0.42 * (1 - jumpFrac * 0.65)).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(rx, groundY + 2, 11 * (1 - jumpFrac * 0.35), 3, 0, 0, Math.PI * 2);
      ctx.fill();

      // Animated capsule runner character
      const charScale = Math.max(0.7, Math.min(1.08, laneH / 64));
      ctx.save();
      ctx.translate(rx, ry);
      ctx.scale(charScale, charScale);

      // Lean angle: forward sprint, slight tuck on jump, wobble during stumble
      if (runner.stumbleTimer > 0) {
        ctx.rotate(0.28 + Math.sin(elapsed * 40) * 0.12);
      } else if (runner.jumpsUsed >= 2 && runner.y > 2) {
        ctx.rotate(0.22);
      } else if (runner.y > 2) {
        ctx.rotate(0.12);
      } else {
        ctx.rotate(0.08);
      }

      // Animated running / jumping legs
      const stride = runner.y > 2 ? 0.85 : Math.sin(runner.runCycle);
      ctx.strokeStyle = player.colorBright;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';

      // Back leg
      ctx.beginPath();
      ctx.moveTo(-1, -11);
      ctx.lineTo(-1 - stride * 7, -1 - Math.max(0, -stride) * 3);
      ctx.stroke();

      // Front leg
      ctx.beginPath();
      ctx.moveTo(1, -11);
      ctx.lineTo(1 + stride * 7, -1 - Math.max(0, stride) * 3);
      ctx.stroke();

      // Capsule body
      ctx.fillStyle = runner.stumbleTimer > 0 ? '#FF758F' : player.color;
      roundRect(ctx, -6, -24, 12, 15, 6);
      ctx.fill();

      // Chest highlight
      ctx.fillStyle = isTurboBoost ? '#67E8F9' : player.colorBright;
      roundRect(ctx, -1, -22, 5, 9, 2.5);
      ctx.fill();

      // Head + visor/headband
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(1, -29, 5.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = player.color;
      ctx.fillRect(-3.5, -31.5, 9.5, 2.5);

      // Stumble exclamation cue above head
      if (runner.stumbleTimer > 0) {
        ctx.fillStyle = '#FF4D6D';
        ctx.font = '900 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('!', 2, -36);
      }

      ctx.restore();

      // Lane HUD: player label (top-left) & progress/status (top-right)
      const isLeader = leaderDist > 0 && Math.abs(runner.x - leaderDist) < 0.5;
      const avatarPrefix = Array.isArray(avatars) && avatars[playerId] ? `${avatars[playerId]} ` : '';
      ctx.fillStyle = player.color;
      ctx.font = '800 12px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `${isLeader ? '★ ' : ''}${avatarPrefix}${player.name.toUpperCase()}`,
        laneX + 10,
        laneY + 6
      );

      const pct = runner.finished
        ? 100
        : Math.max(0, Math.min(99, Math.round((runner.x / trackLength) * 100)));
      let rightText = runner.finished ? 'BİTİŞ!' : `%${pct}`;
      let rightColor = runner.finished ? '#4ADE80' : '#CBD5E1';
      if (!runner.finished && runner.stumbleTimer > 0) {
        rightText = `TAKILDI • %${pct}`;
        rightColor = '#FF758F';
      } else if (!runner.finished && isTurboBoost) {
        rightText = `TURBO! • %${pct}`;
        rightColor = '#22D3EE';
      } else if (!runner.finished && runner.boostTimer > 0) {
        rightText = `HIZ+ • %${pct}`;
        rightColor = '#4ADE80';
      }

      ctx.fillStyle = rightColor;
      ctx.textAlign = 'right';
      ctx.fillText(rightText, laneX + innerW - 10, laneY + 6);

      ctx.restore();
    });

    ctx.restore();
  }

  return {
    id: runRaceMeta.id,
    meta: runRaceMeta,
    runners,
    hurdlePositions,
    turboPads,
    trackLength,
    get isFinished() {
      return isFinished;
    },
    get timeLeft() {
      return timeLeft;
    },
    get winnerId() {
      return winnerId;
    },
    stepBot,
    onPress,
    onRelease,
    update,
    render,
    getResult
  };
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}
