import test from "node:test";
import assert from "node:assert/strict";
import { displayName } from "../scripts/ratings/lib/names.mjs";
import { expectedRanks, longestStreak, matchups, opposingStats, performanceScore, pokemonStats, unexplored } from "../scripts/ratings/lib/stats.mjs";

const m = (result, opponentId = "x", extra = {}) => ({ result, opponentId, tournamentId: "t", round: 1, opponentRating: 1000, rd: 60, opponentRd: 60, expected: 0.5, ...extra });

test("display names fix all-caps and all-lowercase sources and keep everything else", () => {
  assert.equal(displayName("YUYA WAKASUGI"), "Yuya Wakasugi");
  assert.equal(displayName("kazuki kobayashi"), "Kazuki Kobayashi");
  assert.equal(displayName("JEAN-PIERRE O'NEIL"), "Jean-Pierre O'Neil");
  assert.equal(displayName("Ruairí McDonagh"), "Ruairí McDonagh");
  assert.equal(displayName("ふゆばれ"), "ふゆばれ");
});

test("streaks run across tournaments, ties end them, and an unbroken run is ongoing", () => {
  const list = [m("W"), m("W", "x", { tournamentId: "u" }), m("L"), m("W"), m("T"), m("W"), m("W"), m("W")];
  assert.deepEqual(longestStreak(list, "W"), { length: 3, from: "t", to: "t", ongoing: true });
  assert.deepEqual(longestStreak(list.slice(0, 3), "W"), { length: 2, from: "t", to: "u", ongoing: false });
  assert.equal(longestStreak([m("W")], "L"), null);
});

test("expected placing ranks start-of-week ratings, sharing ranks on ties", () => {
  const ranks = expectedRanks([{ id: "a", rating: 1200 }, { id: "b", rating: 1000 }, { id: "c", rating: 1000 }, { id: "d", rating: 900 }]);
  assert.deepEqual([...ranks.entries()].sort(), [["a", 1], ["b", 2.5], ["c", 2.5], ["d", 4]]);
});

test("performance favours the top: mid-field to top cut beats last to top third", () => {
  const field = 1000;
  const midToTopCut = performanceScore(500, 16, field);
  const lastToTopThird = performanceScore(1000, 333, field);
  assert.ok(midToTopCut > lastToTopThird, `${midToTopCut} vs ${lastToTopThird}`);
  assert.ok(lastToTopThird > 0);
  assert.equal(performanceScore(10, 10, field), 0);
  assert.ok(performanceScore(1, 500, field) < 0, "a favourite finishing mid-table underperformed");
  assert.equal(performanceScore(null, 1, field), null);
});

test("matchups: rivals and head-to-heads need 2 meetings; upsets and tough losses use expected score", () => {
  const list = [
    m("W", "a", { opponentRating: 1400, expected: 0.3 }),
    m("W", "b", { opponentRating: 1500, expected: 0.4 }),
    m("L", "c", { expected: 0.9 }),
    m("L", "d", { expected: 0.6 }),
    m("W", "e"), m("W", "e"), m("L", "e"),
    m("W", "f"), m("W", "f"), m("W", "f"),
    m("L", "g"), m("L", "g"),
    m("L", "h"),
  ];
  const result = matchups(list);
  assert.equal(result.strongestBeaten.opponentId, "b");
  assert.equal(result.biggestUpset.opponentId, "a");
  assert.equal(result.toughestLoss.opponentId, "c");
  assert.equal(result.biggestRival.opponentId, "g", "0–2 against g; h (0–1) has only 1 meeting");
  assert.equal(result.bestHeadToHead.opponentId, "f");
  assert.equal(matchups([m("W", "a")]).biggestRival, null);

  // Provisional players (RD above the threshold) don't count for upsets, losses or the strongest win.
  const strict = matchups([
    ...list,
    m("W", "p", { opponentRating: 1900, opponentRd: 250, expected: 0.05 }),
    m("W", "q", { rd: 250, expected: 0.02 }),
    m("L", "r", { opponentRd: 250, expected: 0.99 }),
  ], 100);
  assert.equal(strict.strongestBeaten.opponentId, "b");
  assert.equal(strict.biggestUpset.opponentId, "a");
  assert.equal(strict.toughestLoss.opponentId, "c");
  assert.equal(matchups([m("W", "q", { rd: 250 })], 100).biggestUpset, null);
});

test("Pokémon: favourite by events brought; best and worst need 3 events", () => {
  const team = (...species) => species.map((s) => ({ species: s }));
  const events = [
    { team: team("Incineroar", "Rillaboom"), wins: 7, losses: 2, ties: 0 },
    { team: team("Incineroar", "Rillaboom"), wins: 3, losses: 4, ties: 0 },
    { team: team("Incineroar", "Amoonguss"), wins: 6, losses: 3, ties: 0 },
    { team: team("Incineroar", "Rillaboom", "Pelipper"), wins: 2, losses: 5, ties: 0 },
    { team: team("Pelipper"), wins: 9, losses: 0, ties: 0 },
    { team: null, wins: 5, losses: 0, ties: 0 },
  ];
  const stats = pokemonStats(events);
  assert.equal(stats.teamsKnown, 5);
  assert.equal(stats.favourite, "Incineroar");
  assert.equal(stats.best, "Incineroar", "Pelipper's 2 events don't qualify");
  assert.equal(stats.worst, "Rillaboom");
  assert.deepEqual(stats.table.find((s) => s.species === "Rillaboom"), { species: "Rillaboom", events: 3, wins: 12, losses: 11, ties: 0, winPct: 52.2 });
});

test("rising stars need the configured number of events in the past year", async () => {
  const { records } = await import("../scripts/ratings/lib/stats.mjs");
  const player = (id, rating) => [id, { id, name: id, rating, rd: 120 }];
  const h = (player_id, rating_period, rating) => ({ player_id, rating_period, rating, tournament_id: `t${rating_period}` });
  const ds = (minEventsInYear) => ({
    config: { rating: { periodDays: 7 }, records: { risingStars: { minEventsInYear } } },
    meta: { latest_period: "100", algorithm_params: JSON.stringify({ initialRating: 1000 }) },
    players: new Map([player("oneHit", 1600), player("steady", 1300), player("old", 1500)]),
    // oneHit: one big debut; steady: 1000 -> 1300 over two events; old: no events in the year.
    history: [h("oneHit", 99, 1600), h("steady", 80, 1150), h("steady", 95, 1300), h("old", 10, 1500)],
    matches: [], order: new Map(),
  });
  const names = (r) => r.risingStars.map((x) => x.playerId);
  assert.deepEqual(names(records(ds(1), new Map(), new Map())), ["oneHit", "steady"]);
  const strict = records(ds(2), new Map(), new Map());
  assert.deepEqual(names(strict), ["steady"]);
  assert.deepEqual(strict.risingStars[0], { playerId: "steady", from: 1000, to: 1300, gain: 300, debut: true });
});

test("opposing Pokémon: nemesis and free win need 5 games against; unexplored skips what was brought", () => {
  const team = (...species) => species.map((s) => ({ species: s }));
  const games = [
    ...Array.from({ length: 5 }, (_, i) => ({ result: i < 1 ? "W" : "L", opp: team("Smeargle", "Incineroar") })),
    ...Array.from({ length: 6 }, () => ({ result: "W", opp: team("Floette", "Incineroar") })),
    ...Array.from({ length: 4 }, () => ({ result: "L", opp: team("Rare") })),
    { result: "W", opp: null },
  ];
  const { nemesis, freeWin } = opposingStats(games, (m) => m.opp);
  assert.equal(nemesis.species, "Smeargle", "Rare (0–4) has too few games");
  assert.deepEqual([nemesis.wins, nemesis.losses], [1, 4]);
  assert.equal(freeWin.species, "Floette");
  assert.equal(opposingStats([], () => null).nemesis, null);

  const usage = (teams, ...rows) => ({ pokemon: { teams, usage: rows.map(([species, count]) => ({ species, count })) } });
  const tournaments = new Map([["a", usage(10, ["Incineroar", 8], ["Sneasler", 5])], ["b", usage(10, ["Sneasler", 4], ["Kingambit", 6])]]);
  const events = [{ tournamentId: "a", team: team("Incineroar") }, { tournamentId: "b", team: null }];
  assert.deepEqual(unexplored(events, tournaments), { species: "Sneasler", teams: 9, share: 45 });
  assert.equal(unexplored([{ tournamentId: "a", team: null }], tournaments), null, "no team sheets, nothing to compare");
});
