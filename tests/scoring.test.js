import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStandings,
  computeRoundPoints,
  detectLeaders,
  getPointsTable,
  rankResults
} from '../src/core/scoring.js';

test('getPointsTable returns tiered points for 2, 3, and 4 players', () => {
  assert.deepEqual(getPointsTable(2), [1, 0]);
  assert.deepEqual(getPointsTable(3), [2, 1, 0]);
  assert.deepEqual(getPointsTable(4), [3, 2, 1, 0]);
});

test('rankResults handles higher-is-better and standard competition ties', () => {
  const ranked = rankResults(
    [
      { playerId: 0, score: 40 },
      { playerId: 1, score: 55 },
      { playerId: 2, score: 55 },
      { playerId: 3, score: 20 }
    ],
    { higherIsBetter: true }
  );

  assert.deepEqual(
    ranked.map((r) => ({ id: r.playerId, rank: r.rank })),
    [
      { id: 1, rank: 1 },
      { id: 2, rank: 1 },
      { id: 0, rank: 3 },
      { id: 3, rank: 4 }
    ]
  );

  const scored = computeRoundPoints(ranked, 4);
  assert.deepEqual(
    scored.map((s) => ({ id: s.playerId, pts: s.points })),
    [
      { id: 1, pts: 3 },
      { id: 2, pts: 3 },
      { id: 0, pts: 1 },
      { id: 3, pts: 0 }
    ]
  );
});

test('rankResults handles lower-is-better scores accurately', () => {
  const ranked = rankResults(
    [
      { playerId: 0, score: 0.12 },
      { playerId: 1, score: 0.02 },
      { playerId: 2, score: 0.08 }
    ],
    { higherIsBetter: false }
  );

  assert.deepEqual(
    ranked.map((r) => r.playerId),
    [1, 2, 0]
  );
  assert.deepEqual(
    computeRoundPoints(ranked, 3).map((s) => s.points),
    [2, 1, 0]
  );
});

test('detectLeaders identifies single winner and multi-way ties', () => {
  assert.deepEqual(detectLeaders({ 0: 8, 1: 11, 2: 7, 3: 4 }, [0, 1, 2, 3]), [1]);
  assert.deepEqual(detectLeaders({ 0: 9, 1: 9, 2: 5, 3: 3 }, [0, 1, 2, 3]), [0, 1]);
});

test('buildStandings orders players by total score and preserves round delta', () => {
  const rows = buildStandings({ 0: 5, 1: 9, 2: 9, 3: 2 }, [0, 1, 2, 3], { 1: 3, 2: 2 });
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[1].rank, 1);
  assert.equal(rows[0].delta, 3);
  assert.equal(rows[3].playerId, 3);
});

test('rankResults breaks primary score ties using tieBreaker and preserves exact ties', () => {
  const ranked = rankResults(
    [
      { playerId: 0, score: 2, tieBreaker: 0.72 },
      { playerId: 1, score: 2, tieBreaker: 0.81 },
      { playerId: 2, score: 0, tieBreaker: 0.48 },
      { playerId: 3, score: 0, tieBreaker: 0.48 }
    ],
    { higherIsBetter: true }
  );

  assert.deepEqual(
    ranked.map((r) => ({ id: r.playerId, rank: r.rank })),
    [
      { id: 1, rank: 1 },
      { id: 0, rank: 2 },
      { id: 2, rank: 3 },
      { id: 3, rank: 3 }
    ]
  );

  const scored = computeRoundPoints(ranked, 4);
  assert.deepEqual(
    scored.map((s) => ({ id: s.playerId, pts: s.points })),
    [
      { id: 1, pts: 3 },
      { id: 0, pts: 2 },
      { id: 2, pts: 1 },
      { id: 3, pts: 1 }
    ]
  );
});
