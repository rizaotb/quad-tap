import {
  AVATARS,
  BOT_DIFFICULTIES,
  COLOR_PALETTE,
  CUP_MODES,
  DEFAULT_AVATARS,
  DEFAULT_COLOR_INDICES,
  DEFAULT_KEY_BINDINGS,
  PAD_SIZES,
  ROUND_COUNT_OPTIONS,
  SLOT_MODES,
  THEMES,
  presetSlotsForPlayerCount
} from './config.js';

const STORAGE_KEY = '234-player-games:settings:v1';
const RECORDS_KEY = '234-player-games:records:v1';

const VALID_MODES = new Set(Object.values(SLOT_MODES));
const VALID_DIFFICULTIES = new Set(Object.values(BOT_DIFFICULTIES));
const VALID_CUP_MODES = new Set(Object.values(CUP_MODES));
const VALID_AVATARS = new Set(AVATARS);
const VALID_ROUND_COUNTS = new Set(ROUND_COUNT_OPTIONS);
const VALID_THEMES = new Set(Object.keys(THEMES));
const VALID_PAD_SIZES = new Set(Object.values(PAD_SIZES));

export function getDefaultSettings() {
  return {
    slots: presetSlotsForPlayerCount(4),
    avatars: [...DEFAULT_AVATARS],
    colorIndices: [...DEFAULT_COLOR_INDICES],
    keyBindings: [...DEFAULT_KEY_BINDINGS],
    botDifficulty: BOT_DIFFICULTIES.MEDIUM,
    cupMode: CUP_MODES.FIVE,
    roundCount: 5,
    theme: 'peach',
    padSize: PAD_SIZES.MEDIUM,
    screenShake: true,
    readyCheck: true,
    muted: false
  };
}

export function sanitizeSettings(raw) {
  const defaults = getDefaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const slots =
    Array.isArray(raw.slots) && raw.slots.length === 4
      ? raw.slots.map((m, i) => (VALID_MODES.has(m) ? m : defaults.slots[i]))
      : defaults.slots;

  const activeCount = slots.filter((s) => s !== SLOT_MODES.OFF).length;
  const safeSlots = activeCount >= 2 ? slots : defaults.slots;

  const avatars =
    Array.isArray(raw.avatars) && raw.avatars.length === 4
      ? raw.avatars.map((a, i) => (VALID_AVATARS.has(a) ? a : defaults.avatars[i]))
      : defaults.avatars;

  const colorIndices =
    Array.isArray(raw.colorIndices) && raw.colorIndices.length === 4
      ? raw.colorIndices.map((c, i) =>
          Number.isInteger(c) && c >= 0 && c < COLOR_PALETTE.length
            ? c
            : defaults.colorIndices[i]
        )
      : defaults.colorIndices;

  const keyBindings =
    Array.isArray(raw.keyBindings) && raw.keyBindings.length === 4
      ? raw.keyBindings.map((k, i) =>
          typeof k === 'string' && k.trim().length > 0 ? k : defaults.keyBindings[i]
        )
      : defaults.keyBindings;

  const botDifficulty = VALID_DIFFICULTIES.has(raw.botDifficulty)
    ? raw.botDifficulty
    : defaults.botDifficulty;

  const cupMode = VALID_CUP_MODES.has(raw.cupMode)
    ? raw.cupMode
    : defaults.cupMode;

  const roundCount = VALID_ROUND_COUNTS.has(raw.roundCount)
    ? raw.roundCount
    : defaults.roundCount;

  const theme = VALID_THEMES.has(raw.theme) ? raw.theme : defaults.theme;
  const padSize = VALID_PAD_SIZES.has(raw.padSize) ? raw.padSize : defaults.padSize;
  const screenShake =
    typeof raw.screenShake === 'boolean' ? raw.screenShake : defaults.screenShake;
  const readyCheck =
    typeof raw.readyCheck === 'boolean' ? raw.readyCheck : defaults.readyCheck;
  const muted = typeof raw.muted === 'boolean' ? raw.muted : defaults.muted;

  return {
    slots: safeSlots,
    avatars,
    colorIndices,
    keyBindings,
    botDifficulty,
    cupMode,
    roundCount,
    theme,
    padSize,
    screenShake,
    readyCheck,
    muted
  };
}

function getDefaultStorage() {
  try {
    return globalThis?.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadSettings(storageObj) {
  try {
    const store = storageObj !== undefined ? storageObj : getDefaultStorage();
    if (!store || typeof store.getItem !== 'function') {
      return getDefaultSettings();
    }
    const serialized = store.getItem(STORAGE_KEY);
    if (!serialized) return getDefaultSettings();
    return sanitizeSettings(JSON.parse(serialized));
  } catch {
    return getDefaultSettings();
  }
}

export function saveSettings(settings, storageObj) {
  const clean = sanitizeSettings(settings);
  try {
    const store = storageObj !== undefined ? storageObj : getDefaultStorage();
    if (store && typeof store.setItem === 'function') {
      store.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore quota, privacy mode, or sandbox SecurityError
  }
  return clean;
}

export function loadRecords(storageObj) {
  try {
    const store = storageObj !== undefined ? storageObj : getDefaultStorage();
    if (!store || typeof store.getItem !== 'function') return {};
    const serialized = store.getItem(RECORDS_KEY);
    if (!serialized) return {};
    const parsed = JSON.parse(serialized);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveRecords(records, storageObj) {
  const clean = records && typeof records === 'object' ? records : {};
  try {
    const store = storageObj !== undefined ? storageObj : getDefaultStorage();
    if (store && typeof store.setItem === 'function') {
      store.setItem(RECORDS_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore sandbox/quota errors
  }
  return clean;
}

/**
 * Updates the saved personal best record for a mini-game if the new entry beats it.
 * Returns { records, isNewRecord }.
 */
export function updateGameRecord(
  gameId,
  candidate,
  higherIsBetter = true,
  storageObj
) {
  const records = loadRecords(storageObj);
  if (!gameId || !candidate || typeof candidate.score !== 'number') {
    return { records, isNewRecord: false };
  }

  const prev = records[gameId];
  let isBetter = false;
  if (!prev || typeof prev.score !== 'number') {
    isBetter = true;
  } else if (higherIsBetter) {
    if (candidate.score > prev.score + 1e-6) {
      isBetter = true;
    } else if (
      Math.abs(candidate.score - prev.score) <= 1e-6 &&
      typeof candidate.tieBreaker === 'number' &&
      typeof prev.tieBreaker === 'number' &&
      candidate.tieBreaker > prev.tieBreaker + 1e-6
    ) {
      isBetter = true;
    }
  } else if (candidate.score < prev.score - 1e-6) {
    isBetter = true;
  }

  if (isBetter) {
    records[gameId] = {
      score: candidate.score,
      tieBreaker: candidate.tieBreaker ?? null,
      metricLabel: candidate.metricLabel || String(candidate.score),
      playerName: candidate.playerName || 'Oyuncu',
      avatar: candidate.avatar || '🏆',
      updatedAt: Date.now()
    };
    saveRecords(records, storageObj);
  }

  return { records, isNewRecord: isBetter };
}

export function clearRecords(storageObj) {
  saveRecords({}, storageObj);
  return {};
}
