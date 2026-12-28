import { PLAYERS } from '../core/config.js';

const PLAYER_COLORS = Object.freeze(
  PLAYERS.length >= 4
    ? PLAYERS.map((p) => p.color)
    : ['#FF4D6D', '#38BDF8', '#4ADE80', '#FACC15']
);

const SHAPE_TYPES = Object.freeze(['circle', 'squircle', 'chevron', 'star']);

// Three subtle depth parallax planes: far, mid, near
const DEPTH_LAYERS = Object.freeze([
  { scale: 1.55, speed: 12, alpha: 0.085, weight: 0.25 },
  { scale: 1.0, speed: 22, alpha: 0.145, weight: 0.45 },
  { scale: 0.68, speed: 34, alpha: 0.21, weight: 0.3 }
]);

const MAX_BURST_PARTICLES = 160;
const MAX_BURST_RINGS = 14;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function pickDepthLayer() {
  const r = Math.random();
  let acc = 0;
  for (let i = 0; i < DEPTH_LAYERS.length; i += 1) {
    acc += DEPTH_LAYERS[i].weight;
    if (r <= acc) return i;
  }
  return 1;
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Draw a rounded square centered at (0, 0) without requiring ctx.roundRect.
 */
function traceRoundedSquare(ctx, halfSize, radius) {
  const s = halfSize;
  const r = Math.min(radius, s);
  ctx.beginPath();
  ctx.moveTo(-s + r, -s);
  ctx.lineTo(s - r, -s);
  ctx.quadraticCurveTo(s, -s, s, -s + r);
  ctx.lineTo(s, s - r);
  ctx.quadraticCurveTo(s, s, s - r, s);
  ctx.lineTo(-s + r, s);
  ctx.quadraticCurveTo(-s, s, -s, s - r);
  ctx.lineTo(-s, -s + r);
  ctx.quadraticCurveTo(-s, -s, -s + r, -s);
  ctx.closePath();
}

/**
 * Draw a playful rounded 4-point arcade star centered at (0, 0).
 */
function traceSoftStar(ctx, outerR, innerR) {
  ctx.beginPath();
  for (let i = 0; i < 4; i += 1) {
    const a0 = (i * Math.PI) / 2;
    const aMid = a0 + Math.PI / 4;
    const aNext = a0 + Math.PI / 2;
    const x0 = Math.cos(a0) * outerR;
    const y0 = Math.sin(a0) * outerR;
    const cx = Math.cos(aMid) * innerR;
    const cy = Math.sin(aMid) * innerR;
    const x1 = Math.cos(aNext) * outerR;
    const y1 = Math.sin(aNext) * outerR;
    if (i === 0) ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
  }
  ctx.closePath();
}

/**
 * Ambient arcade background motion and tactile click burst animator
 * for the main menu (#menu-bg-canvas).
 */
export class MenuAnimator {
  constructor(canvas) {
    this.canvas = canvas || null;
    this.ctx =
      this.canvas && typeof this.canvas.getContext === 'function'
        ? this.canvas.getContext('2d')
        : null;

    this.width = 0;
    this.height = 0;
    this.dpr = 1;

    this.running = false;
    this._rafId = null;
    this._lastTime = 0;
    this._elapsed = 0;
    this._colorCursor = 0;

    this.tokens = [];
    this.bursts = [];
    this.rings = [];

    this._onWindowResize = () => this.resize();
    this._resizeAttached = false;

    if (this.canvas) {
      this.resize();
    }
  }

  resize() {
    if (!this.canvas) return;

    const rect =
      typeof this.canvas.getBoundingClientRect === 'function'
        ? this.canvas.getBoundingClientRect()
        : { width: 0, height: 0 };

    const fallbackW =
      (typeof window !== 'undefined' && window.innerWidth) || this.width || 800;
    const fallbackH =
      (typeof window !== 'undefined' && window.innerHeight) || this.height || 600;

    const w = Math.max(1, Math.floor(rect.width || fallbackW));
    const h = Math.max(1, Math.floor(rect.height || fallbackH));
    const dpr = Math.min(
      2,
      (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    );

    const changed = w !== this.width || h !== this.height || dpr !== this.dpr;
    if (changed) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }

    this._syncTokenCount();
  }

  _targetTokenCount() {
    const area = Math.max(1, this.width * this.height);
    return clamp(Math.round(area / 34000), 20, 42);
  }

  _syncTokenCount() {
    const target = this._targetTokenCount();
    while (this.tokens.length < target) {
      this.tokens.push(this._createToken(true));
    }
    if (this.tokens.length > target) {
      this.tokens.length = target;
    }
  }

  _createToken(scatterAcrossViewport = false) {
    const layerIdx = pickDepthLayer();
    const layer = DEPTH_LAYERS[layerIdx];
    const baseSize = randRange(11, 20) * layer.scale;
    const pad = baseSize * 2.2;
    const w = this.width || 800;
    const h = this.height || 600;

    const color = PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];
    const shape = SHAPE_TYPES[Math.floor(Math.random() * SHAPE_TYPES.length)];

    return {
      layer: layerIdx,
      shape,
      color,
      size: baseSize,
      x: randRange(-pad * 0.4, w + pad * 0.4),
      y: scatterAcrossViewport ? randRange(-pad, h + pad) : h + pad,
      vx: randRange(-9, 9) * (layer.speed / 22),
      vy: -randRange(layer.speed * 0.72, layer.speed * 1.28),
      rot: randRange(0, Math.PI * 2),
      vrot: randRange(-0.48, 0.48) * (layerIdx === 0 ? 0.65 : 1),
      swayAmp: randRange(8, 24) * (layerIdx === 2 ? 0.8 : 1.1),
      swayFreq: randRange(0.45, 1.05),
      pulseFreq: randRange(0.7, 1.5),
      phase: randRange(0, Math.PI * 2),
      baseAlpha: layer.alpha * randRange(0.82, 1.18),
      filled: shape === 'chevron' ? false : Math.random() < 0.62
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();

    if (typeof window !== 'undefined' && !this._resizeAttached) {
      window.addEventListener('resize', this._onWindowResize, { passive: true });
      this._resizeAttached = true;
    }

    this._lastTime =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    if (typeof requestAnimationFrame === 'function') {
      const tick = (now) => {
        if (!this.running) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
        this._lastTime = now;
        this.render(dt);
        this._rafId = requestAnimationFrame(tick);
      };
      this._rafId = requestAnimationFrame(tick);
    }
  }

  stop() {
    this.running = false;
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (typeof window !== 'undefined' && this._resizeAttached) {
      window.removeEventListener('resize', this._onWindowResize);
      this._resizeAttached = false;
    }
  }

  /**
   * Emit a celebratory tactile particle burst at viewport coordinates (clientX, clientY).
   */
  burst(clientX, clientY, color) {
    if (!this.canvas) return;
    if (this.width <= 0 || this.height <= 0) {
      this.resize();
    }

    const rect =
      typeof this.canvas.getBoundingClientRect === 'function'
        ? this.canvas.getBoundingClientRect()
        : { left: 0, top: 0 };

    const x =
      typeof clientX === 'number' && Number.isFinite(clientX)
        ? clientX - (rect.left || 0)
        : this.width * 0.5;
    const y =
      typeof clientY === 'number' && Number.isFinite(clientY)
        ? clientY - (rect.top || 0)
        : this.height * 0.5;

    let primaryColor = color;
    if (typeof primaryColor !== 'string' || !primaryColor.trim()) {
      primaryColor = PLAYER_COLORS[this._colorCursor % PLAYER_COLORS.length];
      this._colorCursor = (this._colorCursor + 1) % PLAYER_COLORS.length;
    }

    // Soft shockwave ring
    if (this.rings.length >= MAX_BURST_RINGS) {
      this.rings.shift();
    }
    this.rings.push({
      x,
      y,
      color: primaryColor,
      radius: 8,
      maxRadius: randRange(46, 66),
      age: 0,
      life: 0.36
    });

    // Tactile celebratory burst tokens
    const count = 18;
    for (let i = 0; i < count; i += 1) {
      const baseAngle = (i / count) * Math.PI * 2;
      const angle = baseAngle + randRange(-0.22, 0.22);
      const speed = randRange(95, 255);
      const roll = Math.random();
      const particleColor =
        roll < 0.66
          ? primaryColor
          : roll < 0.86
            ? '#F8FAFC'
            : PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];

      const particle = {
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - randRange(18, 52),
        size: randRange(4.2, 8.8),
        rot: randRange(0, Math.PI * 2),
        vrot: randRange(-7.5, 7.5),
        shape: SHAPE_TYPES[i % SHAPE_TYPES.length],
        color: particleColor,
        age: 0,
        life: randRange(0.42, 0.7)
      };

      if (this.bursts.length >= MAX_BURST_PARTICLES) {
        this.bursts.shift();
      }
      this.bursts.push(particle);
    }
  }

  render(dt = 1 / 60) {
    if (!this.ctx || !this.canvas) return;
    if (this.width <= 0 || this.height <= 0) {
      this.resize();
    }

    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0, 0.05);
    const motionScale = prefersReducedMotion() ? 0.25 : 1;
    this._elapsed += safeDt * motionScale;

    this._updateTokens(safeDt * motionScale);
    this._updateBursts(safeDt);

    const { ctx, dpr, width, height } = this;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Draw ambient tokens back-to-front by depth layer
    for (let layerIdx = 0; layerIdx < DEPTH_LAYERS.length; layerIdx += 1) {
      for (let i = 0; i < this.tokens.length; i += 1) {
        const token = this.tokens[i];
        if (token.layer !== layerIdx) continue;
        this._drawToken(ctx, token);
      }
    }

    // Draw celebratory click rings & burst particles on top
    this._drawRings(ctx);
    this._drawBursts(ctx);

    ctx.restore();
  }

  _updateTokens(dt) {
    const w = this.width;
    const h = this.height;

    for (let i = 0; i < this.tokens.length; i += 1) {
      const t = this.tokens[i];
      const pad = t.size * 2.4;

      t.x += (t.vx + Math.cos(this._elapsed * t.swayFreq + t.phase) * t.swayAmp * 0.35) * dt;
      t.y += t.vy * dt;
      t.rot += t.vrot * dt;

      if (t.y < -pad) {
        t.y = h + pad;
        t.x = randRange(-pad * 0.3, w + pad * 0.3);
      }
      if (t.x < -pad) {
        t.x = w + pad;
      } else if (t.x > w + pad) {
        t.x = -pad;
      }
    }
  }

  _updateBursts(dt) {
    const drag = Math.exp(-4.4 * dt);
    const gravity = 190;

    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i];
      r.age += dt;
      if (r.age >= r.life) {
        this.rings.splice(i, 1);
        continue;
      }
      const p = r.age / r.life;
      const eased = 1 - Math.pow(1 - p, 3);
      r.radius = 8 + (r.maxRadius - 8) * eased;
    }

    for (let i = this.bursts.length - 1; i >= 0; i -= 1) {
      const b = this.bursts[i];
      b.age += dt;
      if (b.age >= b.life) {
        this.bursts.splice(i, 1);
        continue;
      }
      b.vx *= drag;
      b.vy = b.vy * drag + gravity * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += b.vrot * dt;
    }
  }

  _edgeFade(token) {
    const margin = Math.max(48, token.size * 3.2);
    const fx = clamp(Math.min(token.x, this.width - token.x) / margin, 0, 1);
    const fy = clamp(Math.min(token.y, this.height - token.y) / margin, 0, 1);
    return Math.min(fx, fy);
  }

  _drawToken(ctx, t) {
    const edgeAlpha = this._edgeFade(t);
    if (edgeAlpha <= 0.005) return;

    const pulse = 0.88 + 0.12 * Math.sin(this._elapsed * t.pulseFreq + t.phase);
    const alpha = t.baseAlpha * edgeAlpha * pulse;

    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.rot);

    // Subtle depth aura behind larger/mid tokens (cheap radial halo, no shadowBlur)
    if (t.layer <= 1) {
      ctx.globalAlpha = alpha * 0.34;
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(0, 0, t.size * 1.45, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = alpha;
    this._drawShape(ctx, t.shape, t.size, t.color, t.filled, t.layer === 0 ? 2.4 : 2.0);
    ctx.restore();
  }

  _drawRings(ctx) {
    for (let i = 0; i < this.rings.length; i += 1) {
      const r = this.rings[i];
      const progress = clamp(r.age / r.life, 0, 1);
      const alpha = (1 - progress) * (1 - progress) * 0.55;
      if (alpha <= 0.005) continue;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(1.2, 3.2 * (1 - progress));
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawBursts(ctx) {
    for (let i = 0; i < this.bursts.length; i += 1) {
      const b = this.bursts[i];
      const progress = clamp(b.age / b.life, 0, 1);
      const easeOut = 1 - Math.pow(progress, 2);
      const scale = 0.4 + 0.75 * easeOut;

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.globalAlpha = easeOut * 0.92;
      this._drawShape(ctx, b.shape, b.size * scale, b.color, b.shape !== 'chevron', 2.2);
      ctx.restore();
    }
  }

  _drawShape(ctx, shape, size, color, filled, strokeWidth) {
    if (shape === 'circle') {
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.75, 0, Math.PI * 2);
      if (filled) {
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = strokeWidth;
        ctx.stroke();
      }
      return;
    }

    if (shape === 'squircle') {
      const half = size * 0.72;
      traceRoundedSquare(ctx, half, half * 0.42);
      if (filled) {
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = strokeWidth;
        ctx.stroke();
      }
      return;
    }

    if (shape === 'chevron') {
      const span = size * 0.7;
      ctx.beginPath();
      ctx.moveTo(-span, span * 0.35);
      ctx.lineTo(0, -span * 0.48);
      ctx.lineTo(span, span * 0.35);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2.2, size * 0.24);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      return;
    }

    // 'star'
    traceSoftStar(ctx, size * 0.9, size * 0.28);
    if (filled) {
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
    }
  }
}
