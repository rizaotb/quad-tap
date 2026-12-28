import {
  AVATARS,
  BOT_DIFFICULTIES,
  BOT_DIFFICULTY_LABELS,
  COLOR_PALETTE,
  GAME_ICONS,
  PAD_SIZES,
  PLAYERS,
  ROUND_COUNT_OPTIONS,
  SLOT_MODES,
  SLOT_MODE_LABELS,
  THEMES,
  formatKeyCodeLabel
} from '../core/config.js';
import { buildStandings } from '../core/scoring.js';
import { computeCupAwards } from '../core/cup.js';
import { MINI_GAMES, getMiniGameById } from '../games/registry.js';
import { isPortraitViewport, shouldRotatePad } from './layout.js';

const SLOT_CYCLE = [SLOT_MODES.HUMAN, SLOT_MODES.BOT, SLOT_MODES.OFF];

export function nextSlotMode(current) {
  const idx = SLOT_CYCLE.indexOf(current);
  return SLOT_CYCLE[(idx + 1) % SLOT_CYCLE.length];
}

export function cycleAvatar(current, delta = 1) {
  const idx = AVATARS.indexOf(current);
  const start = idx === -1 ? 0 : idx;
  return AVATARS[(start + delta + AVATARS.length) % AVATARS.length];
}

export class ScreenController {
  constructor(callbacks) {
    this.cb = callbacks;
    this.rebindingPlayerId = null;

    this.screens = {
      home: document.getElementById('screen-home'),
      setupPlayers: document.getElementById('screen-setup-players'),
      setupGames: document.getElementById('screen-setup-games'),
      play: document.getElementById('screen-play'),
      scoreboard: document.getElementById('screen-scoreboard'),
      champion: document.getElementById('screen-champion')
    };

    this.els = {
      homeAvatarRow: document.getElementById('home-avatar-row'),
      btnHomeStart: document.getElementById('btn-home-start'),
      btnHomeRecords: document.getElementById('btn-home-records'),
      btnHomeSettings: document.getElementById('btn-home-settings'),
      btnFullscreenHome: document.getElementById('btn-fullscreen-home'),
      btnMuteHome: document.getElementById('btn-mute-home'),

      btnPlayersBack: document.getElementById('btn-players-back'),
      btnToGames: document.getElementById('btn-to-games'),
      countButtons: [2, 3, 4].map((n) => document.getElementById(`btn-count-${n}`)),
      slotCards: [0, 1, 2, 3].map((i) => document.getElementById(`slot-card-${i}`)),
      diffButtons: {
        [BOT_DIFFICULTIES.EASY]: document.getElementById('btn-diff-easy'),
        [BOT_DIFFICULTIES.MEDIUM]: document.getElementById('btn-diff-medium'),
        [BOT_DIFFICULTIES.HARD]: document.getElementById('btn-diff-hard')
      },
      slotWarning: document.getElementById('menu-slot-warning'),

      btnGamesBack: document.getElementById('btn-games-back'),
      roundButtons: Object.fromEntries(
        ROUND_COUNT_OPTIONS.map((n) => [n, document.getElementById(`btn-rounds-${n}`)])
      ),
      btnFillRandom: document.getElementById('btn-fill-random'),
      btnClearPicks: document.getElementById('btn-clear-picks'),
      picksStatus: document.getElementById('picks-status'),
      selectedRoundsBar: document.getElementById('selected-rounds-bar'),
      gameIconGrid: document.getElementById('game-icon-grid'),
      btnLaunchCup: document.getElementById('btn-launch-cup'),
      cupCtaTitle: document.getElementById('cup-cta-title'),
      cupCtaSub: document.getElementById('cup-cta-sub'),

      hudRoundLabel: document.getElementById('hud-round-label'),
      btnPauseGame: document.getElementById('btn-pause-game'),
      btnFullscreen: document.getElementById('btn-fullscreen'),
      btnMuteGame: document.getElementById('btn-mute-game'),
      btnExitMenu: document.getElementById('btn-exit-menu'),
      pads: [0, 1, 2, 3].map((i) => document.getElementById(`pad-${i}`)),

      sbSubtitle: document.getElementById('scoreboard-subtitle'),
      sbRecordPill: document.getElementById('scoreboard-record-pill'),
      sbTitle: document.getElementById('scoreboard-title'),
      sbRows: document.getElementById('scoreboard-rows'),
      btnNextRound: document.getElementById('btn-next-round'),
      btnScoreboardMenu: document.getElementById('btn-scoreboard-menu'),

      champHeroStage: document.getElementById('champion-hero-stage'),
      champBurstBg: document.getElementById('champion-burst-bg'),
      champFlyingPad: document.getElementById('champion-flying-pad'),
      champWinnerName: document.getElementById('champion-winner-name'),
      champAwards: document.getElementById('champion-awards'),
      champStandings: document.getElementById('champion-standings'),
      btnPlayAgain: document.getElementById('btn-play-again'),
      btnChampionMenu: document.getElementById('btn-champion-menu'),

      modalSettings: document.getElementById('modal-settings'),
      btnCloseSettings: document.getElementById('btn-close-settings'),
      btnDoneSettings: document.getElementById('btn-done-settings'),
      themeButtons: Object.fromEntries(
        Object.keys(THEMES).map((id) => [id, document.getElementById(`btn-theme-${id}`)])
      ),
      settingsDiffButtons: {
        [BOT_DIFFICULTIES.EASY]: document.getElementById('btn-set-diff-easy'),
        [BOT_DIFFICULTIES.MEDIUM]: document.getElementById('btn-set-diff-medium'),
        [BOT_DIFFICULTIES.HARD]: document.getElementById('btn-set-diff-hard')
      },
      padSizeButtons: {
        [PAD_SIZES.SMALL]: document.getElementById('btn-pad-small'),
        [PAD_SIZES.MEDIUM]: document.getElementById('btn-pad-medium'),
        [PAD_SIZES.LARGE]: document.getElementById('btn-pad-large')
      },
      toggleSound: document.getElementById('toggle-sound'),
      toggleShake: document.getElementById('toggle-shake'),
      toggleReady: document.getElementById('toggle-ready'),
      keyRebindList: document.getElementById('key-rebind-list'),
      btnResetKeys: document.getElementById('btn-reset-keys'),

      modalRecords: document.getElementById('modal-records'),
      btnCloseRecords: document.getElementById('btn-close-records'),
      btnDoneRecords: document.getElementById('btn-done-records'),
      btnClearRecords: document.getElementById('btn-clear-records'),
      recordsList: document.getElementById('records-list'),

      modalPause: document.getElementById('modal-pause'),
      btnPauseResume: document.getElementById('btn-pause-resume'),
      btnPauseRestart: document.getElementById('btn-pause-restart'),
      btnPauseSettings: document.getElementById('btn-pause-settings'),
      btnPauseMenu: document.getElementById('btn-pause-menu')
    };

    this._bindEvents();
  }

  _bindEvents() {
    this.els.btnHomeStart?.addEventListener('click', () => this.cb.onOpenPlayersSetup());
    this.els.btnHomeRecords?.addEventListener('click', () => this.cb.onOpenRecords());
    this.els.btnHomeSettings?.addEventListener('click', () => this.cb.onOpenSettings());
    this.els.btnFullscreenHome?.addEventListener('click', () => this.cb.onToggleFullscreen());
    this.els.btnMuteHome?.addEventListener('click', () => this.cb.onToggleMute());

    this.els.btnPlayersBack?.addEventListener('click', () => this.cb.onGoHome());
    this.els.btnToGames?.addEventListener('click', () => this.cb.onOpenGamesSetup());

    [2, 3, 4].forEach((count, idx) => {
      this.els.countButtons[idx]?.addEventListener('click', () => {
        this.cb.onSelectPlayerCount(count);
      });
    });

    Object.entries(this.els.diffButtons).forEach(([diff, btn]) => {
      btn?.addEventListener('click', () => this.cb.onSelectDifficulty(diff));
    });

    this.els.btnGamesBack?.addEventListener('click', () => this.cb.onOpenPlayersSetup());
    Object.entries(this.els.roundButtons).forEach(([countStr, btn]) => {
      btn?.addEventListener('click', () => this.cb.onSelectRoundCount(Number(countStr)));
    });
    this.els.btnFillRandom?.addEventListener('click', () => this.cb.onFillRandomGames());
    this.els.btnClearPicks?.addEventListener('click', () => this.cb.onClearPickedGames());
    this.els.btnLaunchCup?.addEventListener('click', () => this.cb.onStartCup());

    this.els.btnPauseGame?.addEventListener('click', () => this.cb.onTogglePause());
    this.els.btnFullscreen?.addEventListener('click', () => this.cb.onToggleFullscreen());
    this.els.btnMuteGame?.addEventListener('click', () => this.cb.onToggleMute());
    this.els.btnExitMenu?.addEventListener('click', () => this.cb.onGoHome());

    this.els.btnNextRound?.addEventListener('click', () => this.cb.onNextRound());
    this.els.btnScoreboardMenu?.addEventListener('click', () => this.cb.onGoHome());
    this.els.btnPlayAgain?.addEventListener('click', () => this.cb.onReplayCup());
    this.els.btnChampionMenu?.addEventListener('click', () => this.cb.onGoHome());

    // Settings modal
    this.els.btnCloseSettings?.addEventListener('click', () => this.closeSettingsModal());
    this.els.btnDoneSettings?.addEventListener('click', () => this.closeSettingsModal());
    Object.entries(this.els.themeButtons).forEach(([themeId, btn]) => {
      btn?.addEventListener('click', () => this.cb.onSelectTheme(themeId));
    });
    Object.entries(this.els.settingsDiffButtons).forEach(([diff, btn]) => {
      btn?.addEventListener('click', () => this.cb.onSelectDifficulty(diff));
    });
    Object.entries(this.els.padSizeButtons).forEach(([size, btn]) => {
      btn?.addEventListener('click', () => this.cb.onSelectPadSize?.(size));
    });
    this.els.toggleSound?.addEventListener('change', (e) => {
      this.cb.onSetMuted(!e.target.checked);
    });
    this.els.toggleShake?.addEventListener('change', (e) => {
      this.cb.onSetScreenShake(e.target.checked);
    });
    this.els.toggleReady?.addEventListener('change', (e) => {
      this.cb.onSetReadyCheck(e.target.checked);
    });
    this.els.btnResetKeys?.addEventListener('click', () => this.cb.onResetKeys());

    // Records modal
    this.els.btnCloseRecords?.addEventListener('click', () => this.closeRecordsModal());
    this.els.btnDoneRecords?.addEventListener('click', () => this.closeRecordsModal());
    this.els.btnClearRecords?.addEventListener('click', () => this.cb.onClearRecords());

    // Pause modal
    this.els.btnPauseResume?.addEventListener('click', () => this.cb.onResumeGame());
    this.els.btnPauseRestart?.addEventListener('click', () => this.cb.onRestartRound());
    this.els.btnPauseSettings?.addEventListener('click', () => this.cb.onOpenSettings());
    this.els.btnPauseMenu?.addEventListener('click', () => this.cb.onGoHome());

    window.addEventListener('keydown', (event) => {
      if (this.rebindingPlayerId !== null) {
        event.preventDefault();
        event.stopPropagation();
        if (event.code === 'Escape') {
          this.rebindingPlayerId = null;
          this.cb.onRebindStateChange(false);
          return;
        }
        const targetId = this.rebindingPlayerId;
        this.rebindingPlayerId = null;
        this.cb.onRebindKey(targetId, event.code);
        this.cb.onRebindStateChange(false);
        return;
      }

      if (event.code === 'Escape') {
        if (this.els.modalSettings?.classList.contains('is-open')) {
          this.closeSettingsModal();
        } else if (this.els.modalRecords?.classList.contains('is-open')) {
          this.closeRecordsModal();
        } else {
          this.cb.onEscapeKey?.();
        }
      }
    });
  }

  applyTheme(themeId) {
    const valid = THEMES[themeId] ? themeId : 'peach';
    document.documentElement.setAttribute('data-theme', valid);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', THEMES[valid].canvasOuter);
    }
  }

  applyPadSize(padSize) {
    const valid = Object.values(PAD_SIZES).includes(padSize) ? padSize : PAD_SIZES.MEDIUM;
    document.documentElement.setAttribute('data-pad-size', valid);
  }

  showScreen(name) {
    Object.entries(this.screens).forEach(([key, el]) => {
      if (!el) return;
      const active = key === name;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
  }

  syncAll(settings, selectedGames, records) {
    this.applyTheme(settings.theme);
    this.applyPadSize(settings.padSize);
    this.syncHome(settings);
    this.syncPlayersSetup(settings);
    this.syncGamesSetup(settings, selectedGames);
    this.syncSettingsModal(settings);
    this.renderRecordsList(records);
  }

  syncHome(settings) {
    if (this.els.homeAvatarRow) {
      this.els.homeAvatarRow.innerHTML = PLAYERS.map((p, i) => {
        const av = settings.avatars[i] || '🙂';
        return `<span class="home-avatar-chip" style="background:${p.color}">${av}</span>`;
      }).join('');
    }
    const muteIcon = settings.muted ? '🔇' : '🔊';
    if (this.els.btnMuteHome) this.els.btnMuteHome.textContent = muteIcon;
    if (this.els.btnMuteGame) this.els.btnMuteGame.textContent = muteIcon;
  }

  syncPlayersSetup(settings) {
    const activeCount = settings.slots.filter((s) => s !== SLOT_MODES.OFF).length;

    [2, 3, 4].forEach((count, idx) => {
      const btn = this.els.countButtons[idx];
      if (!btn) return;
      const matched = activeCount === count;
      btn.classList.toggle('is-selected', matched);
      btn.setAttribute('aria-pressed', matched ? 'true' : 'false');
    });

    Object.entries(this.els.diffButtons).forEach(([diff, btn]) => {
      if (!btn) return;
      const selected = settings.botDifficulty === diff;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.textContent = BOT_DIFFICULTY_LABELS[diff];
    });

    PLAYERS.forEach((player, i) => {
      const card = this.els.slotCards[i];
      if (!card) return;
      const mode = settings.slots[i];
      const avatar = settings.avatars[i] || '🙂';
      const keyLabel = formatKeyCodeLabel(settings.keyBindings[i]);

      const selectedColorIdx = settings.colorIndices?.[i] ?? i;
      const colorSwatchesHtml = COLOR_PALETTE.map(
        (c, cIdx) =>
          `<button type="button" class="color-dot-btn${cIdx === selectedColorIdx ? ' is-selected' : ''}" data-color-idx="${cIdx}" style="background:${c.color}" aria-label="${player.name} renk: ${c.name}" title="${c.name}"></button>`
      ).join('');

      card.dataset.mode = mode;
      card.style.setProperty('--player-color', player.color);
      card.style.setProperty('--player-dark', player.colorDark);
      card.innerHTML = `
        <div class="slot-card-header">
          <div class="slot-card-top">
            <span class="slot-swatch" style="background:${player.color}"></span>
            <span class="slot-name">${player.name}</span>
            <span class="slot-key">${keyLabel}</span>
          </div>
          <button type="button" id="slot-mode-${i}" class="slot-mode-btn">${SLOT_MODE_LABELS[mode]}</button>
        </div>
        <div class="avatar-picker-row">
          <button type="button" id="avatar-prev-${i}" class="avatar-nav-btn" aria-label="${player.name} önceki avatar">◀</button>
          <button type="button" id="avatar-pick-${i}" class="avatar-preview-btn" aria-label="${player.name} avatar değiştir">${avatar}</button>
          <button type="button" id="avatar-next-${i}" class="avatar-nav-btn" aria-label="${player.name} sonraki avatar">▶</button>
        </div>
        <div class="color-swatch-row">${colorSwatchesHtml}</div>
      `;

      card.querySelector(`#slot-mode-${i}`)?.addEventListener('click', () => this.cb.onCycleSlot(i));
      card.querySelector(`#avatar-prev-${i}`)?.addEventListener('click', () => this.cb.onCycleAvatar(i, -1));
      card.querySelector(`#avatar-pick-${i}`)?.addEventListener('click', () => this.cb.onCycleAvatar(i, 1));
      card.querySelector(`#avatar-next-${i}`)?.addEventListener('click', () => this.cb.onCycleAvatar(i, 1));
      card.querySelectorAll('.color-dot-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.cb.onSelectPlayerColor?.(i, Number(btn.dataset.colorIdx));
        });
      });
    });

    const valid = activeCount >= 2;
    if (this.els.slotWarning) this.els.slotWarning.hidden = valid;
    if (this.els.btnToGames) this.els.btnToGames.disabled = !valid;
  }

  syncGamesSetup(settings, selectedGames) {
    const targetRounds = settings.roundCount || 5;

    ROUND_COUNT_OPTIONS.forEach((n) => {
      const btn = this.els.roundButtons[n];
      if (!btn) return;
      const sel = targetRounds === n;
      btn.classList.toggle('is-selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });

    if (this.els.picksStatus) {
      this.els.picksStatus.textContent = `Seçilen Turlar: ${selectedGames.length} / ${targetRounds}`;
    }

    // Render selected round slots (1..N)
    if (this.els.selectedRoundsBar) {
      this.els.selectedRoundsBar.innerHTML = '';
      for (let i = 0; i < targetRounds; i += 1) {
        const gameId = selectedGames[i];
        const game = gameId ? getMiniGameById(gameId) : null;
        const slot = document.createElement('button');
        slot.type = 'button';
        slot.className = `round-slot${game ? ' is-filled' : ''}`;
        if (game) {
          slot.style.setProperty('--slot-accent', game.accent);
          slot.title = `Tur ${i + 1}: ${game.name} (çıkarmak için tıkla)`;
          slot.addEventListener('click', () => this.cb.onRemovePickedGame(i));
        } else {
          slot.disabled = true;
        }
        const icon = game ? game.icon || GAME_ICONS[game.id] || '🎮' : '?';
        const isLast = i === targetRounds - 1;
        slot.innerHTML = `
          <span class="round-slot-num">${i + 1}</span>
          <span class="round-slot-icon">${icon}</span>
          ${isLast ? '<span class="round-slot-2x">2×</span>' : ''}
        `;
        this.els.selectedRoundsBar.appendChild(slot);
      }
    }

    // Count picks per game
    const countsById = {};
    for (const id of selectedGames) {
      countsById[id] = (countsById[id] ?? 0) + 1;
    }
    const isFull = selectedGames.length >= targetRounds;

    if (this.els.gameIconGrid) {
      this.els.gameIconGrid.innerHTML = '';
      for (const game of MINI_GAMES) {
        const icon = game.icon || GAME_ICONS[game.id] || '🎮';
        const pickedCount = countsById[game.id] ?? 0;
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.id = `pick-game-${game.id}`;
        tile.className = `icon-game-tile${pickedCount > 0 ? ' is-picked' : ''}`;
        tile.style.setProperty('--card-accent', game.accent);
        tile.disabled = isFull;
        tile.title = game.shortRule;
        tile.innerHTML = `
          ${pickedCount > 0 ? `<span class="tile-count-pill">×${pickedCount}</span>` : ''}
          <span class="tile-icon">${icon}</span>
          <span class="tile-name">${game.name}</span>
          <span class="tile-badge">${game.badge}</span>
        `;
        tile.addEventListener('click', () => this.cb.onPickGame(game.id));
        this.els.gameIconGrid.appendChild(tile);
      }
    }

    const remaining = targetRounds - selectedGames.length;
    if (this.els.cupCtaTitle) {
      this.els.cupCtaTitle.textContent =
        remaining === 0
          ? `🏆 ${targetRounds} Turluk Cup Başlat!`
          : selectedGames.length === 0
            ? `🎲 Rastgele ${targetRounds} Turluk Cup Başlat`
            : `🏆 Kalan ${remaining} Turu Doldur & Başlat`;
    }
    if (this.els.cupCtaSub) {
      this.els.cupCtaSub.textContent =
        remaining === 0
          ? 'Seçtiğin oyun sırasıyla başla • Son tur 2× puan!'
          : 'İstediğin oyun simgesine tıklayabilir veya hemen rastgele başlatabilirsin';
    }
  }

  syncSettingsModal(settings) {
    Object.entries(this.els.themeButtons).forEach(([id, btn]) => {
      if (!btn) return;
      const sel = settings.theme === id;
      btn.classList.toggle('is-selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });

    Object.entries(this.els.settingsDiffButtons).forEach(([diff, btn]) => {
      if (!btn) return;
      const sel = settings.botDifficulty === diff;
      btn.classList.toggle('is-selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });

    Object.entries(this.els.padSizeButtons).forEach(([size, btn]) => {
      if (!btn) return;
      const sel = (settings.padSize || PAD_SIZES.MEDIUM) === size;
      btn.classList.toggle('is-selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });

    if (this.els.toggleSound) this.els.toggleSound.checked = !settings.muted;
    if (this.els.toggleShake) this.els.toggleShake.checked = Boolean(settings.screenShake);
    if (this.els.toggleReady) this.els.toggleReady.checked = Boolean(settings.readyCheck);

    this.renderKeysModalList(settings);
  }

  renderKeysModalList(settings) {
    const list = this.els.keyRebindList;
    if (!list) return;
    list.innerHTML = '';

    PLAYERS.forEach((player, i) => {
      const row = document.createElement('div');
      row.className = 'rebind-row';
      const isListening = this.rebindingPlayerId === i;
      const keyText = isListening ? 'Tuşa bas...' : formatKeyCodeLabel(settings.keyBindings[i]);
      const avatar = settings.avatars[i] || '🙂';

      row.innerHTML = `
        <div class="rebind-player">
          <span class="slot-swatch" style="background:${player.color}"></span>
          <span>${avatar} ${player.name}</span>
        </div>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `btn-rebind-${i}`;
      btn.className = `rebind-btn${isListening ? ' is-listening' : ''}`;
      btn.textContent = keyText;
      btn.addEventListener('click', () => {
        this.rebindingPlayerId = i;
        this.cb.onRebindStateChange(true);
        this.renderKeysModalList(settings);
      });
      row.appendChild(btn);
      list.appendChild(row);
    });
  }

  renderRecordsList(records) {
    const list = this.els.recordsList;
    if (!list) return;
    list.innerHTML = MINI_GAMES.map((game) => {
      const rec = records?.[game.id];
      const icon = game.icon || GAME_ICONS[game.id] || '🎮';
      const valHtml = rec
        ? `${rec.avatar} <strong>${rec.playerName}</strong> • ${rec.metricLabel}`
        : 'Henüz rekor yok';
      return `
        <div class="record-row">
          <div class="record-game">
            <span>${icon}</span>
            <span>${game.name}</span>
          </div>
          <div class="record-value">${valHtml}</div>
        </div>
      `;
    }).join('');
  }

  openSettingsModal() {
    this.els.modalSettings?.classList.add('is-open');
    this.els.modalSettings?.setAttribute('aria-hidden', 'false');
  }

  closeSettingsModal() {
    this.rebindingPlayerId = null;
    this.cb.onRebindStateChange(false);
    this.els.modalSettings?.classList.remove('is-open');
    this.els.modalSettings?.setAttribute('aria-hidden', 'true');
  }

  openRecordsModal() {
    this.els.modalRecords?.classList.add('is-open');
    this.els.modalRecords?.setAttribute('aria-hidden', 'false');
  }

  closeRecordsModal() {
    this.els.modalRecords?.classList.remove('is-open');
    this.els.modalRecords?.setAttribute('aria-hidden', 'true');
  }

  setPauseModalOpen(open) {
    this.els.modalPause?.classList.toggle('is-open', Boolean(open));
    this.els.modalPause?.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  syncCornerPads({ settings, participantIds, cupTotals = null, roundLabel = '' }) {
    if (this.els.hudRoundLabel) {
      this.els.hudRoundLabel.textContent = roundLabel;
    }

    const portrait = isPortraitViewport(window.innerWidth, window.innerHeight);
    const activeSet = new Set(participantIds);

    PLAYERS.forEach((player, i) => {
      const pad = this.els.pads[i];
      if (!pad) return;
      const mode = settings.slots[i];
      const isParticipating = activeSet.has(i) && mode !== SLOT_MODES.OFF;
      const isBot = mode === SLOT_MODES.BOT;
      const keyLabel = formatKeyCodeLabel(settings.keyBindings[i]);
      const avatar = settings.avatars[i] || '🙂';
      const cupPts = cupTotals && cupTotals[i] !== undefined ? `${cupTotals[i]} pt` : '';

      pad.style.setProperty('--player-color', player.color);
      pad.style.setProperty('--player-bright', player.colorBright);
      pad.style.setProperty('--player-dark', player.colorDark);
      pad.setAttribute('aria-label', `${player.name} Oyuncu Dokunma Alanı`);
      pad.classList.toggle('is-inactive', !isParticipating);
      pad.classList.toggle('is-bot', isParticipating && isBot);
      pad.classList.toggle('is-rotated', shouldRotatePad(i, portrait));
      pad.disabled = !isParticipating || isBot;

      const subLabel = !isParticipating
        ? mode === SLOT_MODES.OFF
          ? '—'
          : '•••'
        : isBot
          ? cupPts
            ? `BOT • ${cupPts}`
            : 'BOT'
          : cupPts
            ? `${keyLabel} • ${cupPts}`
            : keyLabel;

      pad.innerHTML = `
        <span class="pad-avatar">${isParticipating ? avatar : '💤'}</span>
        <span class="pad-key">${subLabel}</span>
      `;
    });
  }

  setPadPressed(playerId, pressed) {
    const pad = this.els.pads[playerId];
    if (!pad) return;
    pad.classList.toggle('is-pressed', Boolean(pressed));
  }

  renderScoreboard({
    gameMeta,
    scoredEntries,
    cupState,
    lastRoundPoints,
    previousTotals = {},
    isDoubleRound = false,
    isNewRecord = false,
    avatars = []
  }) {
    const lastHistory = cupState.history[cupState.history.length - 1];
    const subtitle = lastHistory?.isTiebreaker
      ? '⚡ ANİ ÖLÜM SONUCU'
      : isDoubleRound
        ? `⚡ FİNAL TURU (2× PUAN) • TUR ${cupState.roundIndex} / ${cupState.totalRounds}`
        : `CUP • TUR ${cupState.roundIndex} / ${cupState.totalRounds}`;
    this.els.sbSubtitle.textContent = subtitle;
    this.els.sbTitle.textContent = `${gameMeta.icon || GAME_ICONS[gameMeta.id] || ''} ${gameMeta.name}`;
    if (this.els.sbRecordPill) {
      this.els.sbRecordPill.hidden = !isNewRecord;
    }

    const standings = buildStandings(
      cupState.totals,
      cupState.activePlayerIds,
      lastRoundPoints
    );
    const roundEntryByPlayer = Object.fromEntries(
      scoredEntries.map((e) => [e.playerId, e])
    );

    const maxScore = Math.max(1, ...standings.map((r) => r.score));

    this.els.sbRows.innerHTML = standings
      .map((row) => {
        const player = PLAYERS[row.playerId];
        const avatar = avatars[row.playerId] || '🙂';
        const roundEntry = roundEntryByPlayer[row.playerId];
        const metric = roundEntry
          ? `Tur #${roundEntry.rank} • ${roundEntry.metricLabel || '—'}`
          : '—';
        const deltaHtml =
          row.delta > 0
            ? `<span class="sb-delta">+${row.delta}</span>`
            : '<span class="sb-delta is-zero">+0</span>';
        const prevVal = previousTotals[row.playerId] ?? 0;
        const fromPct = Math.round((prevVal / maxScore) * 100);
        const toPct = Math.round((row.score / maxScore) * 100);

        return `
          <div class="sb-row" style="--player-color:${player.color}">
            <div class="sb-row-main">
              <span class="sb-rank">#${row.rank}</span>
              <span class="sb-avatar" style="background:${player.color}">${avatar}</span>
              <div class="sb-player">
                <strong>${player.name}</strong>
                <small>${metric}</small>
              </div>
              ${deltaHtml}
              <span class="sb-total">${row.score} pt</span>
            </div>
            <div class="sb-bar-track">
              <div class="sb-bar-fill" data-target-width="${toPct}%" style="--bar-from:${fromPct}%; --player-color:${player.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // Animate score bars from previous score to new score
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.els.sbRows?.querySelectorAll('.sb-bar-fill').forEach((bar) => {
          bar.style.width = bar.dataset.targetWidth || '0%';
        });
      });
    });

    if (cupState.status === 'tiebreaker') {
      this.els.btnNextRound.textContent = '⚡ Ani Ölüm Turunu Başlat';
    } else if (cupState.status === 'finished') {
      this.els.btnNextRound.textContent = '🏆 Şampiyonu Gör';
    } else {
      const nextIsFinal =
        cupState.finalRoundDouble &&
        cupState.totalRounds >= 3 &&
        cupState.roundIndex === cupState.totalRounds - 1;
      this.els.btnNextRound.textContent = nextIsFinal
        ? `⚡ 2× Final Turu (${cupState.roundIndex + 1}/${cupState.totalRounds}) →`
        : `Sonraki Tur (${cupState.roundIndex + 1}/${cupState.totalRounds}) →`;
    }
  }

  renderChampion(cupState, settings) {
    const winnerId = cupState.championId ?? cupState.activePlayerIds[0] ?? 0;
    const winner = PLAYERS[winnerId] || PLAYERS[0];
    const winnerAvatar = settings.avatars[winnerId] || '🏆';
    const winnerKey = formatKeyCodeLabel(settings.keyBindings[winnerId]);

    // Determine corner origin offsets so the champion button glides from their real corner into center!
    const originOffsets = {
      'top-left': { x: '-220px', y: '-150px' },
      'top-right': { x: '220px', y: '-150px' },
      'bottom-left': { x: '-220px', y: '180px' },
      'bottom-right': { x: '220px', y: '180px' }
    };
    const orig = originOffsets[winner.corner] || { x: '0px', y: '120px' };

    if (this.els.champHeroStage) {
      this.els.champHeroStage.style.setProperty('--champ-color', winner.color);
      this.els.champHeroStage.style.setProperty('--champ-bright', winner.colorBright);
    }

    if (this.els.champFlyingPad) {
      const padEl = this.els.champFlyingPad;
      padEl.classList.remove('is-entering');
      padEl.style.setProperty('--from-x', orig.x);
      padEl.style.setProperty('--from-y', orig.y);
      padEl.innerHTML = `
        <span class="champ-pad-crown">👑</span>
        <span class="champ-pad-avatar">${winnerAvatar}</span>
        <span class="champ-pad-key">${winner.name} • ${winnerKey}</span>
      `;
      // Trigger reflow so the corner-to-center glide animation plays freshly every time
      void padEl.offsetWidth;
      padEl.classList.add('is-entering');
    }

    this.els.champWinnerName.textContent = `${winnerAvatar} ${winner.name} Şampiyon!`;

    // Party Awards
    const awards = computeCupAwards(cupState, settings.avatars);
    if (this.els.champAwards) {
      this.els.champAwards.innerHTML = awards
        .map(
          (a) =>
            `<span class="award-chip">${a.icon} <strong>${a.title}:</strong> ${a.avatar} ${a.playerName}</span>`
        )
        .join('');
    }

    const standings = buildStandings(cupState.totals, cupState.activePlayerIds, {});
    const maxScore = Math.max(1, ...standings.map((r) => r.score));
    this.els.champStandings.innerHTML = standings
      .map((row) => {
        const player = PLAYERS[row.playerId];
        const avatar = settings.avatars[row.playerId] || '🙂';
        const pct = Math.round((row.score / maxScore) * 100);
        return `
          <div class="sb-row" style="--player-color:${player.color}">
            <div class="sb-row-main">
              <span class="sb-rank">#${row.rank}</span>
              <span class="sb-avatar" style="background:${player.color}">${avatar}</span>
              <div class="sb-player">
                <strong>${player.name}</strong>
                <small>${row.playerId === winnerId ? '👑 Cup Şampiyonu' : 'Finalist'}</small>
              </div>
              <span class="sb-total">${row.score} puan</span>
            </div>
            <div class="sb-bar-track">
              <div class="sb-bar-fill" style="width:${pct}%; --player-color:${player.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }
}
