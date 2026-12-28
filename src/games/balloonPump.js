import { PLAYERS } from '../core/config.js';

export const balloonPumpMeta = Object.freeze({
  id: 'balloonPump',
  name: 'Balon Şişirme',
  icon: '🎈',
  shortRule: 'Basılı tutarak 2 elde balonu şişir, patlatmadan bırak! Toplam puan kazanır.',
  badge: 'RİSK',
  accent: '#EC4899',
  durationSeconds: 20
});

export const INITIAL_SIZE = 0.08;
export const MIN_LOCK_SIZE = 0.1;
export const BURST_LIMIT_MIN = 0.58;
export const BURST_LIMIT_MAX = 1.0;
export const INFLATE_RATE = 0.34;
export const TENSION_THRESHOLD = 0.72;
export const BRAVE_THRESHOLD = 0.8;
export const BRAVE_BONUS_MULTIPLIER = 1.15;
export const DEFAULT_HEATS = 2;
export const HEAT_DURATION_SECONDS = 10;
export const HEAT_PAUSE_SECONDS = 0.9;
export const FINISH_BEAT_SECONDS = 0.65;

const MAX_SUBSTEP = 1 / 60;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function computeHeatScore(size, burstLimit) {
  const ratio = burstLimit > 0 ? size / burstLimit : 0;
  const braveBonus = ratio >= BRAVE_THRESHOLD - 1e-9;
  const points = Math.round(size * 100 * (braveBonus ? BRAVE_BONUS_MULTIPLIER : 1));
  return { points, braveBonus, ratio };
}

export function createBalloonPump({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  heats = DEFAULT_HEATS,
  durationSeconds = null,
  heatDurationSeconds = null
}) {
  const totalHeats = Math.max(1, Math.floor(heats));
  const perHeatDuration =
    typeof heatDurationSeconds === 'number' && heatDurationSeconds > 0
      ? heatDurationSeconds
      : typeof durationSeconds === 'number' && durationSeconds > 0
        ? durationSeconds / totalHeats
        : HEAT_DURATION_SECONDS;

  const bays = {};
  const particles = [];
  const rings = [];

  function sampleBurstLimit() {
    return clamp(
      BURST_LIMIT_MIN + rng() * (BURST_LIMIT_MAX - BURST_LIMIT_MIN),
      BURST_LIMIT_MIN,
      BURST_LIMIT_MAX
    );
  }

  for (const id of activePlayerIds) {
    bays[id] = {
      playerId: id,
      size: INITIAL_SIZE,
      finalSize: INITIAL_SIZE,
      burstLimit: sampleBurstLimit(),
      holding: false,
      locked: false,
      popped: false,
      pumpTime: 0,
      chargeTickTimer: 0,
      wobblePhase: 0,
      tension: 0,
      lockFlash: 0,
      popFlash: 0,
      knotAnim: 0,
      floatPhase: id * 1.3,
      popCenterY: 0.52,
      completedScore: 0,
      heatScore: 0,
      totalScore: 0,
      heatScores: [],
      braveBonus: false,
      braveBonusCount: 0,
      popCount: 0
    };
  }

  let elapsed = 0;
  let currentHeat = 1;
  let heatTimeLeft = perHeatDuration;
  let inHeatPause = false;
  let heatPauseLeft = 0;
  let allResolved = false;
  let finishDelay = 0;
  let isFinished = false;

  function getBalloonAnchorY(size) {
    const norm = clamp((size - INITIAL_SIZE) / (1 - INITIAL_SIZE), 0, 1);
    return 0.66 - norm * 0.19;
  }

  function spawnLockSparkles(bay) {
    const player = PLAYERS[bay.playerId];
    const cy = getBalloonAnchorY(bay.size);
    const palette = bay.braveBonus
      ? ['#FACC15', '#FEF08A', '#FB923C', '#FFFFFF']
      : ['#FEF08A', '#4ADE80', '#FFFFFF', player?.colorBright || '#F472B6'];
    const count = bay.braveBonus ? 24 : 16;

    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + (rng() - 0.5) * 0.3;
      const spd = 0.22 + rng() * (bay.braveBonus ? 0.52 : 0.42);
      particles.push({
        kind: 'sparkle',
        playerId: bay.playerId,
        x: 0.5 + Math.cos(ang) * 0.08,
        y: cy + Math.sin(ang) * 0.06,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.14,
        angle: rng() * Math.PI * 2,
        omega: (rng() - 0.5) * 8,
        size: (bay.braveBonus ? 4.2 : 3.5) + rng() * 4.5,
        color: palette[Math.floor(rng() * palette.length)],
        age: 0,
        maxAge: 0.48 + rng() * 0.35
      });
    }
    rings.push({
      playerId: bay.playerId,
      x: 0.5,
      y: cy,
      startRadius: 0.12,
      endRadius: bay.braveBonus ? 0.5 : 0.42,
      color: bay.braveBonus ? '#FACC15' : '#4ADE80',
      lineWidth: bay.braveBonus ? 4 : 3,
      age: 0,
      maxAge: 0.46
    });
  }

  function spawnPopBurst(bay) {
    const player = PLAYERS[bay.playerId];
    const cy = getBalloonAnchorY(bay.size);
    bay.popCenterY = cy;
    const palette = [
      player?.color || '#EC4899',
      player?.colorBright || '#F472B6',
      '#FFFFFF',
      '#FDE047'
    ];

    for (let i = 0; i < 26; i += 1) {
      const ang = rng() * Math.PI * 2;
      const spd = 0.35 + rng() * 0.95;
      particles.push({
        kind: i % 4 === 0 ? 'sparkle' : 'shard',
        playerId: bay.playerId,
        x: 0.5 + (rng() - 0.5) * 0.08,
        y: cy + (rng() - 0.5) * 0.08,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.25,
        angle: rng() * Math.PI * 2,
        omega: (rng() - 0.5) * 16,
        size: 4 + rng() * 6,
        color: palette[Math.floor(rng() * palette.length)],
        age: 0,
        maxAge: 0.42 + rng() * 0.38
      });
    }

    rings.push({
      playerId: bay.playerId,
      x: 0.5,
      y: cy,
      startRadius: 0.08,
      endRadius: 0.52,
      color: player?.colorBright || '#FB7185',
      lineWidth: 5,
      age: 0,
      maxAge: 0.46
    });
    rings.push({
      playerId: bay.playerId,
      x: 0.5,
      y: cy,
      startRadius: 0.05,
      endRadius: 0.36,
      color: '#FFFFFF',
      lineWidth: 3,
      age: 0,
      maxAge: 0.32
    });
  }

  function lockBay(bay, { emitEffects = true } = {}) {
    const { points, braveBonus } = computeHeatScore(bay.size, bay.burstLimit);
    bay.holding = false;
    bay.locked = true;
    bay.finalSize = bay.size;
    bay.tension = 0;
    bay.lockFlash = emitEffects ? 1 : 0.85;
    bay.knotAnim = emitEffects ? 1 : 0.7;
    bay.braveBonus = braveBonus;
    bay.heatScore = points;
    if (braveBonus) {
      bay.braveBonusCount += 1;
    }
    bay.heatScores[currentHeat - 1] = points;
    bay.totalScore = bay.completedScore + points;

    if (emitEffects) {
      audio?.playScore?.();
      spawnLockSparkles(bay);
    }
  }

  function completeCurrentHeat({ immediateOnFinal = false } = {}) {
    if (currentHeat < totalHeats) {
      inHeatPause = true;
      heatPauseLeft = HEAT_PAUSE_SECONDS;
      return;
    }
    allResolved = true;
    if (immediateOnFinal) {
      finishDelay = 0;
      isFinished = true;
    } else {
      finishDelay = FINISH_BEAT_SECONDS;
    }
  }

  function startNextHeat() {
    currentHeat += 1;
    heatTimeLeft = perHeatDuration;
    inHeatPause = false;
    heatPauseLeft = 0;
    allResolved = false;

    for (const id of activePlayerIds) {
      const bay = bays[id];
      bay.completedScore += bay.heatScore;
      bay.totalScore = bay.completedScore;
      bay.heatScore = 0;
      bay.size = INITIAL_SIZE;
      bay.finalSize = INITIAL_SIZE;
      bay.burstLimit = sampleBurstLimit();
      bay.holding = false;
      bay.locked = false;
      bay.popped = false;
      bay.braveBonus = false;
      bay.pumpTime = 0;
      bay.chargeTickTimer = 0;
      bay.tension = 0;
      bay.lockFlash = 0;
      bay.popFlash = 0;
      bay.knotAnim = 0;
    }
  }

  function checkAllResolved() {
    if (allResolved || inHeatPause || activePlayerIds.length === 0) return;
    const done = activePlayerIds.every((id) => {
      const bay = bays[id];
      return bay.locked || bay.popped;
    });
    if (done) {
      completeCurrentHeat({ immediateOnFinal: false });
    }
  }

  function triggerPop(bay) {
    bay.popped = true;
    bay.holding = false;
    bay.locked = false;
    bay.size = bay.burstLimit;
    bay.finalSize = 0;
    bay.tension = 1;
    bay.popFlash = 1;
    bay.braveBonus = false;
    bay.heatScore = 0;
    bay.popCount += 1;
    bay.heatScores[currentHeat - 1] = 0;
    bay.totalScore = bay.completedScore;

    spawnPopBurst(bay);
    effects?.shake?.(10, 0.24);
    if (typeof audio?.playEliminate === 'function') {
      audio.playEliminate();
    } else {
      audio?.playBump?.();
    }
    checkAllResolved();
  }

  function onPress(playerId) {
    if (isFinished || allResolved || inHeatPause) return;
    const bay = bays[playerId];
    if (!bay || bay.locked || bay.popped) return;
    if (!bay.holding) {
      bay.holding = true;
      bay.chargeTickTimer = 0.06;
    }
  }

  function onRelease(playerId) {
    if (isFinished || allResolved || inHeatPause) return;
    const bay = bays[playerId];
    if (!bay || !bay.holding || bay.locked || bay.popped) return;

    bay.holding = false;
    // Ignore accidental zero-hold / micro-tap releases until inflated past MIN_LOCK_SIZE
    if (bay.size > MIN_LOCK_SIZE) {
      lockBay(bay, { emitEffects: true });
      checkAllResolved();
    }
  }

  function stepSub(dt) {
    elapsed += dt;

    for (const id of activePlayerIds) {
      const bay = bays[id];
      bay.floatPhase += dt * (bay.locked ? 3.2 : 1.8);
      bay.lockFlash = Math.max(0, bay.lockFlash - dt * 1.9);
      bay.popFlash = Math.max(0, bay.popFlash - dt * 1.7);
      bay.knotAnim = Math.max(0, bay.knotAnim - dt * 3.5);
    }

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;
      p.vy += (p.kind === 'shard' ? 1.55 : 0.45) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.omega * dt;
      if (p.age >= p.maxAge) {
        particles.splice(i, 1);
      }
    }

    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const r = rings[i];
      r.age += dt;
      if (r.age >= r.maxAge) {
        rings.splice(i, 1);
      }
    }

    if (inHeatPause) {
      heatPauseLeft = Math.max(0, heatPauseLeft - dt);
      if (heatPauseLeft <= 1e-9) {
        startNextHeat();
      }
      return;
    }

    if (allResolved) {
      finishDelay = Math.max(0, finishDelay - dt);
      if (finishDelay <= 1e-9) {
        finishDelay = 0;
        isFinished = true;
      }
      return;
    }

    heatTimeLeft = Math.max(0, heatTimeLeft - dt);
    if (heatTimeLeft <= 1e-9) heatTimeLeft = 0;

    for (const id of activePlayerIds) {
      const bay = bays[id];
      if (bay.holding && !bay.locked && !bay.popped) {
        const accel = 1 + Math.max(0, bay.size - INITIAL_SIZE) * 0.45;
        bay.size += INFLATE_RATE * accel * dt;
        bay.pumpTime += dt;

        const ratio = bay.size / bay.burstLimit;
        bay.tension =
          ratio > TENSION_THRESHOLD
            ? clamp((ratio - TENSION_THRESHOLD) / (1 - TENSION_THRESHOLD), 0, 1)
            : 0;
        bay.wobblePhase += dt * (18 + bay.tension * 34);

        bay.chargeTickTimer -= dt;
        if (bay.chargeTickTimer <= 0) {
          audio?.playCharge?.();
          bay.chargeTickTimer = clamp(0.26 - ratio * 0.13, 0.12, 0.26);
        }

        if (bay.size >= bay.burstLimit) {
          triggerPop(bay);
        }
      } else if (!bay.popped) {
        bay.tension = Math.max(0, bay.tension - dt * 4);
      }
    }

    if (!inHeatPause && !allResolved && heatTimeLeft <= 0) {
      for (const id of activePlayerIds) {
        const bay = bays[id];
        if (!bay.popped && !bay.locked) {
          lockBay(bay, { emitEffects: false });
        }
      }
      completeCurrentHeat({ immediateOnFinal: true });
    }
  }

  function update(dt) {
    if (isFinished || !Number.isFinite(dt) || dt <= 0) return;
    const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    const subDt = dt / steps;
    for (let s = 0; s < steps; s += 1) {
      stepSub(subDt);
      if (isFinished) break;
    }
  }

  function stepBot(playerId, profile = {}, mem, dt, actions, botRng = rng) {
    if (isFinished || allResolved || inHeatPause) {
      if (mem) mem.holding = false;
      return;
    }
    const bay = bays[playerId];
    if (!bay || bay.locked || bay.popped) {
      if (mem) mem.holding = false;
      return;
    }

    const reaction = profile.reactionDelay ?? 0.13;
    const isEasy = reaction >= 0.2;
    const isHard = reaction < 0.09;

    if (mem.balloonHeat !== currentHeat) {
      mem.balloonHeat = currentHeat;
      mem.holding = false;
      mem.balloonStartDelay = 0.2 + botRng() * (0.45 + reaction * 1.4);

      if (isEasy) {
        // Easy either stops timidly early or occasionally gets greedy and over-pumps
        const greedy = botRng() < 0.28;
        mem.balloonTargetSize = greedy
          ? 0.78 + botRng() * 0.26
          : 0.3 + botRng() * 0.26;
        mem.balloonWobbleRatio = 1.08;
      } else if (isHard) {
        // Hard reads tension wobble cues (> 0.72) to lock high scores & Cesaret Bonusu cleanly
        const slightOverreach = botRng() < 0.08;
        mem.balloonTargetSize = 0.98;
        mem.balloonWobbleRatio = slightOverreach
          ? 0.99 + botRng() * 0.03
          : 0.85 + botRng() * 0.1;
      } else {
        // Medium aims mid-high and reacts imperfectly to wobble cues
        mem.balloonTargetSize = 0.52 + botRng() * 0.28;
        mem.balloonWobbleRatio = 0.81 + botRng() * 0.21;
      }
    }

    if (!bay.holding) {
      mem.balloonStartDelay -= dt;
      if (mem.balloonStartDelay <= 0) {
        mem.holding = true;
        actions.press(playerId);
      }
      return;
    }

    const ratio = bay.size / bay.burstLimit;
    const timeUrgent = heatTimeLeft <= 0.35;
    let shouldRelease = false;

    if (bay.size > MIN_LOCK_SIZE) {
      if (timeUrgent) {
        shouldRelease = true;
      } else if (isEasy) {
        shouldRelease = bay.size >= mem.balloonTargetSize;
      } else if (isHard) {
        shouldRelease =
          (ratio >= TENSION_THRESHOLD && ratio >= mem.balloonWobbleRatio) ||
          bay.size >= mem.balloonTargetSize;
      } else {
        shouldRelease =
          bay.size >= mem.balloonTargetSize ||
          (ratio >= TENSION_THRESHOLD && ratio >= mem.balloonWobbleRatio);
      }
    }

    if (shouldRelease) {
      mem.holding = false;
      actions.release(playerId);
    }
  }

  function getResult() {
    return {
      higherIsBetter: true,
      entries: activePlayerIds.map((playerId) => {
        const bay = bays[playerId];
        const effectiveSize = bay.popped ? 0 : bay.locked ? bay.finalSize : bay.size;
        const currentPts = bay.popped
          ? 0
          : bay.locked
            ? bay.heatScore
            : computeHeatScore(bay.size, bay.burstLimit).points;
        const score = bay.completedScore + currentPts;
        const allPopped = score === 0 && bay.popCount > 0;
        const metricLabel = allPopped
          ? 'PATLADI (0)'
          : totalHeats > 1
            ? `${score} puan (${totalHeats} el)`
            : `${score} puan`;

        return {
          playerId,
          score,
          popped: allPopped,
          locked: bay.locked,
          finalSize: Number(effectiveSize.toFixed(4)),
          heatScores: [...bay.heatScores],
          braveBonusCount: bay.braveBonusCount,
          popCount: bay.popCount,
          metricLabel
        };
      })
    };
  }

  function render(ctx, arena) {
    const { x, y, width, height } = arena;
    const padX = Math.max(4, width * 0.015);
    const headerH = Math.max(38, Math.min(48, height * 0.1));
    const n = Math.max(1, activePlayerIds.length);
    const gap = Math.max(6, Math.min(12, width * 0.015));
    const colW = (width - padX * 2 - gap * (n - 1)) / n;
    const colTop = y + headerH;
    const colH = Math.max(140, height - headerH - 4);

    const headerInk = arena.theme?.headerInk || '#2B1813';
    const headerUrgent = arena.theme?.headerUrgent || '#B91C1C';
    const trackBg = arena.theme?.trackBg || 'rgba(43, 24, 19, 0.18)';

    ctx.save();

    // Global countdown bar & themed outer header readout
    const progress = clamp(heatTimeLeft / Math.max(0.1, perHeatDuration), 0, 1);
    const barW = width - padX * 2;
    ctx.fillStyle = trackBg;
    roundRect(ctx, x + padX, y + 6, barW, 10, 5);
    ctx.fill();

    const isUrgent = heatTimeLeft <= 3;
    ctx.fillStyle = isUrgent ? '#DC2626' : balloonPumpMeta.accent;
    roundRect(ctx, x + padX, y + 6, barW * progress, 10, 5);
    ctx.fill();

    ctx.fillStyle = isUrgent ? headerUrgent : headerInk;
    ctx.font = `800 ${Math.round(clamp(height * 0.04, 14, 21))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `El ${currentHeat} / ${totalHeats} • Süre: ${heatTimeLeft.toFixed(1)} sn`,
      x + width / 2,
      y + 20
    );

    activePlayerIds.forEach((playerId, idx) => {
      const player = PLAYERS[playerId] || PLAYERS[0];
      const bay = bays[playerId];
      const colX = x + padX + idx * (colW + gap);

      // Dark rounded player bay container (#121822)
      ctx.save();
      roundRect(ctx, colX, colTop, colW, colH, 14);
      ctx.fillStyle = '#121822';
      ctx.fill();

      let borderColor = 'rgba(255, 255, 255, 0.12)';
      if (bay.popFlash > 0.08 || bay.popped) {
        borderColor = `rgba(251, 113, 133, ${0.42 + bay.popFlash * 0.55})`;
      } else if (bay.locked && bay.braveBonus) {
        borderColor = `rgba(250, 204, 21, ${0.65 + bay.lockFlash * 0.35})`;
      } else if (bay.locked) {
        borderColor = `rgba(74, 222, 128, ${0.45 + bay.lockFlash * 0.5})`;
      } else if (bay.holding) {
        borderColor =
          bay.tension > 0.35
            ? `rgba(251, 191, 36, ${0.55 + bay.tension * 0.4})`
            : player.color;
      }
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = bay.holding || bay.locked || bay.popFlash > 0.1 ? 2.5 : 1.75;
      ctx.stroke();

      // Clip interior of bay
      roundRect(ctx, colX + 1, colTop + 1, colW - 2, colH - 2, 13);
      ctx.clip();

      // Bay top status banner
      const bannerH = 44;
      ctx.fillStyle = 'rgba(13, 17, 23, 0.86)';
      ctx.fillRect(colX, colTop, colW, bannerH);

      const displaySize = bay.popped ? 0 : bay.locked ? bay.finalSize : bay.size;
      const pctText = bay.popped
        ? '0p'
        : bay.locked
          ? `+${bay.heatScore}p`
          : `%${Math.round(displaySize * 100)}`;

      const avatarPrefix = avatars?.[playerId] ? `${avatars[playerId]} ` : '';
      ctx.fillStyle = player.color;
      ctx.font = `900 ${Math.round(clamp(colW * 0.085, 10, 14))}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${avatarPrefix}${player.name.toUpperCase()}`, colX + 9, colTop + 6);

      ctx.fillStyle = bay.popped
        ? '#FB7185'
        : bay.locked && bay.braveBonus
          ? '#FACC15'
          : bay.locked
            ? '#4ADE80'
            : '#F8FAFC';
      ctx.textAlign = 'right';
      ctx.fillText(pctText, colX + colW - 9, colTop + 6);

      let statusText = 'BASILI TUT';
      let statusColor = '#94A3B8';
      if (bay.popped) {
        statusText = 'PATLADI!';
        statusColor = '#FB7185';
      } else if (bay.locked) {
        statusText = 'KİLİTLENDİ';
        statusColor = bay.braveBonus ? '#FDE047' : '#4ADE80';
      } else if (bay.holding) {
        statusText = 'ŞİŞİRİYOR...';
        statusColor = bay.tension > 0.45 ? '#FBBF24' : player.colorBright;
      }

      ctx.fillStyle = statusColor;
      ctx.font = `800 ${Math.round(clamp(colW * 0.072, 9, 12))}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(statusText, colX + 9, colTop + 24);

      if (totalHeats > 1) {
        ctx.fillStyle = '#CBD5E1';
        ctx.textAlign = 'right';
        ctx.fillText(`Toplam: ${bay.totalScore}p`, colX + colW - 9, colTop + 24);
      }

      // Play area inside bay
      const playTop = colTop + bannerH + 6;
      const playBottom = colTop + colH - 12;
      const playH = Math.max(90, playBottom - playTop);
      const centerX = colX + colW / 2;
      const nozzleY = playBottom - 16;

      // Subtle comparison grid lines (visual scale reference, never leaks burstLimit)
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 5]);
      for (const mark of [0.25, 0.5, 0.75]) {
        const my = playTop + playH * (1 - mark);
        ctx.beginPath();
        ctx.moveTo(colX + 8, my);
        ctx.lineTo(colX + colW - 8, my);
        ctx.stroke();
      }
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.restore();

      // Air pump pedestal at bottom of bay
      drawPumpNozzle(ctx, centerX, nozzleY, colW, player, bay.holding && !bay.popped, elapsed);

      // Draw balloon when still intact
      if (!bay.popped) {
        const maxR = Math.min(colW * 0.41, playH * 0.34);
        const minR = Math.max(10, maxR * 0.22);
        const normSize = clamp((bay.size - INITIAL_SIZE) / (1 - INITIAL_SIZE), 0, 1.05);
        const baseR = minR + normSize * (maxR - minR);

        const tension = bay.holding ? bay.tension : 0;
        const wobbleAmp = tension > 0 ? Math.sin(bay.wobblePhase * 2.1) * tension * 0.065 : 0;
        const rx = baseR * 0.9 * (1 + wobbleAmp);
        const ry = baseR * 1.08 * (1 - wobbleAmp * 0.8);

        const shakeAmp = tension > 0 ? tension * (2.5 + tension * 5.5) : 0;
        const shakeX = tension > 0 ? Math.sin(bay.wobblePhase * 1.43) * shakeAmp : 0;
        const shakeY = tension > 0 ? Math.cos(bay.wobblePhase * 1.97) * shakeAmp * 0.65 : 0;
        const floatY = bay.locked ? Math.sin(bay.floatPhase) * 4.5 - 8 : Math.sin(bay.floatPhase) * 1.5;

        const anchorY = playTop + getBalloonAnchorY(bay.size) * playH;
        const bx = centerX + shakeX;
        const by = Math.max(playTop + ry + 10, Math.min(nozzleY - ry - 18, anchorY + floatY + shakeY));
        const neckY = by + ry + 2;

        // Balloon string
        drawBalloonString(ctx, bx, neckY, centerX, nozzleY - 10, bay.locked, bay.floatPhase);

        // Tension risk cues when ratio > 0.72
        if (tension > 0) {
          drawTensionLines(ctx, bx, by, rx, ry, tension, bay.wobblePhase);
        }

        // Glossy balloon body, neck, shine highlight
        drawGlossyBalloon(ctx, bx, by, rx, ry, player, tension, bay.locked);

        // Ribbon knot when locked
        if (bay.locked) {
          drawRibbonKnot(ctx, bx, neckY, Math.max(6, rx * 0.28), bay.knotAnim);
        }

        // Centered percentage inside balloon when large enough
        if (rx >= 20) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
          ctx.font = `900 ${Math.round(clamp(rx * 0.42, 11, 20))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`%${Math.round(bay.size * 100)}`, bx, by + 2);
        }

        // Bright golden Cesaret Bonusu (+15%) badge when locked at >= 80% burst ratio
        if (bay.locked && bay.braveBonus) {
          const badgeW = Math.min(colW - 14, Math.max(108, colW * 0.88));
          const badgeH = 24;
          const badgeX = centerX - badgeW / 2;
          const badgeY = playTop + 6;
          ctx.save();
          roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 12);
          ctx.fillStyle = 'rgba(120, 53, 15, 0.92)';
          ctx.fill();
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = '#FEF08A';
          ctx.font = `900 ${Math.round(clamp(colW * 0.072, 9, 12))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('🔥 CESARET +%15!', centerX, badgeY + badgeH / 2 + 0.5);
          ctx.restore();
        }
      } else {
        // Broken string stub after pop
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(centerX, nozzleY - 10);
        ctx.lineTo(centerX + 5, nozzleY - 22);
        ctx.lineTo(centerX - 3, nozzleY - 30);
        ctx.stroke();

        // Popped central badge
        const popY = playTop + bay.popCenterY * playH;
        ctx.save();
        ctx.fillStyle = 'rgba(251, 113, 133, 0.16)';
        ctx.beginPath();
        ctx.arc(centerX, popY, Math.min(colW * 0.28, 42), 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FB7185';
        ctx.font = `900 ${Math.round(clamp(colW * 0.125, 13, 20))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('PATLADI!', centerX, popY);
        ctx.restore();
      }

      // Shockwave rings inside bay
      for (const r of rings) {
        if (r.playerId !== playerId) continue;
        const t = clamp(r.age / r.maxAge, 0, 1);
        const ease = 1 - (1 - t) * (1 - t);
        const radius = (r.startRadius + (r.endRadius - r.startRadius) * ease) * Math.min(colW, playH);
        ctx.save();
        ctx.globalAlpha = clamp((1 - t) * 0.85, 0, 1);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = Math.max(1, r.lineWidth * (1 - t * 0.6));
        ctx.beginPath();
        ctx.arc(colX + r.x * colW, playTop + r.y * playH, Math.max(1, radius), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Pop shards and lock sparkles inside bay
      for (const p of particles) {
        if (p.playerId !== playerId) continue;
        const alpha = clamp(1 - p.age / p.maxAge, 0, 1);
        const px = colX + p.x * colW;
        const py = playTop + p.y * playH;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(px, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;

        if (p.kind === 'shard') {
          const s = p.size;
          ctx.beginPath();
          ctx.moveTo(0, -s);
          ctx.lineTo(s * 0.72, s * 0.62);
          ctx.lineTo(-s * 0.65, s * 0.42);
          ctx.closePath();
          ctx.fill();
        } else {
          // 4-point star sparkle
          const s = p.size;
          ctx.beginPath();
          ctx.moveTo(0, -s);
          ctx.lineTo(s * 0.3, -s * 0.3);
          ctx.lineTo(s, 0);
          ctx.lineTo(s * 0.3, s * 0.3);
          ctx.lineTo(0, s);
          ctx.lineTo(-s * 0.3, s * 0.3);
          ctx.lineTo(-s, 0);
          ctx.lineTo(-s * 0.3, -s * 0.3);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.restore();
    });

    // Inter-heat transition banner during 0.9s pause between Heat 1 and Heat 2
    if (inHeatPause) {
      const pillW = Math.min(width * 0.82, 340);
      const pillH = 42;
      const pillX = x + (width - pillW) / 2;
      const pillY = colTop + colH * 0.46 - pillH / 2;
      ctx.save();
      roundRect(ctx, pillX, pillY, pillW, pillH, 21);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fill();
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#FEF08A';
      ctx.font = `900 ${Math.round(clamp(width * 0.028, 12, 16))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `EL ${currentHeat} BİTTİ • EL ${currentHeat + 1} BAŞLIYOR...`,
        x + width / 2,
        pillY + pillH / 2 + 0.5
      );
      ctx.restore();
    }

    ctx.restore();
  }

  return {
    id: balloonPumpMeta.id,
    meta: balloonPumpMeta,
    bays,
    particles,
    rings,
    get currentHeat() {
      return currentHeat;
    },
    get totalHeats() {
      return totalHeats;
    },
    get inHeatPause() {
      return inHeatPause;
    },
    get heatPauseLeft() {
      return heatPauseLeft;
    },
    get isFinished() {
      return isFinished;
    },
    get timeLeft() {
      return heatTimeLeft;
    },
    stepBot,
    onPress,
    onRelease,
    update,
    render,
    getResult
  };
}

function drawPumpNozzle(ctx, cx, nozzleY, colW, player, pumping, elapsed) {
  const baseW = clamp(colW * 0.34, 30, 56);
  const pulse = pumping ? Math.sin(elapsed * 26) * 2.5 : 0;

  ctx.save();
  // Pump base block
  ctx.fillStyle = '#1E293B';
  roundRect(ctx, cx - baseW / 2, nozzleY - 2, baseW, 14, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Accent stripe
  ctx.fillStyle = pumping ? player.colorBright : player.color;
  roundRect(ctx, cx - baseW * 0.32, nozzleY + 3, baseW * 0.64, 4, 2);
  ctx.fill();

  // Nozzle tip
  ctx.fillStyle = '#64748B';
  roundRect(ctx, cx - 6, nozzleY - 11 + pulse * 0.5, 12, 10, 3);
  ctx.fill();
  ctx.restore();
}

function drawBalloonString(ctx, bx, neckY, nozzleX, nozzleTopY, locked, floatPhase) {
  ctx.save();
  ctx.strokeStyle = locked ? 'rgba(226, 232, 240, 0.85)' : 'rgba(203, 213, 225, 0.65)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bx, neckY + 4);

  const endX = locked ? bx + Math.sin(floatPhase) * 6 : nozzleX;
  const endY = locked ? Math.min(nozzleTopY, neckY + 38) : nozzleTopY;
  const midY = (neckY + 4 + endY) * 0.5;
  const sway = Math.sin(floatPhase * 1.4) * (locked ? 7 : 3);

  if (typeof ctx.quadraticCurveTo === 'function') {
    ctx.quadraticCurveTo(bx + sway, midY, endX, endY);
  } else {
    ctx.lineTo(bx + sway * 0.5, midY);
    ctx.lineTo(endX, endY);
  }
  ctx.stroke();
  ctx.restore();
}

function drawGlossyBalloon(ctx, cx, cy, rx, ry, player, tension, locked) {
  ctx.save();

  // Ambient glow behind balloon
  ctx.globalAlpha = locked ? 0.26 : 0.18 + tension * 0.18;
  ctx.fillStyle = tension > 0.55 ? '#FBBF24' : player.color;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(rx, ry) * 1.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Tapered rubber neck
  const neckW = Math.max(5, rx * 0.22);
  const neckH = Math.max(5, ry * 0.12);
  ctx.fillStyle = player.colorDark;
  ctx.beginPath();
  ctx.moveTo(cx - neckW * 0.55, cy + ry - 2);
  ctx.lineTo(cx + neckW * 0.55, cy + ry - 2);
  ctx.lineTo(cx + neckW, cy + ry + neckH);
  ctx.lineTo(cx - neckW, cy + ry + neckH);
  ctx.closePath();
  ctx.fill();

  // Main glossy balloon body
  ctx.save();
  ctx.translate(cx, cy);
  if (typeof ctx.scale === 'function') {
    ctx.scale(rx, ry);
  }

  let fillStyle = player.color;
  if (typeof ctx.createRadialGradient === 'function') {
    const grad =
      typeof ctx.scale === 'function'
        ? ctx.createRadialGradient(-0.32, -0.34, 0.08, 0, 0, 1.05)
        : ctx.createRadialGradient(
            -rx * 0.32,
            -ry * 0.34,
            Math.max(1, rx * 0.08),
            0,
            0,
            Math.max(rx, ry)
          );
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(0.22, player.colorBright);
    grad.addColorStop(0.72, player.color);
    grad.addColorStop(1, player.colorDark);
    fillStyle = grad;
  }

  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  if (typeof ctx.scale === 'function') {
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
  } else {
    ctx.arc(0, 0, (rx + ry) * 0.5, 0, Math.PI * 2);
  }
  ctx.fill();

  // Tension rim glow when near burst
  if (tension > 0.05) {
    ctx.strokeStyle = `rgba(255, 241, 242, ${0.28 + tension * 0.55})`;
    ctx.lineWidth = typeof ctx.scale === 'function' ? 2.5 / Math.max(rx, ry) : 2.5;
    ctx.stroke();
  }
  ctx.restore();

  // Primary glossy shine highlight (upper-left)
  ctx.save();
  ctx.translate(cx - rx * 0.34, cy - ry * 0.32);
  ctx.rotate(-0.55);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
  ctx.beginPath();
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(0, 0, Math.max(2, rx * 0.16), Math.max(3, ry * 0.3), 0, 0, Math.PI * 2);
  } else {
    ctx.arc(0, 0, Math.max(2, rx * 0.18), 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();

  // Secondary crisp highlight dot
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.beginPath();
  ctx.arc(cx - rx * 0.18, cy - ry * 0.62, Math.max(1.5, rx * 0.075), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawTensionLines(ctx, cx, cy, rx, ry, tension, phase) {
  const count = 8;
  const pulse = 0.72 + 0.28 * Math.sin(phase * 1.8);
  const innerPad = 5 + tension * 3;
  const lineLen = 6 + tension * 11 * pulse;

  ctx.save();
  ctx.strokeStyle =
    tension > 0.6
      ? `rgba(251, 113, 133, ${0.45 + tension * 0.5})`
      : `rgba(253, 224, 71, ${0.35 + tension * 0.5})`;
  ctx.lineWidth = 1.6 + tension * 1.4;
  ctx.lineCap = 'round';

  for (let i = 0; i < count; i += 1) {
    const ang = (Math.PI * 2 * i) / count + Math.sin(phase * 0.5) * 0.08;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const x1 = cx + cos * (rx + innerPad);
    const y1 = cy + sin * (ry + innerPad);
    const x2 = cx + cos * (rx + innerPad + lineLen);
    const y2 = cy + sin * (ry + innerPad + lineLen);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRibbonKnot(ctx, cx, neckY, size, knotAnim) {
  const scale = 1 + Math.sin(knotAnim * Math.PI) * 0.25;
  const s = size * scale;
  ctx.save();
  ctx.translate(cx, neckY + 5);

  // Ribbon bow loops
  ctx.fillStyle = '#FACC15';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-s * 1.15, -s * 0.55);
  ctx.lineTo(-s * 0.95, s * 0.55);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(s * 1.15, -s * 0.55);
  ctx.lineTo(s * 0.95, s * 0.55);
  ctx.closePath();
  ctx.fill();

  // Center knot bead
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(2.5, s * 0.34), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}
