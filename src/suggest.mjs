// Team suggestions: which Pokémon to add to a team, or swap into a full one.
//
// Everything is ranked by one team score, so adding and swapping follow the same rules:
//
//   defence   per attacking type: resistances (diminishing) minus weaknesses (stacking
//             weaknesses cost more and more), weighted by how often the field uses that type;
//             per likely threat: members it hits super effectively, members that resist it.
//   offence   per defending type: members hitting it super effectively (diminishing, so a
//             fourth hitter adds little), minus members it resists; per likely wall the same.
//   teammates how often each pair of the team's Pokémon appear together on tournament team
//             sheets (Player Ratings data), for the regulation in use.
//   presence  a bonus for Pokémon that see play, and a penalty for ones that barely do
//             (play rate under RARE_PRESENCE), so typing alone can't promote unused ones.
//
// The weights give defence, offence and teammates a similar spread across candidates, so no
// one of them decides the ranking alone (defence used to vary 2-5x more than the others).
//
// A suggestion's value is how much it raises the score. Because the score has diminishing
// returns, a swap that removes a stacked weakness or a redundant attacker gains, without any
// special case for it.
//
// The "field" is the top FIELD_SIZE Pokémon by overall usage, weighted by rank. Threats use
// coverageFor (each common off-type move its own entry) and walls use wallAbilities (each
// common alternate ability its own entry), exactly as the Team profile does. Candidates follow
// the same rule: "Archaludon" and "Archaludon (Snarl)", "Heatran" and "Heatran (Flash Fire)".
import {
  effectiveness, attacksFor, attackEffectiveness, coverageFor, overallUsageFor, wallAbilities,
  COVERAGE_STAB, COVERAGE_OFF_TYPE, COVERAGE_VARIANT, COVERAGE_MIN_POWER,
} from "./engine.mjs";

export const FIELD_SIZE = 80;
// Tournament teams to collect before pairings are trusted; older regulations fill the gap.
export const TEAMMATE_MIN_TEAMS = 500;
// A common move or ability variant of a field Pokémon counts this much of its base weight.
const VARIANT_WEIGHT = 0.5;
// Each part of the score; the field and type weights are normalised so these compare.
export const WEIGHTS = { defType: 0.5, defThreat: 0.5, offType: 1, offWall: 1, teammates: 7, presence: 4, rarity: 6 };
// Play rate (0-1: usage rank weight or share of tournament teams) below which a Pokémon is
// penalised, up to WEIGHTS.rarity at zero. 0.2 is about rank 45, or 1% of tournament teams.
export const RARE_PRESENCE = 0.2;
const playValue = (presence) =>
  WEIGHTS.presence * presence - WEIGHTS.rarity * Math.max(0, 1 - presence / RARE_PRESENCE);
const SCALE = 10;

const rankWeight = (rank) => 1 / (1 + (rank - 1) / 10);
// Concave reward for the nth resist or hitter, and a convex penalty for stacked weaknesses.
const R = (k) => 2.4 * (1 - 0.6 ** k);
const W = (k) => 0.2 * k * k + 0.2 * k;

// ---- Megas -------------------------------------------------------------------

/** Mega Stone name -> { "Base": "Base-Mega" } for the pool's items. */
export function megaStones(pool) {
  return new Map(pool.items.filter((i) => i.megaStone).map((i) => [i.name, i.megaStone]));
}
/** A Mega form, or a base form holding its Mega Stone. */
export function isMega(p, set, stones) {
  if (p.requiredItem && stones.has(p.requiredItem)) return true;
  return !!stones.get(set?.item)?.[p.name];
}
/** The name tournament data counts a Pokémon under (its Mega form when it holds its stone). */
export function teammateKey(p, set, stones) {
  if (p.requiredItem && stones.has(p.requiredItem)) return p.name;
  return stones.get(set?.item)?.[p.name] ?? p.name;
}

// ---- Tournament teammates -----------------------------------------------------

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Pairings for a format from teammates.json: its own regulation first, then older ones (then
 * newer) until TEAMMATE_MIN_TEAMS teams are counted. National Dex uses every regulation.
 * With `pools` (regulation id -> pool), a pair is only counted from regulations where both
 * Pokémon were legal, so a Pokémon new to the format isn't measured against teams that
 * couldn't have used it.
 */
export function teammateData(file, format, pools = null) {
  const regs = (file?.regulations || []).filter((r) => r.teams);
  if (!regs.length) return null;
  let chosen = regs;
  if (format.usage?.window) {
    const i = file.regulations.findIndex((r) => r.id === format.id);
    const all = file.regulations;
    const order = i < 0 ? all : [...all.slice(i), ...all.slice(0, i).reverse()];
    chosen = [];
    let n = 0;
    for (const r of order) {
      if (n >= TEAMMATE_MIN_TEAMS) break;
      if (!r.teams) continue;
      chosen.push(r);
      n += r.teams;
    }
  }
  const counts = new Map(), pairs = new Map();
  let teams = 0, events = 0;
  const parts = [];
  for (const r of chosen) {
    teams += r.teams;
    events += r.events.length;
    const own = new Map(r.species.map((name, i) => [name, r.counts[i]]));
    const ownPairs = new Map(r.pairs.map(([a, b, n]) => [pairKey(r.species[a], r.species[b]), n]));
    own.forEach((n, name) => counts.set(name, (counts.get(name) || 0) + n));
    ownPairs.forEach((n, key) => pairs.set(key, (pairs.get(key) || 0) + n));
    const names = pools?.[r.id]?.pokemon;
    parts.push({ teams: r.teams, counts: own, pairs: ownPairs, legal: names ? new Set(names.map((p) => p.name)) : null });
  }
  const legalIn = (r, name) => !r.legal || r.legal.has(name) || r.counts.has(name);
  const teamsFor = new Map();
  return {
    teams, events, counts, pairs, labels: chosen.map((r) => r.label), parts, legalIn,
    /** Team sheets from regulations where `name` was legal. */
    legalTeams(name) {
      if (!teamsFor.has(name)) teamsFor.set(name, parts.reduce((n, r) => n + (legalIn(r, name) ? r.teams : 0), 0));
      return teamsFor.get(name);
    },
    scores: new Map(),
    typical: new Map(),
  };
}

/**
 * Teams, counts and pair count of a and b from the regulations where both were legal, or null
 * when there are none (no data on the pair, rather than never paired).
 */
function median(xs) {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : 0;
}
function measured(mates, a, b) {
  let teams = 0, na = 0, nb = 0, n = 0;
  const key = pairKey(a, b);
  for (const r of mates.parts) {
    if (!mates.legalIn(r, a) || !mates.legalIn(r, b)) continue;
    teams += r.teams;
    na += r.counts.get(a) || 0;
    nb += r.counts.get(b) || 0;
    n += r.pairs.get(key) || 0;
  }
  return teams ? { teams, na, nb, n } : null;
}
const smoothed = ({ teams, na, nb, n }) => {
  if (!n) return 0;
  const k = Math.max(10, teams * 0.01);
  return n / Math.sqrt((na + k) * (nb + k));
};
// Pokémon whose typical pairing is measured against the most counted ones.
const TYPICAL_PAIR_FIELD = 60;
/**
 * A Pokémon's typical pairing: the median over the most used Pokémon it shares a regulation
 * with (a few strong partnerships would lift a mean above a typical pick).
 */
function typicalPair(mates, a) {
  if (mates.typical.has(a)) return mates.typical.get(a);
  const field = [...mates.counts].sort((x, y) => y[1] - x[1]).slice(0, TYPICAL_PAIR_FIELD).map(([name]) => name);
  const scores = [];
  for (const b of field) {
    if (b === a) continue;
    const m = measured(mates, a, b);
    if (m) scores.push(smoothed(m));
  }
  const out = scores.length ? median(scores) : null;
  mates.typical.set(a, out);
  return out;
}
/**
 * Pairing strength of two Pokémon, 0..1 (smoothed, so a handful of teams counts for little).
 * With no regulation where both were legal, a typical pairing is assumed instead of none.
 */
function pairScore(mates, a, b) {
  if (!mates || a === b) return 0;
  const key = pairKey(a, b);
  let v = mates.scores.get(key);
  if (v === undefined) {
    const m = measured(mates, a, b);
    if (m) v = smoothed(m);
    else {
      const known = [typicalPair(mates, a), typicalPair(mates, b)].filter((x) => x != null);
      v = known.length ? known.reduce((x, y) => x + y, 0) / known.length : 0;
    }
    mates.scores.set(key, v);
  }
  return v;
}
/** Share of `of`'s tournament teams that also had `withName`, where both were legal. */
export function pairShare(mates, of, withName) {
  const m = mates && measured(mates, of, withName);
  return m?.na ? m.n / m.na : 0;
}
/** Whether a Pokémon has no tournament team sheets from a regulation where it was legal. */
export const unmeasured = (mates, name) => !!mates && mates.legalTeams(name) === 0;

// ---- The field -------------------------------------------------------------------

/**
 * Likely opponents: { threats: [{ p, variant, types, w }], walls: [{ p, ability, variant, w }],
 * attW, defW (per type), source }. A usage entry shared by several forms (a Pokémon and its
 * Megas) is split by how often each form appears on tournament teams.
 */
export function buildField(pool, types, usage, mates) {
  let groups = [];
  let source = "usage";
  if (usage && Object.keys(usage).length) {
    const byRank = new Map();
    for (const p of pool.pokemon) {
      const entry = overallUsageFor(p, usage);
      if (!entry || entry.rank > FIELD_SIZE) continue;
      if (!byRank.has(entry.rank)) byRank.set(entry.rank, { rank: entry.rank, entry, forms: [] });
      byRank.get(entry.rank).forms.push(p);
    }
    groups = [...byRank.values()];
  } else if (mates) {
    source = "tournaments";
    const byName = new Map(pool.pokemon.map((p) => [p.name, p]));
    groups = [...mates.counts]
      .filter(([name]) => byName.has(name))
      .map(([name, n]) => [name, n / (mates.legalTeams(name) || 1)])
      .sort((a, b) => b[1] - a[1])
      .slice(0, FIELD_SIZE)
      .map(([name], i) => ({ rank: i + 1, entry: null, forms: [byName.get(name)] }));
  } else {
    source = "stats";
    groups = pool.pokemon
      .filter((p) => !p.battleOnly || p.requiredItem)
      .sort((a, b) => b.bst - a.bst)
      .slice(0, FIELD_SIZE)
      .map((p, i) => ({ rank: i + 1, entry: null, forms: [p] }));
  }
  const threats = [], walls = [];
  for (const g of groups) {
    const counted = g.forms.map((p) => mates?.counts.get(p.name) || 0);
    const total = counted.reduce((a, b) => a + b, 0);
    let shares;
    if (total) shares = counted.map((n) => n / total);
    else {
      const standard = g.forms.map((p) => !p.battleOnly);
      const n = standard.filter(Boolean).length;
      shares = n ? standard.map((s) => (s ? 1 / n : 0)) : g.forms.map(() => 1 / g.forms.length);
    }
    g.forms.forEach((p, i) => {
      const w = rankWeight(g.rank) * shares[i];
      if (!w) return;
      coverageFor(p, pool, g.entry).forEach((c, j) => {
        if (c.types.length)
          threats.push({
            p, variant: c.variant || null, types: c.types,
            moves: c.types.map((t) => coverageMove(p, pool, g.entry, t, c.variant)),
            w: w * (j ? VARIANT_WEIGHT : 1),
          });
      });
      const abilities = g.entry ? wallAbilities(p, g.entry) : [...new Set(p.abilities.filter(Boolean))];
      const list = abilities.length ? abilities : [""];
      list.forEach((ability, j) =>
        walls.push({
          p, ability,
          variant: list.length > 1 && ability ? ability : null,
          w: g.entry ? w * (j ? VARIANT_WEIGHT : 1) : w / list.length,
        }),
      );
    });
  }
  const attRaw = types.map((t) => threats.reduce((n, e) => n + (e.types.includes(t) ? e.w : 0), 0));
  const defRaw = types.map((t) => walls.reduce((n, e) => n + (e.p.types.includes(t) ? e.w : 0), 0));
  normalise(threats);
  normalise(walls);
  const field = { threats, walls, attW: typeWeights(attRaw), defW: typeWeights(defRaw), source, types };
  // Each wall's multiplier per attacking type, for fast offence checks.
  const ti = new Map(types.map((t, i) => [t, i]));
  field.typeIndex = ti;
  field.wallTable = walls.map((f) => types.map((t) => effectiveness(t, f.p, pool.chart, f.ability)));
  return field;
}
/**
 * The move a threat uses for one of its attacking types: its variant move for that type, else
 * its most used damaging move of the type (weak off-type utility moves excluded, as in
 * coverageFor), else the strongest it can learn. Null if none is found.
 */
function coverageMove(p, pool, entry, type, variant) {
  const of = (id) => pool.moves[id];
  if (variant) {
    const v = Object.values(pool.moves).find((m) => m.name === variant);
    if (v?.type === type) return v.name;
  }
  const legal = new Set(p.moves);
  const used = [...(entry?.moves || [])]
    .sort((a, b) => b.value - a.value)
    .map((u) => of(u.id))
    .find((m) => legal.has(m?.id) && isDamaging(m) && m.type === type && (p.types.includes(type) || !isWeak(m)));
  if (used) return used.name;
  const learnable = p.moves
    .map(of)
    .filter((m) => isDamaging(m) && m.type === type && m.power > 0)
    .sort((a, b) => strength(b) - strength(a))[0];
  return learnable?.name ?? null;
}
function normalise(entries) {
  const total = entries.reduce((n, e) => n + e.w, 0) || 1;
  for (const e of entries) e.w = (e.w / total) * SCALE;
}
function typeWeights(raw) {
  const max = Math.max(...raw) || 1;
  const w = raw.map((v) => 0.25 + (0.75 * v) / max);
  const total = w.reduce((a, b) => a + b, 0);
  return w.map((v) => (v / total) * SCALE);
}

// ---- Profiles ------------------------------------------------------------------

// Abilities and moves whose effect the fast wall table can't express.
const SPECIAL_ATTACKER = new Set(["Scrappy", "Mind's Eye", "Mold Breaker", "Teravolt", "Turboblaze"]);
const SPECIAL_MOVES = new Set(["freezedry", "flyingpress"]);

/**
 * How one set fares against the field, as per-index flags the team score sums: defensive
 * weak/resist per type and hit/safe per threat; offensive super-effective/resisted per type
 * and per wall.
 */
export function profileOf(p, set, pool, field) {
  const { types, chart } = { types: field.types, chart: pool.chart };
  const T = types.length, E = field.threats.length, F = field.walls.length;
  const raw = types.map((t) => effectiveness(t, p, chart, set.ability, set.item));
  const v = {
    raw,
    dWeak: new Float32Array(T), dRes: new Float32Array(T),
    tHit: new Float32Array(E), tSafe: new Float32Array(E),
    oSE: new Float32Array(T), oRes: new Float32Array(T),
    wSE: new Float32Array(F), wWall: new Float32Array(F),
    attacker: 0,
  };
  raw.forEach((x, i) => {
    v.dWeak[i] = x > 2 ? 1.5 : x > 1 ? 1 : 0;
    v.dRes[i] = x === 0 ? 1.25 : x < 1 ? 1 : 0;
  });
  field.threats.forEach((e, i) => {
    const x = Math.max(0, ...e.types.map((t) => raw[field.typeIndex.get(t)] ?? 1));
    v.tHit[i] = x > 2 ? 1.5 : x > 1 ? 1 : 0;
    v.tSafe[i] = x < 1 ? 1 : 0;
  });
  const attacks = attacksFor(set, pool);
  if (attacks.length) {
    v.attacker = 1;
    types.forEach((t, i) => {
      const best = Math.max(...attacks.map((a) => attackEffectiveness(a, set, { types: [t] }, chart)));
      v.oSE[i] = best > 1 ? 1 : 0;
      v.oRes[i] = best < 1 ? 1 : 0;
    });
    const special = SPECIAL_ATTACKER.has(set.ability);
    field.walls.forEach((f, i) => {
      let best = 0;
      for (const a of attacks) {
        const x = special || SPECIAL_MOVES.has(a.move.id)
          ? attackEffectiveness(a, set, f.p, chart, f.ability)
          : field.wallTable[i][field.typeIndex.get(a.type)] ?? 1;
        if (x > best) best = x;
      }
      v.wSE[i] = best > 1 ? 1 : 0;
      v.wWall[i] = best < 1 ? 1 : 0;
    });
  }
  return v;
}
const KEYS = ["dWeak", "dRes", "tHit", "tSafe", "oSE", "oRes", "wSE", "wWall"];
const vecKey = (v) => KEYS.map((k) => v[k].join("")).join("|");

function emptySum(field) {
  const T = field.types.length, E = field.threats.length, F = field.walls.length;
  return {
    dWeak: new Float32Array(T), dRes: new Float32Array(T),
    tHit: new Float32Array(E), tSafe: new Float32Array(E),
    oSE: new Float32Array(T), oRes: new Float32Array(T),
    wSE: new Float32Array(F), wWall: new Float32Array(F),
  };
}
function addTo(sum, v, sign = 1) {
  for (const k of KEYS) {
    const a = sum[k], b = v[k];
    for (let i = 0; i < a.length; i++) a[i] += sign * b[i];
  }
}

// Per-index scores, shared by the total and the explanations.
const sDefType = (weak, res) => R(res) - W(weak) - 0.5 * Math.max(0, weak - res) ** 2;
const sThreat = (hit, safe) => 0.6 * R(safe) - W(hit) - 0.3 * Math.max(0, hit - safe) ** 2;
const sOffType = (se, res) => R(se) - 0.3 * W(res) - (se < 0.5 ? 0.4 : 0);
const sWall = (se, walled) => R(se) - 0.5 * W(walled) - (se < 0.5 ? 0.3 : 0);

/** Type and field parts of the score for base + plus - minus profiles. */
function fieldScore(field, base, plus = [], minus = []) {
  const at = (k, i) => {
    let x = base[k][i];
    for (const p of plus) x += p[k][i];
    for (const p of minus) x -= p[k][i];
    return x;
  };
  let defType = 0, defThreat = 0, offType = 0, offWall = 0;
  const T = field.types.length;
  for (let i = 0; i < T; i++) {
    defType += field.attW[i] * sDefType(at("dWeak", i), at("dRes", i));
    offType += field.defW[i] * sOffType(at("oSE", i), at("oRes", i));
  }
  for (let i = 0; i < field.threats.length; i++)
    defThreat += field.threats[i].w * sThreat(at("tHit", i), at("tSafe", i));
  for (let i = 0; i < field.walls.length; i++)
    offWall += field.walls[i].w * sWall(at("wSE", i), at("wWall", i));
  return { defType, defThreat, offType, offWall };
}

// ---- Context, members and candidates -----------------------------------------------

/** Everything that depends on the pool and data but not on the team. */
export function makeContext({ pool, types, usage, teammates, format, pools = null }) {
  const mates = teammateData(teammates, format, pools);
  const stones = megaStones(pool);
  const field = buildField(pool, types, usage, mates);
  return { pool, types, usage, mates, stones, field };
}

function presenceOf(ctx, p, key) {
  const entry = overallUsageFor(p, ctx.usage || {});
  const own = entry && !entry.startingForm && entry.rank <= 150 ? rankWeight(entry.rank) : 0;
  const legal = ctx.mates?.legalTeams(key);
  const share = legal ? (ctx.mates.counts.get(key) || 0) / legal : 0;
  const played = Math.sqrt(Math.min(1, share / 0.3));
  // Megas share their base form's usage rank; without tournament data, count it partly.
  const shared = entry?.startingForm && !ctx.mates ? 0.7 * rankWeight(entry.rank) : 0;
  return Math.max(own, played, shared);
}

/** The team's members, profiled. Members not in the pool are left out. */
export function membersOf(ctx, team) {
  return team.members
    .map((set) => {
      const p = ctx.pool.pokemon.find((x) => x.id === set.species);
      if (!p) return null;
      const key = teammateKey(p, set, ctx.stones);
      return {
        uid: set.uid, p, set, key,
        mega: isMega(p, set, ctx.stones),
        presence: presenceOf(ctx, p, key),
        profile: profileOf(p, set, ctx.pool, ctx.field),
      };
    })
    .filter(Boolean);
}

const isDamaging = (m) => m && m.category !== "Status" && !m.fixedDamage;
const isWeak = (m) => m.power > 0 && m.power * (m.hits || 1) < COVERAGE_MIN_POWER;
const strength = (m) => (m.power || 60) * (m.hits || 1) * (m.accuracy === true ? 1 : (m.accuracy || 100) / 100);

/**
 * Movesets to suggest for a Pokémon. With usage data: its four most used moves, plus one set per
 * common off-type move (used 50-70%) that adds a new attacking type, like coverageFor's threat
 * variants. Without: its strongest STAB attack per type, and Protect.
 */
export function movesetsFor(p, pool, entry) {
  const legal = new Set(p.moves);
  const used = (entry?.moves || [])
    .filter((u) => legal.has(u.id) && pool.moves[u.id])
    .sort((a, b) => b.value - a.value);
  if (!used.length) {
    const moves = p.types
      .map((t) =>
        p.moves
          .map((id) => pool.moves[id])
          .filter((m) => isDamaging(m) && m.type === t && m.power > 0)
          .sort((a, b) => strength(b) - strength(a))[0],
      )
      .filter(Boolean)
      .map((m) => m.id);
    if (legal.has("protect")) moves.push("protect");
    return [{ moves: moves.slice(0, 4), variant: null, used: new Map() }];
  }
  const values = new Map(used.map((u) => [u.id, u.value]));
  const offType = (m) => isDamaging(m) && !p.types.includes(m.type) && !isWeak(m);
  const variantMove = (u) => offType(pool.moves[u.id]) && u.value >= COVERAGE_VARIANT && u.value < COVERAGE_OFF_TYPE;
  const base = used.filter((u) => !variantMove(u)).slice(0, 4);
  const baseTypes = new Set(
    base
      .map((u) => ({ u, m: pool.moves[u.id] }))
      .filter(({ u, m }) => isDamaging(m) && (p.types.includes(m.type) ? u.value >= COVERAGE_STAB : offType(m) && u.value >= COVERAGE_OFF_TYPE))
      .map(({ m }) => m.type),
  );
  const sets = [{ moves: base.map((u) => u.id), variant: null, used: values }];
  for (const u of used.filter(variantMove)) {
    const m = pool.moves[u.id];
    if (baseTypes.has(m.type)) continue;
    sets.push({ moves: [...base.slice(0, 3).map((x) => x.id), u.id], variant: m.name, used: values });
  }
  return sets;
}

// A move meets a move filter only if the Pokémon runs it at least this often (% of its sets).
export const FILTER_MOVE_USAGE = 10;
// Priority moves used for their effect rather than as attacks. Grassy Glide counts only with
// Grassy Surge, which sets the terrain that gives it priority (Rillaboom).
const UTILITY_PRIORITY = new Set(["fakeout", "feint", "upperhand"]);
export const isPriorityAttack = (m, ability = "") =>
  isDamaging(m) && !UTILITY_PRIORITY.has(m.id) &&
  (m.priority > 0 || (m.id === "grassyglide" && ability === "Grassy Surge"));

/** Move requirements from the filters, each a predicate over a move. */
function requirements(filters) {
  return [
    // Each test takes the move and the set's ability.
    ...(filters.moveTypes || []).map((t) => ({ label: `${t} move`, test: (m) => isDamaging(m) && m.type === t })),
    ...(filters.tags || []).map((tag) => ({
      label: tag,
      test: tag === "Priority" ? isPriorityAttack : (m) => m.tags?.includes(tag),
    })),
  ];
}

/**
 * Make a moveset meet the move filters using only moves the Pokémon actually runs (at least
 * FILTER_MOVE_USAGE% of its sets): a qualifying move already in the set, or the most used one
 * swapped in for the set's least used move that no filter needs. Returns null if it can't
 * (including every Pokémon without move usage data), otherwise the moveset and moves added.
 */
function meetRequirements(p, pool, ms, reqs, ability) {
  let moves = [...ms.moves];
  const added = [];
  const fixed = new Set();
  const runs = (id) => (ms.used.get(id) || 0) >= FILTER_MOVE_USAGE;
  if (ms.variant) fixed.add(moves.at(-1));
  for (const req of reqs) {
    const have = moves.find((id) => req.test(pool.moves[id], ability) && runs(id));
    if (have) {
      fixed.add(have);
      continue;
    }
    const pick = [...ms.used]
      .filter(([id]) => runs(id) && !moves.includes(id) && req.test(pool.moves[id], ability))
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!pick) return null;
    if (moves.length < 4) moves.push(pick);
    else {
      const drop = [...moves].reverse().find((id) => !fixed.has(id));
      if (!drop) return null;
      moves = moves.map((id) => (id === drop ? pick : id));
    }
    fixed.add(pick);
    added.push(pool.moves[pick].name);
  }
  return { moves, added };
}

export const hasFilters = (f) => !!(f?.types?.length || f?.moveTypes?.length || f?.tags?.length);

/**
 * Every Pokémon worth suggesting, as sets with their profile. Ability variants are kept only
 * when they change a matchup, and named only when the ability changes the matchups from
 * typing alone ("Heatran" and "Heatran (Flash Fire)"). With move filters, sets are adapted to
 * carry the required moves (and say so); Pokémon that can't are left out.
 */
export function buildCandidates(ctx, filters = {}) {
  const { pool, usage, field, stones } = ctx;
  const reqs = requirements(filters);
  const out = [];
  for (const p of pool.pokemon) {
    const mega = isMega(p, null, stones);
    if (p.battleOnly && !mega) continue;
    if (filters.types?.some((t) => !p.types.includes(t))) continue;
    const entry = overallUsageFor(p, usage || {});
    const key = teammateKey(p, null, stones);
    const presence = presenceOf(ctx, p, key);
    const abilities = entry ? wallAbilities(p, entry) : [...new Set(p.abilities.filter(Boolean))];
    const item = p.requiredItem || "";
    for (const ms of movesetsFor(p, pool, entry)) {
      // Filters can depend on the ability (Grassy Glide is priority with Grassy Surge), so each
      // ability meets them on its own.
      const seen = new Set();
      const kept = [];
      const typing = new Map();
      for (const ability of abilities.length ? abilities : [""]) {
        const met = reqs.length ? meetRequirements(p, pool, ms, reqs, ability) : { moves: ms.moves, added: [] };
        if (!met) continue;
        const set = { ability, item, moves: met.moves };
        const profile = profileOf(p, set, pool, field);
        const k = `${met.moves.join(",")}#${vecKey(profile)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const movesKey = met.moves.join(",");
        if (!typing.has(movesKey))
          typing.set(movesKey, `${movesKey}#${vecKey(profileOf(p, { ...set, ability: "" }, pool, field))}`);
        kept.push({ ability, profile, k, met, set, typingKey: typing.get(movesKey) });
      }
      for (const { ability, profile, k, met, set, typingKey } of kept) {
        const named = ability && k !== typingKey;
        const variant = [named && ability, ms.variant, ...met.added].filter(Boolean);
        out.push({
          id: `${p.id}|${ability}|${met.moves.join(",")}`,
          p, key, mega, presence, profile,
          // No tournament teams yet from a regulation where it was legal: pairings are typical.
          unmeasured: unmeasured(ctx.mates, key),
          set,
          variant: variant.length ? variant.join(", ") : null,
          // Base sets rank slightly ahead of their own variants on a tie.
          tiebreak: (ms.variant ? 1 : 0) + met.added.length,
        });
      }
    }
  }
  return out;
}

// ---- Scoring and suggestions ----------------------------------------------------

function teamBase(ctx, members) {
  const sum = emptySum(ctx.field);
  for (const m of members) addTo(sum, m.profile);
  return sum;
}
function teammateTotal(ctx, keys) {
  let n = 0;
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) n += pairScore(ctx.mates, keys[i], keys[j]);
  return n;
}
/** The team score, split into parts (each already weighted). */
function score(ctx, base, members, plus = [], minus = []) {
  const f = fieldScore(ctx.field, base, plus.map((c) => c.profile), minus.map((m) => m.profile));
  const out = new Set(minus);
  const all = [...members.filter((m) => !out.has(m)), ...plus];
  const parts = {
    defType: WEIGHTS.defType * f.defType,
    defThreat: WEIGHTS.defThreat * f.defThreat,
    offType: WEIGHTS.offType * f.offType,
    offWall: WEIGHTS.offWall * f.offWall,
    teammates: WEIGHTS.teammates * teammateTotal(ctx, all.map((m) => m.key)),
    presence: all.reduce((n, m) => n + playValue(m.presence), 0),
  };
  parts.total = Object.values(parts).reduce((a, b) => a + b, 0);
  return parts;
}
/** A whole team's score and its parts (defType, defThreat, offType, offWall, teammates, presence). */
export function teamScore(ctx, members) {
  return score(ctx, teamBase(ctx, members), members);
}
const diff = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - b[k]]));
const grouped = (d) => ({
  total: d.total,
  defence: d.defType + d.defThreat,
  offence: d.offType + d.offWall,
  teammates: d.teammates,
  presence: d.presence,
});

const fieldName = (e) => `${e.p.name}${e.variant ? ` (${e.variant})` : ""}`;
const ordinal = (n) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
const count = (list, k, i) => list.filter((m) => m.profile[k][i] > 0).length;

/**
 * Plain-language reasons for a change: what improves and what gets worse, strongest first.
 * Each is { text, good, weight }.
 */
export function explain(ctx, members, plus = [], minus = []) {
  const { field, types } = ctx;
  const out = new Set(minus);
  const before = members;
  const after = [...members.filter((m) => !out.has(m)), ...plus];
  const sum = (list, k, i) => list.reduce((n, m) => n + m.profile[k][i], 0);
  const reasons = [];
  const push = (text, weight) => (weight > 0 ? weight >= 0.12 : weight <= -0.25) && reasons.push({ text, good: weight > 0, weight });
  const has = (list, k, i) => list.some((m) => m.profile[k][i] > 0);
  // A threat's moves, one per attacking type its set carries: "Wood Hammer, High Horsepower".
  const movesOf = (e) => {
    const names = e.moves.filter(Boolean);
    return names.length ? names.join(", ") : e.types.join(", ");
  };
  types.forEach((t, i) => {
    const d = field.attW[i] * WEIGHTS.defType * (sDefType(sum(after, "dWeak", i), sum(after, "dRes", i)) - sDefType(sum(before, "dWeak", i), sum(before, "dRes", i)));
    const wb = count(before, "dWeak", i), wa = count(after, "dWeak", i);
    const rb = count(before, "dRes", i), ra = count(after, "dRes", i);
    if (d > 0) {
      if (ra > rb) {
        const immune = plus.some((c) => c.profile.raw[i] === 0);
        push(`${immune ? "Immune to" : "Resists"} ${t}${wb ? ` (${wb} weak now)` : rb ? "" : " (no resists now)"}`, d);
      } else if (wa < wb) push(`${t} weaknesses ${wb} → ${wa}`, d);
    } else if (d < 0) {
      if (wa > wb) push(`${ordinal(wa)} ${t} weakness`, d);
      else if (ra < rb) push(`Loses a ${t} resist (${ra} left)`, d);
    }
    const o = field.defW[i] * WEIGHTS.offType * (sOffType(sum(after, "oSE", i), sum(after, "oRes", i)) - sOffType(sum(before, "oSE", i), sum(before, "oRes", i)));
    const sb = count(before, "oSE", i), sa = count(after, "oSE", i);
    if (o > 0 && sa > sb && sb <= 1) push(sb ? `Second super-effective hit on ${t}` : `Hits ${t} super effectively (nothing does now)`, o);
    else if (o < 0 && sa < sb && sa === 0) push(`Loses all super-effective hits on ${t}`, o);
  });
  field.threats.forEach((e, i) => {
    const d = e.w * WEIGHTS.defThreat * (sThreat(sum(after, "tHit", i), sum(after, "tSafe", i)) - sThreat(sum(before, "tHit", i), sum(before, "tSafe", i)));
    const hb = count(before, "tHit", i), ha = count(after, "tHit", i);
    if (d > 0 && plus.some((c) => c.profile.tSafe[i]) && !minus.some((m) => m.profile.tSafe[i]) && hb >= 2)
      push(`Resists ${e.p.name}'s attacks (${movesOf(e)}); it hits ${hb} members`, d);
    else if (d > 0 && ha < hb && hb >= 3) push(`${e.p.name} now hits ${ha} members, down from ${hb} (${movesOf(e)})`, d);
    else if (d < 0 && ha > hb && ha >= 3) push(`${e.p.name} now hits ${ha} members (${movesOf(e)})`, d);
  });
  field.walls.forEach((f, i) => {
    const d = f.w * WEIGHTS.offWall * (sWall(sum(after, "wSE", i), sum(after, "wWall", i)) - sWall(sum(before, "wSE", i), sum(before, "wWall", i)));
    const sb = count(before, "wSE", i), sa = count(after, "wSE", i);
    if (d > 0 && sb === 0 && sa > 0) push(`Breaks ${fieldName(f)} (nothing hits it super effectively now)`, d);
    else if (d < 0 && sa === 0 && sb > 0 && has(minus, "wSE", i)) push(`Nothing would hit ${fieldName(f)} super effectively`, d);
  });
  // Merge similar reasons: keep the strongest few of each sign.
  reasons.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  return [...reasons.filter((r) => r.good).slice(0, 5), ...reasons.filter((r) => !r.good).slice(0, 2)];
}

/** Tournament partners among the team for a candidate: [{ name, share }], strongest first. */
export function partnersFor(ctx, cand, members) {
  if (!ctx.mates) return [];
  return members
    .filter((m) => m.key !== cand.key)
    .map((m) => ({ name: m.p.name, share: pairShare(ctx.mates, m.key, cand.key), teams: measured(ctx.mates, m.key, cand.key)?.n || 0 }))
    .filter((x) => x.teams >= 5 && x.share >= 0.1)
    .sort((a, b) => b.share - a.share)
    .slice(0, 2);
}

const speciesOf = (list) => new Set(list.map((m) => m.p.baseSpecies));

/** Keep at most `n` entries per key, in order. */
function capPer(list, keyOf, n) {
  const seen = new Map();
  return list.filter((x) => {
    const k = keyOf(x);
    seen.set(k, (seen.get(k) || 0) + 1);
    return seen.get(k) <= n;
  });
}

// A Mega is never suggested when the team (after any swap) already has this many.
export const MAX_MEGAS = 2;
const megaCount = (list) => list.filter((m) => m.mega).length;

/**
 * Mega rules for a team: whether a Mega may be suggested, and whether one must be. A team with
 * no Mega needs one; if Megas can't be suggested (turned off), suggestions leave a slot free
 * for one instead (`reserve`), and with no slot to spare there are none (`blocked`).
 */
function megaRules(list, slots, allowMegas) {
  const count = megaCount(list);
  const allowed = allowMegas && count < MAX_MEGAS;
  const needMega = count === 0;
  const reserve = needMega && !allowed;
  return { allowed, needMega, reserve, blocked: reserve && slots < 2 };
}

/**
 * Single Pokémon to add to a team with an empty slot, best first. While the team has no Mega,
 * only Megas are suggested, so every suggestion leaves one on the team; with Megas turned off,
 * suggestions leave a slot free for one. No Mega is suggested to a team that has MAX_MEGAS.
 */
const PARTS = ["defence", "offence", "teammates", "presence"];

/**
 * What a typical pick adds to this team: the median of each part over the commonly played
 * candidates (play rate at least RARE_PRESENCE). Any addition gains resists but also brings
 * weaknesses, so its raw defence is usually negative while offence only ever gains; additions
 * are shown against this baseline instead. Subtracting it doesn't change any ranking.
 */
const medians = (deltas) => {
  const out = Object.fromEntries(PARTS.map((k) => [k, median(deltas.map((d) => d[k]))]));
  out.total = PARTS.reduce((n, k) => n + out[k], 0);
  return out;
};
const common = (list, of) => {
  const c = list.filter((x) => of(x).presence >= RARE_PRESENCE);
  return c.length ? c : list;
};
function typicalPick(scored) {
  return medians(common(scored, (s) => s.cand).map((s) => s.delta));
}
/**
 * What a typical fill of `n` slots adds: medians over fixed pseudo-random fills of commonly
 * played Pokémon (one per species, Megas capped). Teammate pairings within a fill and
 * diminishing coverage make this differ from n typical picks.
 */
const FILL_SAMPLES = 41;
function typicalFill(ctx, base, members, now, candidates, n) {
  const pool = common(candidates, (c) => c);
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const deltas = [];
  for (let k = 0; k < FILL_SAMPLES; k++) {
    const taken = speciesOf(members);
    let megas = megaCount(members);
    const picks = [];
    for (let tries = 0; picks.length < n && tries < 200; tries++) {
      const c = pool[Math.floor(rand() * pool.length)];
      if (taken.has(c.p.baseSpecies) || (c.mega && megas >= MAX_MEGAS)) continue;
      taken.add(c.p.baseSpecies);
      megas += c.mega ? 1 : 0;
      picks.push(c);
    }
    if (picks.length === n) deltas.push(grouped(diff(score(ctx, base, members, picks), now)));
  }
  return medians(deltas);
}
/** A delta measured against a typical pick or fill; the raw delta stays under `raw`. */
const relative = (d, typical) => ({
  ...Object.fromEntries(["total", ...PARTS].map((k) => [k, d[k] - typical[k]])),
  raw: d,
});

export function suggestAdditions(ctx, members, candidates, { limit = 24, allowMegas = true, slots = 6 - members.length } = {}) {
  const base = teamBase(ctx, members);
  const now = score(ctx, base, members);
  const taken = speciesOf(members);
  const rules = megaRules(members, slots, allowMegas);
  const fits = (c) => (c.mega ? rules.allowed : !(rules.needMega && rules.allowed));
  const scored = rules.blocked ? [] : candidates
    .filter((c) => !taken.has(c.p.baseSpecies) && fits(c))
    .map((c) => ({ cand: c, delta: grouped(diff(score(ctx, base, members, [c]), now)) }))
    .sort((a, b) => b.delta.total - a.delta.total || a.cand.tiebreak - b.cand.tiebreak || a.cand.p.name.localeCompare(b.cand.p.name));
  const typical = typicalPick(scored);
  return {
    ...rules,
    typical,
    // One entry per Pokémon (its best-scoring set); a Pokémon and its Mega may both appear.
    list: capPer(capPer(scored, (s) => s.cand.p.id, 1), (s) => s.cand.p.baseSpecies, 2)
      .slice(0, limit)
      .map((s) => ({
        ...s,
        delta: relative(s.delta, typical),
        reasons: explain(ctx, members, [s.cand]),
        partners: partnersFor(ctx, s.cand, members),
      })),
  };
}

/**
 * Whole fills for every empty slot (beam search), best first. Each includes a Mega if the team
 * has none (or, with Megas turned off, leaves one slot free for it), never takes the team past
 * MAX_MEGAS, and includes at least one Pokémon matching the filters when `matches` is given.
 * Returns { slots: slots filled, fills }.
 */
export function suggestFills(ctx, members, candidates, { slots, matches = null, allowMegas = true, beam = 8, width = 6, limit = 3, shortlist = 120 } = {}) {
  const rules = megaRules(members, slots, allowMegas);
  if (rules.reserve) slots -= 1;
  if (slots < 2) return { slots, fills: [] };
  if (!allowMegas) candidates = candidates.filter((c) => !c.mega);
  const base = teamBase(ctx, members);
  const now = score(ctx, base, members);
  // Measured on every candidate, before the shortlist below.
  const typical = typicalFill(ctx, base, members, now, candidates, slots);
  // Search among the best single additions, plus the best Megas and filter matches, so a
  // six-slot fill stays fast on the large National Dex pool.
  const singles = candidates
    .map((c) => ({ cand: c, s: score(ctx, base, members, [c]).total }))
    .sort((a, b) => b.s - a.s);
  const ranked = singles.map((x) => x.cand);
  candidates = [...new Set([
    ...ranked.slice(0, shortlist),
    ...ranked.filter((c) => c.mega).slice(0, shortlist / 4),
    ...(matches ? ranked.filter((c) => matches.has(c.id)).slice(0, shortlist / 4) : []),
  ])];
  // A reserved slot stands in for the Mega the team needs.
  let nodes = [{ picks: [], megas: megaCount(members), matched: !matches }];
  const hasMega = (n) => n.megas > 0 || rules.reserve;
  // One Pokémon can meet both needs (a Mega that matches the filters), so earlier picks are
  // only held to them when none can.
  const both = candidates.some((c) => c.mega && (!matches || matches.has(c.id)));
  for (let step = 1; step <= slots; step++) {
    const remaining = slots - step;
    const next = [];
    for (const node of nodes) {
      const taken = speciesOf([...members, ...node.picks]);
      const options = [];
      for (const c of candidates) {
        if (taken.has(c.p.baseSpecies)) continue;
        if (c.mega && node.megas >= MAX_MEGAS) continue;
        const after = { megas: node.megas + (c.mega ? 1 : 0), matched: node.matched || matches.has(c.id) };
        const unmet = !hasMega(after) + !after.matched;
        if (remaining === 0 ? unmet > 0 : unmet > remaining && !both) continue;
        options.push({ c, ...after, s: score(ctx, base, members, [...node.picks, c]).total });
      }
      options.sort((a, b) => b.s - a.s);
      for (const o of capPer(options, (o) => o.c.p.baseSpecies, 1).slice(0, width))
        next.push({ picks: [...node.picks, o.c], megas: o.megas, matched: o.matched, s: o.s });
    }
    const seen = new Set();
    nodes = next
      .sort((a, b) => b.s - a.s)
      .filter((n) => {
        const k = n.picks.map((c) => c.p.baseSpecies).sort().join("|");
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, beam);
  }
  return {
    slots,
    fills: nodes.slice(0, limit).map((n) => ({
      picks: n.picks,
      delta: relative(grouped(diff(score(ctx, base, members, n.picks), now)), typical),
      reasons: explain(ctx, members, n.picks),
    })),
  };
}

// Swaps that cost at most this much score are offered as close alternatives.
export const CLOSE_SWAP_MARGIN = 2;

/** Every allowed swap, scored, best first, one per outgoing member and incoming species. */
function scoredSwaps(ctx, members, candidates, { only = null, allowMegas = true } = {}) {
  const base = teamBase(ctx, members);
  const now = score(ctx, base, members);
  const out = [];
  for (const m of members) {
    if (only && m.uid !== only) continue;
    const rest = members.filter((x) => x !== m);
    const taken = speciesOf(rest);
    const megas = megaCount(rest);
    const megaOk = allowMegas && megas < MAX_MEGAS;
    for (const c of candidates) {
      if (taken.has(c.p.baseSpecies) || c.p.baseSpecies === m.p.baseSpecies) continue;
      if (c.mega ? !megaOk : megas === 0) continue;
      out.push({ out: m, cand: c, delta: grouped(diff(score(ctx, base, members, [c], [m]), now)) });
    }
  }
  out.sort((a, b) => b.delta.total - a.delta.total || a.cand.tiebreak - b.cand.tiebreak);
  return capPer(out, (s) => `${s.out.uid}|${s.cand.p.baseSpecies}`, 1);
}
const withReasons = (ctx, members) => (s) => ({
  ...s,
  reasons: explain(ctx, members, [s.cand], [s.out]),
  partners: partnersFor(ctx, s.cand, members.filter((x) => x !== s.out)),
});

/**
 * Swaps for a full team: take one member out, put a candidate in. Only improvements, best
 * first, at most `perMember` per outgoing member. A swap never leaves the team without a Mega,
 * and never brings in a Mega when the rest of the team has MAX_MEGAS or Megas are turned off.
 */
export function suggestSwaps(ctx, members, candidates, { limit = 20, perMember = 3, only = null, allowMegas = true } = {}) {
  const better = scoredSwaps(ctx, members, candidates, { only, allowMegas }).filter((s) => s.delta.total > 0.05);
  return capPer(better, (s) => s.out.uid, only ? limit : perMember).slice(0, limit).map(withReasons(ctx, members));
}

/**
 * Close alternatives: swaps that change the team's score by little (between -CLOSE_SWAP_MARGIN
 * and no gain), for when few or no swaps improve it. Closest first, by the same rules.
 */
export function suggestCloseSwaps(ctx, members, candidates, { limit = 8, perMember = 2, only = null, allowMegas = true } = {}) {
  const close = scoredSwaps(ctx, members, candidates, { only, allowMegas })
    .filter((s) => s.delta.total <= 0.05 && s.delta.total > -CLOSE_SWAP_MARGIN);
  return capPer(close, (s) => s.out.uid, only ? limit : perMember).slice(0, limit).map(withReasons(ctx, members));
}
