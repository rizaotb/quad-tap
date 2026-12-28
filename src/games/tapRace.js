import { PLAYERS } from '../core/config.js';

export const tapRaceMeta = Object.freeze({
  id: 'tapRace',
  name: 'En Hızlı Dokunma',
  icon: '👆',
  shortRule: '10 sn en çok dokun! Kırmızı tuzakta dur, son 3 sn 2×!',
  badge: 'REFLEKS',
  accent: '#FF4D6D',
  durationSeconds: 10
});

const FEVER_DURATION = 3.0;
const TRAP_START = 3.5;
const TRAP_DURATION = 1.5;
const TRAP_END = TRAP_START + TRAP_DURATION;
const TRAP_WARN_DURATION = 0.6;
const TRAP_WARN_START = TRAP_START - TRAP_WARN_DURATION;
const TRAP_PENALTY = 3;

const GOLD_SPARK_COLORS = ['#FDE047', '#FACC15', '#FEF08A', '#F59E0B', '#FFFFFF'];
const RED_SPARK_COLORS = ['#FF4D6D', '#EF4444', '#FCA5A5', '#DC2626'];

export function createTapRace({
  activePlayerIds,
  audio = null,
  effects = null,
  avatars = null,
  rng = Math.random,
  durationSeconds = tapRaceMeta.durationSeconds
}) {
  const counts = {};
  const pulses = {};
  const penaltyFlashes = {};
  const ripples = [];
  const sparks = [];
  const popups = [];

  for (const id of activePlayerIds) {
    counts[id] = 0;
    pulses[id] = 0;
    penaltyFlashes[id] = 0;
  }

  const feverEnabled = durationSeconds >= 5;
  const trapEnabled = durationSeconds >= 7;

  let timeLeft = durationSeconds;
  let elapsed = 0;
  let isFinished = false;
  let arenaTrapFlash = 0;
  let feverAmbientTimer = 0;

  function getIsTrapWarning() {
    return !isFinished && trapEnabled && elapsed >= TRAP_WARN_START && elapsed < TRAP_START;
  }

  function getIsTrapActive() {
    return !isFinished && trapEnabled && elapsed >= TRAP_START && elapsed < TRAP_END;
  }

  function getIsFeverActive() {
    return !isFinished && feverEnabled && timeLeft <= FEVER_DURATION && !getIsTrapActive();
  }

  function spawnPlayerSparks(playerId, count, palette, speedScale = 1) {
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI * 0.15 - rng() * Math.PI * 0.7;
      const speed = (55 + rng() * 95) * speedScale;
      sparks.push({
        playerId,
        dx: (rng() - 0.5) * 28,
        dy: 0,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.5 + rng() * 3.2,
        color: palette[Math.floor(rng() * palette.length)],
        age: 0,
        maxAge: 0.35 + rng() * 0.25
      });
    }
  }

  function onPress(playerId) {
    if (isFinished || counts[playerId] === undefined) return;

    if (getIsTrapActive()) {
      counts[playerId] = Math.max(0, counts[playerId] - TRAP_PENALTY);
      penaltyFlashes[playerId] = 1;
      arenaTrapFlash = 1;
      popups.push({
        playerId,
        text: `-${TRAP_PENALTY}`,
        color: '#EF4444',
        age: 0,
        maxAge: 0.65
      });
      spawnPlayerSparks(playerId, 7, RED_SPARK_COLORS, 1.1);
      audio?.playBump?.();
      effects?.shake?.(6, 0.16);
      return;
    }

    const fever = getIsFeverActive();
    const delta = fever ? 2 : 1;
    counts[playerId] += delta;
    pulses[playerId] = 1;
    ripples.push({ playerId, age: 0, maxAge: 0.35, fever });

    if (fever) {
      popups.push({
        playerId,
        text: '+2',
        color: '#FACC15',
        age: 0,
        maxAge: 0.55
      });
      spawnPlayerSparks(playerId, 6, GOLD_SPARK_COLORS, 1.0);
    }

    audio?.playTap?.(playerId);
  }

  function onRelease() {}

  function update(dt) {
    if (isFinished) return;
    elapsed += dt;
    timeLeft = Math.max(0, durationSeconds - elapsed);
    arenaTrapFlash = Math.max(0, arenaTrapFlash - dt * 3.8);

    for (const id of activePlayerIds) {
      pulses[id] = Math.max(0, pulses[id] - dt * 6);
      penaltyFlashes[id] = Math.max(0, penaltyFlashes[id] - dt * 3.5);
    }

    for (let i = ripples.length - 1; i >= 0; i -= 1) {
      ripples[i].age += dt;
      if (ripples[i].age >= ripples[i].maxAge) {
        ripples.splice(i, 1);
      }
    }

    for (let i = popups.length - 1; i >= 0; i -= 1) {
      popups[i].age += dt;
      if (popups[i].age >= popups[i].maxAge) {
        popups.splice(i, 1);
      }
    }

    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const sp = sparks[i];
      sp.age += dt;
      sp.dx += sp.vx * dt;
      sp.dy += sp.vy * dt;
      sp.vy += 190 * dt;
      if (sp.age >= sp.maxAge) {
        sparks.splice(i, 1);
      }
    }

    if (getIsFeverActive()) {
      feverAmbientTimer -= dt;
      if (feverAmbientTimer <= 0 && sparks.length < 48) {
        feverAmbientTimer = 0.08;
        const pid = activePlayerIds[Math.floor(rng() * activePlayerIds.length)];
        spawnPlayerSparks(pid, 2, GOLD_SPARK_COLORS, 0.7);
      }
    }

    if (timeLeft <= 0) {
      isFinished = true;
    }
  }

  function stepBot(playerId, profile, mem, dt, actions, botRng = rng) {
    if (isFinished || counts[playerId] === undefined) return;

    if (getIsTrapActive()) {
      if (!mem.trapEntered) {
        mem.trapEntered = true;
        // Hard bots stop cleanly; Easy bots occasionally slip up during Red Trap
        const slipChance =
          profile.reactionDelay <= 0.08
            ? 0
            : profile.reactionDelay <= 0.18
              ? 0.16
              : 0.55;
        mem.willSlipInTrap = botRng() < slipChance;
        mem.trapSlipCooldown = 0.22 + botRng() * 0.45;
      }
      if (mem.willSlipInTrap) {
        mem.trapSlipCooldown -= dt;
        if (mem.trapSlipCooldown <= 0) {
          actions.press(playerId);
          actions.release(playerId);
          mem.willSlipInTrap = false;
        }
      }
      return;
    }

    mem.trapEntered = false;
    mem.willSlipInTrap = false;

    mem.cooldown -= dt;
    if (mem.cooldown <= 0) {
      actions.press(playerId);
      actions.release(playerId);
      const baseRate =
        profile.tapRateMin + botRng() * (profile.tapRateMax - profile.tapRateMin);
      const feverBoost = getIsFeverActive() ? 1.22 : 1.0;
      mem.cooldown = 1 / Math.max(1, baseRate * feverBoost);
    }
  }

  function getResult() {
    return {
      higherIsBetter: true,
      entries: activePlayerIds.map((playerId) => ({
        playerId,
        score: counts[playerId],
        metricLabel: `${counts[playerId]} dokunuş`
      }))
    };
  }

  function render(ctx, arena) {
    const { x, y, width, height } = arena;
    const theme = arena.theme || {};
    const headerInk = theme.headerInk || '#2B1813';
    const headerUrgent = theme.headerUrgent || '#B91C1C';
    const mutedInk = theme.mutedInk || '#5C3A31';
    const trackBg = theme.trackBg || 'rgba(43, 24, 19, 0.18)';

    const trapWarn = getIsTrapWarning();
    const trapActive = getIsTrapActive();
    const feverActive = getIsFeverActive();
    const hasBanner = trapWarn || trapActive || feverActive;

    const padX = Math.max(16, width * 0.06);
    const headerH = Math.max(hasBanner ? 74 : 50, height * (hasBanner ? 0.2 : 0.14));
    const barAreaTop = y + headerH + 6;
    const barAreaH = Math.max(80, height - headerH - 30);

    // Timer header bar
    const progress = Math.max(0, Math.min(1, timeLeft / durationSeconds));
    const timerW = width - padX * 2;
    const timerY = y + 10;
    ctx.save();

    // Subtle red trap / flash vignette over arena
    if (trapActive || arenaTrapFlash > 0.01) {
      const pulse = 0.08 + Math.sin(elapsed * 16) * 0.04;
      const alpha = Math.min(0.32, (trapActive ? pulse : 0) + arenaTrapFlash * 0.24);
      ctx.fillStyle = `rgba(220, 38, 38, ${alpha.toFixed(3)})`;
      roundRect(ctx, x + 4, y + 4, width - 8, height - 8, 16);
      ctx.fill();
    } else if (feverActive) {
      const shimmer = 0.06 + Math.sin(elapsed * 10) * 0.03;
      ctx.fillStyle = `rgba(250, 204, 21, ${shimmer.toFixed(3)})`;
      roundRect(ctx, x + 4, y + 4, width - 8, height - 8, 16);
      ctx.fill();
    }

    ctx.fillStyle = trackBg;
    roundRect(ctx, x + padX, timerY, timerW, 12, 6);
    ctx.fill();

    ctx.fillStyle = trapActive
      ? '#DC2626'
      : feverActive
        ? '#F59E0B'
        : timeLeft <= 2.5
          ? '#DC2626'
          : '#0284C7';
    roundRect(ctx, x + padX, timerY, timerW * progress, 12, 6);
    ctx.fill();

    ctx.fillStyle = trapActive || timeLeft <= 2.5 ? headerUrgent : headerInk;
    ctx.font = `800 ${Math.round(Math.max(18, Math.min(26, height * 0.056)))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${timeLeft.toFixed(1)} sn`, x + width / 2, timerY + 16);

    // Status banner (Red Trap, Trap Warning, or 2x Fever)
    if (hasBanner) {
      const bannerW = Math.min(width - padX * 2, 270);
      const bannerH = 26;
      const bannerX = x + (width - bannerW) / 2;
      const bannerY = timerY + 44;
      const bannerPulse = 0.92 + Math.sin(elapsed * 14) * 0.08;

      ctx.save();
      ctx.translate(x + width / 2, bannerY + bannerH / 2);
      ctx.scale(bannerPulse, bannerPulse);
      ctx.translate(-(x + width / 2), -(bannerY + bannerH / 2));

      if (trapActive) {
        ctx.fillStyle = '#DC2626';
        ctx.shadowColor = 'rgba(220, 38, 38, 0.65)';
        ctx.shadowBlur = 12;
        roundRect(ctx, bannerX, bannerY, bannerW, bannerH, 13);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '900 13px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🚫 DOKUNMA! (-3)', x + width / 2, bannerY + bannerH / 2 + 0.5);
      } else if (trapWarn) {
        ctx.fillStyle = '#FACC15';
        ctx.shadowColor = 'rgba(250, 204, 21, 0.55)';
        ctx.shadowBlur = 10;
        roundRect(ctx, bannerX, bannerY, bannerW, bannerH, 13);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#1E1B18';
        ctx.font = '900 13px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⚠️ HAZIRLAN...', x + width / 2, bannerY + bannerH / 2 + 0.5);
      } else if (feverActive) {
        const feverGrad = ctx.createLinearGradient(bannerX, bannerY, bannerX + bannerW, bannerY);
        feverGrad.addColorStop(0, '#F59E0B');
        feverGrad.addColorStop(0.5, '#FDE047');
        feverGrad.addColorStop(1, '#F59E0B');
        ctx.fillStyle = feverGrad;
        ctx.shadowColor = 'rgba(250, 204, 21, 0.75)';
        ctx.shadowBlur = 14;
        roundRect(ctx, bannerX, bannerY, bannerW, bannerH, 13);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#2B1813';
        ctx.font = '900 13px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🔥 2× ATEŞLİ MOD!', x + width / 2, bannerY + bannerH / 2 + 0.5);
      }
      ctx.restore();
    }

    // Columns for each active player
    const n = activePlayerIds.length;
    const gap = Math.max(12, Math.min(28, width * 0.035));
    const colW = Math.min(120, (width - padX * 2 - gap * (n - 1)) / n);
    const totalColsW = colW * n + gap * (n - 1);
    const startX = x + (width - totalColsW) / 2;

    const maxCount = Math.max(20, ...activePlayerIds.map((id) => counts[id]));
    const leaderCount = Math.max(...activePlayerIds.map((id) => counts[id]));

    activePlayerIds.forEach((playerId, idx) => {
      const player = PLAYERS[playerId];
      const colX = startX + idx * (colW + gap);
      const count = counts[playerId];
      const fillRatio = Math.min(1, count / maxCount);
      const trackH = Math.max(54, barAreaH - 36);
      const trackY = barAreaTop + 26;

      // Track background
      ctx.fillStyle = '#151B24';
      roundRect(ctx, colX, trackY, colW, trackH, 14);
      ctx.fill();
      ctx.strokeStyle =
        penaltyFlashes[playerId] > 0.05
          ? `rgba(239, 68, 68, ${Math.min(1, 0.4 + penaltyFlashes[playerId] * 0.6).toFixed(2)})`
          : trapActive
            ? 'rgba(239, 68, 68, 0.7)'
            : feverActive
              ? 'rgba(250, 204, 21, 0.75)'
              : 'rgba(43, 24, 19, 0.25)';
      ctx.lineWidth = trapActive || feverActive || penaltyFlashes[playerId] > 0.05 ? 2.5 : 1.5;
      ctx.stroke();

      // Active fill
      const minFill = count > 0 ? Math.max(18, trackH * fillRatio) : 0;
      const fillH = Math.min(trackH, minFill + pulses[playerId] * 8);
      if (fillH > 0) {
        const fillY = trackY + trackH - fillH;
        const grad = ctx.createLinearGradient(colX, fillY, colX, trackY + trackH);
        grad.addColorStop(0, feverActive ? '#FDE047' : player.colorBright);
        grad.addColorStop(0.28, player.colorBright);
        grad.addColorStop(1, player.color);
        ctx.fillStyle = grad;
        roundRect(ctx, colX + 3, fillY + 2, colW - 6, Math.max(4, fillH - 4), 11);
        ctx.fill();
      }

      // Red penalty flash overlay on column
      if (penaltyFlashes[playerId] > 0.02) {
        ctx.fillStyle = `rgba(239, 68, 68, ${(penaltyFlashes[playerId] * 0.45).toFixed(3)})`;
        roundRect(ctx, colX, trackY, colW, trackH, 14);
        ctx.fill();
      }

      // Tap ripples on top of bar
      const topFillY = trackY + trackH - Math.max(16, fillH);
      for (const r of ripples) {
        if (r.playerId !== playerId) continue;
        const t = r.age / r.maxAge;
        const ry = topFillY - t * 24;
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = r.fever ? '#FDE047' : player.colorBright;
        ctx.lineWidth = r.fever ? 3 : 2.5;
        ctx.beginPath();
        ctx.arc(colX + colW / 2, ry, 8 + t * 22, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Sparks (golden fever / red trap)
      for (const sp of sparks) {
        if (sp.playerId !== playerId) continue;
        const alpha = Math.max(0, 1 - sp.age / sp.maxAge);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(colX + colW / 2 + sp.dx, topFillY + sp.dy, sp.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Floating +2 / -3 popups
      for (const p of popups) {
        if (p.playerId !== playerId) continue;
        const t = p.age / p.maxAge;
        ctx.globalAlpha = Math.max(0, 1 - t);
        ctx.fillStyle = p.color;
        ctx.font = '900 18px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.text, colX + colW / 2, topFillY - 12 - t * 28);
        ctx.globalAlpha = 1;
      }

      // Leader crown indicator
      if (leaderCount > 0 && count === leaderCount) {
        ctx.fillStyle = theme.isDark ? '#FDE047' : '#92400E';
        ctx.font = '800 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('★ LİDER', colX + colW / 2, trackY - 5);
      }

      // Tap count inside bar
      const scale = 1 + pulses[playerId] * 0.16;
      ctx.save();
      ctx.translate(colX + colW / 2, trackY + trackH / 2);
      ctx.scale(scale, scale);
      ctx.fillStyle = penaltyFlashes[playerId] > 0.2 ? '#FCA5A5' : '#FFFFFF';
      ctx.font = `900 ${Math.round(Math.max(22, Math.min(36, colW * 0.36)))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(count), 0, 0);
      ctx.restore();

      // Player label below column (with optional avatar)
      const avatar = avatars?.[playerId] ? `${avatars[playerId]} ` : '';
      ctx.fillStyle = headerInk || mutedInk;
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`${avatar}${player.name.toUpperCase()}`, colX + colW / 2, trackY + trackH + 8);
    });

    ctx.restore();
  }

  return {
    id: tapRaceMeta.id,
    meta: tapRaceMeta,
    get isFinished() {
      return isFinished;
    },
    get timeLeft() {
      return timeLeft;
    },
    get isTrapActive() {
      return getIsTrapActive();
    },
    get isTrapWarning() {
      return getIsTrapWarning();
    },
    get isFeverActive() {
      return getIsFeverActive();
    },
    counts,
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
