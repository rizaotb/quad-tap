import {
  DEFAULT_KEY_BINDINGS,
  GAME_CONTROL_TAGS,
  GAME_ICONS,
  PLAYERS,
  SLOT_MODES,
  applyPlayerColors,
  formatKeyCodeLabel,
  presetSlotsForPlayerCount
} from './core/config.js';
import {
  clearRecords,
  loadRecords,
  loadSettings,
  saveSettings,
  updateGameRecord
} from './core/storage.js';
import {
  buildCupSchedule,
  createCupState,
  getCurrentCupGameId,
  getCurrentCupParticipants,
  isFinalDoubleRound,
  recordCupRound
} from './core/cup.js';
import { InputManager } from './core/input.js';
import { BotController } from './core/bots.js';
import { SoundEngine } from './core/audio.js';
import { getAvailableGameIds, getMiniGameById } from './games/registry.js';
import { ArenaRenderer } from './ui/renderer.js';
import { MenuAnimator } from './ui/menuEffects.js';
import { ScreenController, cycleAvatar, nextSlotMode } from './ui/screens.js';

const COUNTDOWN_STEP_SECONDS = 0.5;
const COUNTDOWN_LABELS = ['3', '2', '1', 'BAŞLA!'];

class App {
  constructor() {
    this.settings = loadSettings();
    applyPlayerColors(this.settings.colorIndices);
    this.records = loadRecords();
    this.audio = new SoundEngine(this.settings.muted);
    this.bots = new BotController(this.settings.botDifficulty);

    this.screenState = 'home'; // 'home' | 'setupPlayers' | 'setupGames' | 'playing' | 'scoreboard' | 'champion'
    this.isPaused = false;
    this.selectedGames = buildCupSchedule(getAvailableGameIds(), this.settings.roundCount);
    this.lastPlayedSchedule = [...this.selectedGames];
    this.cupState = null;
    this.activeGame = null;
    this.currentParticipants = [];
    this.overlay = null; // Ready check or 3-2-1 countdown state
    this._lastUrgencySecond = null;
    this.lastFrameTime = performance.now();

    const canvas = document.getElementById('game-canvas');
    this.renderer = new ArenaRenderer(canvas, this.settings.theme);
    this.renderer.setShakeEnabled(this.settings.screenShake);

    const confettiCanvas = document.getElementById('champion-confetti-canvas');
    this.confettiRenderer = confettiCanvas
      ? new ArenaRenderer(confettiCanvas, this.settings.theme)
      : null;
    const menuBgCanvas = document.getElementById('menu-bg-canvas');
    this.menuAnimator = menuBgCanvas ? new MenuAnimator(menuBgCanvas) : null;

    this.screens = new ScreenController({
      onGoHome: () => this.goHome(),
      onOpenPlayersSetup: () => this.openPlayersSetup(),
      onOpenGamesSetup: () => this.openGamesSetup(),
      onOpenSettings: () => this.openSettings(),
      onOpenRecords: () => this.openRecords(),
      onSelectPlayerCount: (count) => this.selectPlayerCount(count),
      onCycleSlot: (playerId) => this.cycleSlot(playerId),
      onCycleAvatar: (playerId, delta) => this.changeAvatar(playerId, delta),
      onSelectPlayerColor: (playerId, colorIdx) => this.selectPlayerColor(playerId, colorIdx),
      onSelectDifficulty: (diff) => this.selectDifficulty(diff),
      onSelectPadSize: (size) => this.selectPadSize(size),
      onSelectRoundCount: (count) => this.selectRoundCount(count),
      onPickGame: (gameId) => this.pickGame(gameId),
      onRemovePickedGame: (idx) => this.removePickedGame(idx),
      onFillRandomGames: () => this.fillRandomGames(),
      onClearPickedGames: () => this.clearPickedGames(),
      onStartCup: () => this.startCup(),
      onReplayCup: () => this.startCup(this.lastPlayedSchedule),
      onToggleMute: () => this.toggleMute(),
      onSetMuted: (muted) => this.setMuted(muted),
      onSetScreenShake: (enabled) => this.setScreenShake(enabled),
      onSetReadyCheck: (enabled) => this.setReadyCheck(enabled),
      onSelectTheme: (themeId) => this.selectTheme(themeId),
      onToggleFullscreen: () => this.toggleFullscreen(),
      onTogglePause: () => this.togglePause(),
      onResumeGame: () => this.setPaused(false),
      onRestartRound: () => this.restartCurrentRound(),
      onEscapeKey: () => {
        if (this.screenState === 'playing') this.togglePause();
      },
      onNextRound: () => this.advanceFromScoreboard(),
      onRebindKey: (playerId, code) => this.rebindKey(playerId, code),
      onResetKeys: () => this.resetKeys(),
      onClearRecords: () => this.resetRecords(),
      onRebindStateChange: (listening) => {
        if (listening) this.input.setEnabled(false);
      }
    });

    this.input = new InputManager({
      keyBindings: this.settings.keyBindings,
      onPress: (playerId) => this.handlePlayerPress(playerId),
      onRelease: (playerId) => this.handlePlayerRelease(playerId)
    });

    this.input.attachKeyboard(window);
    this.input.attachCornerPads(this.screens.els.pads);

    // Celebratory micro-bursts when clicking menu buttons
    document.getElementById('app')?.addEventListener('pointerdown', (event) => {
      if (!this.menuAnimator) return;
      if (!['home', 'setupPlayers', 'setupGames'].includes(this.screenState)) return;
      const btn = event.target?.closest?.('button');
      if (!btn) return;
      const accent =
        getComputedStyle(btn).getPropertyValue('--player-color').trim() ||
        getComputedStyle(btn).getPropertyValue('--card-accent').trim() ||
        undefined;
      this.menuAnimator.burst(event.clientX, event.clientY, accent || undefined);
    });

    window.addEventListener('resize', () => {
      this.menuAnimator?.resize();
      if (this.screenState === 'playing') {
        this.screens.syncCornerPads({
          settings: this.settings,
          participantIds: this.currentParticipants,
          cupTotals: this.cupState?.totals || null,
          roundLabel: this.getRoundHudLabel()
        });
      }
    });

    this.screens.syncAll(this.settings, this.selectedGames, this.records);
    this.screens.showScreen('home');

    this._registerServiceWorker();
    requestAnimationFrame((ts) => this._loop(ts));
  }

  _registerServiceWorker() {
    try {
      if ('serviceWorker' in navigator && location.protocol !== 'file:') {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      }
    } catch {
      // Ignore in sandboxed iframe environments
    }
  }

  getActivePlayerIds() {
    const ids = [];
    this.settings.slots.forEach((mode, idx) => {
      if (mode !== SLOT_MODES.OFF) ids.push(idx);
    });
    return ids;
  }

  getHumanPlayerIds(participants) {
    return participants.filter((id) => this.settings.slots[id] === SLOT_MODES.HUMAN);
  }

  getBotPlayerIds(participants) {
    return participants.filter((id) => this.settings.slots[id] === SLOT_MODES.BOT);
  }

  persistSettings() {
    this.settings = saveSettings(this.settings);
    applyPlayerColors(this.settings.colorIndices);
    this.input.setKeyBindings(this.settings.keyBindings);
    this.bots.setDifficulty(this.settings.botDifficulty);
    this.audio.setMuted(this.settings.muted);
    this.renderer.setTheme(this.settings.theme);
    this.renderer.setShakeEnabled(this.settings.screenShake);
    this.confettiRenderer?.setTheme(this.settings.theme);
    this.screens.syncAll(this.settings, this.selectedGames, this.records);
  }

  goHome() {
    this.audio.playClick();
    this.setPaused(false);
    this.screens.closeSettingsModal();
    this.screens.closeRecordsModal();
    this.input.setEnabled(false);
    for (let i = 0; i < 4; i += 1) this.screens.setPadPressed(i, false);
    this.activeGame = null;
    this.overlay = null;
    this.screenState = 'home';
    this.screens.syncAll(this.settings, this.selectedGames, this.records);
    this.screens.showScreen('home');
    this.menuAnimator?.resize();
  }

  openPlayersSetup() {
    this.audio.playClick();
    this.screenState = 'setupPlayers';
    this.screens.syncPlayersSetup(this.settings);
    this.screens.showScreen('setupPlayers');
  }

  openGamesSetup() {
    if (this.getActivePlayerIds().length < 2) return;
    this.audio.playClick();
    // Keep selectedGames aligned to roundCount
    if (this.selectedGames.length > this.settings.roundCount) {
      this.selectedGames = this.selectedGames.slice(0, this.settings.roundCount);
    }
    this.screenState = 'setupGames';
    this.screens.syncGamesSetup(this.settings, this.selectedGames);
    this.screens.showScreen('setupGames');
  }

  openSettings() {
    this.audio.playClick();
    this.screens.syncSettingsModal(this.settings);
    this.screens.openSettingsModal();
  }

  openRecords() {
    this.audio.playClick();
    this.screens.renderRecordsList(this.records);
    this.screens.openRecordsModal();
  }

  resetRecords() {
    this.audio.playClick();
    this.records = clearRecords();
    this.screens.renderRecordsList(this.records);
  }

  selectPlayerCount(count) {
    this.audio.playClick();
    this.settings.slots = presetSlotsForPlayerCount(count);
    this.persistSettings();
  }

  cycleSlot(playerId) {
    this.audio.playClick();
    const next = [...this.settings.slots];
    next[playerId] = nextSlotMode(next[playerId]);
    this.settings.slots = next;
    const activeCount = next.filter((s) => s !== SLOT_MODES.OFF).length;
    if (activeCount >= 2) {
      this.persistSettings();
    } else {
      this.screens.syncPlayersSetup(this.settings);
    }
  }

  changeAvatar(playerId, delta) {
    this.audio.playClick();
    const next = [...this.settings.avatars];
    next[playerId] = cycleAvatar(next[playerId], delta);
    this.settings.avatars = next;
    this.persistSettings();
  }

  selectPlayerColor(playerId, colorIdx) {
    this.audio.playClick();
    const next = [...(this.settings.colorIndices || [0, 1, 2, 3])];
    const existingIdx = next.indexOf(colorIdx);
    if (existingIdx !== -1 && existingIdx !== playerId) {
      next[existingIdx] = next[playerId];
    }
    next[playerId] = colorIdx;
    this.settings.colorIndices = next;
    this.persistSettings();
  }

  selectDifficulty(diff) {
    this.audio.playClick();
    this.settings.botDifficulty = diff;
    this.persistSettings();
  }

  selectPadSize(size) {
    this.audio.playClick();
    this.settings.padSize = size;
    this.persistSettings();
  }

  selectRoundCount(count) {
    this.audio.playClick();
    this.settings.roundCount = count;
    if (this.selectedGames.length > count) {
      this.selectedGames = this.selectedGames.slice(0, count);
    }
    this.persistSettings();
  }

  pickGame(gameId) {
    if (this.selectedGames.length >= this.settings.roundCount) return;
    this.audio.playTap(this.selectedGames.length % 4);
    this.selectedGames = [...this.selectedGames, gameId];
    this.screens.syncGamesSetup(this.settings, this.selectedGames);
  }

  removePickedGame(index) {
    this.audio.playClick();
    this.selectedGames = this.selectedGames.filter((_, i) => i !== index);
    this.screens.syncGamesSetup(this.settings, this.selectedGames);
  }

  fillRandomGames() {
    this.audio.playScore();
    const target = this.settings.roundCount;
    const avail = getAvailableGameIds();
    if (this.selectedGames.length >= target) {
      this.selectedGames = buildCupSchedule(avail, target);
    } else {
      const needed = target - this.selectedGames.length;
      const fill = buildCupSchedule(avail, needed);
      this.selectedGames = [...this.selectedGames, ...fill];
    }
    this.screens.syncGamesSetup(this.settings, this.selectedGames);
  }

  clearPickedGames() {
    this.audio.playClick();
    this.selectedGames = [];
    this.screens.syncGamesSetup(this.settings, this.selectedGames);
  }

  toggleMute() {
    this.setMuted(!this.settings.muted);
  }

  setMuted(muted) {
    this.settings.muted = Boolean(muted);
    this.persistSettings();
    if (!this.settings.muted) this.audio.playClick();
  }

  setScreenShake(enabled) {
    this.settings.screenShake = Boolean(enabled);
    this.persistSettings();
    this.audio.playClick();
  }

  setReadyCheck(enabled) {
    this.settings.readyCheck = Boolean(enabled);
    this.persistSettings();
    this.audio.playClick();
  }

  selectTheme(themeId) {
    this.settings.theme = themeId;
    this.persistSettings();
    this.audio.playClick();
  }

  toggleFullscreen() {
    this.audio.playClick();
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch?.(() => {});
      } else {
        document.documentElement.requestFullscreen?.().catch?.(() => {});
      }
    } catch {
      // Ignore when blocked by iframe sandbox permissions
    }
  }

  togglePause() {
    if (this.screenState !== 'playing') return;
    this.setPaused(!this.isPaused);
  }

  setPaused(paused) {
    this.isPaused = Boolean(paused);
    this.screens.setPauseModalOpen(this.isPaused);
    if (this.isPaused) {
      this.input.setEnabled(false);
    } else if (this.screenState === 'playing') {
      const allowInput = !this.overlay?.active || this.overlay.phase === 'ready';
      this.input.setEnabled(allowInput);
    }
  }

  restartCurrentRound() {
    this.audio.playClick();
    this.setPaused(false);
    this.launchCurrentGame();
  }

  rebindKey(playerId, code) {
    const nextKeys = [...this.settings.keyBindings];
    const existingIdx = nextKeys.indexOf(code);
    if (existingIdx !== -1 && existingIdx !== playerId) {
      nextKeys[existingIdx] = nextKeys[playerId];
    }
    nextKeys[playerId] = code;
    this.settings.keyBindings = nextKeys;
    this.persistSettings();
    this.audio.playClick();
  }

  resetKeys() {
    this.settings.keyBindings = [...DEFAULT_KEY_BINDINGS];
    this.persistSettings();
    this.audio.playClick();
  }

  startCup(explicitSchedule = null) {
    const activeIds = this.getActivePlayerIds();
    if (activeIds.length < 2) return;
    this.audio.unlock();
    this.audio.playClick();

    const availableGameIds = getAvailableGameIds();
    const targetRounds = this.settings.roundCount;

    let schedule;
    if (Array.isArray(explicitSchedule) && explicitSchedule.length > 0) {
      schedule = [...explicitSchedule];
    } else if (this.selectedGames.length === targetRounds) {
      schedule = [...this.selectedGames];
    } else {
      const remaining = targetRounds - this.selectedGames.length;
      const fill = buildCupSchedule(availableGameIds, remaining);
      schedule = [...this.selectedGames, ...fill];
      this.selectedGames = [...schedule];
    }

    this.lastPlayedSchedule = [...schedule];
    this.cupState = createCupState({
      activePlayerIds: activeIds,
      availableGameIds,
      totalRounds: schedule.length,
      customSchedule: schedule,
      finalRoundDouble: true
    });
    this.launchCurrentGame();
  }

  getRoundHudLabel() {
    const gameMeta = this.activeGame?.meta;
    if (!gameMeta || !this.cupState) return '';
    const icon = gameMeta.icon || GAME_ICONS[gameMeta.id] || '';
    if (this.cupState.status === 'tiebreaker') {
      return `⚡ ANİ ÖLÜM • ${icon} ${gameMeta.name}`;
    }
    const doubleTag = isFinalDoubleRound(this.cupState) ? ' • 2× FİNAL' : '';
    return `Tur ${this.cupState.roundIndex + 1}/${this.cupState.totalRounds}${doubleTag} • ${icon} ${gameMeta.name}`;
  }

  launchCurrentGame() {
    const gameId = getCurrentCupGameId(this.cupState);
    const entry = getMiniGameById(gameId);
    if (!entry) {
      this.goHome();
      return;
    }

    const participants = getCurrentCupParticipants(this.cupState);
    this.currentParticipants = participants;
    this.isPaused = false;
    this._lastUrgencySecond = null;
    this.screens.setPauseModalOpen(false);
    this.bots.reset();

    const effects = {
      shake: (intensity, duration) => this.renderer.shake(intensity, duration)
    };

    this.activeGame = entry.create({
      activePlayerIds: participants,
      audio: this.audio,
      effects,
      avatars: this.settings.avatars
    });

    const humans = this.getHumanPlayerIds(participants);
    const useReady = Boolean(this.settings.readyCheck) && humans.length > 0;
    const isDouble = isFinalDoubleRound(this.cupState);
    const icon = entry.icon || GAME_ICONS[entry.id] || '';
    const controlTag = GAME_CONTROL_TAGS[entry.id] || '';

    if (useReady) {
      this.overlay = {
        active: true,
        phase: 'ready',
        isDoubleRound: isDouble,
        icon,
        controlTag,
        title: entry.name,
        rule: entry.shortRule,
        accent: entry.accent,
        humanPlayers: humans.map((id) => ({
          id,
          color: PLAYERS[id].color,
          avatar: this.settings.avatars[id] || '🙂',
          keyLabel: formatKeyCodeLabel(this.settings.keyBindings[id])
        })),
        readyMap: {},
        elapsed: 0
      };
    } else {
      this._startCountdownOverlay(entry, isDouble, icon);
    }

    this.screenState = 'playing';
    this.screens.showScreen('play');
    this.screens.syncCornerPads({
      settings: this.settings,
      participantIds: participants,
      cupTotals: this.cupState.totals,
      roundLabel: this.getRoundHudLabel()
    });

    this.input.setPlayers(participants, humans);
    // During Ready phase, allow presses so humans can mark ready!
    this.input.setEnabled(useReady);
  }

  _startCountdownOverlay(entry, isDouble, icon) {
    this.overlay = {
      active: true,
      phase: 'countdown',
      isDoubleRound: isDouble,
      icon,
      elapsed: 0,
      lastStepIndex: -1,
      title: entry.name,
      rule: entry.shortRule,
      accent: entry.accent,
      label: COUNTDOWN_LABELS[0],
      stepProgress: 0
    };
    this.input.setEnabled(false);
  }

  handlePlayerPress(playerId) {
    if (this.screenState !== 'playing' || !this.activeGame || this.isPaused) return;

    if (this.overlay?.active) {
      if (this.overlay.phase === 'ready') {
        if (!this.overlay.readyMap[playerId]) {
          this.overlay.readyMap[playerId] = true;
          this.screens.setPadPressed(playerId, true);
          this.audio.playTap(playerId);
          setTimeout(() => this.screens.setPadPressed(playerId, false), 110);

          const allReady = this.overlay.humanPlayers.every((p) => this.overlay.readyMap[p.id]);
          if (allReady) {
            this._startCountdownOverlay(
              this.activeGame.meta,
              this.overlay.isDoubleRound,
              this.overlay.icon
            );
          }
        }
      }
      return;
    }

    this.screens.setPadPressed(playerId, true);
    this.activeGame.onPress(playerId);
  }

  handlePlayerRelease(playerId) {
    this.screens.setPadPressed(playerId, false);
    if (this.screenState !== 'playing' || !this.activeGame || this.isPaused) return;
    if (this.overlay?.active) return;
    this.activeGame.onRelease(playerId);
  }

  finishCurrentRound() {
    this.input.setEnabled(false);
    for (let i = 0; i < 4; i += 1) this.screens.setPadPressed(i, false);
    this.audio.playWin();

    const result = this.activeGame.getResult();
    const gameMeta = this.activeGame.meta;

    const { cupState, scoredEntries, lastRoundPoints, previousTotals, isDoubleRound } =
      recordCupRound(this.cupState, result);
    this.cupState = cupState;

    // Check & save local personal record for the round's #1 performer
    let isNewRecord = false;
    const topEntry = scoredEntries[0];
    if (topEntry && typeof topEntry.score === 'number') {
      const recRes = updateGameRecord(
        gameMeta.id,
        {
          score: topEntry.score,
          tieBreaker: topEntry.tieBreaker,
          metricLabel: topEntry.metricLabel,
          playerName: PLAYERS[topEntry.playerId]?.name || 'Oyuncu',
          avatar: this.settings.avatars[topEntry.playerId] || '🏆'
        },
        result.higherIsBetter !== false
      );
      this.records = recRes.records;
      isNewRecord = recRes.isNewRecord;
    }

    this.screenState = 'scoreboard';
    this.screens.renderScoreboard({
      gameMeta,
      scoredEntries,
      cupState,
      lastRoundPoints,
      previousTotals,
      isDoubleRound,
      isNewRecord,
      avatars: this.settings.avatars
    });
    this.screens.showScreen('scoreboard');
  }

  advanceFromScoreboard() {
    this.audio.playClick();
    if (!this.cupState) {
      this.goHome();
      return;
    }

    if (this.cupState.status === 'finished') {
      this.screenState = 'champion';
      const winner = PLAYERS[this.cupState.championId] || PLAYERS[0];
      this.screens.renderChampion(this.cupState, this.settings);
      this.screens.showScreen('champion');
      this.confettiRenderer?.resize();
      this.confettiRenderer?.spawnConfetti(winner.color);
      this.audio.playWin();
      return;
    }

    if (this.cupState.status === 'tiebreaker') {
      this.audio.playTiebreaker?.();
    }
    this.launchCurrentGame();
  }

  _updateOverlay(dt) {
    const ov = this.overlay;
    if (!ov || !ov.active) return;

    if (ov.phase === 'ready') {
      ov.elapsed = (ov.elapsed || 0) + dt;
      return;
    }

    ov.elapsed += dt;
    const totalDuration = COUNTDOWN_STEP_SECONDS * COUNTDOWN_LABELS.length;
    const stepIndex = Math.min(
      COUNTDOWN_LABELS.length - 1,
      Math.floor(ov.elapsed / COUNTDOWN_STEP_SECONDS)
    );
    ov.label = COUNTDOWN_LABELS[stepIndex];
    ov.stepProgress = (ov.elapsed % COUNTDOWN_STEP_SECONDS) / COUNTDOWN_STEP_SECONDS;

    if (stepIndex !== ov.lastStepIndex) {
      ov.lastStepIndex = stepIndex;
      if (stepIndex < 3) {
        this.audio.playCountdown(3 - stepIndex);
      } else {
        this.audio.playGo();
      }
    }

    if (ov.elapsed >= totalDuration) {
      ov.active = false;
      this.input.setEnabled(true);
    }
  }

  _loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (['home', 'setupPlayers', 'setupGames'].includes(this.screenState) && this.menuAnimator) {
      this.menuAnimator.render(dt);
    } else if (this.screenState === 'playing' && this.activeGame) {
      if (!this.isPaused) {
        if (this.overlay?.active) {
          this._updateOverlay(dt);
        } else {
          const botIds = this.getBotPlayerIds(this.currentParticipants);
          this.bots.update(this.activeGame, botIds, dt, {
            press: (id) => {
              this.screens.setPadPressed(id, true);
              this.activeGame.onPress(id);
            },
            release: (id) => {
              this.activeGame.onRelease(id);
              setTimeout(() => this.screens.setPadPressed(id, false), 65);
            }
          });

          this.activeGame.update(dt);
          if (this.activeGame.isFinished) {
            this._lastUrgencySecond = null;
            this.finishCurrentRound();
          } else {
            const rawLeft =
              typeof this.activeGame.timeLeft === 'number' && !this.activeGame.inHeatPause
                ? this.activeGame.timeLeft
                : null;
            if (rawLeft !== null && rawLeft > 0 && rawLeft <= 3.0) {
              const secBucket = Math.max(1, Math.min(3, Math.ceil(rawLeft)));
              if (secBucket !== this._lastUrgencySecond) {
                this._lastUrgencySecond = secBucket;
                this.audio.playUrgencyTick?.(secBucket);
              }
            } else {
              this._lastUrgencySecond = null;
            }
          }
        }
      }
      const tensionTimeLeft =
        !this.overlay?.active &&
        !this.activeGame.isFinished &&
        typeof this.activeGame.timeLeft === 'number' &&
        !this.activeGame.inHeatPause &&
        this.activeGame.timeLeft > 0 &&
        this.activeGame.timeLeft <= 3.0
          ? this.activeGame.timeLeft
          : null;
      this.renderer.renderGame(
        this.activeGame,
        this.overlay,
        this.isPaused ? 0 : dt,
        tensionTimeLeft
      );
    } else if (this.screenState === 'champion' && this.confettiRenderer) {
      const winner = PLAYERS[this.cupState?.championId] || PLAYERS[0];
      this.confettiRenderer.renderConfetti(dt, winner.color);
    }

    requestAnimationFrame((ts) => this._loop(ts));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__app234 = new App();
});
