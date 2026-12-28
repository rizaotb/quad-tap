export const SLOT_MODES = Object.freeze({
  HUMAN: 'human',
  BOT: 'bot',
  OFF: 'off'
});

export const BOT_DIFFICULTIES = Object.freeze({
  EASY: 'easy',
  MEDIUM: 'medium',
  HARD: 'hard'
});

export const BOT_DIFFICULTY_LABELS = Object.freeze({
  easy: 'Kolay',
  medium: 'Orta',
  hard: 'Zor'
});

export const SLOT_MODE_LABELS = Object.freeze({
  human: 'İnsan',
  bot: 'Bot',
  off: 'Kapalı'
});

export const AVATARS = Object.freeze([
  '🐱',
  '🐶',
  '🦊',
  '🐼',
  '🐸',
  '🦁',
  '🐰',
  '🐙',
  '🦄',
  '🐧',
  '🐵',
  '🦖'
]);

export const DEFAULT_AVATARS = Object.freeze(['🐱', '🐶', '🦊', '🐼']);

export const ROUND_COUNT_OPTIONS = Object.freeze([3, 5, 7, 9]);

export const THEMES = Object.freeze({
  peach: Object.freeze({
    id: 'peach',
    label: 'Yavruağzı',
    isDark: false,
    canvasInner: '#fcd0c0',
    canvasOuter: '#f4ac96',
    headerInk: '#2B1813',
    headerUrgent: '#B91C1C',
    mutedInk: '#5C3A31',
    trackBg: 'rgba(43, 24, 19, 0.18)',
    guideStroke: 'rgba(43, 24, 19, 0.22)'
  }),
  night: Object.freeze({
    id: 'night',
    label: 'Gece Arcade',
    isDark: true,
    canvasInner: '#1a2334',
    canvasOuter: '#0d1117',
    headerInk: '#F8FAFC',
    headerUrgent: '#FF758F',
    mutedInk: '#94A3B8',
    trackBg: 'rgba(255, 255, 255, 0.14)',
    guideStroke: 'rgba(255, 255, 255, 0.16)'
  }),
  mint: Object.freeze({
    id: 'mint',
    label: 'Nane',
    isDark: false,
    canvasInner: '#ccf3e4',
    canvasOuter: '#8fdac0',
    headerInk: '#103026',
    headerUrgent: '#B91C1C',
    mutedInk: '#2F5E4E',
    trackBg: 'rgba(16, 48, 38, 0.18)',
    guideStroke: 'rgba(16, 48, 38, 0.22)'
  })
});

export const PAD_SIZES = Object.freeze({
  SMALL: 'small',
  MEDIUM: 'medium',
  LARGE: 'large'
});

export const PAD_SIZE_LABELS = Object.freeze({
  small: 'Küçük',
  medium: 'Orta',
  large: 'Büyük'
});

export const GAME_ICONS = Object.freeze({
  tapRace: '👆',
  timingBar: '🎯',
  sumoPush: '🤼',
  runRace: '🏃',
  sushiStack: '🍣',
  meteorDodge: '☄️',
  hotPotato: '💣',
  balloonPump: '🎈'
});

export const GAME_CONTROL_TAGS = Object.freeze({
  tapRace: '👆 HIZLI BAS • KIRMIZIDA DUR!',
  timingBar: '🎯 YEŞİLDE TEK DOKUNUŞ',
  sumoPush: '💪 BASILI TUT & FIRLA',
  runRace: '🦘 TEK / ÇİFT ZIPLAMA',
  sushiStack: '🍣 DOKUN & PARÇAYI BIRAK',
  meteorDodge: '🔄 DOKUN & YÖN DEĞİŞTİR',
  hotPotato: '💣 DOKUN & DEPAR AT',
  balloonPump: '🎈 BASILI TUT • PATLATMA!'
});

export const COLOR_PALETTE = Object.freeze([
  Object.freeze({ name: 'Kırmızı', color: '#FF4D6D', colorBright: '#FF758F', colorDark: '#6B1225' }),
  Object.freeze({ name: 'Mavi', color: '#38BDF8', colorBright: '#7DD3FC', colorDark: '#0C3D5E' }),
  Object.freeze({ name: 'Yeşil', color: '#4ADE80', colorBright: '#86EFAC', colorDark: '#14492A' }),
  Object.freeze({ name: 'Sarı', color: '#FACC15', colorBright: '#FDE047', colorDark: '#594207' }),
  Object.freeze({ name: 'Turuncu', color: '#FB923C', colorBright: '#FDBA74', colorDark: '#6B2C08' }),
  Object.freeze({ name: 'Pembe', color: '#F472B6', colorBright: '#F9A8D4', colorDark: '#6B1646' }),
  Object.freeze({ name: 'Turkuaz', color: '#2DD4BF', colorBright: '#5EEAD4', colorDark: '#0D4F4A' }),
  Object.freeze({ name: 'Mor', color: '#A78BFA', colorBright: '#C4B5FD', colorDark: '#3B2378' })
]);

export const DEFAULT_COLOR_INDICES = Object.freeze([0, 1, 2, 3]);

export const PLAYERS = [
  {
    id: 0,
    name: COLOR_PALETTE[0].name,
    shortName: 'O1',
    corner: 'top-left',
    color: COLOR_PALETTE[0].color,
    colorBright: COLOR_PALETTE[0].colorBright,
    colorDark: COLOR_PALETTE[0].colorDark,
    defaultKeyCode: 'KeyQ',
    defaultKeyLabel: 'Q',
    rotatedOnTouch: true
  },
  {
    id: 1,
    name: COLOR_PALETTE[1].name,
    shortName: 'O2',
    corner: 'top-right',
    color: COLOR_PALETTE[1].color,
    colorBright: COLOR_PALETTE[1].colorBright,
    colorDark: COLOR_PALETTE[1].colorDark,
    defaultKeyCode: 'KeyP',
    defaultKeyLabel: 'P',
    rotatedOnTouch: true
  },
  {
    id: 2,
    name: COLOR_PALETTE[2].name,
    shortName: 'O3',
    corner: 'bottom-left',
    color: COLOR_PALETTE[2].color,
    colorBright: COLOR_PALETTE[2].colorBright,
    colorDark: COLOR_PALETTE[2].colorDark,
    defaultKeyCode: 'KeyZ',
    defaultKeyLabel: 'Z',
    rotatedOnTouch: false
  },
  {
    id: 3,
    name: COLOR_PALETTE[3].name,
    shortName: 'O4',
    corner: 'bottom-right',
    color: COLOR_PALETTE[3].color,
    colorBright: COLOR_PALETTE[3].colorBright,
    colorDark: COLOR_PALETTE[3].colorDark,
    defaultKeyCode: 'KeyM',
    defaultKeyLabel: 'M',
    rotatedOnTouch: false
  }
];

export function applyPlayerColors(colorIndices) {
  if (!Array.isArray(colorIndices)) return;
  for (let i = 0; i < PLAYERS.length; i += 1) {
    const idx = Number(colorIndices[i]);
    const entry = COLOR_PALETTE[idx] || COLOR_PALETTE[DEFAULT_COLOR_INDICES[i]];
    PLAYERS[i].name = entry.name;
    PLAYERS[i].color = entry.color;
    PLAYERS[i].colorBright = entry.colorBright;
    PLAYERS[i].colorDark = entry.colorDark;
  }
}

export const DEFAULT_KEY_BINDINGS = Object.freeze(
  PLAYERS.map((p) => p.defaultKeyCode)
);

export const CUP_TOTAL_ROUNDS = 5;

export const CUP_MODES = Object.freeze({
  FIVE: '5',
  ALL: 'all'
});

export function presetSlotsForPlayerCount(count) {
  if (count === 2) {
    return [SLOT_MODES.HUMAN, SLOT_MODES.OFF, SLOT_MODES.OFF, SLOT_MODES.HUMAN];
  }
  if (count === 3) {
    return [SLOT_MODES.HUMAN, SLOT_MODES.HUMAN, SLOT_MODES.HUMAN, SLOT_MODES.OFF];
  }
  return [SLOT_MODES.HUMAN, SLOT_MODES.HUMAN, SLOT_MODES.HUMAN, SLOT_MODES.HUMAN];
}

export function formatKeyCodeLabel(code) {
  if (!code || typeof code !== 'string') return '?';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `N${code.slice(6)}`;
  const map = {
    Space: 'BOŞLUK',
    Enter: 'ENTER',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    ShiftLeft: 'L-SHFT',
    ShiftRight: 'R-SHFT',
    ControlLeft: 'L-CTRL',
    ControlRight: 'R-CTRL',
    Tab: 'TAB'
  };
  return map[code] || code.slice(0, 6).toUpperCase();
}
