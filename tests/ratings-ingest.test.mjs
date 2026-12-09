import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { identityKey, normalizeName, splitNameCountry } from "../scripts/ratings/lib/names.mjs";
import { classifyTier, eventSlug, parseDateRange, seasonOf } from "../scripts/ratings/lib/events.mjs";
import { detectStructure, findPhantomEntrants, pairResults } from "../scripts/ratings/lib/structure.mjs";
import { createResolver, isDistinctiveTrainer, sameTrainer } from "../scripts/ratings/lib/identity.mjs";
import { normalizeV1, normalizeV2 } from "../scripts/ratings/sources/pokedata.mjs";
import { showdownSpecies, showdownText } from "../scripts/ratings/lib/teams.mjs";
import { buildDatabase, processEvents, ratingPeriod } from "../scripts/ratings/ingest.mjs";

const config = JSON.parse(fs.readFileSync(new URL("../data/ratings/config.json", import.meta.url)));

// ---------------------------------------------------------------------------
// Helpers to build small synthetic events
// ---------------------------------------------------------------------------

/** players: [[name, country, placing, trainer?]]; rounds: [[round, aName, bName, winnerName|null]] */
function makeRaw(players, rounds, extra = []) {
  const list = players.map(([name, country, placing, trainer]) => ({
    name, country, placing, trainer: trainer ?? null, topCutSeed: null, team: null, drop: null,
    record: { wins: 0, losses: 0, ties: 0 }, r: [],
  }));
  const at = (name) => list.findIndex((p) => p.name === name);
  for (const [round, a, b, winner] of rounds) {
    const ia = at(a), ib = at(b);
    const oa = winner === null ? "T" : winner === a ? "W" : "L";
    const ob = winner === null ? "T" : winner === b ? "W" : "L";
    list[ia].r.push([round, ib, oa, round * 10]);
    list[ib].r.push([round, ia, ob, round * 10]);
  }
  for (const [round, name, outcome, label] of extra) list[at(name)].r.push([round, -1, outcome, null, label]);
  for (const p of list) {
    p.r.sort((x, y) => x[0] - y[0]);
    for (const [, , o] of p.r) p.record[{ W: "wins", L: "losses", T: "ties" }[o]]++;
  }
  return { schema: 1, source: { feed: "test", sourceId: "t" }, players: list };
}

// ---------------------------------------------------------------------------
// Names and events
// ---------------------------------------------------------------------------

test("names normalize case, accents, punctuation and spacing", () => {
  assert.equal(normalizeName("ALEX  UNDERHILL"), "alex underhill");
  assert.equal(normalizeName("Gdańsk Pérez-Núñez"), "gdansk perez nunez");
  assert.equal(normalizeName("Cary D'Ortona"), "cary dortona");
  assert.equal(identityKey("Alex Underhill", "us"), identityKey("ALEX UNDERHILL", "US"));
  assert.deepEqual(splitNameCountry("Owyn Kamerman [NL]"), { name: "Owyn Kamerman", country: "NL" });
  assert.deepEqual(splitNameCountry("Nicholas Kan []"), { name: "Nicholas Kan", country: "" });
});

test("only Regional, Special, International and World Championships count", () => {
  assert.equal(classifyTier("2027 Las Vegas Pokémon VGC Regional Championships"), "regional");
  assert.equal(classifyTier("Barcelona Pokémon VGC Special Event 2024"), "special");
  assert.equal(classifyTier("2026 San Juan Pokémon VG Special Championships"), "special");
  assert.equal(classifyTier("Latin America Pokémon VGC International Championship 2024"), "international");
  assert.equal(classifyTier("2024 Pokémon VGC World Championship"), "worlds");
  for (const name of ["Liverpool Pokémon VGC MSS", "Lille Pokémon VGC Cup", "LAIC 2024 Pokémon VGC Challenge #2",
    "Pokémon VGC Professor Cup Online Winter 2025", "Brisbane Pokémon TCG Regional Championship 2024"]) {
    assert.equal(classifyTier(name), null, name);
  }
});

test("event IDs and seasons are stable", () => {
  assert.equal(seasonOf("2023-09-08"), 2024);
  assert.equal(seasonOf("2024-08-16"), 2024);
  assert.equal(eventSlug("Pittsburgh Pokémon VGC Regional Championships 2024", "2023-09-08"), "2024-pittsburgh-regional");
  assert.equal(eventSlug("2026 Gdańsk Pokémon VGC Regional Championships", "2025-11-01"), "2026-gdansk-regional");
  assert.equal(eventSlug("2024 Pokémon VGC World Championship", "2024-08-16"), "2024-worlds");
  assert.equal(eventSlug("2025 Lima VG Special Event - Masters", "2024-10-04"), "2025-lima-special");
  assert.deepEqual(parseDateRange("December 4-6, 2026"), { start: "2026-12-04", end: "2026-12-06" });
  assert.deepEqual(parseDateRange("October 31-November 1, 2026"), { start: "2026-10-31", end: "2026-11-01" });
  assert.deepEqual(parseDateRange("November 7, 2026"), { start: "2026-11-07", end: "2026-11-07" });
});

test("rating periods are calendar weeks from the anchor Monday", () => {
  assert.equal(ratingPeriod("2023-09-04", config), 0); // anchor Monday
  assert.equal(ratingPeriod("2023-09-10", config), 0); // same week's Sunday
  assert.equal(ratingPeriod("2023-09-11", config), 1);
  // Two events starting Friday and Saturday of one weekend share a period.
  assert.equal(ratingPeriod("2026-09-25", config), ratingPeriod("2026-09-26", config));
});

// ---------------------------------------------------------------------------
// Pairing and structure
// ---------------------------------------------------------------------------

test("pairing keeps played matches and excludes byes, double losses and one-sided results", () => {
  const raw = makeRaw(
    [["A", "US", 1], ["B", "US", 2], ["C", "US", 3], ["D", "US", 4]],
    [[1, "A", "B", "A"], [1, "C", "D", "D"], [2, "A", "D", "A"]],
    [[2, "B", "W", "BYE"]],
  );
  // C and D both lost round 3 (both absent); B claims a round-4 win nobody confirms.
  raw.players[2].r.push([3, 3, "L", 5]);
  raw.players[3].r.push([3, 2, "L", 5]);
  raw.players[1].r.push([4, 0, "W", 6]);
  const { matches, nonMatches, anomalies } = pairResults(raw);
  assert.equal(matches.length, 3);
  assert.deepEqual(matches.map((m) => [m.round, m.winner]), [[1, 0], [1, 3], [2, 0]]);
  assert.deepEqual(nonMatches.map((m) => [m.round, m.kind]), [[2, "bye"]]);
  assert.deepEqual(anomalies.map((a) => a.kind).sort(), ["double-loss", "one-sided"]);
});

test("a player whose rounds are shifted by one at the source is repaired", () => {
  const raw = makeRaw([["A", "US", 1], ["B", "US", 2], ["C", "US", 3]], [[1, "A", "C", "A"]]);
  // A beat B; A records it in round 2, B in round 3.
  raw.players[0].r.push([2, 1, "W", 7]);
  raw.players[1].r.push([1, -1, "W", null, "BYE"], [2, -1, "W", null, "BYE"], [3, 0, "L", 7]);
  const { matches, anomalies, repaired } = pairResults(raw);
  assert.equal(anomalies.length, 0);
  assert.equal(repaired.length, 1);
  const fixed = matches.find((m) => m.repaired);
  assert.equal(fixed.winner, 0);
  assert.equal(fixed.round, 3); // B has more rounds, so its numbering is kept
});

test("structure detection finds day 2 and a single-elimination top cut", () => {
  // 16 players, 3 day-1 rounds (all play), 1 day-2 round for the top 8, top 4 cut (2 rounds).
  const names = Array.from({ length: 16 }, (_, k) => [`P${k + 1}`, "US", k + 1]);
  const rounds = [];
  for (let r = 1; r <= 3; r++) for (let k = 0; k < 16; k += 2) rounds.push([r, `P${k + 1}`, `P${k + 2}`, `P${k + 1}`]);
  for (let k = 0; k < 8; k += 2) rounds.push([4, `P${k + 1}`, `P${k + 2}`, `P${k + 1}`]);
  rounds.push([5, "P1", "P4", "P1"], [5, "P2", "P3", "P2"], [6, "P1", "P2", "P1"]);
  const raw = makeRaw(names, rounds);
  const { matches } = pairResults(raw);
  const s = detectStructure(raw, matches);
  assert.equal(s.rounds, 6);
  assert.equal(s.day1Rounds, 3);
  assert.equal(s.swissRounds, 4);
  assert.equal(s.topCut.size, 4);
  assert.equal(s.day2.size, 8);
  const pinned = detectStructure(raw, matches, { day1Rounds: 0, swissRounds: 5 });
  assert.equal(pinned.day1Rounds, null);
  assert.equal(pinned.topCut.size, 2);
});

test("phantom rows (one name repeated over single-round entries) are excluded", () => {
  const raw = makeRaw(
    [["X", "US", 1], ["Dan", "US", 2], ["Dan", "US", 3], ["Dan", "US", 4], ["Y", "US", 5]],
    [],
  );
  raw.players[1].r = [[1, 0, "W", 1], [2, 4, "W", 2]];
  raw.players[2].r = [[1, 4, "L", 3]];
  raw.players[3].r = [[1, -1, "W", null, "BYE"]];
  const excluded = findPhantomEntrants(raw, (p) => identityKey(p.name, p.country));
  assert.deepEqual([...excluded].sort(), [2, 3]);
});

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

test("players keep IDs across events; same-name entrants are told apart by trainer name", () => {
  const resolver = createResolver({ nextNumber: 1, players: [] });
  const e1 = makeRaw([["Justin Tang", "US", 1, "Panda"], ["Justin Tang", "US", 2, "Tang"], ["Ann", "GB", 3]], []);
  const r1 = resolver.resolveEvent({ id: "e1", start: "2024-01-01" }, e1);
  assert.deepEqual(r1.ids, ["p000001", "p000002", "p000003"]);
  const e2 = makeRaw([["ANN", "GB", 1], ["Justin  Tang", "US", 2, "Tang"]], []);
  const r2 = resolver.resolveEvent({ id: "e2", start: "2024-02-01" }, e2);
  assert.deepEqual(r2.ids, ["p000003", "p000002"]);
  assert.equal(r2.issues.length, 0);
  // No trainer name and two known Justin Tangs: flagged, never guessed.
  const e3 = makeRaw([["Justin Tang", "US", 1]], []);
  const r3 = resolver.resolveEvent({ id: "e3", start: "2024-03-01" }, e3);
  assert.equal(r3.ids[0], null);
  assert.equal(r3.issues[0].kind, "ambiguous-identity");
  // Same name in another country is another person.
  const e4 = makeRaw([["Ann", "IE", 1]], []);
  assert.equal(resolver.resolveEvent({ id: "e4", start: "2024-04-01" }, e4).ids[0], "p000004");
  assert.equal(resolver.snapshot().nextNumber, 5);
});

test("overrides pin entrants by placing and name, including 'same person as' references", () => {
  const overrides = {
    assign: [
      { event: "e1", placing: 2, name: "Sam Lee", player: "new" },
      { event: "e2", placing: 1, name: "Sam Lee", player: { event: "e1", placing: 2 } },
      { event: "e2", placing: 2, name: "Wrong Name", player: "new" },
    ],
  };
  const resolver = createResolver({ nextNumber: 1, players: [{ id: "p000001", name: "Sam Lee", country: "US", keys: ["sam lee|US"], trainers: [] }] }, overrides);
  const e1 = makeRaw([["Sam Lee", "US", 1], ["Sam Lee", "US", 2]], []);
  const r1 = resolver.resolveEvent({ id: "e1", start: "2024-01-01" }, e1);
  assert.deepEqual(r1.ids, ["p000001", "p000002"]);
  const e2 = makeRaw([["Sam Lee", "US", 1], ["Kim Park", "US", 2]], []);
  const r2 = resolver.resolveEvent({ id: "e2", start: "2024-02-01" }, e2);
  assert.equal(r2.ids[0], "p000002");
  assert.ok(r2.issues.some((i) => i.kind === "bad-override" && /Wrong Name/.test(i.message)));
  assert.deepEqual(resolver.unusedAssignments(), []);
});

test("trainer names match loosely", () => {
  assert.ok(sameTrainer("TTV-izMatti", "izMatti"));
  assert.ok(sameTrainer("Panda", "PANDA"));
  assert.ok(!sameTrainer("Noah", "MemesNDreams"));
  assert.ok(!sameTrainer("Ed", "Eddie")); // too short to count as contained
  assert.ok(!sameTrainer("Matt", "izMatti")); // a fragment, not the same name
});

// ---------------------------------------------------------------------------
// Source adapters
// ---------------------------------------------------------------------------

test("v1 feed: same-name opponents are resolved by table, 9999 placings become unplaced", () => {
  const rows = [
    { name: "Ann [US]", placing: 1, record: { wins: 1, losses: 0, ties: 0 }, drop: -1, decklist: "", rounds: { 1: { name: "Bo [US]", result: "W", table: 4 } } },
    { name: "Bo [US]", placing: 2, record: { wins: 0, losses: 1, ties: 0 }, drop: -1, decklist: "", rounds: { 1: { name: "Ann [US]", result: "L", table: 4 } } },
    { name: "Bo [US]", placing: 9999, record: { wins: 1, losses: 0, ties: 0 }, drop: -1, decklist: "", rounds: { 1: { name: "BYE", result: "W", table: 0 } } },
  ];
  const raw = normalizeV1({ feed: "pokedata-v1" }, rows);
  assert.deepEqual(raw.players[0].r[0], [1, 1, "W", 4]); // the Bo at table 4, not the other Bo
  assert.equal(raw.players[2].placing, null);
  assert.equal(raw.players[2].r[0][4], "BYE");
});

test("v2 feed: official placings come from the roster, including legal-name mismatches", () => {
  const standings = {
    rk9id: "XX001",
    standings: {
      players: [
        { n: "Gianna Laird", c: "US", s: [2, 0, 0], d: null, i: 7, r: [[3, 3, 1], [-1, 3, 0]] },
        { n: "Raghav Malaviya", c: "US", s: [1, 1, 0], d: null, i: 3, r: [[7, 0, 1], [9, 3, 2]] },
        { n: "Zed", c: "CA", s: [0, 1, 0], d: 1, i: 9, r: [[null, 0, 0], [3, 0, 2]] },
      ],
    },
  };
  const tl = [["727", "000", "Adamant", "Fire", "Intimidate", "Incineroar", "Sitrus Berry", ["Fake Out"]]];
  const roster = [
    { n: "Raghav Malaviya", c: "US", d: "M", "#": "1", t: "Raghav", tl, "Team List": "XX001/a" },
    { n: "Grant Laird", c: "US", d: "M", "#": "2", t: "GL", tl },
    { n: "Someone", c: "US", d: "J", "#": "1" },
  ];
  const raw = normalizeV2({ feed: "pokedata-v2" }, standings, roster);
  assert.deepEqual(raw.players.map((p) => [p.name, p.placing, p.placingSource]), [
    ["Gianna Laird", 2, "rk9"],
    ["Raghav Malaviya", 1, "rk9"],
    ["Zed", 3, "pokedata"],
  ]);
  assert.equal(raw.players[1].trainer, "Raghav");
  assert.equal(raw.players[0].team[0].tera, "Fire");
  assert.deepEqual(raw.players[0].r, [[1, 1, "W", 1], [2, -1, "W", 0, "BYE"]]);
  assert.equal(raw.players[2].r[0][1], -1);
});

test("team sheets export as Showdown text", () => {
  assert.equal(showdownSpecies("Indeedee [Female]"), "Indeedee-F");
  assert.equal(showdownSpecies("Incineroar"), "Incineroar");
  const text = showdownText([{ species: "Incineroar", item: "Sitrus Berry", ability: "Intimidate", nature: "Careful", tera: "Ghost", moves: ["Fake Out", "Parting Shot"] }]);
  assert.equal(text, "Incineroar @ Sitrus Berry\nAbility: Intimidate\nTera Type: Ghost\nCareful Nature\n- Fake Out\n- Parting Shot");
});

// ---------------------------------------------------------------------------
// End to end: validation gate and database build
// ---------------------------------------------------------------------------

function syntheticEvent() {
  const names = Array.from({ length: 40 }, (_, k) => [`Player ${k + 1}`, k % 2 ? "US" : "GB", k + 1, `t${k + 1}`]);
  const rounds = [];
  for (let r = 1; r <= 3; r++) for (let k = 0; k < 40; k += 2) rounds.push([r, `Player ${k + 1}`, `Player ${k + 2}`, `Player ${k + 1}`]);
  rounds.push([4, "Player 1", "Player 4", "Player 1"], [4, "Player 2", "Player 3", "Player 2"], [5, "Player 1", "Player 2", "Player 1"]);
  const raw = makeRaw(names, rounds);
  raw.players.forEach((p) => {
    p.team = Array.from({ length: 6 }, (_, k) => ({ species: k ? `Mon${k}` : "Incineroar", item: null, ability: null, nature: null, tera: null, moves: ["Protect"] }));
  });
  return raw;
}

test("processEvents validates and buildDatabase writes every table", (t) => {
  const events = [
    { id: "2024-test-regional", name: "Test Regional", tier: "regional", season: 2024, start: "2023-09-08", end: "2023-09-10", include: true },
    { id: "2024-skip-regional", name: "Skipped", tier: "regional", season: 2024, start: "2023-09-15", include: false },
  ];
  const raws = { "2024-test-regional": syntheticEvent() };
  const result = processEvents({ config, events, registry: { nextNumber: 1, players: [] }, overrides: {}, readRawFn: (id) => raws[id] ?? null });
  assert.equal(result.report.errors.length, 0, JSON.stringify(result.report.errors));
  assert.equal(result.processed.length, 1);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratings-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "ratings.db");
  buildDatabase(file, { config, ...result });
  const db = new DatabaseSync(file, { readOnly: true });
  const one = (sql) => db.prepare(sql).get();
  assert.equal(one("SELECT count(*) n FROM players").n, 40);
  assert.equal(one("SELECT count(*) n FROM matches").n, 63);
  assert.equal(one("SELECT count(*) n FROM matches WHERE phase = 'top_cut'").n, 3);
  assert.equal(one("SELECT top_cut_size n FROM tournaments").n, 4);
  assert.equal(one("SELECT rating_period n FROM tournaments").n, 0);
  assert.equal(one("SELECT count(*) n FROM tournament_results WHERE top_cut = 1").n, 4);
  assert.equal(one("SELECT count(*) n FROM team_pokemon WHERE species = 'Incineroar'").n, 40);
  assert.deepEqual({ ...one("SELECT wins, losses FROM tournament_results WHERE placing = 1") }, { wins: 5, losses: 0 });
  db.close();
});

test("a missing snapshot or unresolved identity fails validation", () => {
  const events = [{ id: "2024-gone-regional", name: "Gone", tier: "regional", season: 2024, start: "2023-09-08", include: true }];
  const missing = processEvents({ config, events, registry: { nextNumber: 1, players: [] }, overrides: {}, readRawFn: () => null });
  assert.match(missing.report.errors[0].message, /no raw snapshot/);

  const raw = syntheticEvent();
  raw.players[5].name = "Player 1"; // now two "Player 1"s... in different countries? make them the same
  raw.players[5].country = "GB";
  const registry = { nextNumber: 3, players: [
    { id: "p000001", name: "Player 1", country: "GB", keys: ["player 1|GB"], trainers: ["x"] },
    { id: "p000002", name: "Player 1", country: "GB", keys: ["player 1|GB"], trainers: ["y"] },
  ] };
  const ambiguous = processEvents({ config, events, registry, overrides: {}, readRawFn: () => raw });
  assert.ok(ambiguous.report.errors.some((e) => /ambiguous player "Player 1/.test(e.message)));
});

test("committed registry, overrides and snapshots stay consistent", () => {
  const read = (f) => JSON.parse(fs.readFileSync(new URL(`../data/ratings/${f}`, import.meta.url)));
  const { events } = read("events.json");
  const registry = read("players.json");
  const overrides = read("overrides.json");
  const ids = new Set(registry.players.map((p) => p.id));
  assert.equal(ids.size, registry.players.length, "player IDs are unique");
  assert.ok(registry.players.every((p) => /^p\d{6}$/.test(p.id)));
  assert.ok(registry.nextNumber > registry.players.length);
  for (const e of events.filter((x) => x.include)) {
    assert.ok(fs.existsSync(new URL(`../data/ratings/raw/${e.id}.json.gz`, import.meta.url)), `snapshot for ${e.id}`);
    assert.ok(config.tiers.includes(e.tier), e.id);
  }
  for (const a of overrides.assign) assert.ok(a.name, `override ${a.event} #${a.placing} names its player`);
});

test("a record with no country joins the one same-name player, in either order", () => {
  const resolver = createResolver({ nextNumber: 1, players: [] });
  const seen = resolver.resolveEvent({ id: "e1", start: "2024-01-01" }, makeRaw([["James Evans", "US", 1], ["Ann", "", 2]], []));
  const blank = resolver.resolveEvent({ id: "e2", start: "2024-02-01" }, makeRaw([["James Evans", "", 1]], []));
  assert.equal(blank.ids[0], seen.ids[0]);
  assert.ok(blank.issues.some((i) => i.kind === "name-only-match"));
  // Ann was first seen without a country; her later record with one joins it.
  const later = resolver.resolveEvent({ id: "e3", start: "2024-03-01" }, makeRaw([["Ann", "GB", 1]], []));
  assert.equal(later.ids[0], seen.ids[1]);
  const laterStill = resolver.resolveEvent({ id: "e3b", start: "2024-03-15" }, makeRaw([["Ann", "GB", 1]], []));
  assert.equal(laterStill.ids[0], seen.ids[1]);
  // Two people of that name with countries: no guess, a separate no-country record.
  resolver.resolveEvent({ id: "e4", start: "2024-04-01" }, makeRaw([["Sam Lee", "US", 1], ["Sam Lee", "CA", 2]], []));
  const unsure = resolver.resolveEvent({ id: "e5", start: "2024-05-01" }, makeRaw([["Sam Lee", "", 1]], []));
  assert.ok(!["p000003", "p000004"].includes(unsure.ids[0]));
});

test("a new country joins a known player only through a distinctive shared trainer name", () => {
  assert.ok(isDistinctiveTrainer("mintypoke", "Matthew Minter"));
  assert.ok(isDistinctiveTrainer("ふゆばれ", "Ko Tsukide"));
  assert.ok(!isDistinctiveTrainer("Matthew", "Matthew Minter"));
  assert.ok(!isDistinctiveTrainer("Ko", "Ko Tsukide"));
  assert.ok(!isDistinctiveTrainer(null, "Ko Tsukide"));

  const resolver = createResolver({ nextNumber: 1, players: [] });
  const first = resolver.resolveEvent({ id: "e1", start: "2024-01-01" },
    makeRaw([["Ko Tsukide", "JP", 1, "ふゆばれ"], ["Alex Smith", "US", 2, "Alex"]], []));
  const moved = resolver.resolveEvent({ id: "e2", start: "2025-01-01" },
    makeRaw([["Ko Tsukide", "GB", 1, "ふゆばれ"], ["Alex Smith", "CA", 2, "Alex"]], []));
  assert.equal(moved.ids[0], first.ids[0]);
  assert.ok(moved.issues.some((i) => i.kind === "cross-country-match" && i.player === first.ids[0]));
  assert.equal(resolver.get(first.ids[0]).country, "GB");
  // ...and stays joined at the next event under the new country.
  const again = resolver.resolveEvent({ id: "e2b", start: "2025-01-15" }, makeRaw([["Ko Tsukide", "GB", 1, "ふゆばれ"]], []));
  assert.equal(again.ids[0], first.ids[0]);
  // A first name as trainer name proves nothing: a separate player.
  assert.notEqual(moved.ids[1], first.ids[1]);
  // Both countries at one event: two people, never merged.
  const both = resolver.resolveEvent({ id: "e3", start: "2025-02-01" },
    makeRaw([["Jo Park", "KR", 1, "parkjo99"], ["Jo Park", "US", 2, "parkjo99"]], []));
  assert.notEqual(both.ids[0], both.ids[1]);
});

test("ratings are stored per match, per tournament and per player, and rebuilds are byte-identical", (t) => {
  const events = [
    { id: "2024-test-regional", name: "Test Regional", tier: "regional", season: 2024, start: "2023-09-08", include: true },
    { id: "2024-next-regional", name: "Next Regional", tier: "regional", season: 2024, start: "2023-09-29", include: true },
  ];
  const later = makeRaw(
    [["Player 1", "GB", 2, "t1"], ["Player 2", "US", 1, "t2"], ["Player 3", "GB", 3, "t3"], ["Player 4", "US", 4, "t4"]],
    [[1, "Player 1", "Player 2", "Player 2"], [1, "Player 3", "Player 4", "Player 3"], [2, "Player 2", "Player 3", "Player 2"], [2, "Player 1", "Player 4", "Player 1"]],
  );
  const raws = { "2024-test-regional": syntheticEvent(), "2024-next-regional": later };
  const result = processEvents({ config, events, registry: { nextNumber: 1, players: [] }, overrides: {}, readRawFn: (id) => raws[id] });
  assert.equal(result.report.errors.length, 0, JSON.stringify(result.report.errors));
  assert.ok(result.report.summaries.some((s) => s.heading === "Ratings"));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratings-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [fileA, fileB] = [path.join(dir, "a.db"), path.join(dir, "b.db")];
  buildDatabase(fileA, { config, ...result });
  buildDatabase(fileB, { config, ...result });
  assert.ok(fs.readFileSync(fileA).equals(fs.readFileSync(fileB)), "same inputs, same bytes");

  const db = new DatabaseSync(fileA, { readOnly: true });
  const all = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
  const one = (sql) => ({ ...db.prepare(sql).get() });

  // Every match carries both pre-week ratings, and the match changes add up to the tournament change.
  assert.equal(one("SELECT count(*) n FROM matches WHERE p1_rating IS NULL OR p1_change IS NULL").n, 0);
  const sums = all(`SELECT h.player_id, h.tournament_id, h.rating_change,
      (SELECT sum(CASE WHEN m.player1_id = h.player_id THEN m.p1_change ELSE m.p2_change END) FROM matches m
       WHERE m.tournament_id = h.tournament_id AND h.player_id IN (m.player1_id, m.player2_id)) AS shares
    FROM rating_history h`);
  assert.equal(sums.length, 44);
  for (const s of sums) assert.ok(Math.abs(s.shares - s.rating_change) < 1e-6, JSON.stringify(s));

  // Week 0 starts everyone at the initial rating; week 3 starts where week 0 ended, with RD grown.
  const p1 = all("SELECT h.* FROM rating_history h JOIN players p ON p.id = h.player_id WHERE p.name = 'Player 1' ORDER BY rating_period");
  assert.equal(p1[0].rating_before, config.rating.glicko2.initialRating);
  assert.equal(p1[1].rating_before, p1[0].rating);
  assert.ok(p1[1].rd_before > p1[0].rd);
  assert.equal(p1[1].rating_period, 3);

  // Current ratings are as of the latest week: absentees' RD keeps growing until then.
  const absent = one("SELECT p.*, h.rd AS last_rd FROM players p JOIN rating_history h ON h.player_id = p.id WHERE p.name = 'Player 40'");
  assert.ok(absent.rd > absent.last_rd);
  assert.equal(absent.last_period, 0);
  assert.equal(absent.provisional, 1, "one event leaves RD far above the leaderboard threshold");
  const winner = one("SELECT * FROM players WHERE name = 'Player 2'");
  assert.equal(winner.rated_tournaments, 2);
  assert.equal(winner.rated_matches, 7);
  assert.equal(winner.rating, one(`SELECT rating FROM rating_history WHERE player_id = '${winner.id}' AND rating_period = 3`).rating);
  assert.equal(winner.peak_rating, one(`SELECT max(rating) r FROM rating_history WHERE player_id = '${winner.id}'`).r);
  assert.equal(one("SELECT value FROM meta WHERE key = 'latest_period'").value, "3");
  assert.equal(one("SELECT value FROM meta WHERE key = 'algorithm'").value, "glicko2");
  db.close();
});

test("the JSON export is complete, consistent and deterministic", async (t) => {
  const { buildExport, checkExport } = await import("../scripts/ratings/export.mjs");
  const { loadDataset } = await import("../scripts/ratings/lib/stats.mjs");
  const { createReport } = await import("../scripts/ratings/lib/report.mjs");
  const events = [
    { id: "2024-test-regional", name: "Test Regional", tier: "regional", season: 2024, start: "2023-09-08", include: true },
    { id: "2024-next-regional", name: "Next Regional", tier: "regional", season: 2024, start: "2023-09-29", include: true },
  ];
  const later = makeRaw(
    [["Player 1", "GB", 2, "t1"], ["Player 2", "US", 1, "t2"], ["Player 3", "GB", 3, "t3"], ["Player 4", "US", 4, "t4"]],
    [[1, "Player 1", "Player 2", "Player 2"], [1, "Player 3", "Player 4", "Player 3"], [2, "Player 2", "Player 3", "Player 2"], [2, "Player 1", "Player 4", "Player 1"]],
  );
  const raws = { "2024-test-regional": syntheticEvent(), "2024-next-regional": later };
  const result = processEvents({ config, events, registry: { nextNumber: 1, players: [] }, overrides: {}, readRawFn: (id) => raws[id] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratings-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "r.db");
  buildDatabase(file, { config, ...result });

  const files = buildExport(loadDataset(file, config));
  const report = createReport();
  checkExport(files, report);
  assert.deepEqual(report.errors, []);
  assert.equal(JSON.stringify([...buildExport(loadDataset(file, config))]), JSON.stringify([...files]), "deterministic");

  assert.equal(files.size, 5 + 2 + 40);
  const manifest = files.get("manifest.json");
  assert.deepEqual(manifest.asOf, { period: 3, weekStart: "2023-09-25", periodDays: 7 });
  const zip = (columns, row) => Object.fromEntries(columns.map((c, i) => [c, row[i]]));
  const index = files.get("players.json").rows.map((r) => zip(manifest.columns.players, r));
  assert.ok(index.every((p) => p.rank == null), "nobody is established after two events");
  // Player 1 won all 5 at the first event, then lost and won at the second.
  const p1 = index.find((p) => p.name === "Player 1");
  assert.deepEqual([p1.wins, p1.losses, p1.events], [6, 1, 2]);

  const profile = files.get(`players/${p1.id}.json`);
  assert.deepEqual(profile.summary.longestWinStreak, { length: 5, from: "2024-test-regional", to: "2024-test-regional", ongoing: false });
  assert.deepEqual(profile.summary.bestFinish, { placing: 1, of: 40, tournamentId: "2024-test-regional" });
  assert.equal(profile.summary.averageFinish, 1.5);
  const latest = zip(manifest.columns.events, profile.events[0]);
  assert.equal(latest.tournamentId, "2024-next-regional", "newest first");
  assert.equal(latest.rounds.length, 2);
  const round = zip(manifest.columns.rounds, latest.rounds[0]);
  assert.equal(round.result, "L", "lost round 1 of the second event to Player 2");
  assert.ok(round.opponentId in profile.people);
  assert.equal(profile.pokemon.favourite, "Incineroar");

  const event = files.get("tournaments/2024-test-regional.json");
  assert.equal(event.standings.rows.length, 40);
  assert.equal(event.pokemon.rows[0][0], "Incineroar");
  assert.equal(Object.keys(event.topCutTeams).length, 4);
  assert.ok(event.overperformer.performance > 0 && event.underperformer.performance < 0);
  const records = files.get("records.json");
  assert.equal(records.winStreaks[0].playerId, p1.id);
  assert.deepEqual(records.upsets, [], "upsets need both players established, and one event leaves everyone provisional");
  assert.equal(event.biggestUpset, null);
});
