import { PLAYERS } from '../core/config.js';

export const timingBarMeta = Object.freeze({
  id: 'timingBar',
  name: 'Zamanlama Çubuğu',
  icon: '🎯',
  shortRule: 'İbreyi yeşil hedefe en yakın durdur (3 tur — hedef kayar ve daralır)!',
  badge: 'HASSASİYET',
  accent: '#4ADE80'
});

const TOTAL_SUB_ROUNDS = 3;
const SUB_ROUND_SPEEDS = [0.78, 1.08, 1.42];
const SUB_ROUND_PERFECT_WIDTHS = [0.055, 0.044, 0.036];
const SUB_ROUND_GOOD_WIDTHS = [0.14, 0.12, 0.105];
const TARGET_MIN = 0.22;
const TARGET_MAX = 0.78;
const SUB_ROUND_TIMEOUT = 6.0;
const INTERMISSION_SECONDS = 0.85;

const GOLD_SPARK_COLORS = ['#FDE047', '#FACC15', '#FEF08A', '#4ADE80', '#FFFFFF'];

function feedbackForError(err, perfectHalf) {
  if (err <= perfectHalf) return { text: 'MÜKEMMEL!', color: '#4ADE80', lightColor: '#15803D', isPerfect: true };
  if (err <= Math.max(0.065, perfectHalf * 2.5)) {
    return { text: 'HARİKA!', color: '#38BDF8', lightColor: '#0369A1', isPerfect: false };
  }
  if (err <= 0.14) return { text: 'İYİ', color: '#FACC15', lightColor: '#A16207', isPerfect: false };
  return { text: 'KAÇTI', color: '#FF4D6D', lightColor: '#B91C1C', isPerfect: false };
}

export function createTimingBar({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random
}) {
  let subRound = 0; // 0..2
  let subRoundElapsed = 0;
  let intermissionLeft = 0;
  let isFinished = false;
  const sparks = [];

  function getPerfectWidth(roundIdx = subRound) {
    return SUB_ROUND_PERFECT_WIDTHS[roundIdx] ?? 0.036;
  }

  function getGoodWidth(roundIdx = subRound) {
    return SUB_ROUND_GOOD_WIDTHS[roundIdx] ?? 0.105;
  }

  function pickTargetCenter(roundIdx) {
    if (roundIdx === 0) return 0.5;
    const raw = TARGET_MIN + rng() * (TARGET_MAX - TARGET_MIN);
    return Math.max(TARGET_MIN, Math.min(TARGET_MAX, raw));
  }

  const lanes = {};
  for (const id of activePlayerIds) {
    lanes[id] = {
      cursor: 0.1 + rng() * 0.8,
      dir: rng() > 0.5 ? 1 : -1,
      targetCenter: pickTargetCenter(0),
      stopped: false,
      errors: [],
      lastError: null,
      lastFeedback: null,
      perfectPulse: 0
    };
  }

  function spawnPerfectSparks(playerId, cursorNorm) {
    const count = 14;
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (rng() - 0.5) * 0.35;
      const speed = 42 + rng() * 88;
      sparks.push({
        playerId,
        cursorNorm,
        dx: 0,
        dy: 0,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.5 + rng() * 3.0,
        color: GOLD_SPARK_COLORS[Math.floor(rng() * GOLD_SPARK_COLORS.length)],
        age: 0,
        maxAge: 0.45 + rng() * 0.28
      });
    }
  }

  function startNextSubRound() {
    subRound += 1;
    if (subRound >= TOTAL_SUB_ROUNDS) {
      isFinished = true;
      return;
    }
    subRoundElapsed = 0;
    for (const id of activePlayerIds) {
      lanes[id].cursor = 0.12 + rng() * 0.76;
      lanes[id].dir = rng() > 0.5 ? 1 : -1;
      lanes[id].targetCenter = pickTargetCenter(subRound);
      lanes[id].stopped = false;
      lanes[id].lastError = null;
      lanes[id].lastFeedback = null;
      lanes[id].perfectPulse = 0;
    }
  }

  function lockPlayer(playerId, forcedError = null) {
    const lane = lanes[playerId];
    if (!lane || lane.stopped) return false;
    lane.stopped = true;
    const perfectHalf = getPerfectWidth() / 2;
    const err = forcedError !== null ? forcedError : Math.abs(lane.cursor - lane.targetCenter);
    lane.lastError = err;
    lane.errors.push(err);
    const feedback = feedbackForError(err, perfectHalf);
    lane.lastFeedback = feedback;

    if (forcedError === null && err <= perfectHalf) {
      lane.perfectPulse = 1;
      spawnPerfectSparks(playerId, lane.cursor);
      return true;
    }
    return false;
  }

  function onPress(playerId) {
    if (isFinished || intermissionLeft > 0) return;
    const lane = lanes[playerId];
    if (!lane || lane.stopped) return;
    const isPerfect = lockPlayer(playerId);

    if (isPerfect) {
      audio?.playScore?.();
      effects?.shake?.(5, 0.14);
    } else {
      audio?.playTap?.(playerId);
    }

    const allStopped = activePlayerIds.every((id) => lanes[id].stopped);
    if (allStopped) {
      intermissionLeft = INTERMISSION_SECONDS;
    }
  }

  function onRelease() {}

  function update(dt) {
    if (isFinished) return;

    // Always animate sparks and perfect glow pulses (including during intermission)
    for (const id of activePlayerIds) {
      if (lanes[id].perfectPulse > 0) {
        lanes[id].perfectPulse = Math.max(0, lanes[id].perfectPulse - dt * 2.4);
      }
    }
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const sp = sparks[i];
      sp.age += dt;
      sp.dx += sp.vx * dt;
      sp.dy += sp.vy * dt;
      sp.vy += 120 * dt;
      if (sp.age >= sp.maxAge) {
        sparks.splice(i, 1);
      }
    }

    if (intermissionLeft > 0) {
      intermissionLeft -= dt;
      if (intermissionLeft <= 0) {
        intermissionLeft = 0;
        startNextSubRound();
      }
      return;
    }

    subRoundElapsed += dt;
    const speed = SUB_ROUND_SPEEDS[subRound] ?? 1.42;

    for (const id of activePlayerIds) {
      const lane = lanes[id];
      if (lane.stopped) continue;
      lane.cursor += lane.dir * speed * dt;
      if (lane.cursor >= 1) {
        lane.cursor = 2 - lane.cursor;
        lane.dir = -1;
      } else if (lane.cursor <= 0) {
        lane.cursor = -lane.cursor;
        lane.dir = 1;
      }
    }

    if (subRoundElapsed >= SUB_ROUND_TIMEOUT) {
      for (const id of activePlayerIds) {
        if (!lanes[id].stopped) {
          lockPlayer(id, 0.5);
        }
      }
      intermissionLeft = INTERMISSION_SECONDS;
    }
  }

  function getBotState(playerId) {
    const lane = lanes[playerId];
    if (!lane) return null;
    return {
      subRound,
      cursor: lane.cursor,
      targetCenter: lane.targetCenter,
      perfectHalf: getPerfectWidth() / 2,
      stopped: lane.stopped || intermissionLeft > 0,
      speed: SUB_ROUND_SPEEDS[subRound] ?? 1.42
    };
  }

  function stepBot(playerId, profile, mem, dt, actions, botRng = rng) {
    if (isFinished || intermissionLeft > 0) return;
    const lane = lanes[playerId];
    if (!lane || lane.stopped) return;

    if (mem.lastSubRound !== subRound) {
      mem.lastSubRound = subRound;
      // Aim directly at this lane's randomized targetCenter within difficulty error band
      const err = (botRng() * 2 - 1) * profile.timingErrorMax;
      mem.targetOffset = Math.max(0.06, Math.min(0.94, lane.targetCenter + err));
      // Wait a short beat so bot doesn't snap on frame 1
      mem.cooldown = 0.25 + profile.reactionDelay + botRng() * 0.25;
    }

    if (mem.cooldown > 0) {
      mem.cooldown -= dt;
      return;
    }

    const speed = SUB_ROUND_SPEEDS[subRound] ?? 1.42;
    const dist = Math.abs(lane.cursor - mem.targetOffset);
    if (dist <= Math.max(0.03, speed * dt * 1.4)) {
      actions.press(playerId);
      actions.release(playerId);
    }
  }

  function getResult() {
    return {
      higherIsBetter: false,
      entries: activePlayerIds.map((playerId) => {
        const errs = lanes[playerId].errors;
        const avgError =
          errs.length > 0
            ? errs.reduce((sum, v) => sum + v, 0) / errs.length
            : 0.5;
        const accuracyPct = Math.max(0, Math.min(100, Math.round((1 - avgError * 2) * 100)));
        return {
          playerId,
          score: Number(avgError.toFixed(5)),
          metricLabel: `%${accuracyPct} isabet`
        };
      })
    };
  }

  function render(ctx, arena) {
    const { x, y, width, height } = arena;
    const theme = arena.theme || {};
    const headerInk = theme.headerInk || '#2B1813';
    const headerUrgent = theme.headerUrgent || '#B91C1C';
    const mutedInk = theme.mutedInk || '#5C3A31';

    const padX = Math.max(18, width * 0.06);
    const barW = width - padX * 2;
    const headerH = 44;

    ctx.save();

    // Header: sub-round indicator & remaining timeout
    const shownRound = Math.min(TOTAL_SUB_ROUNDS, subRound + 1);
    const rem = Math.max(0, SUB_ROUND_TIMEOUT - subRoundElapsed);
    ctx.fillStyle = rem <= 1.8 && intermissionLeft <= 0 ? headerUrgent : headerInk;
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `Hak ${shownRound} / ${TOTAL_SUB_ROUNDS}  •  ${rem.toFixed(1)} sn`,
      x + width / 2,
      y + 10
    );

    const n = activePlayerIds.length;
    const availH = height - headerH - 16;
    const rowH = Math.min(82, availH / n);
    const startY = y + headerH + (availH - rowH * n) / 2;

    const perfectFrac = getPerfectWidth();
    const goodFrac = getGoodWidth();

    activePlayerIds.forEach((playerId, idx) => {
      const player = PLAYERS[playerId];
      const lane = lanes[playerId];
      const ry = startY + idx * rowH;
      const trackY = ry + 24;
      const trackH = Math.max(22, Math.min(34, rowH - 36));

      // Player name (with optional avatar)
      const avatar = avatars?.[playerId] ? `${avatars[playerId]} ` : '';
      ctx.fillStyle = headerInk;
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${avatar}${player.name.toUpperCase()}`, x + padX, trackY - 5);

      if (lane.lastFeedback) {
        const acc = Math.max(0, Math.round((1 - lane.lastError * 2) * 100));
        ctx.fillStyle = theme.isDark
          ? lane.lastFeedback.color
          : lane.lastFeedback.lightColor || headerInk;
        ctx.textAlign = 'right';
        ctx.fillText(`${lane.lastFeedback.text} (%${acc})`, x + padX + barW, trackY - 5);
      } else {
        ctx.fillStyle = mutedInk;
        ctx.textAlign = 'right';
        ctx.fillText('Durdurmak için dokun', x + padX + barW, trackY - 5);
      }

      // Bar background
      ctx.fillStyle = theme.isDark ? '#0B1120' : '#151B24';
      roundRect(ctx, x + padX, trackY, barW, trackH, 10);
      ctx.fill();
      ctx.strokeStyle =
        lane.perfectPulse > 0.05
          ? `rgba(250, 204, 21, ${(0.4 + lane.perfectPulse * 0.6).toFixed(2)})`
          : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = lane.perfectPulse > 0.05 ? 2.5 : 1.5;
      ctx.stroke();

      // Target zones centered at lane.targetCenter (amber good, green perfect)
      const targetX = x + padX + lane.targetCenter * barW;
      const goodW = barW * goodFrac;
      const perfectW = barW * perfectFrac;

      ctx.fillStyle = 'rgba(250, 204, 21, 0.26)';
      ctx.fillRect(targetX - goodW / 2, trackY + 2, goodW, trackH - 4);

      ctx.fillStyle = lane.perfectPulse > 0.05 ? 'rgba(253, 224, 71, 0.78)' : 'rgba(74, 222, 128, 0.6)';
      ctx.fillRect(targetX - perfectW / 2, trackY + 2, perfectW, trackH - 4);

      // Exact target center line
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(targetX - 1, trackY, 2, trackH);

      // Moving / locked cursor
      const cx = x + padX + lane.cursor * barW;
      if (lane.perfectPulse > 0.05) {
        ctx.save();
        ctx.globalAlpha = lane.perfectPulse * 0.7;
        ctx.strokeStyle = '#FDE047';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, trackY + trackH / 2, 10 + (1 - lane.perfectPulse) * 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = lane.stopped ? (lane.lastFeedback?.isPerfect ? '#FDE047' : '#FFFFFF') : player.colorBright;
      roundRect(ctx, cx - 5, trackY - 4, 10, trackH + 8, 5);
      ctx.fill();
      ctx.strokeStyle = lane.lastFeedback?.isPerfect ? '#F59E0B' : player.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Celebratory golden sparks around cursor on perfect hit
      for (const sp of sparks) {
        if (sp.playerId !== playerId) continue;
        const alpha = Math.max(0, 1 - sp.age / sp.maxAge);
        const sx = x + padX + sp.cursorNorm * barW + sp.dx;
        const sy = trackY + trackH / 2 + sp.dy;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sx, sy, sp.size * (0.35 + alpha * 0.65), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    });

    ctx.restore();
  }

  return {
    id: timingBarMeta.id,
    meta: timingBarMeta,
    lanes,
    sparks,
    get subRound() {
      return subRound;
    },
    get perfectWidth() {
      return getPerfectWidth();
    },
    get isFinished() {
      return isFinished;
    },
    getBotState,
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
