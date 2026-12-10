import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeSet, validateTeam, importTeam, threatsFor, overallUsageFor, coverageFor } from "../src/engine.mjs";
import { migrateSavedTeams } from "../src/storage.mjs";
import { loadOverallUsage } from "../src/api.mjs";

const data = JSON.parse(fs.readFileSync(new URL("../public/data/dex.json", import.meta.url)));
const pool = data.pools.national;

test("National Dex admits all dex numbers with Champions budgets but no VGC clauses", () => {
  const numbers = new Set(pool.pokemon.map((p) => p.num));
  for (let n = 1; n <= 1025; n++) assert.ok(numbers.has(n), `Missing dex #${n}`);
  const set = importTeam("Mewtwo @ Life Orb\nAbility: Pressure\nEVs: 32 SpA / 32 Spe / 2 HP\n- Psychic", pool, true)[0];
  assert.deepEqual(validateTeam({ members: [set, { ...set, uid: "copy" }] }, pool, true), []);
  assert.throws(() => importTeam("Mewtwo\nAbility: Pressure\nEVs: 252 SpA\n- Psychic", pool, true), /budget exceeded/);
  assert.throws(() => importTeam("Mewtwo\nAbility: Pressure\nEVs: 32 SpA / 32 Spe / 3 HP\n- Psychic", pool, true), /budget exceeded/);
  assert.throws(() => importTeam("Mewtwo\nAbility: Pressure\nLevel: 100\n- Psychic", pool, true), /level 50/);
});

test("Saved EV teams migrate once, keep all teams, and leave original data intact", () => {
  const member = makeSet(pool.pokemon.find((p) => p.id === "garchomp"));
  member.level = 100;
  member.evs = { hp: 4, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 };
  const old = { version: 1, active: "n", teams: [
    { id: "n", format: "national", members: [member] },
    { id: "c", format: "regmc", members: [{ ...member, level: 50 }] },
  ] };
  const before = structuredClone(old);
  const migrated = migrateSavedTeams(old);
  assert.equal(migrated.version, 2);
  assert.equal(migrated.active, "n");
  assert.deepEqual(migrated.teams[0].members[0].evs, { hp: 1, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 });
  assert.equal(migrated.teams[0].members[0].level, 50);
  assert.equal(migrated.teams[1], old.teams[1]);
  assert.deepEqual(old, before);
  assert.equal(migrateSavedTeams(migrated), migrated);
});

test("Threats prioritize target count, then usage rank rather than 4x damage or BST", () => {
  const target = { id: "target", name: "Target", baseSpecies: "Target", types: ["Grass", "Steel"], moves: [] };
  const attacker = (id, type, bst) => ({ id, name: id, baseSpecies: id, types: [type], moves: [type], bst });
  const sample = { pokemon: [target, attacker("rare", "Fire", 800), attacker("common", "Fighting", 300), attacker("unranked", "Fire", 999)],
    moves: { Fire: { type: "Fire", category: "Special" }, Fighting: { type: "Fighting", category: "Physical" } },
    chart: { Fire: { Grass: 2, Steel: 2 }, Fighting: { Grass: 1, Steel: 2 } } };
  const team = { members: [{ species: "target" }] };
  assert.deepEqual(threatsFor(team, sample, { rare: { rank: 20 }, common: { rank: 1 } }).map((t) => t.p.id), ["common", "rare", "unranked"]);
  const target2 = { ...target, id: "target2", name: "Target2", types: ["Grass"] };
  sample.pokemon.push(target2);
  team.members.push({ species: "target2" });
  assert.equal(threatsFor(team, sample, { rare: { rank: 20 }, common: { rank: 1 } })[0].p.id, "rare");
});

test("Overall ranks preserve exact forms and visibly qualify starting-form fallbacks", () => {
  const ranks = { charizard: { rank: 10 }, charizardmegay: { rank: 3 }, indeedee: { rank: 40 } };
  assert.equal(overallUsageFor({ id: "charizardmegay", battleOnly: "Charizard" }, ranks).rank, 3);
  assert.equal(overallUsageFor({ id: "charizardmegax", battleOnly: "Charizard" }, ranks).startingForm, "Charizard");
  assert.equal(overallUsageFor({ id: "indeedeef", baseSpecies: "Indeedee" }, ranks), null);
});

test("Overall API uses ranks dated within each regulation, handles retry, deduplicates, and isolates archives", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const format = (id) => data.formats.find((f) => f.id === id);
  globalThis.fetch = async () => new Response("", { status: 503 });
  await assert.rejects(loadOverallUsage(format("regmd")), /503/);
  const calls = [];
  const seasons = [
    { season: "M4", formats: ["Doubles"], dates: ["05_08_2026"] },
    { season: "M6", formats: ["Doubles"], dates: ["29_09_2026", "30_09_2026"] },
    { season: "M7", formats: ["Singles"], dates: ["01_10_2026"] },
  ];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.endsWith("index.json")) return Response.json({ seasons });
    const [, season, date] = url.match(/meta\/(M\d+)\/([\d_]+)\//);
    return Response.json({ season, date, format: "Doubles", pokemon: {
      Rillaboom: { position: season === "M4" ? 50 : season === "M9" ? 7 : 1 },
      "Indeedee-F": { position: 5 }, Unknown: { position: null }, Invalid: { position: 0 },
    } });
  };
  // On launch day nothing is dated within M-D yet: say so rather than show M-C ranks.
  await assert.rejects(loadOverallUsage(format("regmd")), /no overall doubles rankings dated within Regulation M-D/);
  const [archivedMC, again] = await Promise.all([loadOverallUsage(format("regmc")), loadOverallUsage(format("regmc"))]);
  assert.equal(archivedMC, again);
  assert.equal(archivedMC.pokemon.rillaboom.rank, 1);
  assert.equal(archivedMC.pokemon.indeedeef.rank, 5);
  assert.equal(archivedMC.pokemon.unknown, undefined);
  assert.equal(archivedMC.pokemon.invalid, undefined);
  assert.match(archivedMC.label, /Archived M-C doubles · 2026-09-30/);
  const archivedMB = await loadOverallUsage(format("regmb"));
  assert.equal(archivedMB.pokemon.rillaboom.rank, 50);
  assert.match(archivedMB.label, /Archived M-B.*2026-08-05/);
  seasons.push({ season: "M9", formats: ["Doubles"], dates: ["03_12_2026"] });
  const [national, current] = await Promise.all([loadOverallUsage(format("national")), loadOverallUsage(format("regmd"))]);
  assert.equal(current.pokemon.rillaboom.rank, 7);
  assert.match(current.label, /^M-D doubles · 2026-12-03/);
  assert.match(national.label, /^Champions doubles · 2026-12-03/);
  const before = calls.length;
  await loadOverallUsage(format("regmc"));
  assert.equal(calls.length, before, "cached for an hour");
});

test("Threat coverage follows move usage thresholds and lists 50-70% off-type moves separately", () => {
  const moves = {
    electroshot: { name: "Electro Shot", type: "Electric", category: "Special" },
    dragonpulse: { name: "Dragon Pulse", type: "Dragon", category: "Special" },
    flashcannon: { name: "Flash Cannon", type: "Steel", category: "Special" },
    snarl: { name: "Snarl", type: "Dark", category: "Special" },
    aurasphere: { name: "Aura Sphere", type: "Fighting", category: "Special" },
    protect: { name: "Protect", type: "Normal", category: "Status" },
    airslash: { name: "Air Slash", type: "Flying", category: "Special" },
    heatwave: { name: "Heat Wave", type: "Fire", category: "Special" },
  };
  const archaludon = { id: "archaludon", name: "Archaludon", baseSpecies: "Archaludon", types: ["Steel", "Dragon"], moves: Object.keys(moves) };
  const entry = { rank: 24, moves: [
    { id: "electroshot", value: 93.4 }, { id: "dragonpulse", value: 74 }, { id: "flashcannon", value: 73.2 },
    { id: "snarl", value: 51 }, { id: "protect", value: 44.8 }, { id: "aurasphere", value: 30.4 },
  ] };
  const pool = { moves, pokemon: [] };
  assert.deepEqual(coverageFor(archaludon, pool, entry), [
    { types: ["Electric", "Dragon", "Steel"] },
    { types: ["Electric", "Dragon", "Steel", "Dark"], variant: "Snarl" },
  ]);
  // Same-type moves below 25% do not count: Charizard's rare Air Slash gives no Flying coverage.
  const charizard = { id: "charizard", types: ["Fire", "Flying"], moves: ["heatwave", "airslash"] };
  assert.deepEqual(coverageFor(charizard, pool, { moves: [{ id: "heatwave", value: 96 }, { id: "airslash", value: 3.5 }] }),
    [{ types: ["Fire"] }]);
  // Without move data, fall back to learnable STAB types.
  assert.deepEqual(coverageFor(charizard, pool, null), [{ types: ["Fire", "Flying"] }]);

  // Variants appear as their own threat only when the extra move hits more of the team.
  const psychic = { id: "psy", name: "Psy", baseSpecies: "Psy", types: ["Psychic"], moves: [] };
  const sample = { moves, pokemon: [psychic, archaludon],
    chart: { Dark: { Psychic: 2 }, Electric: {}, Dragon: {}, Steel: {} } };
  const threats = threatsFor({ members: [{ species: "psy" }] }, sample, { archaludon: entry });
  assert.deepEqual(threats.map((t) => [t.p.id, t.variant]), [["archaludon", "Snarl"]]);
});

test("Threat coverage ignores weak off-type utility moves and fixed damage, but keeps multi-hit moves", () => {
  const moves = {
    fakeout: { name: "Fake Out", type: "Normal", category: "Physical", power: 40 },
    flareblitz: { name: "Flare Blitz", type: "Fire", category: "Physical", power: 120 },
    populationbomb: { name: "Population Bomb", type: "Normal", category: "Physical", power: 20, hits: 10 },
    nuzzle: { name: "Nuzzle", type: "Electric", category: "Physical", power: 20 },
    nightshade: { name: "Night Shade", type: "Ghost", category: "Special", power: 0, fixedDamage: true },
    lowkick: { name: "Low Kick", type: "Fighting", category: "Physical", power: 0 },
    bulletpunch: { name: "Bullet Punch", type: "Steel", category: "Physical", power: 40 },
  };
  const pool = { moves, pokemon: [] };
  const all = (ids) => ({ moves: ids.map((id) => ({ id, value: 95 })) });
  assert.deepEqual(coverageFor({ types: ["Fire", "Dark"], moves: [] }, pool, all(["fakeout", "flareblitz", "nuzzle", "nightshade"])),
    [{ types: ["Fire"] }]);
  assert.deepEqual(coverageFor({ types: ["Bug"], moves: [] }, pool, all(["populationbomb", "lowkick", "bulletpunch"])),
    [{ types: ["Normal", "Fighting"] }]);
  // Same-type moves are never filtered for power.
  assert.deepEqual(coverageFor({ types: ["Steel"], moves: [] }, pool, all(["bulletpunch"])), [{ types: ["Steel"] }]);
});
