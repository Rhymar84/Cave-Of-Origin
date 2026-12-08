import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import glicko2 from "../scripts/ratings/algorithms/glicko2.mjs";
import elo from "../scripts/ratings/algorithms/elo.mjs";
import { ALGORITHMS, algorithmFrom } from "../scripts/ratings/algorithms/index.mjs";
import { runRatings } from "../scripts/ratings/lib/periods.mjs";

const config = JSON.parse(fs.readFileSync(new URL("../data/ratings/config.json", import.meta.url)));
const close = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);

// ---------------------------------------------------------------------------
// The algorithm
// ---------------------------------------------------------------------------

test("Glicko-2 reproduces the worked example in Glickman's paper", () => {
  // Player 1500 / RD 200 / σ 0.06, τ = 0.5; beats 1400/30, loses to 1550/100 and 1700/300.
  const after = glicko2.ratePeriod(
    { rating: 1500, rd: 200, volatility: 0.06 },
    [
      { opponent: { rating: 1400, rd: 30 }, score: 1 },
      { opponent: { rating: 1550, rd: 100 }, score: 0 },
      { opponent: { rating: 1700, rd: 300 }, score: 0 },
    ],
    { tau: 0.5 },
  );
  close(after.rating, 1464.06, 0.01, "rating");
  close(after.rd, 151.52, 0.01, "RD");
  close(after.volatility, 0.05999, 0.00001, "volatility");
});

test("results are translation-invariant, so starting at 1000 is equivalent to 1500", () => {
  const games = (shift) => [
    { opponent: { rating: 1400 - shift, rd: 30 }, score: 1 },
    { opponent: { rating: 1550 - shift, rd: 100 }, score: 0.5 },
  ];
  const a = glicko2.ratePeriod({ rating: 1500, rd: 200, volatility: 0.06 }, games(0));
  const b = glicko2.ratePeriod({ rating: 1000, rd: 200, volatility: 0.06 }, games(500));
  close(a.rating - b.rating, 500, 1e-9, "shift");
  close(a.rd, b.rd, 1e-9, "RD");
  close(a.volatility, b.volatility, 1e-12, "volatility");
});

test("an idle period grows RD by the volatility and nothing else", () => {
  const s = { rating: 1234, rd: 200, volatility: 0.06 };
  const after = glicko2.idle(s);
  const phi = 200 / 173.7178;
  close(after.rd, Math.sqrt(phi * phi + 0.06 * 0.06) * 173.7178, 1e-9, "RD");
  assert.equal(after.rating, 1234);
  assert.equal(after.volatility, 0.06);
  // Capped at a newcomer's RD.
  assert.equal(glicko2.idle({ rating: 1000, rd: 349.9, volatility: 0.06 }, { maxRd: 350 }).rd, 350);
  // A period with no games is the same as idle.
  assert.deepEqual(glicko2.ratePeriod(s, []), after);
});

test("wins raise, losses lower, ties between equals change nothing, and RD shrinks with play", () => {
  const me = { rating: 1000, rd: 100, volatility: 0.06 };
  const peer = { rating: 1000, rd: 100 };
  const win = glicko2.ratePeriod(me, [{ opponent: peer, score: 1 }]);
  const loss = glicko2.ratePeriod(me, [{ opponent: peer, score: 0 }]);
  const tie = glicko2.ratePeriod(me, [{ opponent: peer, score: 0.5 }]);
  assert.ok(win.rating > 1000 && loss.rating < 1000);
  close(win.rating - 1000, 1000 - loss.rating, 1e-9, "symmetric");
  close(tie.rating, 1000, 1e-9, "tie");
  assert.ok(win.rd < 100 && tie.rd < 100);
  // Beating a much stronger player is worth more than beating a weaker one.
  const upset = glicko2.ratePeriod(me, [{ opponent: { rating: 1300, rd: 100 }, score: 1 }]);
  const expected = glicko2.ratePeriod(me, [{ opponent: { rating: 700, rd: 100 }, score: 1 }]);
  assert.ok(upset.rating - 1000 > expected.rating - 1000);
});

test("expected score accounts for both players' uncertainty", () => {
  const strong = { rating: 1300, rd: 50 };
  const weak = { rating: 1000, rd: 50 };
  const p = glicko2.expectedScore(strong, weak);
  assert.ok(p > 0.8 && p < 0.9, String(p));
  close(p + glicko2.expectedScore(weak, strong), 1, 1e-12, "complementary");
  // More uncertainty pulls the prediction toward 50%.
  assert.ok(glicko2.expectedScore({ ...strong, rd: 300 }, { ...weak, rd: 300 }) < p);
});

test("the configured algorithm and parameters are loaded from config.json", () => {
  const { algorithm, params } = algorithmFrom(config.rating);
  assert.equal(algorithm.id, "glicko2");
  assert.deepEqual(algorithm.initial(params), { rating: 1000, rd: 350, volatility: 0.06 });
  assert.equal(params.tau, 0.5);
  assert.throws(() => algorithmFrom({ algorithm: "nope" }), /Unknown rating algorithm/);
  for (const a of Object.values(ALGORITHMS)) {
    for (const fn of ["initial", "idle", "ratePeriod", "expectedScore"]) assert.equal(typeof a[fn], "function", `${a.id}.${fn}`);
  }
});

// ---------------------------------------------------------------------------
// The rating-period engine
// ---------------------------------------------------------------------------

const params = { ...glicko2.defaults, ...config.rating.glicko2 };
const run = (tournaments, extra = {}) => runRatings({ algorithm: glicko2, params, tournaments, ...extra });
const match = (p1, p2, winner = p1) => ({ p1, p2, winner });

test("ratings are frozen for the whole period: match order within it doesn't matter", () => {
  const ms = [match("a", "b"), match("a", "c"), match("b", "c", "c"), match("c", "a", "c")];
  const forward = run([{ id: "t", period: 0, matches: ms }]);
  const reversed = run([{ id: "t", period: 0, matches: [...ms].reverse() }]);
  for (const id of ["a", "b", "c"]) assert.deepEqual(forward.players.get(id).state, reversed.players.get(id).state);
  // Everyone started from the initial rating, whatever happened earlier in the period.
  for (const h of forward.history) assert.deepEqual(h.before, glicko2.initial(params));
});

test("tournaments in the same week are one period; the next week sees updated ratings", () => {
  const sameWeek = run([
    { id: "fri", period: 5, start: "2026-09-25", matches: [match("a", "b")] },
    { id: "sat", period: 5, start: "2026-09-26", matches: [match("a", "c")] },
  ]);
  const combined = run([{ id: "one", period: 5, matches: [match("a", "b"), match("a", "c")] }]);
  assert.deepEqual(sameWeek.players.get("a").state, combined.players.get("a").state);
  const aHistory = sameWeek.history.filter((h) => h.playerId === "a");
  assert.equal(aHistory.length, 1);
  assert.deepEqual(aHistory[0].tournamentIds, ["fri", "sat"]);

  const nextWeek = run([
    { id: "w1", period: 5, matches: [match("a", "b")] },
    { id: "w2", period: 6, matches: [match("a", "c")] },
  ]);
  const second = nextWeek.history.find((h) => h.playerId === "a" && h.period === 6);
  assert.ok(second.before.rating > 1000, "week 2 starts from week 1's result");
});

test("inactive players' RD grows every week they miss, exactly as if stepped weekly", () => {
  const result = run([
    { id: "t1", period: 0, matches: [match("a", "b")] },
    { id: "t2", period: 10, matches: [match("a", "c")] },
    { id: "t3", period: 12, matches: [match("c", "d")] },
  ]);
  const a = result.history.find((h) => h.playerId === "a" && h.period === 10);
  let expected = result.history.find((h) => h.playerId === "a" && h.period === 0).after;
  for (let k = 0; k < 9; k++) expected = glicko2.idle(expected, params); // weeks 1..9
  assert.deepEqual(a.before, expected);
  // Current ratings are idled up to the last period (a: weeks 11-12; b: weeks 1-12).
  assert.equal(result.finalPeriod, 12);
  assert.deepEqual(result.players.get("a").current, glicko2.idle(glicko2.idle(result.players.get("a").state, params), params));
  assert.ok(result.players.get("b").current.rd > result.players.get("b").state.rd);
  assert.deepEqual(result.players.get("d").current, result.players.get("d").state);
  // ...or to any later period.
  const later = run([{ id: "t1", period: 0, matches: [match("a", "b")] }], { asOfPeriod: 4 });
  assert.equal(later.finalPeriod, 4);
});

test("newcomers start at the configured rating with no idle weeks before their debut", () => {
  const result = run([
    { id: "t1", period: 0, matches: [match("a", "b")] },
    { id: "t2", period: 50, matches: [match("a", "newbie", "newbie")] },
  ]);
  const debut = result.history.find((h) => h.playerId === "newbie");
  assert.deepEqual(debut.before, { rating: 1000, rd: 350, volatility: 0.06 });
  assert.equal(result.players.get("newbie").firstPeriod, 50);
  assert.equal(result.players.get("newbie").rated, 1);
});

test("ties score half, and bad match data is rejected", () => {
  const result = run([{ id: "t", period: 0, matches: [match("a", "b", null)] }]);
  close(result.players.get("a").state.rating, 1000, 1e-9, "tie between newcomers");
  assert.throws(() => run([{ id: "t", period: 0, matches: [match("a", "a")] }]), /paired with themselves/);
  assert.throws(() => run([{ id: "t", period: 0, matches: [match("a", "b", "z")] }]), /played neither side/);
  assert.throws(() => run([{ id: "t", matches: [] }]), /no integer rating period/);
});

test("the engine is deterministic and works with any algorithm module", () => {
  const tournaments = [
    { id: "t1", period: 0, matches: [match("a", "b"), match("c", "d")] },
    { id: "t2", period: 3, matches: [match("a", "c"), match("b", "d", "d")] },
  ];
  assert.deepEqual(run(tournaments), run(tournaments));
  const withElo = runRatings({ algorithm: elo, params: { ...elo.defaults, ...config.rating.elo }, tournaments });
  // Elo, K=32, equal ratings: a winner gains 16 per game.
  assert.equal(withElo.history.find((h) => h.playerId === "a" && h.period === 0).after.rating, 1016);
  assert.equal(withElo.players.get("a").current.rating, withElo.players.get("a").state.rating);
});

test("each game's share of the rating change adds up exactly to the period's change", () => {
  const player = { rating: 1500, rd: 200, volatility: 0.06 };
  const games = [
    { opponent: { rating: 1400, rd: 30 }, score: 1 },
    { opponent: { rating: 1550, rd: 100 }, score: 0 },
    { opponent: { rating: 1700, rd: 300 }, score: 0 },
    { opponent: { rating: 1500, rd: 80 }, score: 0.5 },
  ];
  for (const algorithm of [glicko2, elo]) {
    const { state, changes } = algorithm.rateDetailed(player, games, algorithm.defaults);
    assert.deepEqual(state, algorithm.ratePeriod(player, games, algorithm.defaults));
    close(changes.reduce((a, b) => a + b, 0), state.rating - player.rating, 1e-9, `${algorithm.id} shares`);
    assert.ok(changes[0] > 0 && changes[1] < 0 && changes[2] < 0, `${algorithm.id} signs`);
  }
  // The upset loss to a strong but uncertain opponent costs less than the even-ish loss.
  const { changes } = glicko2.rateDetailed(player, games, glicko2.defaults);
  assert.ok(Math.abs(changes[2]) < Math.abs(changes[1]));
});

test("the engine reports each game's expected score and rating change", () => {
  const { algorithm, params } = algorithmFrom(config.rating);
  const { history } = runRatings({ algorithm, params, tournaments: [
    { id: "w0", period: 0, matches: [{ p1: "a", p2: "b", winner: "a", key: "m1" }] },
    { id: "w1", period: 1, matches: [{ p1: "a", p2: "c", winner: "c", key: "m2" }, { p1: "b", p2: "c", winner: null, key: "m3" }] },
  ] });
  const a1 = history.find((h) => h.playerId === "a" && h.period === 1);
  assert.equal(a1.results.length, 1);
  assert.equal(a1.results[0].key, "m2");
  assert.equal(a1.results[0].opponentId, "c");
  close(a1.results[0].expected, algorithm.expectedScore(a1.before, algorithm.initial(params)), 1e-12, "expected");
  close(a1.results[0].change, a1.after.rating - a1.before.rating, 1e-9, "single game carries the whole change");
  const c1 = history.find((h) => h.playerId === "c");
  close(c1.results.reduce((s, r) => s + r.change, 0), c1.after.rating - c1.before.rating, 1e-9, "c shares");
});
