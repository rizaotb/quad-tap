import { PLAYERS, THEMES } from '../core/config.js';
import { computeArenaRect } from './layout.js';

/**
 * Canvas renderer for the shared full-screen arena, live theme palettes,
 * universal arcade screen shake, pre-game Ready Check & countdown overlay,
 * and celebration confetti + sunburst rays.
 */
export class ArenaRenderer {
  constructor(canvas, themeId = 'peach') {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 600;
    this.height = 400;
    this.dpr = 1;
    this.confetti = [];
    this.themeId = THEMES[themeId] ? themeId : 'peach';
    this.shakeEnabled = true;
    this.shakeTimer = 0;
    this.shakeDuration = 0;
    this.shakeIntensity = 0;
    this.celebrationTime = 0;
  }

  setTheme(themeId) {
    if (THEMES[themeId]) {
      this.themeId = themeId;
    }
  }

  setShakeEnabled(enabled) {
    this.shakeEnabled = Boolean(enabled);
    if (!this.shakeEnabled) {
      this.shakeTimer = 0;
    }
  }

  getTheme() {
    return THEMES[this.themeId] || THEMES.peach;
  }

  shake(intensity = 8, duration = 0.22) {
    if (!this.shakeEnabled) return;
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  stepShake(dt) {
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      if (this.shakeTimer === 0) {
        this.shakeIntensity = 0;
        this.shakeDuration = 0;
      }
    }
  }

  resize() {
    const target = this.canvas.parentElement || this.canvas;
    const rect = target.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
  }

  getArena() {
    const rect = computeArenaRect(this.width, this.height);
    return {
      ...rect,
      theme: this.getTheme()
    };
  }

  clear() {
    const { ctx, width, height, dpr } = this;
    const theme = this.getTheme();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.08,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.78
    );
    grad.addColorStop(0, theme.canvasInner);
    grad.addColorStop(1, theme.canvasOuter);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  renderGame(game, overlayState = null, dt = 0.016, tensionTimeLeft = null) {
    this.resize();
    this.stepShake(dt);
    this.clear();

    const { ctx, dpr } = this;
    const arena = this.getArena();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Apply decaying screen shake offset during gameplay
    if (this.shakeTimer > 0 && this.shakeDuration > 0) {
      const mag = this.shakeIntensity * (this.shakeTimer / this.shakeDuration);
      const sx = (Math.random() * 2 - 1) * mag;
      const sy = (Math.random() * 2 - 1) * mag;
      ctx.translate(sx, sy);
    }

    if (game && typeof game.render === 'function') {
      game.render(ctx, arena);
    }

    ctx.restore();

    const overlayActive = Boolean(overlayState && overlayState.active);

    if (
      !overlayActive &&
      typeof tensionTimeLeft === 'number' &&
      tensionTimeLeft > 0 &&
      tensionTimeLeft <= 3.0
    ) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._renderTensionOverlay(ctx, tensionTimeLeft);
      ctx.restore();
    }

    if (overlayActive) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (overlayState.phase === 'ready') {
        this._renderReadyOverlay(ctx, arena, overlayState);
      } else {
        this._renderCountdownOverlay(ctx, arena, overlayState);
      }
      ctx.restore();
    }
  }

  _renderTensionOverlay(ctx, timeLeft) {
    const { width, height } = this;
    const sec = Math.max(1, Math.min(3, Math.ceil(timeLeft)));
    const frac = timeLeft - Math.floor(timeLeft);
    // Sharp beat pulse right as each second crosses 3.0 -> 2.0 -> 1.0
    const beat = Math.pow(frac, 1.85);
    const urgency = (3.2 - timeLeft) / 3.2;
    const edgeAlpha = Math.min(0.42, 0.12 + urgency * 0.14 + beat * 0.18);

    ctx.save();
    // Subtle crimson edge-glow border (keeps center arena 100% clear)
    const borderW = Math.max(8, Math.min(20, Math.min(width, height) * 0.028)) + beat * 5;
    const topGrad = ctx.createLinearGradient(0, 0, 0, borderW * 2.2);
    topGrad.addColorStop(0, `rgba(239, 68, 68, ${edgeAlpha.toFixed(3)})`);
    topGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, width, borderW * 2.2);

    const botGrad = ctx.createLinearGradient(0, height, 0, height - borderW * 2.2);
    botGrad.addColorStop(0, `rgba(239, 68, 68, ${edgeAlpha.toFixed(3)})`);
    botGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, height - borderW * 2.2, width, borderW * 2.2);

    const leftGrad = ctx.createLinearGradient(0, 0, borderW * 2.2, 0);
    leftGrad.addColorStop(0, `rgba(239, 68, 68, ${(edgeAlpha * 0.9).toFixed(3)})`);
    leftGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, 0, borderW * 2.2, height);

    const rightGrad = ctx.createLinearGradient(width, 0, width - borderW * 2.2, 0);
    rightGrad.addColorStop(0, `rgba(239, 68, 68, ${(edgeAlpha * 0.9).toFixed(3)})`);
    rightGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(width - borderW * 2.2, 0, borderW * 2.2, height);

    // Crisp animated border line
    ctx.strokeStyle = `rgba(255, 77, 109, ${(0.32 + beat * 0.45).toFixed(3)})`;
    ctx.lineWidth = 3 + beat * 2;
    ctx.strokeRect(1.5, 1.5, width - 3, height - 3);

    // Compact pulsing countdown pill anchored at bottom-center (clear of top HUD & timers)
    const pillScale = 1 + beat * 0.14;
    ctx.translate(width / 2, height - 22);
    ctx.scale(pillScale, pillScale);
    const pillW = 78;
    const pillH = 24;
    ctx.fillStyle = 'rgba(185, 28, 28, 0.9)';
    ctx.strokeStyle = 'rgba(254, 202, 202, 0.88)';
    ctx.lineWidth = 1.6;
    roundRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFF7F5';
    ctx.font = '900 12.5px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`⏱ SON ${sec}!`, 0, 0.5);

    ctx.restore();
  }

  _renderReadyOverlay(ctx, arena, rd) {
    const cx = arena.x + arena.width / 2;
    const cy = arena.y + arena.height / 2;
    const hasTag = Boolean(rd.controlTag);

    ctx.save();
    ctx.fillStyle = 'rgba(20, 14, 14, 0.82)';
    ctx.fillRect(0, 0, this.width, this.height);

    let yCursor = cy - (hasTag ? 106 : 92);

    if (rd.isDoubleRound) {
      ctx.fillStyle = '#FACC15';
      ctx.font = '900 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚡ FİNAL TURU • 2× PUAN! ⚡', cx, yCursor);
      yCursor += 28;
    }

    // Icon + Title
    ctx.fillStyle = rd.accent || '#F8FAFC';
    ctx.font = `900 ${Math.round(Math.max(22, Math.min(34, arena.width * 0.065)))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${rd.icon || ''} ${rd.title || ''}`.trim(), cx, yCursor);

    // 1-line rule
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `600 ${Math.round(Math.max(13, Math.min(17, arena.width * 0.032)))}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(rd.rule || '', cx, yCursor + 32);

    // Prominent control-type pill tag so new players grasp controls at a glance
    let chipY = yCursor + 68;
    if (hasTag) {
      const tagText = String(rd.controlTag);
      const tagFontPx = Math.round(Math.max(12, Math.min(14, arena.width * 0.028)));
      ctx.font = `900 ${tagFontPx}px system-ui, -apple-system, sans-serif`;
      const measured = ctx.measureText(tagText).width;
      const pillW = Math.min(arena.width - 36, Math.max(148, measured + 28));
      const pillH = 30;
      const pillY = yCursor + 52;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.strokeStyle = rd.accent || '#FACC15';
      ctx.lineWidth = 1.8;
      roundRect(ctx, cx - pillW / 2, pillY, pillW, pillH, 15);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagText, cx, pillY + pillH / 2 + 0.5);

      chipY = pillY + pillH + 18;
    }

    // Player ready chips
    const humans = rd.humanPlayers || [];
    const chipW = Math.min(120, Math.max(76, (arena.width - 40) / Math.max(1, humans.length) - 10));
    const totalW = humans.length * chipW + Math.max(0, humans.length - 1) * 10;
    const startX = cx - totalW / 2;

    const pulse = 0.5 + 0.5 * Math.sin((rd.elapsed || 0) * 5.2);

    humans.forEach((p, idx) => {
      const rx = startX + idx * (chipW + 10);
      const isReady = Boolean(rd.readyMap?.[p.id]);
      ctx.fillStyle = isReady
        ? 'rgba(74, 222, 128, 0.25)'
        : `rgba(255, 255, 255, ${(0.07 + pulse * 0.06).toFixed(3)})`;
      ctx.strokeStyle = isReady ? '#4ADE80' : p.color;
      ctx.lineWidth = isReady ? 2.5 : 2 + pulse * 1.1;
      roundRect(ctx, rx, chipY, chipW, 64, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.avatar || '🙂', rx + chipW / 2, chipY + 22);

      ctx.fillStyle = isReady ? '#4ADE80' : '#F8FAFC';
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.fillText(isReady ? 'HAZIR ✓' : `${p.keyLabel} / DOKUN`, rx + chipW / 2, chipY + 48);
    });

    const readyCount = humans.filter((p) => Boolean(rd.readyMap?.[p.id])).length;
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillText(
      `Herkes butonuna dokununca başlar (${readyCount}/${humans.length} hazır)`,
      cx,
      chipY + 86
    );

    ctx.restore();
  }

  _renderCountdownOverlay(ctx, arena, cd) {
    const cx = arena.x + arena.width / 2;
    const cy = arena.y + arena.height / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(20, 14, 14, 0.78)';
    ctx.fillRect(0, 0, this.width, this.height);

    if (cd.isDoubleRound) {
      ctx.fillStyle = '#FACC15';
      ctx.font = '900 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚡ FİNAL TURU • 2× PUAN! ⚡', cx, cy - 100);
    }

    ctx.fillStyle = cd.accent || '#F8FAFC';
    ctx.font = `900 ${Math.round(Math.max(22, Math.min(34, arena.width * 0.065)))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${cd.icon || ''} ${cd.title || ''}`.trim(), cx, cy - 66);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = `600 ${Math.round(Math.max(13, Math.min(18, arena.width * 0.032)))}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(cd.rule || '', cx, cy - 28);

    const scale = 1 + (1 - cd.stepProgress) * 0.25;
    ctx.save();
    ctx.translate(cx, cy + 36);
    ctx.scale(scale, scale);
    ctx.fillStyle = cd.label === 'BAŞLA!' ? '#4ADE80' : '#F8FAFC';
    ctx.font = `900 ${Math.round(Math.max(46, Math.min(76, arena.height * 0.18)))}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(cd.label, 0, 0);
    ctx.restore();

    ctx.restore();
  }

  spawnConfetti(winnerColor) {
    this.celebrationTime = 0;
    this.confetti = [];
    const palette = [winnerColor, '#FF4D6D', '#38BDF8', '#4ADE80', '#FACC15', '#FFFFFF'];
    for (let i = 0; i < 95; i += 1) {
      const radial = i < 36;
      const ang = (i / 36) * Math.PI * 2 + Math.random() * 0.25;
      const spd = 110 + Math.random() * 210;
      this.confetti.push({
        x: radial ? this.width / 2 : Math.random() * this.width,
        y: radial ? this.height * 0.36 : -20 - Math.random() * 200,
        vx: radial ? Math.cos(ang) * spd : (Math.random() - 0.5) * 95,
        vy: radial ? Math.sin(ang) * spd - 40 : 95 + Math.random() * 145,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 9,
        size: 6 + Math.random() * 7,
        color: palette[i % palette.length],
        shape: i % 3
      });
    }
  }

  renderConfetti(dt, winnerColor = '#FACC15') {
    this.resize();
    this.clear();
    this.celebrationTime += dt;
    const { ctx, dpr, width, height } = this;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle rotating celebratory sunburst rays behind the center champion button
    const cx = width / 2;
    const cy = height * 0.34;
    const rayCount = 14;
    const rayR = Math.hypot(width, height) * 0.65;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.celebrationTime * 0.28);
    for (let i = 0; i < rayCount; i += 1) {
      const a0 = (i / rayCount) * Math.PI * 2;
      const a1 = a0 + Math.PI / rayCount;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, rayR, a0, a1);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? `${winnerColor}22` : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
    }
    ctx.restore();

    // Confetti & sparkles
    for (const p of this.confetti) {
      p.vy += 120 * dt;
      p.vx *= Math.exp(-0.6 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      if (p.y > height + 24) {
        p.y = -16;
        p.x = Math.random() * width;
        p.vx = (Math.random() - 0.5) * 90;
        p.vy = 90 + Math.random() * 120;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 1) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

export function getPlayerColor(playerId) {
  return PLAYERS[playerId]?.color || '#F8FAFC';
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
