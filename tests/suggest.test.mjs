import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeSet } from "../src/engine.mjs";
import {
  makeContext, membersOf, buildCandidates, suggestAdditions, suggestFills, suggestSwaps, suggestCloseSwaps, CLOSE_SWAP_MARGIN, teamScore,
  teammateData, unmeasured, pairShare, isMega, teammateKey, megaStones, movesetsFor, MAX_MEGAS, RARE_PRESENCE, FILTER_MOVE_USAGE, isPriorityAttack,
} from "../src/suggest.mjs";
import { teammateStats, teammateName, playedUnder, megaStones as exportStones } from "../scripts/ratings/lib/teammates.mjs";

const data = JSON.parse(fs.readFileSync(new URL("../public/data/dex.json", import.meta.url)));
const format = data.formats.find((f) => f.id === "regmd");
const pool = data.pools.regmd;
const mon = (id) => pool.pokemon.find((p) => p.id === id);
const move = (name, value) => ({ id: name.toLowerCase().replace(/[^a-z0-9]/g, ""), name, value });

// A small, fixed usage snapshot: enough to exercise move and ability variants.
const usage = {
  incineroar: { rank: 1, name: "Incineroar", moves: [move("Fake Out", 95), move("Flare Blitz", 80), move("Knock Off", 75), move("Parting Shot", 70)], abilities: [{ name: "Intimidate", value: 99 }] },
  rillaboom: { rank: 2, name: "Rillaboom", moves: [move("Fake Out", 90), move("Wood Hammer", 85), move("Grassy Glide", 80), move("U-turn", 60)], abilities: [{ name: "Grassy Surge", value: 99 }] },
  archaludon: { rank: 3, name: "Archaludon", moves: [move("Electro Shot", 90), move("Flash Cannon", 85), move("Draco Meteor", 80), move("Protect", 75), move("Snarl", 60)], abilities: [{ name: "Stamina", value: 99 }] },
  heatran: { rank: 4, name: "Heatran", moves: [move("Heat Wave", 90), move("Flash Cannon", 70), move("Earth Power", 75), move("Protect", 80)], abilities: [{ name: "Flame Body", value: 60 }, { name: "Flash Fire", value: 40 }] },
  charizard: { rank: 5, name: "Charizard", moves: [move("Heat Wave", 95), move("Protect", 85), move("Weather Ball", 70), move("Scorching Sands", 40)], abilities: [] },
  kingambit: { rank: 6, name: "Kingambit", moves: [move("Kowtow Cleave", 95), move("Sucker Punch", 90), move("Iron Head", 80), move("Protect", 80)], abilities: [{ name: "Defiant", value: 90 }] },
  sneasler: { rank: 7, name: "Sneasler", moves: [move("Close Combat", 95), move("Dire Claw", 90), move("Fake Out", 80), move("Protect", 70)], abilities: [{ name: "Unburden", value: 90 }] },
  whimsicott: { rank: 9, name: "Whimsicott", moves: [move("Tailwind", 90), move("Moonblast", 75), move("Encore", 60), move("Protect", 55)], abilities: [{ name: "Prankster", value: 99 }] },
  froslass: { rank: 10, name: "Froslass", moves: [move("Icy Wind", 80), move("Blizzard", 70), move("Shadow Ball", 65), move("Protect", 50)], abilities: [{ name: "Cursed Body", value: 90 }] },
  garchomp: { rank: 8, name: "Garchomp", moves: [move("Earthquake", 95), move("Dragon Claw", 80), move("Rock Slide", 60), move("Protect", 80)], abilities: [{ name: "Rough Skin", value: 90 }] },
};
const teammates = {
  regulations: [{
    id: "regmd", label: "M-D", events: ["e"], teams: 600,
    species: ["Incineroar", "Rillaboom", "Charizard-Mega-Y", "Kingambit"],
    counts: [300, 300, 150, 200],
    pairs: [[0, 1, 200], [0, 2, 100], [2, 3, 90]],
  }],
};
const ctx = makeContext({ pool, types: data.types, usage, teammates, format });
const candidates = buildCandidates(ctx, {});
const set = (id, ability, moves, item = "") => ({ ...makeSet(mon(id)), ability, item: item || mon(id).requiredItem || "", moves: [...moves, "", "", "", ""].slice(0, 4) });
const four = () => ({
  members: [
    set("rillaboom", "Grassy Surge", ["fakeout", "woodhammer", "grassyglide", "uturn"]),
    set("incineroar", "Intimidate", ["fakeout", "flareblitz", "knockoff", "partingshot"]),
    set("sneasler", "Unburden", ["closecombat", "direclaw", "fakeout", "protect"]),
    set("kingambit", "Defiant", ["kowtowcleave", "ironhead", "suckerpunch", "protect"]),
  ],
});

test("Megas are recognised as Mega forms or base forms holding their stone", () => {
  const stones = megaStones(pool);
  assert.ok(isMega(mon("charizardmegay"), null, stones));
  assert.ok(isMega(mon("charizard"), { item: "Charizardite Y" }, stones));
  assert.ok(!isMega(mon("charizard"), { item: "Charcoal" }, stones));
  assert.equal(teammateKey(mon("charizard"), { item: "Charizardite Y" }, stones), "Charizard-Mega-Y");
  assert.equal(teammateKey(mon("charizard"), { item: "" }, stones), "Charizard");
});

test("Suggested sets list common move and ability options as separate entries", () => {
  const archaludon = candidates.filter((c) => c.p.id === "archaludon");
  assert.deepEqual(archaludon.map((c) => c.variant), [null, "Snarl"]);
  assert.ok(archaludon[1].set.moves.includes("snarl"));
  assert.ok(!archaludon[0].set.moves.includes("snarl"));
  // Flash Fire changes a matchup, so Heatran gets a named entry for it; Flame Body doesn't.
  const heatran = candidates.filter((c) => c.p.id === "heatran" && !c.variant?.includes("Flash Cannon"));
  assert.deepEqual(heatran.map((c) => c.variant), [null, "Flash Fire"]);
  // Without move data, a set is the best STAB attacks plus Protect.
  const [fallback] = movesetsFor(mon("glimmora"), pool, null);
  assert.ok(fallback.moves.includes("protect"));
  assert.ok(fallback.moves.some((id) => pool.moves[id].type === "Rock"));
});

test("Additions keep a Mega on the team: only Megas while it has none", () => {
  const members = membersOf(ctx, four());
  const result = suggestAdditions(ctx, members, candidates);
  assert.ok(result.needMega);
  assert.ok(result.list.length > 0);
  assert.ok(result.list.every((s) => s.cand.mega));
  // With a Mega on the team, other Pokémon are suggested too, and never a duplicate species.
  const withMega = four();
  withMega.members.push(set("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  const more = suggestAdditions(ctx, membersOf(ctx, withMega), candidates);
  assert.ok(!more.needMega);
  assert.ok(more.list.some((s) => !s.cand.mega));
  const taken = new Set(["Rillaboom", "Incineroar", "Sneasler", "Kingambit", "Charizard"]);
  assert.ok(more.list.every((s) => !taken.has(s.cand.p.baseSpecies)));
});

test("Fills cover every empty slot with a Mega and at least one filter match", () => {
  const team = four();
  team.members.pop();
  const members = membersOf(ctx, team);
  const filtered = buildCandidates(ctx, { tags: ["Speed Control"] });
  const ids = new Set(filtered.map((c) => c.id));
  const { fills } = suggestFills(ctx, members, [...candidates, ...filtered], { slots: 3, matches: ids });
  assert.ok(fills.length > 0);
  for (const f of fills) {
    assert.equal(f.picks.length, 3);
    assert.ok(f.picks.some((c) => c.mega));
    assert.ok(f.picks.some((c) => ids.has(c.id)));
    assert.equal(new Set(f.picks.map((c) => c.p.baseSpecies)).size, 3);
  }
});

test("Megas are capped at two and can be turned off", () => {
  const mega = (id, ability, moves) => set(id, ability, moves);
  const two = four();
  two.members.splice(2, 2,
    mega("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]),
    mega("garchompmegaz", mon("garchompmegaz").abilities[0], ["earthquake", "dragonclaw", "rockslide", "protect"]));
  const members = membersOf(ctx, two);
  assert.equal(members.filter((m) => m.mega).length, MAX_MEGAS);
  const adds = suggestAdditions(ctx, members, candidates);
  assert.ok(adds.list.length > 0 && adds.list.every((s) => !s.cand.mega));
  const { fills } = suggestFills(ctx, members, candidates, { slots: 2 });
  assert.ok(fills.length > 0 && fills.every((f) => f.picks.every((c) => !c.mega)));

  // One Mega on a full team: swaps may add a second, but never a third, and none when off.
  const full = four();
  full.members.push(mega("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  full.members.push(set("farigiraf", "Armor Tail", ["psychic", "trickroom", "helpinghand", "protect"]));
  const fm = membersOf(ctx, full);
  for (const s of suggestSwaps(ctx, fm, candidates, { limit: 200, perMember: 50 }))
    assert.ok(fm.filter((m) => m !== s.out && m.mega).length + (s.cand.mega ? 1 : 0) <= MAX_MEGAS);
  const off = suggestSwaps(ctx, fm, candidates, { allowMegas: false, limit: 200, perMember: 50 });
  assert.ok(off.length > 0 && off.every((s) => !s.cand.mega && !s.out.mega));

  // Off, with no Mega on the team: suggestions leave a slot free for one.
  const none = membersOf(ctx, four());
  const reserved = suggestAdditions(ctx, none, candidates, { allowMegas: false, slots: 2 });
  assert.ok(reserved.reserve && !reserved.blocked && reserved.list.every((s) => !s.cand.mega));
  const filled = suggestFills(ctx, none, candidates, { slots: 2, allowMegas: false });
  assert.equal(filled.slots, 1);
  assert.deepEqual(filled.fills, []);
  const three = four(); three.members.pop();
  const f2 = suggestFills(ctx, membersOf(ctx, three), candidates, { slots: 3, allowMegas: false });
  assert.equal(f2.slots, 2);
  assert.ok(f2.fills.every((f) => f.picks.length === 2 && f.picks.every((c) => !c.mega)));
  const last = four(); last.members.push(set("farigiraf", "Armor Tail", ["psychic", "trickroom", "helpinghand", "protect"]));
  assert.ok(suggestAdditions(ctx, membersOf(ctx, last), candidates, { allowMegas: false, slots: 1 }).blocked);
});

test("Move filters adapt sets to carry the move and name it", () => {
  const filtered = buildCandidates(ctx, { moveTypes: ["Ice"], tags: ["Speed Control"] });
  assert.ok(filtered.length > 0);
  for (const c of filtered) {
    const moves = c.set.moves.map((id) => pool.moves[id]);
    assert.ok(moves.some((m) => m.type === "Ice" && m.category !== "Status"), `${c.p.name} carries an Ice attack`);
    assert.ok(moves.some((m) => m.tags.includes("Speed Control")), `${c.p.name} carries speed control`);
    assert.ok(c.set.moves.length <= 4);
  }
  const types = buildCandidates(ctx, { types: ["Water"] });
  assert.ok(types.every((c) => c.p.types.includes("Water")));
});

test("Swaps improve the score and never remove the only Mega for a non-Mega", () => {
  const team = four();
  team.members.push(set("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  team.members.push(set("farigiraf", "Armor Tail", ["psychic", "trickroom", "helpinghand", "protect"]));
  const members = membersOf(ctx, team);
  const swaps = suggestSwaps(ctx, members, candidates);
  assert.ok(swaps.length > 0);
  for (const s of swaps) {
    assert.ok(s.delta.total > 0);
    if (s.out.mega) assert.ok(s.cand.mega);
  }
  const only = suggestSwaps(ctx, members, candidates, { only: members[5].uid });
  assert.ok(only.every((s) => s.out.uid === members[5].uid));
});

test("Tournament pairings count Megas by form and favour real partners", () => {
  const mates = teammateData(teammates, format);
  assert.equal(mates.teams, 600);
  const charizard = candidates.find((c) => c.p.id === "charizardmegay" && !c.variant);
  const members = membersOf(ctx, { members: [set("kingambit", "Defiant", ["kowtowcleave", "suckerpunch", "ironhead", "protect"])] });
  const result = suggestAdditions(ctx, members, candidates, { limit: 400 });
  const entry = result.list.find((s) => s.cand === charizard);
  assert.ok(entry.delta.raw.teammates > 0);
  assert.equal(entry.partners[0].name, "Kingambit");

  // Export side: teams grouped by regulation window, Mega Stones resolved, pairs counted once.
  const stones = exportStones(data.pools.national.items);
  assert.equal(teammateName("Charizard", "Charizardite Y", stones), "Charizard-Mega-Y");
  assert.equal(teammateName("Charizard", "Life Orb", stones), "Charizard");
  const team = (...species) => ({ pokemon: species.map(([s, item]) => ({ species: s, item })) });
  const ds = {
    tournaments: [
      { id: "old", start_date: "2025-05-01" },
      { id: "a", start_date: "2026-12-05" },
      { id: "b", start_date: "2026-12-12" },
    ],
    teams: new Map([
      ["old|1", team(["Incineroar"], ["Rillaboom"])],
      ["a|1", team(["Incineroar"], ["Charizard", "Charizardite Y"])],
      ["a|2", team(["Incineroar"], ["Charizard", "Charizardite Y"], ["Rillaboom"])],
      ["b|1", team(["Incineroar"], ["Rillaboom"])],
    ]),
  };
  const out = teammateStats(ds, [{ id: "regmd", label: "M-D", start: "2026-12-02", end: "2027-03-03" }], stones);
  const [reg] = out.regulations;
  assert.deepEqual(reg.events, ["a", "b"]);
  assert.equal(reg.teams, 3);
  const n = (a, b) => reg.pairs.find(([i, j]) => [reg.species[i], reg.species[j]].sort().join() === [a, b].sort().join())?.[2];
  assert.equal(n("Incineroar", "Charizard-Mega-Y"), 2);
  assert.equal(n("Incineroar", "Rillaboom"), 2);
  assert.equal(n("Charizard-Mega-Y", "Rillaboom"), undefined); // seen once: below the minimum
});

test("Rarely used Pokémon are penalised; played ones are not", () => {
  const withMega = four();
  withMega.members.push(set("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  const members = membersOf(ctx, withMega);
  const { list } = suggestAdditions(ctx, members, candidates, { limit: 1000 });
  const rare = list.filter((s) => s.cand.presence === 0);
  const played = list.filter((s) => s.cand.presence >= RARE_PRESENCE);
  assert.ok(rare.length && played.length);
  assert.ok(rare.every((s) => s.delta.raw.presence < 0));
  assert.ok(played.every((s) => s.delta.raw.presence > 0));
});

test("Lists show one entry per Pokémon, and close alternatives sit just below no gain", () => {
  const withMega = four();
  withMega.members.push(set("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  const { list } = suggestAdditions(ctx, membersOf(ctx, withMega), candidates, { limit: 1000 });
  const ids = list.map((s) => s.cand.p.id);
  assert.equal(new Set(ids).size, ids.length);
  // The kept entry is the Pokémon's best-scoring set.
  const archaludon = list.find((s) => s.cand.p.id === "archaludon");
  assert.ok(archaludon);

  const full = four();
  full.members.push(set("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  full.members.push(set("farigiraf", "Armor Tail", ["psychic", "trickroom", "helpinghand", "protect"]));
  const fm = membersOf(ctx, full);
  const close = suggestCloseSwaps(ctx, fm, candidates);
  assert.ok(close.length > 0);
  assert.ok(close.every((s) => s.delta.total <= 0.05 && s.delta.total > -CLOSE_SWAP_MARGIN));
  for (let i = 1; i < close.length; i++) assert.ok(close[i - 1].delta.total >= close[i].delta.total);
  const better = new Set(suggestSwaps(ctx, fm, candidates, { limit: 500, perMember: 500 }).map((s) => s.out.uid + s.cand.id));
  assert.ok(close.every((s) => !better.has(s.out.uid + s.cand.id)));
});

test("Threat reasons list one move per attacking type the threat carries", () => {
  const texts = suggestAdditions(ctx, membersOf(ctx, four()), candidates, { limit: 1000 }).list
    .flatMap((s) => s.reasons).map((r) => r.text);
  const hits = texts.filter((t) => / now hits \d members/.test(t));
  assert.ok(hits.length > 0);
  for (const text of hits) assert.match(text, /^[^()]+ now hits \d members(, down from \d)? \([A-Z][^()]*\)$/);
  // Each listed move is a real damaging move of one of the threat's attacking types.
  for (const e of ctx.field.threats) {
    assert.equal(e.moves.length, e.types.length);
    e.moves.forEach((name, i) => {
      if (!name) return;
      const m = Object.values(pool.moves).find((x) => x.name === name);
      assert.equal(m.type, e.types[i], `${e.p.name}: ${name}`);
      assert.notEqual(m.category, "Status");
    });
  }
  // A move variant names its own move for its type.
  const snarl = ctx.field.threats.find((e) => e.p.id === "archaludon" && e.variant === "Snarl");
  assert.ok(snarl.moves.includes("Snarl"));
});

test("Move filters only use moves a Pokémon runs; Priority means priority attacks", () => {
  const mv = (id) => pool.moves[id];
  assert.ok(isPriorityAttack(mv("suckerpunch")) && isPriorityAttack(mv("aquajet")));
  assert.ok(isPriorityAttack(mv("grassyglide"), "Grassy Surge") && !isPriorityAttack(mv("grassyglide"), "Overgrow"));
  const rilla = buildCandidates(ctx, { tags: ["Priority"] }).filter((c) => c.p.id === "rillaboom");
  assert.ok(rilla.length && rilla.every((c) => c.set.ability === "Grassy Surge" && c.set.moves.includes("grassyglide")));
  assert.ok(!isPriorityAttack(mv("protect")) && !isPriorityAttack(mv("fakeout")) && !isPriorityAttack(mv("feint")));
  for (const filters of [{ tags: ["Priority"] }, { tags: ["Speed Control"] }, { moveTypes: ["Ice"] }]) {
    const list = buildCandidates(ctx, filters);
    assert.ok(list.length > 0, JSON.stringify(filters));
    for (const c of list) {
      const used = new Map((usage[c.p.id]?.moves || usage[c.p.baseSpecies.toLowerCase()]?.moves || []).map((u) => [u.id, u.value]));
      const qualifying = c.set.moves.filter((id) =>
        filters.tags?.[0] === "Priority" ? isPriorityAttack(mv(id), c.set.ability)
        : filters.tags ? mv(id).tags.includes(filters.tags[0])
        : mv(id).type === "Ice" && mv(id).category !== "Status");
      assert.ok(qualifying.some((id) => (used.get(id) || 0) >= FILTER_MOVE_USAGE), `${c.p.name} runs a qualifying move`);
    }
  }
  // Kingambit never runs speed control in this snapshot, so it isn't offered with it added.
  assert.ok(!buildCandidates(ctx, { tags: ["Speed Control"] }).some((c) => c.p.id === "kingambit"));
  // Pokémon without move usage data don't match move filters.
  assert.ok(buildCandidates(ctx, { tags: ["Priority"] }).every((c) => usage[c.p.id] || c.mega));
});

test("Additions and fills are scored against a typical pick, without changing the ranking", () => {
  const withMega = four();
  withMega.members.push(set("charizardmegay", "Drought", ["heatwave", "protect", "weatherball", "solarbeam"]));
  const members = membersOf(ctx, withMega);
  const { list, typical } = suggestAdditions(ctx, members, candidates, { limit: 1000 });
  for (const s of list) {
    for (const k of ["total", "defence", "offence", "teammates", "presence"])
      assert.ok(Math.abs(s.delta[k] - (s.delta.raw[k] - typical[k])) < 1e-9);
    const parts = s.delta.defence + s.delta.offence + s.delta.teammates + s.delta.presence;
    assert.ok(Math.abs(parts - s.delta.total) < 1e-9);
  }
  // Ranking is by the same score, raw or relative.
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].delta.raw.total >= list[i].delta.raw.total - 1e-9);
  // Defence is centred: some picks gain on it relative to typical, some lose.
  assert.ok(list.some((s) => s.delta.defence > 0) && list.some((s) => s.delta.defence < 0));
  const two = membersOf(ctx, { members: four().members.slice(0, 2) });
  const { fills } = suggestFills(ctx, two, candidates, { slots: 4 });
  assert.ok(fills.length > 0);
  for (const f of fills) assert.ok(Number.isFinite(f.delta.total) && Number.isFinite(f.delta.raw.total));
  // The best fills beat a typical fill.
  assert.ok(fills[0].delta.total > 0);
});

test("Defence scores how weaknesses are spread, not how many there are", () => {
  const T = ctx.field.types;
  const shape = (members) => {
    const weak = T.map((_, i) => members.filter((m) => m.profile.dWeak[i] > 0).length);
    const s = teamScore(ctx, members);
    return { total: weak.reduce((a, b) => a + b, 0), max: Math.max(...weak), defence: s.defType + s.defThreat, defType: s.defType };
  };
  // Four members weak to Ground (and three to Fighting), but few weaknesses overall.
  const stacked = membersOf(ctx, { members: [
    set("incineroar", "Intimidate", ["fakeout", "flareblitz", "knockoff", "partingshot"]),
    set("kingambit", "Defiant", ["kowtowcleave", "ironhead", "suckerpunch", "protect"]),
    set("sneasler", "Unburden", ["closecombat", "direclaw", "fakeout", "protect"]),
    set("archaludon", "Stamina", ["electroshot", "flashcannon", "dracometeor", "protect"]),
    set("floettemega", "Fairy Aura", ["moonblast", "calmmind", "protect", "drainingkiss"]),
    set("golisopodmega", "Tough Claws", ["leechlife", "ironhead", "suckerpunch", "protect"]),
  ] });
  // More weaknesses in total, but never more than two members weak to one type.
  const spread = membersOf(ctx, { members: [
    set("torkoal", "Drought", ["eruption", "heatwave", "protect", "earthpower"]),
    set("garchomp", "Rough Skin", ["dragonclaw", "earthquake", "rockslide", "protect"]),
    set("froslassmega", "Snow Warning", ["blizzard", "shadowball", "icywind", "protect"]),
    set("tyranitar", "Sand Stream", ["rockslide", "knockoff", "lowkick", "protect"]),
    set("venusaur", "Chlorophyll", ["gigadrain", "sludgebomb", "sleeppowder", "protect"]),
    set("basculegionf", "Swift Swim", ["wavecrash", "shadowball", "aquajet", "protect"]),
  ] });
  const a = shape(stacked), b = shape(spread);
  assert.ok(a.max >= 4 && b.max <= 2 && b.total > a.total, JSON.stringify({ a, b }));
  // Heatran hits every member of the stacked team.
  const heatran = ctx.field.threats.findIndex((e) => e.p.id === "heatran" && !e.variant);
  assert.ok(stacked.every((m) => m.profile.tHit[heatran] > 0));
  // Type matchups alone favour the spread team despite its 11 extra weaknesses.
  assert.ok(b.defType > a.defType, JSON.stringify({ a, b }));

  // The same holds across many spread-out teams with more weaknesses than the stacked one.
  const pool6 = candidates.filter((c) => !c.variant);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let n = 0, wins = 0, winsAll = 0;
  for (let k = 0; k < 20000 && n < 300; k++) {
    const team = [];
    while (team.length < 6) {
      const c = pool6[Math.floor(rand() * pool6.length)];
      if (!team.some((m) => m.p.baseSpecies === c.p.baseSpecies)) team.push({ ...c, uid: `s${team.length}` });
    }
    const s = shape(team);
    if (s.max > 2 || s.total <= a.total) continue;
    n++;
    if (s.defType > a.defType) wins++;
    if (s.defence > a.defence) winsAll++;
  }
  assert.ok(n >= 100, `only ${n} spread teams sampled`);
  assert.ok(wins / n >= 0.8, `${wins}/${n} spread teams beat the stacked one on type matchups`);
  // With likely threats included too (how many members each one hits).
  assert.ok(winsAll / n >= 0.85, `${winsAll}/${n} spread teams beat the stacked one on defence`);
});

test("Events count under the rules they were played under", () => {
  const md = { id: "regmd" }, mc = { id: "regmc" };
  const legal = new Map([["regmd", new Set(["Incineroar", "Heatran", "Rillaboom"])], ["regmc", new Set(["Incineroar", "Rillaboom"])]]);
  // Early in M-D's window, but no team uses anything M-D added: played under M-C.
  assert.equal(playedUnder(md, mc, [["Incineroar", "Rillaboom"]], legal), mc);
  // One team with Heatran (new in M-D): M-D.
  assert.equal(playedUnder(md, mc, [["Incineroar"], ["Heatran", "Rillaboom"]], legal), md);
  // Without the regulations' Pokémon lists, the window decides.
  assert.equal(playedUnder(md, mc, [["Incineroar"]], new Map()), md);
  assert.equal(playedUnder(md, undefined, [["Incineroar"]], legal), md);
});

test("Pairings only count regulations where both Pokémon were legal", () => {
  const reg = (id, label, teams, list) => {
    const counts = new Map(), pairs = new Map();
    for (const team of list) for (const s of team) counts.set(s, (counts.get(s) || 0) + 1);
    const species = [...counts.keys()];
    for (const team of list)
      for (let a = 0; a < team.length; a++)
        for (let b = a + 1; b < team.length; b++) {
          const [i, j] = [species.indexOf(team[a]), species.indexOf(team[b])].sort((x, y) => x - y);
          pairs.set(`${i},${j}`, (pairs.get(`${i},${j}`) || 0) + 1);
        }
    return { id, label, teams, events: [id], species, counts: species.map((s) => counts.get(s)), pairs: [...pairs].map(([k, n]) => [...k.split(",").map(Number), n]) };
  };
  const repeat = (n, team) => Array.from({ length: n }, () => team);
  const file = { regulations: [
    reg("regmd", "M-D", 40, [...repeat(20, ["Heatran", "Incineroar"]), ...repeat(20, ["Incineroar", "Rillaboom"])]),
    reg("regmc", "M-C", 200, [...repeat(150, ["Incineroar", "Rillaboom"]), ...repeat(50, ["Incineroar", "Kingambit"])]),
  ] };
  const names = (...list) => ({ pokemon: list.map((name) => ({ name })) });
  const pools = { regmd: names("Heatran", "Incineroar", "Rillaboom", "Kingambit"), regmc: names("Incineroar", "Rillaboom", "Kingambit") };
  const national = data.formats.find((f) => f.id === "national");
  const mates = teammateData(file, national, pools);
  // Heatran's legal teams are M-D's only, so its 20 Incineroar teams are half, not a twelfth.
  assert.equal(mates.legalTeams("Heatran"), 40);
  assert.equal(mates.legalTeams("Incineroar"), 240);
  assert.equal(pairShare(mates, "Incineroar", "Heatran"), 0.5);
  assert.equal(pairShare(mates, "Heatran", "Incineroar"), 1);
  // Without pools, Heatran looks rare across all 240 teams.
  const plain = teammateData(file, national);
  assert.equal(plain.legalTeams("Heatran"), 240);

  // A Pokémon with no teams from a regulation where it was legal gets a typical pairing, not 0.
  const mcOnly = { regulations: [file.regulations[1]] };
  const ctxM = makeContext({ pool: data.pools.national, pools, types: data.types, usage: null, teammates: mcOnly, format: national });
  assert.ok(unmeasured(ctxM.mates, "Heatran") && !unmeasured(ctxM.mates, "Kingambit"));
  const [h] = buildCandidates(ctxM, {}).filter((c) => c.p.name === "Heatran");
  const [k] = buildCandidates(ctxM, {}).filter((c) => c.p.name === "Kingambit");
  const [r] = buildCandidates(ctxM, {}).filter((c) => c.p.name === "Rillaboom");
  const membersM = membersOf(ctxM, { members: [ { ...makeSet(data.pools.national.pokemon.find((p) => p.id === "incineroar")), ability: "Intimidate", item: "", moves: ["fakeout", "", "", ""] } ] });
  const t = (c) => teamScore(ctxM, [...membersM, { ...c, uid: "x" }]).teammates;
  assert.ok(h.unmeasured && t(h) > 0, "typical, not zero");
  // Incineroar's typical pairing: between its weaker (Kingambit) and stronger (Rillaboom) partner.
  assert.ok(t(k) < t(h) && t(h) < t(r), JSON.stringify([t(k), t(h), t(r)]));
});
