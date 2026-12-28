import { PLAYERS } from '../core/config.js';

export const sushiStackMeta = Object.freeze({
  id: 'sushiStack',
  name: 'Sushi Stack',
  icon: '🍣',
  shortRule: 'Tek dokunuşla suşileri bırak, 45 sn sonunda çizgiyi en çok sen aş!',
  badge: 'DENGE',
  accent: '#F472B6',
  durationSeconds: 45
});

export const SUSHI_TYPES = Object.freeze([
  Object.freeze({
    type: 'nigiri',
    label: 'Nigiri',
    w: 0.34,
    h: 0.082,
    mass: 1.1
  }),
  Object.freeze({
    type: 'maki',
    label: 'Maki',
    w: 0.21,
    h: 0.095,
    mass: 0.9
  }),
  Object.freeze({
    type: 'salmon',
    label: 'Somon',
    w: 0.42,
    h: 0.052,
    mass: 0.7
  }),
  Object.freeze({
    type: 'tamago',
    label: 'Yumurta',
    w: 0.27,
    h: 0.105,
    mass: 1.35
  })
]);

export const PLATE_LEFT = 0.18;
export const PLATE_RIGHT = 0.82;
export const TARGET_LINE_Y = 0.56;

const GRAVITY = 2.85;
const MIN_OVERLAP = 0.02;
const EDGE_MARGIN = 0.01;
const PERFECT_TOLERANCE = 0.028;
const WIND_START_TIME_LEFT = 15;
const WIND_MIN_DURATION = 20;
const WIND_MAX_FORCE = 0.14;
const MAX_SUBSTEP = 1 / 120;
const BASE_SWING_SPEED = 0.54;
const MAX_SWING_SPEED = 0.88;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes settled tower statistics for a lane.
 * Fallen, mid-air falling, and actively toppling pieces are never counted.
 * Golden Sushi pieces settled above the target line count as 2.
 */
export function computeLaneStats(lane, targetLineY = TARGET_LINE_Y) {
  let aboveLineCount = 0;
  let peakHeight = 0;

  for (const piece of lane.stack) {
    const top = piece.y + piece.h;
    if (top > peakHeight) {
      peakHeight = top;
    }
    if (top > targetLineY + 1e-6) {
      const pieceValue = typeof piece.value === 'number' ? piece.value : piece.golden ? 2 : 1;
      aboveLineCount += pieceValue;
    }
  }

  return {
    aboveLineCount,
    peakHeight,
    settledCount: lane.stack.length
  };
}

/**
 * Evaluates cumulative center-of-mass stability across the settled stack.
 * Returns null if fully stable, or { index, dir, lever, fulcrumX, fulcrumY }
 * identifying the lowest unstable layer whose sub-tower should topple.
 */
export function findUnstableLayer(stack) {
  if (stack.length === 0) return null;

  for (let i = 0; i < stack.length; i += 1) {
    const basePiece = stack[i];
    const baseLeft = basePiece.x - basePiece.w / 2;
    const baseRight = basePiece.x + basePiece.w / 2;

    // Determine direct horizontal support interval beneath basePiece
    let supportLeft = Infinity;
    let supportRight = -Infinity;

    if (basePiece.y <= 0.002) {
      supportLeft = PLATE_LEFT;
      supportRight = PLATE_RIGHT;
    } else {
      for (let k = 0; k < i; k += 1) {
        const below = stack[k];
        if (Math.abs(below.y + below.h - basePiece.y) <= 0.008) {
          const bLeft = below.x - below.w / 2;
          const bRight = below.x + below.w / 2;
          const ovLeft = Math.max(baseLeft, bLeft);
          const ovRight = Math.min(baseRight, bRight);
          if (ovRight - ovLeft >= MIN_OVERLAP * 0.5) {
            if (ovLeft < supportLeft) supportLeft = ovLeft;
            if (ovRight > supportRight) supportRight = ovRight;
          }
        }
      }
    }

    // No valid support found -> unstable immediately
    if (!Number.isFinite(supportLeft) || !Number.isFinite(supportRight) || supportRight <= supportLeft) {
      const dir = basePiece.x < 0.5 ? -1 : 1;
      return {
        index: i,
        dir,
        lever: 0.2,
        fulcrumX: basePiece.x,
        fulcrumY: basePiece.y
      };
    }

    // Clamp support contact to basePiece's own footprint
    const contactLeft = Math.max(baseLeft, supportLeft);
    const contactRight = Math.min(baseRight, supportRight);
    // Taller towers demand slightly tighter balance near edges;
    // sticky-rice bonus from perfect alignment combo halves the edge penalty on that piece
    const baseHeightMargin = EDGE_MARGIN + Math.min(0.022, (stack.length - 1 - i) * 0.0018);
    const heightMargin = basePiece.sticky ? baseHeightMargin * 0.5 : baseHeightMargin;

    // Cumulative mass & horizontal center of mass for sub-tower [i .. top]
    let totalMass = 0;
    let weightedX = 0;
    for (let j = i; j < stack.length; j += 1) {
      const p = stack[j];
      totalMass += p.mass;
      weightedX += p.mass * p.x;
    }
    const comX = totalMass > 0 ? weightedX / totalMass : basePiece.x;

    if (comX < contactLeft + heightMargin) {
      return {
        index: i,
        dir: -1,
        lever: clamp(contactLeft + heightMargin - comX, 0.02, 0.4),
        fulcrumX: contactLeft,
        fulcrumY: basePiece.y
      };
    }

    if (comX > contactRight - heightMargin) {
      return {
        index: i,
        dir: 1,
        lever: clamp(comX - (contactRight - heightMargin), 0.02, 0.4),
        fulcrumX: contactRight,
        fulcrumY: basePiece.y
      };
    }
  }

  return null;
}

export function createSushiStack({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  durationSeconds = sushiStackMeta.durationSeconds
}) {
  // Shared deterministic sushi piece sequence so all players face identical pieces
  // Every 5th piece (indices 4, 9, 14, ...) is a Golden Sushi worth 2 above the target line
  const pieceSequence = [];
  function getPieceSpec(index) {
    while (pieceSequence.length <= index) {
      const seqIdx = pieceSequence.length;
      const last = pieceSequence[seqIdx - 1];
      let baseSpec = SUSHI_TYPES[Math.floor(rng() * SUSHI_TYPES.length)];
      // Avoid 3 identical pieces in a row for fun visual variety
      if (
        last &&
        seqIdx >= 2 &&
        pieceSequence[seqIdx - 2].type === last.type &&
        baseSpec.type === last.type
      ) {
        const alts = SUSHI_TYPES.filter((t) => t.type !== last.type);
        baseSpec = alts[Math.floor(rng() * alts.length)];
      }
      const isGolden = (seqIdx + 1) % 5 === 0;
      pieceSequence.push(
        isGolden
          ? { ...baseSpec, golden: true, value: 2 }
          : { ...baseSpec, golden: false, value: 1 }
      );
    }
    return pieceSequence[index];
  }

  // Pre-seed initial pieces so first 4 always have variety
  getPieceSpec(0);
  getPieceSpec(1);
  getPieceSpec(2);
  getPieceSpec(3);

  const lanes = {};
  const particles = [];

  function spawnCarrierPiece(lane) {
    const spec = getPieceSpec(lane.nextPieceIndex);
    lane.nextPieceIndex += 1;
    const minX = Math.max(0.12, spec.w / 2 + 0.03);
    const maxX = Math.min(0.88, 1 - spec.w / 2 - 0.03);
    const startFromLeft = lane.nextPieceIndex % 2 === 1;
    const stats = computeLaneStats(lane);
    const railY = Math.max(0.95, stats.peakHeight + 0.42);

    lane.carrier = {
      ...spec,
      x: startFromLeft ? minX + 0.03 : maxX - 0.03,
      y: railY,
      dir: startFromLeft ? 1 : -1,
      minX,
      maxX
    };
  }

  for (const id of activePlayerIds) {
    const lane = {
      playerId: id,
      stack: [],
      falling: null,
      toppling: [],
      carrier: null,
      nextPieceIndex: 0,
      cameraY: 0,
      toppleCount: 0,
      missCount: 0,
      toppleFlash: 0,
      scoreFlash: 0,
      combo: 0,
      perfectFlash: 0,
      perfectText: '',
      perfectX: 0.5,
      perfectY: 0.5
    };
    spawnCarrierPiece(lane);
    lanes[id] = lane;
  }

  let elapsed = 0;
  let timeLeft = durationSeconds;
  let isFinished = false;

  function getWindForce() {
    if (durationSeconds < WIND_MIN_DURATION || timeLeft > WIND_START_TIME_LEFT) {
      return 0;
    }
    const windElapsed = WIND_START_TIME_LEFT - timeLeft;
    const ramp = clamp(windElapsed / 0.8, 0.4, 1);
    return Math.sin(windElapsed * 0.85 + 0.6) * WIND_MAX_FORCE * ramp;
  }

  function spawnParticles(playerId, x, y, color, count = 8, spread = 0.4) {
    for (let i = 0; i < count; i += 1) {
      const ang = rng() * Math.PI * 2;
      const spd = 0.14 + rng() * spread;
      particles.push({
        playerId,
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 0.22,
        color,
        size: 2.5 + rng() * 3.5,
        age: 0,
        maxAge: 0.35 + rng() * 0.25
      });
    }
  }

  function triggerTopple(lane, instability) {
    const detached = lane.stack.splice(instability.index);
    const dir = instability.dir;

    detached.forEach((piece, idxAbove) => {
      lane.toppling.push({
        ...piece,
        vx: dir * (0.26 + instability.lever * 0.95 + idxAbove * 0.09),
        vy: 0.12 + idxAbove * 0.06,
        angle: 0,
        omega: dir * (3.1 + instability.lever * 5.2 + idxAbove * 0.5)
      });
    });

    lane.toppleCount += 1;
    lane.toppleFlash = 0.65;
    lane.combo = 0;
    spawnParticles(lane.playerId, instability.fulcrumX, instability.fulcrumY, '#F8FAFC', 10, 0.5);
    audio?.playBump?.();
    effects?.shake?.(8, 0.22);
  }

  function resolveStability(lane) {
    let safety = 0;
    let didTopple = false;
    while (safety < 12) {
      safety += 1;
      const instability = findUnstableLayer(lane.stack);
      if (!instability) break;
      triggerTopple(lane, instability);
      didTopple = true;
    }
    return didTopple;
  }

  function findLandingSurface(lane, piece, prevY, nextY) {
    const fLeft = piece.x - piece.w / 2;
    const fRight = piece.x + piece.w / 2;

    let bestTop = -Infinity;

    // Check against settled tower pieces
    for (const p of lane.stack) {
      const top = p.y + p.h;
      if (prevY >= top - 0.01 && nextY <= top) {
        const pLeft = p.x - p.w / 2;
        const pRight = p.x + p.w / 2;
        const overlap = Math.min(fRight, pRight) - Math.max(fLeft, pLeft);
        if (overlap >= MIN_OVERLAP && top > bestTop) {
          bestTop = top;
        }
      }
    }

    // Check against fixed base plate at y = 0
    if (prevY >= -0.01 && nextY <= 0) {
      const overlap = Math.min(fRight, PLATE_RIGHT) - Math.max(fLeft, PLATE_LEFT);
      if (overlap >= MIN_OVERLAP && 0 > bestTop) {
        bestTop = 0;
      }
    }

    return bestTop > -Infinity ? bestTop : null;
  }

  function getSupportCenter(lane, piece, landingY) {
    if (landingY <= 0.002) {
      return (PLATE_LEFT + PLATE_RIGHT) / 2;
    }
    const fLeft = piece.x - piece.w / 2;
    const fRight = piece.x + piece.w / 2;
    let supLeft = Infinity;
    let supRight = -Infinity;

    for (const p of lane.stack) {
      const top = p.y + p.h;
      if (Math.abs(top - landingY) <= 0.008) {
        const pLeft = p.x - p.w / 2;
        const pRight = p.x + p.w / 2;
        const overlap = Math.min(fRight, pRight) - Math.max(fLeft, pLeft);
        if (overlap >= MIN_OVERLAP * 0.5) {
          if (pLeft < supLeft) supLeft = pLeft;
          if (pRight > supRight) supRight = pRight;
        }
      }
    }

    if (Number.isFinite(supLeft) && Number.isFinite(supRight) && supRight > supLeft) {
      return (supLeft + supRight) / 2;
    }
    return 0.5;
  }

  function stepFallingPiece(lane, dt) {
    const falling = lane.falling;
    if (!falling) return;

    const wind = getWindForce();
    if (wind !== 0) {
      const minX = falling.w / 2;
      const maxX = 1 - falling.w / 2;
      falling.x = clamp(falling.x + wind * dt, minX, maxX);
    }

    const prevY = falling.y;
    falling.vy -= GRAVITY * dt;
    const nextY = falling.y + falling.vy * dt;

    const landingY = findLandingSurface(lane, falling, prevY, nextY);
    if (landingY !== null) {
      const supportCenter = getSupportCenter(lane, falling, landingY);
      const isPerfect = Math.abs(falling.x - supportCenter) <= PERFECT_TOLERANCE;
      const nextCombo = isPerfect ? lane.combo + 1 : 0;
      const hasStickyBonus = isPerfect && nextCombo >= 2;

      const placed = {
        type: falling.type,
        label: falling.label,
        w: falling.w,
        h: falling.h,
        mass: falling.mass,
        golden: Boolean(falling.golden),
        value: typeof falling.value === 'number' ? falling.value : falling.golden ? 2 : 1,
        sticky: hasStickyBonus,
        x: falling.x,
        y: landingY,
        settleAnim: 1
      };
      lane.falling = null;
      lane.stack.push(placed);
      lane.stack.sort((a, b) => a.y - b.y);

      const toppled = resolveStability(lane);
      if (toppled) {
        lane.combo = 0;
      } else {
        lane.combo = nextCombo;
        audio?.playTap?.(lane.playerId);
        spawnParticles(
          lane.playerId,
          placed.x,
          placed.y,
          placed.golden ? '#FDE047' : PLAYERS[lane.playerId]?.colorBright || '#F8FAFC',
          placed.golden ? 9 : 5,
          placed.golden ? 0.36 : 0.28
        );
        if (hasStickyBonus) {
          lane.perfectFlash = 1;
          lane.perfectText = `MÜKEMMEL x${lane.combo}!`;
          lane.perfectX = placed.x;
          lane.perfectY = placed.y + placed.h;
          spawnParticles(lane.playerId, placed.x, placed.y + placed.h, '#FDE047', 10, 0.45);
          spawnParticles(lane.playerId, placed.x, placed.y + placed.h, '#FEF08A', 5, 0.3);
        }
        if (placed.y + placed.h > TARGET_LINE_Y + 1e-6) {
          lane.scoreFlash = 0.55;
          audio?.playScore?.();
          spawnParticles(
            lane.playerId,
            placed.x,
            placed.y + placed.h,
            placed.golden ? '#FDE047' : '#4ADE80',
            placed.golden ? 12 : 8,
            0.46
          );
        }
      }

      spawnCarrierPiece(lane);
      return;
    }

    falling.y = nextY;

    // Piece missed the tower/plate and fell out of bounds -> ignored
    if (falling.y < -0.24) {
      lane.falling = null;
      lane.missCount += 1;
      lane.combo = 0;
      lane.toppleFlash = 0.35;
      audio?.playBump?.();
      spawnCarrierPiece(lane);
    }
  }

  function onPress(playerId) {
    if (isFinished) return;
    const lane = lanes[playerId];
    if (!lane || !lane.carrier || lane.falling) return;

    const c = lane.carrier;
    lane.falling = {
      type: c.type,
      label: c.label,
      w: c.w,
      h: c.h,
      mass: c.mass,
      golden: Boolean(c.golden),
      value: typeof c.value === 'number' ? c.value : c.golden ? 2 : 1,
      x: c.x,
      y: c.y,
      vy: -0.18
    };
    lane.carrier = null;
  }

  function onRelease() {}

  function stepSub(dt) {
    for (const id of activePlayerIds) {
      const lane = lanes[id];
      const stats = computeLaneStats(lane);

      // Update vertical camera smoothly when tower grows tall
      const desiredCam = Math.max(0, stats.peakHeight - 0.62);
      lane.cameraY += (desiredCam - lane.cameraY) * Math.min(1, dt * 6);

      // Oscillate top carrier piece
      if (lane.carrier) {
        const c = lane.carrier;
        const speed = Math.min(MAX_SWING_SPEED, BASE_SWING_SPEED + stats.settledCount * 0.03);
        const targetRailY = Math.max(0.95, stats.peakHeight + 0.42);
        c.y += (targetRailY - c.y) * Math.min(1, dt * 8);
        c.x += c.dir * speed * dt;
        if (c.x >= c.maxX) {
          c.x = c.maxX - (c.x - c.maxX);
          c.dir = -1;
        } else if (c.x <= c.minX) {
          c.x = c.minX + (c.minX - c.x);
          c.dir = 1;
        }
      }

      // Step falling piece
      if (lane.falling) {
        stepFallingPiece(lane, dt);
      }

      // Step toppling pieces
      for (let i = lane.toppling.length - 1; i >= 0; i -= 1) {
        const tp = lane.toppling[i];
        tp.vy -= GRAVITY * dt;
        tp.x += tp.vx * dt;
        tp.y += tp.vy * dt;
        tp.angle += tp.omega * dt;
        if (tp.y < -0.32 || tp.x < -0.45 || tp.x > 1.45) {
          lane.toppling.splice(i, 1);
        }
      }

      // Decay settle & flash timers
      for (const p of lane.stack) {
        if (p.settleAnim > 0) {
          p.settleAnim = Math.max(0, p.settleAnim - dt * 6);
        }
      }
      lane.toppleFlash = Math.max(0, lane.toppleFlash - dt * 1.8);
      lane.scoreFlash = Math.max(0, lane.scoreFlash - dt * 2.0);
      lane.perfectFlash = Math.max(0, lane.perfectFlash - dt * 1.15);
    }
  }

  function update(dt) {
    if (isFinished) return;
    elapsed += dt;
    timeLeft = Math.max(0, durationSeconds - elapsed);

    const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    const subDt = dt / steps;
    for (let s = 0; s < steps; s += 1) {
      stepSub(subDt);
    }

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;
      p.vy -= 1.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.age >= p.maxAge) particles.splice(i, 1);
    }

    if (timeLeft <= 0) {
      isFinished = true;
    }
  }

  function stepBot(playerId, profile, mem, dt, actions, botRng = rng) {
    if (isFinished) return;
    const lane = lanes[playerId];
    if (!lane || !lane.carrier || lane.falling) return;

    if (mem.lastPieceIndex !== lane.nextPieceIndex) {
      mem.lastPieceIndex = lane.nextPieceIndex;
      const topPiece = lane.stack[lane.stack.length - 1];
      const baseTarget = topPiece ? topPiece.x : 0.5;
      // Nudge slightly back toward plate center to stabilize taller stacks
      const stabilized = baseTarget * 0.8 + 0.5 * 0.2;
      const windLead = -getWindForce() * 0.35;
      const maxErr = profile.sushiAimError ?? 0.06;
      const offset = (botRng() * 2 - 1) * maxErr;
      mem.sushiTargetX = clamp(stabilized + windLead + offset, lane.carrier.minX, lane.carrier.maxX);
      mem.cooldown = 0.35 + (profile.reactionDelay ?? 0.12) * 1.1;
    }

    if (mem.cooldown > 0) {
      mem.cooldown -= dt;
      return;
    }

    const dist = Math.abs(lane.carrier.x - mem.sushiTargetX);
    if (dist <= Math.max(0.024, MAX_SWING_SPEED * dt * 1.5)) {
      actions.press(playerId);
      actions.release(playerId);
    }
  }

  function getResult() {
    return {
      higherIsBetter: true,
      entries: activePlayerIds.map((playerId) => {
        const lane = lanes[playerId];
        const stats = computeLaneStats(lane);
        const cm = Math.round(stats.peakHeight * 100);
        return {
          playerId,
          score: stats.aboveLineCount,
          tieBreaker: Number(stats.peakHeight.toFixed(4)),
          aboveLineCount: stats.aboveLineCount,
          peakHeight: Number(stats.peakHeight.toFixed(4)),
          metricLabel: `${stats.aboveLineCount} çizgi üstü • ${cm} cm`
        };
      })
    };
  }

  function render(ctx, arena) {
    const { x, y, width, height } = arena;
    const padX = Math.max(4, width * 0.015);
    const headerH = Math.max(36, Math.min(46, height * 0.095));
    const n = activePlayerIds.length;
    const gap = Math.max(5, Math.min(12, width * 0.014));
    const colW = (width - padX * 2 - gap * (n - 1)) / n;
    const colTop = y + headerH;
    const colH = Math.max(120, height - headerH - 4);

    const headerInk = arena.theme?.headerInk || '#2B1813';
    const headerUrgent = arena.theme?.headerUrgent || '#B91C1C';
    const trackBg = arena.theme?.trackBg || 'rgba(43,24,19,0.18)';
    const wind = getWindForce();
    const windActive = durationSeconds >= WIND_MIN_DURATION && timeLeft <= WIND_START_TIME_LEFT;

    ctx.save();

    // Global countdown bar & seconds readout
    const progress = clamp(timeLeft / durationSeconds, 0, 1);
    const barW = width - padX * 2;
    ctx.fillStyle = trackBg;
    roundRect(ctx, x + padX, y + 6, barW, 10, 5);
    ctx.fill();
    ctx.fillStyle = timeLeft <= 7 ? '#DC2626' : '#E11D48';
    roundRect(ctx, x + padX, y + 6, barW * progress, 10, 5);
    ctx.fill();

    ctx.fillStyle = timeLeft <= 7 ? headerUrgent : headerInk;
    ctx.font = `800 ${Math.round(clamp(height * 0.042, 14, 22))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`Süre: ${timeLeft.toFixed(1)} sn`, x + width / 2, y + 20);

    // Animated side-wind indicator in header during final 15s
    if (windActive) {
      const windDir = wind >= 0 ? '→' : '←';
      const pulse = 0.72 + 0.28 * Math.sin(elapsed * 8);
      const driftPx = Math.sin(elapsed * 6) * 3 * (wind >= 0 ? 1 : -1);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = headerInk;
      ctx.font = `800 ${Math.round(clamp(height * 0.032, 11, 16))}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(`💨 RÜZGAR ${windDir}`, x + width - padX - 4 + driftPx, y + 21);
      ctx.restore();
    }

    activePlayerIds.forEach((playerId, idx) => {
      const player = PLAYERS[playerId];
      const lane = lanes[playerId];
      const stats = computeLaneStats(lane);
      const colX = x + padX + idx * (colW + gap);

      // Column container
      ctx.save();
      roundRect(ctx, colX, colTop, colW, colH, 14);
      ctx.fillStyle = '#121822';
      ctx.fill();
      ctx.strokeStyle =
        lane.toppleFlash > 0.1
          ? `rgba(255, 77, 109, ${0.35 + lane.toppleFlash * 0.6})`
          : lane.perfectFlash > 0.15
            ? `rgba(250, 204, 21, ${0.4 + lane.perfectFlash * 0.55})`
            : lane.scoreFlash > 0.1
              ? `rgba(74, 222, 128, ${0.35 + lane.scoreFlash * 0.6})`
              : 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Clip interior of column
      ctx.beginPath();
      roundRect(ctx, colX + 1, colTop + 1, colW - 2, colH - 2, 13);
      ctx.clip();

      // Column top stats banner
      const bannerH = 38;
      ctx.fillStyle = 'rgba(13, 17, 23, 0.72)';
      ctx.fillRect(colX, colTop, colW, bannerH);

      const avatarPrefix = avatars?.[playerId] ? `${avatars[playerId]} ` : '';
      ctx.fillStyle = player.color;
      ctx.font = `900 ${Math.round(clamp(colW * 0.085, 10, 14))}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${avatarPrefix}${player.name.toUpperCase()}`, colX + 8, colTop + 6);

      ctx.fillStyle = stats.aboveLineCount > 0 ? '#4ADE80' : '#94A3B8';
      ctx.textAlign = 'right';
      ctx.fillText(`▲ ${stats.aboveLineCount}`, colX + colW - 8, colTop + 6);

      ctx.fillStyle = '#CBD5E1';
      ctx.font = `700 ${Math.round(clamp(colW * 0.072, 9, 12))}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(`Tepe: ${Math.round(stats.peakHeight * 100)} cm`, colX + 8, colTop + 22);

      if (lane.combo >= 2) {
        ctx.fillStyle = '#FDE047';
        ctx.textAlign = 'right';
        ctx.fillText(`★ x${lane.combo}`, colX + colW - 8, colTop + 22);
      }

      // Playfield coordinate mapping inside column
      const fieldTop = colTop + bannerH + 6;
      const fieldBottom = colTop + colH - 22;
      const fieldH = Math.max(80, fieldBottom - fieldTop);
      const visibleWorldH = 1.24;
      const toScreenX = (wx) => colX + wx * colW;
      const toScreenY = (wy) => fieldBottom - ((wy - lane.cameraY) / visibleWorldH) * fieldH;
      const toScreenW = (ww) => ww * colW;
      const toScreenH = (wh) => (wh / visibleWorldH) * fieldH;

      // Subtle animated wind streaks inside column during final 15s
      if (windActive && Math.abs(wind) > 0.005) {
        const dirSign = wind >= 0 ? 1 : -1;
        const speedNorm = 0.28 + (Math.abs(wind) / WIND_MAX_FORCE) * 0.45;
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        for (let s = 0; s < 5; s += 1) {
          const rawProgress = (elapsed * speedNorm + s * 0.23 + idx * 0.17) % 1;
          const sxNorm = dirSign > 0 ? rawProgress : 1 - rawProgress;
          const sx = colX + sxNorm * colW;
          const sy = fieldTop + ((s + 0.5) / 5) * fieldH * 0.85;
          const streakLen = Math.max(12, colW * 0.16) * dirSign;
          ctx.beginPath();
          ctx.moveTo(sx - streakLen, sy);
          ctx.lineTo(sx, sy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Fixed Target Line (world y = TARGET_LINE_Y)
      const targetScreenY = toScreenY(TARGET_LINE_Y);
      if (targetScreenY >= fieldTop - 10 && targetScreenY <= fieldBottom + 10) {
        const passed = stats.aboveLineCount > 0;
        ctx.save();
        ctx.strokeStyle = passed ? '#4ADE80' : '#FACC15';
        ctx.lineWidth = passed ? 2.5 : 2;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(colX + 4, targetScreenY);
        ctx.lineTo(colX + colW - 4, targetScreenY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = passed ? '#4ADE80' : '#FACC15';
        ctx.font = '800 10px system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText('HEDEF', colX + colW - 6, targetScreenY - 3);
        ctx.restore();
      } else if (targetScreenY > fieldBottom + 10) {
        ctx.save();
        ctx.fillStyle = 'rgba(74, 222, 128, 0.9)';
        ctx.font = '800 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('▼ HEDEF GEÇİLDİ', colX + colW / 2, colTop + colH - 4);
        ctx.restore();
      }

      // Base sushi plate (wooden geta board at world y = 0)
      const plateY = toScreenY(0);
      const plateX = toScreenX(PLATE_LEFT);
      const plateW = toScreenW(PLATE_RIGHT - PLATE_LEFT);
      const plateH = 12;
      ctx.fillStyle = '#B47B46';
      roundRect(ctx, plateX, plateY, plateW, plateH, 4);
      ctx.fill();
      ctx.fillStyle = '#8A5A2F';
      ctx.fillRect(plateX + plateW * 0.14, plateY + plateH, plateW * 0.12, 6);
      ctx.fillRect(plateX + plateW * 0.74, plateY + plateH, plateW * 0.12, 6);

      // Draw settled sushi stack
      for (const piece of lane.stack) {
        const squash = piece.settleAnim > 0 ? Math.sin(piece.settleAnim * Math.PI) * 0.08 : 0;
        const pw = toScreenW(piece.w) * (1 + squash);
        const ph = toScreenH(piece.h) * (1 - squash * 0.8);
        const px = toScreenX(piece.x);
        const py = toScreenY(piece.y) - ph / 2;
        drawSushiPiece(ctx, piece.type, px, py, pw, ph, 0, Boolean(piece.golden), elapsed);
      }

      // Draw falling piece
      if (lane.falling) {
        const fp = lane.falling;
        const pw = toScreenW(fp.w);
        const ph = toScreenH(fp.h);
        const px = toScreenX(fp.x);
        const py = toScreenY(fp.y) - ph / 2;
        drawSushiPiece(ctx, fp.type, px, py, pw, ph, 0, Boolean(fp.golden), elapsed);
      }

      // Draw toppling pieces (rotating off tower)
      for (const tp of lane.toppling) {
        const pw = toScreenW(tp.w);
        const ph = toScreenH(tp.h);
        const px = toScreenX(tp.x);
        const py = toScreenY(tp.y) - ph / 2;
        ctx.save();
        ctx.globalAlpha = 0.9;
        drawSushiPiece(ctx, tp.type, px, py, pw, ph, tp.angle, Boolean(tp.golden), elapsed);
        ctx.restore();
      }

      // Draw oscillating carrier & chopsticks at top
      if (lane.carrier) {
        const c = lane.carrier;
        const pw = toScreenW(c.w);
        const ph = toScreenH(c.h);
        const px = toScreenX(c.x);
        const py = toScreenY(c.y) - ph / 2;

        // Subtle drop alignment guide
        ctx.strokeStyle = c.golden ? 'rgba(253, 224, 71, 0.32)' : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = c.golden ? 1.5 : 1;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.moveTo(px, py + ph / 2);
        ctx.lineTo(px, plateY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Wooden chopsticks holding the sushi piece
        ctx.strokeStyle = '#E2B686';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px - pw * 0.32, fieldTop);
        ctx.lineTo(px - pw * 0.18, py - ph * 0.25);
        ctx.moveTo(px + pw * 0.32, fieldTop);
        ctx.lineTo(px + pw * 0.18, py - ph * 0.25);
        ctx.stroke();

        drawSushiPiece(ctx, c.type, px, py, pw, ph, 0, Boolean(c.golden), elapsed);
      }

      // Particles inside this player's lane
      for (const p of particles) {
        if (p.playerId !== playerId) continue;
        const alpha = 1 - p.age / p.maxAge;
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(toScreenX(p.x), toScreenY(p.y), p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Floating "MÜKEMMEL xN!" golden flash banner on perfect combo >= 2
      if (lane.perfectFlash > 0.05 && lane.perfectText) {
        const rise = (1 - lane.perfectFlash) * 24;
        const fx = clamp(toScreenX(lane.perfectX), colX + 42, colX + colW - 42);
        const fy = clamp(toScreenY(lane.perfectY) - 12 - rise, fieldTop + 14, fieldBottom - 16);
        ctx.save();
        ctx.globalAlpha = clamp(lane.perfectFlash * 1.4, 0, 1);
        ctx.font = `900 ${Math.round(clamp(colW * 0.082, 10, 14))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (typeof ctx.strokeText === 'function') {
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.lineWidth = 3;
          ctx.strokeText(lane.perfectText, fx, fy);
        }
        ctx.fillStyle = '#FDE047';
        ctx.fillText(lane.perfectText, fx, fy);
        ctx.restore();
      }

      // Brief "DEVRİLDİ!" alert banner
      if (lane.toppleFlash > 0.15) {
        ctx.fillStyle = `rgba(255, 77, 109, ${clamp(lane.toppleFlash * 1.4, 0, 1)})`;
        ctx.font = '900 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('DEVRİLDİ!', colX + colW / 2, fieldTop + 26);
      }

      ctx.restore();
    });

    ctx.restore();
  }

  return {
    id: sushiStackMeta.id,
    meta: sushiStackMeta,
    lanes,
    pieceSequence,
    targetLineY: TARGET_LINE_Y,
    get isFinished() {
      return isFinished;
    },
    get timeLeft() {
      return timeLeft;
    },
    get windForce() {
      return getWindForce();
    },
    computeLaneStats: (playerId) => computeLaneStats(lanes[playerId]),
    stepBot,
    onPress,
    onRelease,
    update,
    render,
    getResult
  };
}

function drawSushiPiece(ctx, type, cx, cy, w, h, angle, golden = false, elapsed = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  if (angle) ctx.rotate(angle);

  const hw = w / 2;
  const hh = h / 2;

  // Golden Sushi warm aura glow behind piece
  if (golden) {
    const pulse = 0.25 + 0.15 * Math.sin(elapsed * 7);
    ctx.fillStyle = `rgba(250, 204, 21, ${pulse.toFixed(3)})`;
    roundRect(ctx, -hw - 3, -hh - 3, w + 6, h + 6, Math.min(9, h * 0.4));
    ctx.fill();
  }

  if (type === 'nigiri') {
    // Rice base
    ctx.fillStyle = '#F8FAFC';
    roundRect(ctx, -hw * 0.9, -hh * 0.1, w * 0.9, h * 0.6, Math.min(6, h * 0.3));
    ctx.fill();
    // Salmon topping (gilded when golden)
    ctx.fillStyle = golden ? '#FACC15' : '#FB7185';
    roundRect(ctx, -hw, -hh, w, h * 0.56, Math.min(8, h * 0.35));
    ctx.fill();
    // Marbling stripes
    ctx.strokeStyle = golden ? 'rgba(255, 251, 235, 0.85)' : 'rgba(255, 241, 242, 0.72)';
    ctx.lineWidth = 1.6;
    for (let i = -2; i <= 2; i += 1) {
      const sx = i * (w * 0.16);
      ctx.beginPath();
      ctx.moveTo(sx - 3, -hh + 2);
      ctx.lineTo(sx + 4, -hh + h * 0.48);
      ctx.stroke();
    }
    // Center nori belt
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-w * 0.1, -hh, w * 0.2, h);
  } else if (type === 'maki') {
    // Dark nori seaweed outer wrap
    ctx.fillStyle = golden ? '#B45309' : '#182420';
    roundRect(ctx, -hw, -hh, w, h, Math.min(7, h * 0.28));
    ctx.fill();
    ctx.strokeStyle = golden ? '#FDE047' : '#2E473D';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // White rice ring
    ctx.fillStyle = golden ? '#FEF9C3' : '#F8FAFC';
    roundRect(ctx, -hw * 0.76, -hh * 0.74, w * 0.76, h * 0.74, Math.min(5, h * 0.2));
    ctx.fill();
    // Avocado + salmon core
    ctx.fillStyle = '#4ADE80';
    ctx.beginPath();
    ctx.arc(-w * 0.1, 0, Math.min(w, h) * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = golden ? '#F59E0B' : '#FB923C';
    ctx.beginPath();
    ctx.arc(w * 0.1, 0, Math.min(w, h) * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'salmon') {
    // Wide thin sashimi slice
    ctx.fillStyle = golden ? '#F59E0B' : '#FB923C';
    roundRect(ctx, -hw, -hh, w, h, Math.min(6, h * 0.45));
    ctx.fill();
    ctx.strokeStyle = golden ? 'rgba(254, 249, 195, 0.9)' : 'rgba(255, 237, 213, 0.75)';
    ctx.lineWidth = 1.5;
    for (let i = -3; i <= 3; i += 1) {
      const sx = i * (w * 0.12);
      ctx.beginPath();
      ctx.moveTo(sx - 4, -hh + 1.5);
      ctx.lineTo(sx + 5, hh - 1.5);
      ctx.stroke();
    }
  } else {
    // Tamago (Japanese layered omelette) + nori strap
    ctx.fillStyle = golden ? '#FDE047' : '#FACC15';
    roundRect(ctx, -hw, -hh, w, h, Math.min(6, h * 0.25));
    ctx.fill();
    ctx.fillStyle = golden ? '#F59E0B' : '#EAB308';
    ctx.fillRect(-hw + 2, -hh * 0.2, w - 4, h * 0.2);
    ctx.fillRect(-hw + 2, hh * 0.35, w - 4, h * 0.18);
    // Nori band
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-w * 0.14, -hh, w * 0.28, h);
  }

  // Golden sheen rim + animated shimmer sweep + sparkles
  if (golden) {
    roundRect(ctx, -hw, -hh, w, h, Math.min(7, h * 0.32));
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Animated diagonal sheen band
    const sweep = ((elapsed * 1.1) % 1.6) - 0.3;
    const sheenX = -hw + sweep * w;
    if (sheenX > -hw - 6 && sheenX < hw + 6) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.fillRect(clamp(sheenX - 3, -hw, hw - 4), -hh + 1, Math.min(6, w * 0.22), Math.max(2, h - 2));
    }

    // Twin twinkling golden sparkles
    const spPulse = 0.55 + 0.45 * Math.sin(elapsed * 9);
    ctx.fillStyle = `rgba(254, 249, 195, ${spPulse.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(-hw + 4, -hh + 3, 2.2, 0, Math.PI * 2);
    ctx.arc(hw - 4, hh - 3, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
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
