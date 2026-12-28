import { CUP_TOTAL_ROUNDS, PLAYERS } from './config.js';
import { computeRoundPoints, detectLeaders, rankResults } from './scoring.js';

function shuffle(list, rng) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Builds a schedule of `totalRounds` games:
 * - If enough unique games exist, picks `totalRounds` unique games in shuffled order.
 * - If fewer unique games exist than `totalRounds`, uses every available game once first,
 *   then fills remaining slots avoiding back-to-back repeats.
 */
export function buildCupSchedule(availableGameIds, totalRounds = CUP_TOTAL_ROUNDS, rng = Math.random) {
  if (!Array.isArray(availableGameIds) || availableGameIds.length === 0) {
    throw new Error('Cup programı için en az bir mini oyun gerekli.');
  }
  const uniqueIds = [...new Set(availableGameIds)];
  const schedule = [];

  if (uniqueIds.length >= totalRounds) {
    return shuffle(uniqueIds, rng).slice(0, totalRounds);
  }

  // First pass: include all available games in shuffled order
  schedule.push(...shuffle(uniqueIds, rng));

  while (schedule.length < totalRounds) {
    const lastId = schedule[schedule.length - 1];
    const candidates = uniqueIds.filter((id) => id !== lastId);
    const pool = candidates.length > 0 ? candidates : uniqueIds;
    const pick = pool[Math.floor(rng() * pool.length)];
    schedule.push(pick);
  }

  return schedule.slice(0, totalRounds);
}

export function createCupState({
  activePlayerIds,
  availableGameIds,
  totalRounds = CUP_TOTAL_ROUNDS,
  customSchedule = null,
  finalRoundDouble = false,
  rng = Math.random
}) {
  if (!Array.isArray(activePlayerIds) || activePlayerIds.length < 2) {
    throw new Error('Cup modu için en az 2 aktif oyuncu gerekli.');
  }
  const totals = {};
  for (const id of activePlayerIds) {
    totals[id] = 0;
  }

  const hasCustom = Array.isArray(customSchedule) && customSchedule.length > 0;
  const schedule = hasCustom
    ? [...customSchedule]
    : buildCupSchedule(availableGameIds, totalRounds, rng);

  return {
    activePlayerIds: [...activePlayerIds],
    availableGameIds: [...availableGameIds],
    schedule,
    totalRounds: schedule.length,
    finalRoundDouble: Boolean(finalRoundDouble),
    roundIndex: 0,
    totals,
    history: [],
    status: 'playing', // 'playing' | 'tiebreaker' | 'finished'
    tiebreakerPlayerIds: [],
    tiebreakerGameId: null,
    tiebreakerCount: 0,
    championId: null
  };
}

export function isFinalDoubleRound(cupState) {
  if (!cupState || cupState.status !== 'playing') return false;
  return (
    Boolean(cupState.finalRoundDouble) &&
    cupState.totalRounds >= 3 &&
    cupState.roundIndex === cupState.totalRounds - 1
  );
}

export function getCurrentCupGameId(cupState) {
  if (cupState.status === 'tiebreaker') {
    return cupState.tiebreakerGameId;
  }
  if (cupState.status === 'finished') {
    return null;
  }
  return cupState.schedule[cupState.roundIndex] ?? null;
}

export function getCurrentCupParticipants(cupState) {
  if (cupState.status === 'tiebreaker') {
    return [...cupState.tiebreakerPlayerIds];
  }
  return [...cupState.activePlayerIds];
}

/**
 * Records a standard Cup round result and advances the state machine.
 */
export function recordCupRound(cupState, roundOutput, rng = Math.random) {
  if (cupState.status === 'tiebreaker') {
    return recordTiebreakerRound(cupState, roundOutput, rng);
  }
  if (cupState.status !== 'playing') {
    return { cupState, scoredEntries: [], lastRoundPoints: {}, previousTotals: { ...cupState.totals } };
  }

  const isDouble = isFinalDoubleRound(cupState);
  const multiplier = isDouble ? 2 : 1;

  const ranked = rankResults(roundOutput.entries, {
    higherIsBetter: roundOutput.higherIsBetter !== false
  });
  const baseScored = computeRoundPoints(ranked, cupState.activePlayerIds.length);
  const scoredEntries = baseScored.map((entry) => ({
    ...entry,
    points: entry.points * multiplier
  }));

  const previousTotals = { ...cupState.totals };
  const nextTotals = { ...cupState.totals };
  const lastRoundPoints = {};
  for (const entry of scoredEntries) {
    nextTotals[entry.playerId] = (nextTotals[entry.playerId] ?? 0) + entry.points;
    lastRoundPoints[entry.playerId] = entry.points;
  }

  const nextRoundIndex = cupState.roundIndex + 1;
  const historyEntry = {
    roundNumber: cupState.roundIndex + 1,
    gameId: getCurrentCupGameId(cupState),
    isTiebreaker: false,
    isDoubleRound: isDouble,
    entries: scoredEntries
  };

  let status = 'playing';
  let tiebreakerPlayerIds = [];
  let tiebreakerGameId = null;
  let championId = null;

  if (nextRoundIndex >= cupState.totalRounds) {
    const leaders = detectLeaders(nextTotals, cupState.activePlayerIds);
    if (leaders.length === 1) {
      status = 'finished';
      championId = leaders[0];
    } else {
      status = 'tiebreaker';
      tiebreakerPlayerIds = leaders;
      tiebreakerGameId =
        cupState.availableGameIds[
          Math.floor(rng() * cupState.availableGameIds.length)
        ];
    }
  }

  const nextState = {
    ...cupState,
    roundIndex: nextRoundIndex,
    totals: nextTotals,
    history: [...cupState.history, historyEntry],
    status,
    tiebreakerPlayerIds,
    tiebreakerGameId,
    championId
  };

  return { cupState: nextState, scoredEntries, lastRoundPoints, previousTotals, isDoubleRound: isDouble };
}

/**
 * Records a sudden-death tie-breaker round among tied leaders.
 */
export function recordTiebreakerRound(cupState, roundOutput, rng = Math.random) {
  const ranked = rankResults(roundOutput.entries, {
    higherIsBetter: roundOutput.higherIsBetter !== false
  });
  const topWinners = ranked.filter((e) => e.rank === 1).map((e) => e.playerId);

  const historyEntry = {
    roundNumber: cupState.roundIndex + cupState.tiebreakerCount + 1,
    gameId: cupState.tiebreakerGameId,
    isTiebreaker: true,
    isDoubleRound: false,
    entries: ranked.map((e) => ({ ...e, points: e.rank === 1 && topWinners.length === 1 ? 1 : 0 }))
  };

  const previousTotals = { ...cupState.totals };
  const nextTotals = { ...cupState.totals };
  const lastRoundPoints = {};

  if (topWinners.length === 1) {
    const winnerId = topWinners[0];
    nextTotals[winnerId] = (nextTotals[winnerId] ?? 0) + 1;
    lastRoundPoints[winnerId] = 1;
    const nextState = {
      ...cupState,
      totals: nextTotals,
      history: [...cupState.history, historyEntry],
      status: 'finished',
      tiebreakerPlayerIds: [],
      tiebreakerGameId: null,
      tiebreakerCount: cupState.tiebreakerCount + 1,
      championId: winnerId
    };
    return { cupState: nextState, scoredEntries: historyEntry.entries, lastRoundPoints, previousTotals, isDoubleRound: false };
  }

  const nextGameId =
    cupState.availableGameIds[
      Math.floor(rng() * cupState.availableGameIds.length)
    ];
  const nextState = {
    ...cupState,
    history: [...cupState.history, historyEntry],
    status: 'tiebreaker',
    tiebreakerPlayerIds: topWinners,
    tiebreakerGameId: nextGameId,
    tiebreakerCount: cupState.tiebreakerCount + 1,
    championId: null
  };
  return { cupState: nextState, scoredEntries: historyEntry.entries, lastRoundPoints, previousTotals, isDoubleRound: false };
}

/**
 * Generates fun end-of-Cup party awards / badges from round history.
 */
export function computeCupAwards(cupState, avatars = []) {
  if (!cupState || !Array.isArray(cupState.history) || cupState.history.length === 0) {
    return [];
  }

  const winsCount = {};
  for (const id of cupState.activePlayerIds) winsCount[id] = 0;

  let finalRoundWinner = null;
  const gameWinnerMap = {};

  for (const round of cupState.history) {
    const winners = round.entries.filter((e) => e.rank === 1);
    for (const w of winners) {
      winsCount[w.playerId] = (winsCount[w.playerId] ?? 0) + 1;
      if (!gameWinnerMap[round.gameId]) {
        gameWinnerMap[round.gameId] = w.playerId;
      }
    }
    if (round.isDoubleRound && winners.length > 0) {
      finalRoundWinner = winners[0].playerId;
    }
  }

  const awards = [];
  const usedPlayers = new Set();

  // Most round wins badge
  let topWinsId = cupState.activePlayerIds[0];
  let maxWins = -1;
  for (const id of cupState.activePlayerIds) {
    if ((winsCount[id] ?? 0) > maxWins) {
      maxWins = winsCount[id] ?? 0;
      topWinsId = id;
    }
  }
  if (maxWins > 0) {
    awards.push({
      icon: '🔥',
      title: 'Seri Galip',
      detail: `${maxWins} tur 1.'liği`,
      playerId: topWinsId,
      playerName: PLAYERS[topWinsId]?.name || `O${topWinsId + 1}`,
      avatar: avatars[topWinsId] || '🔥'
    });
    usedPlayers.add(topWinsId);
  }

  // Final round 2x hero badge
  if (finalRoundWinner !== null) {
    awards.push({
      icon: '⚡',
      title: 'Final Kahramanı',
      detail: '2× son turu kazandı',
      playerId: finalRoundWinner,
      playerName: PLAYERS[finalRoundWinner]?.name || `O${finalRoundWinner + 1}`,
      avatar: avatars[finalRoundWinner] || '⚡'
    });
    usedPlayers.add(finalRoundWinner);
  }

  // Game-specific fun specialty badge for another player if available
  const specialtyTitles = {
    sushiStack: { icon: '🍣', title: 'Suşi Ustası' },
    tapRace: { icon: '👆', title: 'Şimşek Parmak' },
    balloonPump: { icon: '🎈', title: 'Risk Kralı' },
    hotPotato: { icon: '💣', title: 'Bomba Kaçakçısı' },
    meteorDodge: { icon: '☄️', title: 'Uzay Pilotu' },
    sumoPush: { icon: '🤼', title: 'Ring Devi' },
    runRace: { icon: '🏃', title: 'Sprinter' },
    timingBar: { icon: '🎯', title: 'Keskin Nişancı' }
  };

  for (const [gameId, pid] of Object.entries(gameWinnerMap)) {
    if (awards.length >= 3) break;
    if (usedPlayers.has(pid)) continue;
    const spec = specialtyTitles[gameId];
    if (!spec) continue;
    awards.push({
      icon: spec.icon,
      title: spec.title,
      detail: 'Turu domine etti',
      playerId: pid,
      playerName: PLAYERS[pid]?.name || `O${pid + 1}`,
      avatar: avatars[pid] || spec.icon
    });
    usedPlayers.add(pid);
  }

  return awards;
}
