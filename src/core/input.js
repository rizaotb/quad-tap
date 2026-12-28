import { DEFAULT_KEY_BINDINGS } from './config.js';

/**
 * Unified multi-touch & keyboard input manager for 4 corner players.
 * Supports simultaneous multi-finger taps AND press-hold-release (e.g. Sumo charge).
 */
export class InputManager {
  constructor({
    keyBindings = [...DEFAULT_KEY_BINDINGS],
    onPress = null,
    onRelease = null
  } = {}) {
    this.keyBindings = [...keyBindings];
    this.onPress = onPress;
    this.onRelease = onRelease;

    this.enabled = false;
    this.activePlayerIds = new Set([0, 1, 2, 3]);
    this.humanPlayerIds = new Set([0, 1, 2, 3]);

    // Track per-player active sources ("key:KeyQ", "ptr:12", "bot")
    this.heldSources = [new Set(), new Set(), new Set(), new Set()];
    this.pointerToPlayer = new Map();

    this._keyDownHandler = this._handleKeyDown.bind(this);
    this._keyUpHandler = this._handleKeyUp.bind(this);
    this._blurHandler = this.releaseAll.bind(this);
    this._padCleanups = [];
  }

  setKeyBindings(bindings) {
    this.keyBindings = [...bindings];
  }

  setPlayers(activePlayerIds, humanPlayerIds) {
    this.activePlayerIds = new Set(activePlayerIds);
    this.humanPlayerIds = new Set(humanPlayerIds);
    this.releaseAll();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.releaseAll();
    }
  }

  isHeld(playerId) {
    return this.heldSources[playerId]?.size > 0;
  }

  getPlayerForKeyCode(code) {
    return this.keyBindings.indexOf(code);
  }

  attachKeyboard(target = globalThis?.window) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener('keydown', this._keyDownHandler);
    target.addEventListener('keyup', this._keyUpHandler);
    target.addEventListener('blur', this._blurHandler);
  }

  detachKeyboard(target = globalThis?.window) {
    if (!target || typeof target.removeEventListener !== 'function') return;
    target.removeEventListener('keydown', this._keyDownHandler);
    target.removeEventListener('keyup', this._keyUpHandler);
    target.removeEventListener('blur', this._blurHandler);
  }

  attachCornerPads(padElements) {
    this.detachCornerPads();
    padElements.forEach((el, playerId) => {
      if (!el) return;
      const onDown = (event) => {
        if (!this.enabled) return;
        if (!this.humanPlayerIds.has(playerId)) return;
        event.preventDefault();
        if (typeof el.setPointerCapture === 'function' && event.pointerId != null) {
          try {
            el.setPointerCapture(event.pointerId);
          } catch {
            // Ignore capture errors on synthetic events
          }
        }
        const pid = event.pointerId ?? 'mouse';
        this.pointerToPlayer.set(pid, playerId);
        this._pressSource(playerId, `ptr:${pid}`, 'touch');
      };

      const onUp = (event) => {
        const pid = event.pointerId ?? 'mouse';
        const mapped = this.pointerToPlayer.get(pid);
        const targetPlayer = mapped !== undefined ? mapped : playerId;
        this.pointerToPlayer.delete(pid);
        this._releaseSource(targetPlayer, `ptr:${pid}`, 'touch');
      };

      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
      el.addEventListener('lostpointercapture', onUp);

      this._padCleanups.push(() => {
        el.removeEventListener('pointerdown', onDown);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        el.removeEventListener('lostpointercapture', onUp);
      });
    });
  }

  detachCornerPads() {
    while (this._padCleanups.length > 0) {
      const cleanup = this._padCleanups.pop();
      cleanup();
    }
    this.pointerToPlayer.clear();
  }

  _handleKeyDown(event) {
    if (!this.enabled) return;
    if (event.repeat) return;
    const playerId = this.getPlayerForKeyCode(event.code);
    if (playerId === -1) return;
    if (!this.humanPlayerIds.has(playerId)) return;
    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    this._pressSource(playerId, `key:${event.code}`, 'keyboard');
  }

  _handleKeyUp(event) {
    const playerId = this.getPlayerForKeyCode(event.code);
    if (playerId === -1) return;
    this._releaseSource(playerId, `key:${event.code}`, 'keyboard');
  }

  triggerPress(playerId, source = 'programmatic') {
    if (!this.activePlayerIds.has(playerId)) return;
    this._pressSource(playerId, `prog:${source}`, source);
  }

  triggerRelease(playerId, source = 'programmatic') {
    this._releaseSource(playerId, `prog:${source}`, source);
  }

  _pressSource(playerId, token, source) {
    const set = this.heldSources[playerId];
    if (!set || set.has(token)) return;
    const wasHeld = set.size > 0;
    set.add(token);
    if (!wasHeld && typeof this.onPress === 'function') {
      this.onPress(playerId, source);
    }
  }

  _releaseSource(playerId, token, source) {
    const set = this.heldSources[playerId];
    if (!set || !set.has(token)) return;
    set.delete(token);
    if (set.size === 0 && typeof this.onRelease === 'function') {
      this.onRelease(playerId, source);
    }
  }

  releaseAll() {
    for (let playerId = 0; playerId < 4; playerId += 1) {
      const set = this.heldSources[playerId];
      if (set.size > 0) {
        set.clear();
        if (typeof this.onRelease === 'function') {
          this.onRelease(playerId, 'reset');
        }
      }
    }
    this.pointerToPlayer.clear();
  }
}
