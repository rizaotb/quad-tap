import { createTapRace, tapRaceMeta } from './tapRace.js';
import { createTimingBar, timingBarMeta } from './timingBar.js';
import { createSumoPush, sumoPushMeta } from './sumoPush.js';
import { createRunRace, runRaceMeta } from './runRace.js';
import { createSushiStack, sushiStackMeta } from './sushiStack.js';
import { createMeteorDodge, meteorDodgeMeta } from './meteorDodge.js';
import { createHotPotato, hotPotatoMeta } from './hotPotato.js';
import { createBalloonPump, balloonPumpMeta } from './balloonPump.js';

export const MINI_GAMES = [
  {
    ...tapRaceMeta,
    create: createTapRace
  },
  {
    ...timingBarMeta,
    create: createTimingBar
  },
  {
    ...sumoPushMeta,
    create: createSumoPush
  },
  {
    ...runRaceMeta,
    create: createRunRace
  },
  {
    ...sushiStackMeta,
    create: createSushiStack
  },
  {
    ...meteorDodgeMeta,
    create: createMeteorDodge
  },
  {
    ...hotPotatoMeta,
    create: createHotPotato
  },
  {
    ...balloonPumpMeta,
    create: createBalloonPump
  }
];

export function getMiniGameById(id) {
  return MINI_GAMES.find((g) => g.id === id) || null;
}

export function getAvailableGameIds() {
  return MINI_GAMES.map((g) => g.id);
}
