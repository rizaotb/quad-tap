/**
 * Pure ranking and scoring engine for 234 Player Games.
 *
 * Points table by active player count:
 *   4 players -> [3, 2, 1, 0]
 *   3 players -> [2, 1, 0]
 *   2 players -> [1, 0]
 */

export function getPointsTable(activeCount) {
  const count = Math.max(2, Math.min(4, Math.floor(activeCount)));
  const table = [];
  for (let i = 0; i < count; i += 1) {
    table.push(count - 1 - i);
  }
  return table;
}

/**
 * Ranks player entries using standard competition ranking (1, 1, 3, 4).
 * Supports an optional numeric `tieBreaker` (higher is better) when primary scores tie.
 * @param {Array<{playerId: number, score: number, tieBreaker?: number, metricLabel?: string}>} entries
 * @param {{higherIsBetter?: boolean, tieBreakerHigherIsBetter?: boolean, epsilon?: number}} [options]
 */
export function rankResults(entries, options = {}) {
  const {
    higherIsBetter = true,
    tieBreakerHigherIsBetter = true,
    epsilon = 1e-6
  } = options;

  const isTied = (a, b) => {
    if (Math.abs(a.score - b.score) > epsilon) return false;
    if (typeof a.tieBreaker === 'number' && typeof b.tieBreaker === 'number') {
      return Math.abs(a.tieBreaker - b.tieBreaker) <= epsilon;
    }
    return true;
  };

  const sorted = [...entries].sort((a, b) => {
    const diff = higherIsBetter ? b.score - a.score : a.score - b.score;
    if (Math.abs(diff) > epsilon) {
      return diff;
    }
    if (typeof a.tieBreaker === 'number' && typeof b.tieBreaker === 'number') {
      const tbDiff = tieBreakerHigherIsBetter
        ? b.tieBreaker - a.tieBreaker
        : a.tieBreaker - b.tieBreaker;
      if (Math.abs(tbDiff) > epsilon) {
        return tbDiff;
      }
    }
    return a.playerId - b.playerId;
  });

  const ranked = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    let rank = i + 1;
    if (i > 0 && isTied(current, sorted[i - 1])) {
      rank = ranked[i - 1].rank;
    }
    ranked.push({
      ...current,
      rank
    });
  }
  return ranked;
}

/**
 * Computes awarded Cup points for ranked entries.
 * Tied players share the points for their tied rank (1-indexed).
 */
export function computeRoundPoints(rankedEntries, activeCount = rankedEntries.length) {
  const table = getPointsTable(activeCount);
  return rankedEntries.map((entry) => {
    const idx = Math.max(0, Math.min(table.length - 1, entry.rank - 1));
    return {
      ...entry,
      points: table[idx] ?? 0
    };
  });
}

/**
 * Returns player IDs currently tied for first place.
 */
export function detectLeaders(totalsByPlayerId, activePlayerIds) {
  if (!activePlayerIds || activePlayerIds.length === 0) return [];
  let maxScore = -Infinity;
  for (const id of activePlayerIds) {
    const val = totalsByPlayerId[id] ?? 0;
    if (val > maxScore) maxScore = val;
  }
  return activePlayerIds.filter((id) => (totalsByPlayerId[id] ?? 0) === maxScore);
}

/**
 * Builds sorted standings rows for leaderboard and champion screen.
 */
export function buildStandings(totalsByPlayerId, activePlayerIds, lastRoundPoints = {}) {
  const entries = activePlayerIds.map((playerId) => ({
    playerId,
    score: totalsByPlayerId[playerId] ?? 0,
    delta: lastRoundPoints[playerId] ?? 0
  }));
  return rankResults(entries, { higherIsBetter: true });
}
