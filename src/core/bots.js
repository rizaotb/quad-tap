import { BOT_DIFFICULTIES } from './config.js';

export const BOT_PROFILES = Object.freeze({
  [BOT_DIFFICULTIES.EASY]: Object.freeze({
    tapRateMin: 2.6,
    tapRateMax: 4.0,
    timingErrorMax: 0.16,
    reactionDelay: 0.24,
    sumoAimError: 0.38,
    jumpLeadMargin: 0.24,
    sushiAimError: 0.13
  }),
  [BOT_DIFFICULTIES.MEDIUM]: Object.freeze({
    tapRateMin: 4.5,
    tapRateMax: 6.4,
    timingErrorMax: 0.08,
    reactionDelay: 0.13,
    sumoAimError: 0.2,
    jumpLeadMargin: 0.12,
    sushiAimError: 0.06
  }),
  [BOT_DIFFICULTIES.HARD]: Object.freeze({
    tapRateMin: 6.8,
    tapRateMax: 9.2,
    timingErrorMax: 0.032,
    reactionDelay: 0.05,
    sumoAimError: 0.08,
    jumpLeadMargin: 0.05,
    sushiAimError: 0.038
  })
});

export class BotController {
  constructor(difficulty = BOT_DIFFICULTIES.MEDIUM, rng = Math.random) {
    this.difficulty = BOT_PROFILES[difficulty] ? difficulty : BOT_DIFFICULTIES.MEDIUM;
    this.rng = rng;
    this.memory = new Map();
  }

  setDifficulty(difficulty) {
    if (BOT_PROFILES[difficulty]) {
      this.difficulty = difficulty;
    }
  }

  reset() {
    this.memory.clear();
  }

  getProfile() {
    return BOT_PROFILES[this.difficulty] || BOT_PROFILES[BOT_DIFFICULTIES.MEDIUM];
  }

  _getSlotMemory(playerId) {
    if (!this.memory.has(playerId)) {
      this.memory.set(playerId, {
        cooldown: 0.15 + this.rng() * 0.2,
        targetOffset: null,
        holding: false,
        holdTimer: 0,
        lastSubRound: -1
      });
    }
    return this.memory.get(playerId);
  }

  /**
   * Advances AI decisions for all bot players in the active mini-game.
   */
  update(game, botPlayerIds, dt, actions) {
    if (!game || !botPlayerIds || botPlayerIds.length === 0) return;
    const profile = this.getProfile();

    for (const playerId of botPlayerIds) {
      const mem = this._getSlotMemory(playerId);

      // Allow future mini-games (Sumo, Run Race) to supply custom bot hooks directly
      if (typeof game.stepBot === 'function') {
        game.stepBot(playerId, profile, mem, dt, actions, this.rng);
        continue;
      }

      if (game.id === 'tapRace') {
        this._stepTapGame(playerId, profile, mem, dt, actions, 1);
      } else if (game.id === 'timingBar') {
        this._stepTimingBar(game, playerId, profile, mem, dt, actions);
      }
    }
  }

  _stepTapGame(playerId, profile, mem, dt, actions, multiplier) {
    mem.cooldown -= dt;
    if (mem.cooldown <= 0) {
      actions.press(playerId);
      actions.release(playerId);
      const rate =
        (profile.tapRateMin + this.rng() * (profile.tapRateMax - profile.tapRateMin)) *
        Math.max(0.75, Math.min(1.25, multiplier));
      mem.cooldown = 1 / Math.max(1, rate);
    }
  }

  _stepTimingBar(game, playerId, profile, mem, dt, actions) {
    const state = game.getBotState ? game.getBotState(playerId) : null;
    if (!state || state.stopped) return;

    if (mem.lastSubRound !== state.subRound) {
      mem.lastSubRound = state.subRound;
      // Pick a desired stop position around center (0.5) within difficulty error band
      const err = (this.rng() * 2 - 1) * profile.timingErrorMax;
      mem.targetOffset = Math.max(0.08, Math.min(0.92, 0.5 + err));
      // Wait at least a short beat so bot doesn't instantly snap on frame 1
      mem.cooldown = 0.25 + profile.reactionDelay + this.rng() * 0.25;
    }

    if (mem.cooldown > 0) {
      mem.cooldown -= dt;
      return;
    }

    const dist = Math.abs(state.cursor - mem.targetOffset);
    if (dist <= Math.max(0.03, state.speed * dt * 1.4)) {
      actions.press(playerId);
      actions.release(playerId);
    }
  }
}
