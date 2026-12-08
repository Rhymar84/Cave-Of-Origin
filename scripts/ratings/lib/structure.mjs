// Turn a normalized raw event into matches, non-matches and its phase structure.

/**
 * Pair each player's per-round results into best-of-3 matches.
 * Returns { matches, nonMatches, anomalies }:
 *   matches:    [{ round, table, a, b, winner }]  a < b (player indexes); winner index or null (tie)
 *   nonMatches: [{ round, player, kind, label }]  byes, no-shows, missing or excluded opponents: never rated
 * `excluded` entrant indexes (see findPhantomEntrants) take no part at all.
 *   anomalies:  [{ kind, round, players, detail }] results that disagree between the two players
 */
export function pairResults(raw, excluded = new Set()) {
  const sides = new Map(); // "round:a:b" -> { [index]: outcome, table }
  const nonMatches = [];
  raw.players.forEach((player, i) => {
    if (excluded.has(i)) return;
    for (const [round, opp, outcome, table, label] of player.r) {
      if (opp >= 0 && excluded.has(opp)) {
        nonMatches.push({ round, player: i, kind: "unidentified-entrant", label: raw.players[opp].name, outcome });
        continue;
      }
      if (opp < 0) {
        nonMatches.push({ round, player: i, kind: classifyNonMatch(label, outcome), label: label ?? null, outcome });
        continue;
      }
      const [a, b] = i < opp ? [i, opp] : [opp, i];
      const key = `${round}:${a}:${b}`;
      const entry = sides.get(key) ?? { round, a, b, table, outcomes: {} };
      entry.outcomes[i] = outcome;
      entry.table ??= table;
      sides.set(key, entry);
    }
  });

  const matches = [];
  const anomalies = [];
  const oneSided = [];
  for (const { round, a, b, table, outcomes } of sides.values()) {
    const oa = outcomes[a], ob = outcomes[b];
    if (oa === undefined || ob === undefined) {
      oneSided.push({ round, a, b, table, reporter: oa === undefined ? b : a, outcome: oa ?? ob });
      continue;
    }
    if (oa === "T" && ob === "T") matches.push({ round, table, a, b, winner: null });
    else if (oa === "W" && ob === "L") matches.push({ round, table, a, b, winner: a });
    else if (oa === "L" && ob === "W") matches.push({ round, table, a, b, winner: b });
    else anomalies.push({ kind: oa === "L" && ob === "L" ? "double-loss" : "conflict", round, players: [a, b], detail: `${oa}/${ob}` });
  }
  // A player whose round list is shifted at the source reports each match one round off from
  // the opponent. When the same two players report each other in adjacent rounds with
  // complementary results, it is one match; keep the round of the player with more rounds.
  const repaired = [];
  const used = new Set();
  const opposite = { W: "L", L: "W", T: "T" };
  for (const x of oneSided) {
    if (used.has(x)) continue;
    const y = oneSided.find((o) => !used.has(o) && o !== x && o.a === x.a && o.b === x.b && o.reporter !== x.reporter &&
      Math.abs(o.round - x.round) === 1 && o.outcome === opposite[x.outcome]);
    if (!y) continue;
    used.add(x).add(y);
    const keep = raw.players[x.reporter].r.length >= raw.players[y.reporter].r.length ? x : y;
    const winnerSide = x.outcome === "T" ? null : x.outcome === "W" ? x.reporter : y.reporter;
    matches.push({ round: keep.round, table: keep.table, a: x.a, b: x.b, winner: winnerSide, repaired: true });
    repaired.push({ kind: "repaired", round: keep.round, players: [x.a, x.b], detail: `reported in rounds ${x.round} and ${y.round}` });
  }
  for (const x of oneSided) {
    if (!used.has(x)) anomalies.push({ kind: "one-sided", round: x.round, players: [x.a, x.b], detail: `only ${raw.players[x.reporter].name} reports this match` });
  }

  matches.sort((x, y) => x.round - y.round || (x.table ?? 1e9) - (y.table ?? 1e9) || x.a - y.a);
  return { matches, nonMatches, anomalies, repaired };
}

function classifyNonMatch(label, outcome) {
  const l = String(label ?? "").toUpperCase();
  if (l === "BYE") return "bye";
  if (l === "LATE") return "late";
  if (!l || l === "NONE") return outcome === "W" ? "bye" : "no-opponent";
  return "unresolved-opponent"; // a named opponent we could not match to a player
}

/**
 * Work out day 1 / day 2 / top cut boundaries.
 * Entries per round (players with any result that round) drop sharply at each cut.
 * Top cut = trailing rounds that are pure single elimination.
 * `override` (from events.json "structure") may pin { day1Rounds, swissRounds }.
 */
export function detectStructure(raw, matches, override = {}) {
  const entries = new Map();
  const lastRound = new Map();
  raw.players.forEach((p, i) => {
    for (const [round] of p.r) {
      entries.set(round, (entries.get(round) ?? 0) + 1);
      lastRound.set(i, Math.max(lastRound.get(i) ?? 0, round));
    }
  });
  const rounds = Math.max(0, ...entries.keys());
  const count = (r) => entries.get(r) ?? 0;

  // Elimination round: nobody who lost a match in it plays a later round.
  const isElimination = (r) => {
    const ms = matches.filter((m) => m.round === r);
    if (ms.length === 0) return count(r) > 0; // all byes (bracket seeds)
    return ms.every((m) => {
      if (m.winner === null) return false;
      const loser = m.winner === m.a ? m.b : m.a;
      return (lastRound.get(loser) ?? 0) === r;
    });
  };

  let swissRounds = rounds;
  if (override.swissRounds != null) swissRounds = override.swissRounds;
  else {
    let r = rounds;
    while (r > 1 && isElimination(r) && count(r) <= 64) r--;
    // Require a real cut: the first elimination round must be much smaller than the swiss field.
    const topStart = r + 1;
    if (topStart <= rounds && count(topStart) * 2 <= count(r)) swissRounds = r;
  }
  const topCutSize = swissRounds < rounds ? count(swissRounds + 1) : 0;

  let day1Rounds = null;
  if (override.day1Rounds != null) day1Rounds = override.day1Rounds || null;
  else {
    for (let r = 1; r < swissRounds; r++) {
      const ratio = count(r + 1) / Math.max(1, count(r));
      if (ratio < 0.6 || ratio > 1.2) {
        day1Rounds = r;
        break;
      }
    }
  }

  const topCut = new Set();
  const day2 = new Set();
  raw.players.forEach((p, i) => {
    const last = lastRound.get(i) ?? 0;
    if (swissRounds < rounds && last > swissRounds) topCut.add(i);
    if (day1Rounds != null && p.r.some(([round]) => round > day1Rounds)) day2.add(i);
  });

  return {
    rounds,
    day1Rounds,
    swissRounds,
    topCutSize,
    entriesPerRound: Array.from({ length: rounds }, (_, k) => count(k + 1)),
    topCut,
    day2,
  };
}

/**
 * pokedata's v1 feed sometimes repeats one name across several single-round entries in an
 * event (e.g. eight "Daniel Reyes [US]" rows, six with one round each). They cannot be tied
 * to real people, so entries in a same-name group of 3+ that played at most one round are
 * excluded, with a warning.
 */
export function findPhantomEntrants(raw, keyOf) {
  const groups = new Map();
  raw.players.forEach((p, i) => {
    const key = keyOf(p);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const excluded = new Set();
  for (const members of groups.values()) {
    if (members.length < 3) continue;
    for (const i of members) if (raw.players[i].r.length <= 1) excluded.add(i);
  }
  return excluded;
}
