import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCupSchedule,
  createCupState,
  getCurrentCupGameId,
  getCurrentCupParticipants,
  recordCupRound
} from '../src/core/cup.js';

function seededRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

test('buildCupSchedule uses all 3 MVP games in a 5-round schedule without consecutive repeats', () => {
  const schedule = buildCupSchedule(['tapRace', 'sushiStack', 'timingBar'], 5, seededRng(7));
  assert.equal(schedule.length, 5);
  assert.equal(new Set(schedule).size, 3);
  for (let i = 1; i < schedule.length; i += 1) {
    assert.notEqual(schedule[i], schedule[i - 1]);
  }
});

test('buildCupSchedule picks 5 unique games when 5 games are registered', () => {
  const all5 = ['tapRace', 'sushiStack', 'timingBar', 'sumoPush', 'runRace'];
  const schedule = buildCupSchedule(all5, 5, seededRng(13));
  assert.equal(schedule.length, 5);
  assert.equal(new Set(schedule).size, 5);
});

test('5-round Cup finishes directly with a clear champion when no tie occurs', () => {
  let state = createCupState({
    activePlayerIds: [0, 1, 2, 3],
    availableGameIds: ['tapRace', 'sushiStack', 'timingBar'],
    rng: seededRng(1)
  });

  for (let r = 0; r < 5; r += 1) {
    assert.equal(state.status, 'playing');
    assert.ok(getCurrentCupGameId(state));
    const res = recordCupRound(
      state,
      {
        higherIsBetter: true,
        entries: [
          { playerId: 0, score: 50 },
          { playerId: 1, score: 40 },
          { playerId: 2, score: 30 },
          { playerId: 3, score: 10 }
        ]
      },
      seededRng(2)
    );
    state = res.cupState;
  }

  assert.equal(state.status, 'finished');
  assert.equal(state.championId, 0);
  assert.equal(state.totals[0], 15);
  assert.equal(state.totals[3], 0);
});

test('5-round Cup triggers sudden-death tiebreaker when leaders tie and resolves champion', () => {
  let state = createCupState({
    activePlayerIds: [0, 1, 2],
    availableGameIds: ['tapRace', 'sushiStack', 'timingBar'],
    totalRounds: 2,
    rng: seededRng(3)
  });

  // Round 1: P0=2pts, P1=1pt, P2=0pt
  state = recordCupRound(
    state,
    {
      higherIsBetter: true,
      entries: [
        { playerId: 0, score: 30 },
        { playerId: 1, score: 20 },
        { playerId: 2, score: 10 }
      ]
    },
    seededRng(4)
  ).cupState;

  // Round 2: P1=2pts, P0=1pt, P2=0pt -> P0 & P1 tied at 3pts
  state = recordCupRound(
    state,
    {
      higherIsBetter: true,
      entries: [
        { playerId: 1, score: 30 },
        { playerId: 0, score: 20 },
        { playerId: 2, score: 10 }
      ]
    },
    seededRng(5)
  ).cupState;

  assert.equal(state.status, 'tiebreaker');
  assert.deepEqual(getCurrentCupParticipants(state), [0, 1]);
  assert.ok(getCurrentCupGameId(state));

  // Tiebreaker: P1 wins sudden death
  state = recordCupRound(
    state,
    {
      higherIsBetter: true,
      entries: [
        { playerId: 0, score: 15 },
        { playerId: 1, score: 22 }
      ]
    },
    seededRng(6)
  ).cupState;

  assert.equal(state.status, 'finished');
  assert.equal(state.championId, 1);
  assert.equal(state.totals[1], 4);
});

test('Cup supports customSchedule, 2x Final Round points, and end-of-Cup party awards', () => {
  let state = createCupState({
    activePlayerIds: [0, 1, 2],
    availableGameIds: ['tapRace', 'sushiStack', 'balloonPump'],
    customSchedule: ['tapRace', 'sushiStack', 'balloonPump'],
    finalRoundDouble: true,
    rng: seededRng(99)
  });

  assert.deepEqual(state.schedule, ['tapRace', 'sushiStack', 'balloonPump']);
  assert.equal(state.totalRounds, 3);

  // Round 1 (1x): P0=2, P1=1, P2=0
  state = recordCupRound(state, {
    higherIsBetter: true,
    entries: [
      { playerId: 0, score: 40 },
      { playerId: 1, score: 30 },
      { playerId: 2, score: 20 }
    ]
  }).cupState;

  // Round 2 (1x): P0=2, P1=1, P2=0 -> totals: P0=4, P1=2, P2=0
  state = recordCupRound(state, {
    higherIsBetter: true,
    entries: [
      { playerId: 0, score: 3 },
      { playerId: 1, score: 2 },
      { playerId: 2, score: 0 }
    ]
  }).cupState;

  // Round 3 (2x Final!): P1 wins (+4), P2 second (+2), P0 third (+0) -> P1=6 wins comeback!
  const finalRes = recordCupRound(state, {
    higherIsBetter: true,
    entries: [
      { playerId: 1, score: 180 },
      { playerId: 2, score: 120 },
      { playerId: 0, score: 0 }
    ]
  });
  state = finalRes.cupState;

  assert.equal(finalRes.isDoubleRound, true);
  assert.equal(finalRes.lastRoundPoints[1], 4);
  assert.equal(state.status, 'finished');
  assert.equal(state.championId, 1);
  assert.equal(state.totals[1], 6);
});
