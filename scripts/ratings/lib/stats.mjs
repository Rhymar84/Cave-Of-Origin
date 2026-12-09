// Player, tournament and site-wide statistics, computed from the ratings database.
//
// Every "at the time" figure uses start-of-week ratings: the ratings each match was scored
// against. All functions are pure: they take the loaded dataset (see loadDataset) and return
// plain objects; export.mjs turns those into JSON files.
import { openDatabase } from "./db.mjs";
import { displayName } from "./names.mjs";
import { mapItems, mapSpecies } from "./species.mjs";

export const MIN_H2H_MATCHES = 2; // biggest rival / best head-to-head (3 left 89% of ranked players with none)
export const MIN_POKEMON_EVENTS = 3; // best / worst Pokémon
export const MIN_OPPOSING_MATCHES = 5; // nemesis / free win
export const RECORDS_SIZE = 5;

/**
 * Read everything the statistics need from a built database. With a Pokédex (public/data/dex.json
 * national pool), RK9 species labels become Showdown names, so "Arcanine [Hisuian Form]" and
 * "Arcanine (Hisuian Form)" count as one Pokémon, and sprite/item lookups are prepared.
 */
export function loadDataset(dbFile, config, { dex = null } = {}) {
  const db = openDatabase(dbFile);
  const all = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  try {
    const meta = Object.fromEntries(all("SELECT key, value FROM meta").map((r) => [r.key, r.value]));
    const tournaments = all("SELECT * FROM tournaments ORDER BY start_date, id");
    const order = new Map(tournaments.map((t, i) => [t.id, i]));
    const players = new Map(all("SELECT * FROM players ORDER BY id").map((p) => [p.id, { ...p, name: displayName(p.name) }]));
    const results = all("SELECT * FROM tournament_results");
    const history = all("SELECT * FROM rating_history");
    const matches = all("SELECT * FROM matches ORDER BY id");
    const teams = new Map();
    for (const t of all("SELECT tournament_id, player_id, teamlist_url FROM tournament_teams")) {
      teams.set(`${t.tournament_id}|${t.player_id}`, { teamlistUrl: t.teamlist_url, pokemon: [] });
    }
    const monRows = all("SELECT * FROM team_pokemon ORDER BY tournament_id, player_id, slot");
    const mapped = dex ? mapSpecies(monRows.map((m) => m.species), dex.pokemon) : null;
    const speciesName = (label) => mapped?.species[label]?.[0] ?? label;
    const sprites = {};
    if (mapped) for (const [name, sprite, num] of Object.values(mapped.species)) sprites[name] = [sprite, num];
    const items = dex ? mapItems(monRows.map((m) => m.item), dex.items) : {};
    for (const m of monRows) {
      teams.get(`${m.tournament_id}|${m.player_id}`).pokemon.push(
        compact({ species: speciesName(m.species), item: m.item, ability: m.ability, nature: m.nature, tera: m.tera_type, moves: JSON.parse(m.moves) }),
      );
    }
    const byOrder = (a, b) => order.get(a.tournament_id) - order.get(b.tournament_id);
    results.sort((a, b) => byOrder(a, b) || (a.placing ?? 1e9) - (b.placing ?? 1e9) || a.player_id.localeCompare(b.player_id));
    history.sort((a, b) => byOrder(a, b) || a.player_id.localeCompare(b.player_id));
    matches.sort((a, b) => byOrder(a, b) || a.round - b.round || a.id - b.id);
    return { config, meta, tournaments, order, players, results, history, matches, teams, sprites, items, unmatchedSpecies: mapped?.unmatched ?? [] };
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

export const round = (x, digits) => (x == null || !Number.isFinite(x) ? null : Number(x.toFixed(digits)));
const r1 = (x) => round(x, 1);
const r2 = (x) => round(x, 2);
const r3 = (x) => round(x, 3);
const pct = (part, whole) => (whole ? r1((100 * part) / whole) : null);
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && !(Array.isArray(v) && v.length === 0)));
const score = (w, l, t) => (w + l + t ? (w + 0.5 * t) / (w + l + t) : null);
const groupBy = (list, key) => {
  const map = new Map();
  for (const item of list) {
    const k = key(item);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return map;
};

/** Matches from each player's side, in the order they were played. */
export function playerMatches(ds) {
  const byPlayer = new Map();
  const add = (id, entry) => {
    if (!byPlayer.has(id)) byPlayer.set(id, []);
    byPlayer.get(id).push(entry);
  };
  for (const m of ds.matches) {
    const tie = m.winner_id == null;
    for (const side of [1, 2]) {
      const me = side === 1 ? m.player1_id : m.player2_id;
      const opp = side === 1 ? m.player2_id : m.player1_id;
      add(me, {
        tournamentId: m.tournament_id,
        round: m.round,
        phase: m.phase,
        opponentId: opp,
        result: tie ? "T" : m.winner_id === me ? "W" : "L",
        rating: side === 1 ? m.p1_rating : m.p2_rating,
        rd: side === 1 ? m.p1_rd : m.p2_rd,
        opponentRating: side === 1 ? m.p2_rating : m.p1_rating,
        opponentRd: side === 1 ? m.p2_rd : m.p1_rd,
        expected: side === 1 ? m.p1_expected : 1 - m.p1_expected,
        change: side === 1 ? m.p1_change : m.p2_change,
      });
    }
  }
  return byPlayer;
}

/** Longest run of one result (ties end every run). Returns { length, from, to, ongoing } or null. */
export function longestStreak(matches, result) {
  let best = null;
  let run = 0;
  let start = null;
  matches.forEach((m, i) => {
    if (m.result === result) {
      if (run === 0) start = m;
      run++;
      if (!best || run > best.length) best = { length: run, from: start.tournamentId, to: m.tournamentId, endIndex: i };
    } else run = 0;
  });
  if (!best) return null;
  const { endIndex, ...rest } = best;
  return { ...rest, ongoing: endIndex === matches.length - 1 };
}

/**
 * Expected placing from start-of-week ratings: rank among the event's placed, rated players
 * (equal ratings share the average rank).
 */
export function expectedRanks(entries) {
  const sorted = [...entries].sort((a, b) => b.rating - a.rating);
  const ranks = new Map();
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j < sorted.length && sorted[j].rating === sorted[i].rating) j++;
    for (let k = i; k < j; k++) ranks.set(sorted[k].id, (i + 1 + j) / 2);
    i = j;
  }
  return ranks;
}

/**
 * Over/underperformance: ln(expected share of the field ahead / actual share ahead), using
 * mid-rank fractions ((rank - 0.5) / field). Positive = better than expected. The log scale
 * favours the top: expected 50th percentile -> top 2% scores ln(25) ≈ 3.2, while expected
 * last -> top third scores ln(3) ≈ 1.1.
 */
export function performanceScore(expectedRank, placing, field) {
  if (!field || expectedRank == null || placing == null) return null;
  const expected = (expectedRank - 0.5) / field;
  const actual = (Math.min(placing, field) - 0.5) / field;
  return Math.log(expected / actual);
}

// ---------------------------------------------------------------------------
// Tournaments
// ---------------------------------------------------------------------------

/** Per-tournament standings with ratings at the time, performance, upsets and Pokémon usage. */
export function tournamentStats(ds, byPlayerMatches) {
  const resultsBy = groupBy(ds.results, (r) => r.tournament_id);
  const historyBy = groupBy(ds.history, (h) => `${h.tournament_id}|${h.player_id}`);
  const matchesBy = groupBy(ds.matches, (m) => m.tournament_id);
  const out = new Map();

  for (const t of ds.tournaments) {
    const results = resultsBy.get(t.id) ?? [];
    const rated = results
      .map((r) => ({ r, h: historyBy.get(`${t.id}|${r.player_id}`)?.[0] }))
      .filter(({ r, h }) => h && r.placing != null);
    const ranks = expectedRanks(rated.map(({ r, h }) => ({ id: r.player_id, rating: h.rating_before })));
    const field = rated.length;

    const standings = results.map((r) => {
      const h = historyBy.get(`${t.id}|${r.player_id}`)?.[0];
      const expectedRank = ranks.get(r.player_id) ?? null;
      return {
        placing: r.placing,
        playerId: r.player_id,
        wins: r.wins,
        losses: r.losses,
        ties: r.ties,
        day2: r.day2,
        topCut: r.top_cut,
        ratingBefore: h?.rating_before ?? null,
        rdBefore: h?.rd_before ?? null,
        change: h?.rating_change ?? null,
        expectedPlacing: expectedRank,
        performance: performanceScore(expectedRank, r.placing, field),
      };
    });

    const withPerf = standings.filter((s) => s.performance != null);
    const best = (list, cmp) => list.reduce((a, b) => (a == null || cmp(b, a) < 0 ? b : a), null);
    const over = best(withPerf, (a, b) => b.performance - a.performance || a.placing - b.placing);
    const under = best(withPerf, (a, b) => a.performance - b.performance || a.placing - b.placing);

    const maxRd = ds.config.leaderboard?.maxRd ?? Infinity;
    const decided = (matchesBy.get(t.id) ?? []).filter((m) => m.winner_id != null && establishedMatch(m, maxRd));
    const upset = best(decided.map(upsetOf), (a, b) => a.expected - b.expected || a.round - b.round);

    out.set(t.id, {
      standings,
      byPlayer: new Map(standings.map((s) => [s.playerId, s])),
      field,
      overperformer: over && { ...over, tournamentId: t.id },
      underperformer: under && { ...under, tournamentId: t.id },
      biggestUpset: upset,
      pokemon: pokemonUsage(ds, t.id, results, byPlayerMatches),
    });
  }
  return out;
}

/**
 * Both players were established (RD at or under the leaderboard threshold) going into the match.
 * Upsets only count between established players: a provisional rating is mostly guesswork, so
 * "beat a 1,694" means little when that 1,694 is ±200.
 */
export function establishedMatch(m, maxRd) {
  return m.p1_rd <= maxRd && m.p2_rd <= maxRd;
}

/** A decided match from the winner's side. */
function upsetOf(m) {
  const p1Won = m.winner_id === m.player1_id;
  return {
    tournamentId: m.tournament_id,
    round: m.round,
    phase: m.phase,
    winnerId: m.winner_id,
    loserId: p1Won ? m.player2_id : m.player1_id,
    winnerRating: p1Won ? m.p1_rating : m.p2_rating,
    winnerRd: p1Won ? m.p1_rd : m.p2_rd,
    loserRating: p1Won ? m.p2_rating : m.p1_rating,
    loserRd: p1Won ? m.p2_rd : m.p1_rd,
    expected: p1Won ? m.p1_expected : 1 - m.p1_expected,
    winnerChange: p1Won ? m.p1_change : m.p2_change,
  };
}

/** Species usage at one event: teams brought on, share of known teams, and their match record. */
function pokemonUsage(ds, tournamentId, results, byPlayerMatches) {
  const usage = new Map();
  let teams = 0;
  for (const r of results) {
    const team = ds.teams.get(`${tournamentId}|${r.player_id}`);
    if (!team) continue;
    teams++;
    for (const species of new Set(team.pokemon.map((p) => p.species))) {
      const u = usage.get(species) ?? { species, count: 0, wins: 0, losses: 0, ties: 0 };
      u.count++;
      u.wins += r.wins;
      u.losses += r.losses;
      u.ties += r.ties;
      usage.set(species, u);
    }
  }
  return {
    teams,
    usage: [...usage.values()]
      .sort((a, b) => b.count - a.count || a.species.localeCompare(b.species))
      .map((u) => ({ ...u, share: pct(u.count, teams), winPct: pct(u.wins + 0.5 * u.ties, u.wins + u.losses + u.ties) })),
  };
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/** Everything on a player profile apart from the current rating (that lives in the index). */
export function playerStats(ds, byPlayerMatches, tournaments) {
  const resultsBy = groupBy(ds.results, (r) => r.player_id);
  const historyBy = groupBy(ds.history, (h) => h.player_id);
  const attendance = new Map(ds.tournaments.map((t) => [t.id, t.attendance]));
  const maxRd = ds.config.leaderboard?.maxRd ?? Infinity;
  const out = new Map();

  for (const [id] of ds.players) {
    const results = resultsBy.get(id) ?? [];
    const history = historyBy.get(id) ?? [];
    const matches = byPlayerMatches.get(id) ?? [];
    const historyOf = new Map(history.map((h) => [h.tournament_id, h]));
    const count = (result) => matches.filter((m) => m.result === result).length;
    const [wins, losses, ties] = [count("W"), count("L"), count("T")];

    const withDay2 = results.filter((r) => r.day2 != null);
    const placed = results.filter((r) => r.placing != null);
    const bestFinish = placed.reduce((a, r) => (!a || r.placing < a.placing ? r : a), null);

    // Peak: the highest rating after a tournament while established (RD within the
    // leaderboard threshold); a player never established gets their raw peak, marked provisional.
    const established = history.filter((h) => h.rd <= maxRd);
    const peakFrom = established.length ? established : history;
    const peakRow = peakFrom.reduce((a, h) => (!a || h.rating > a.rating ? h : a), null);

    const roundsBy = groupBy(matches, (m) => m.tournamentId);
    const events = results.map((r) => {
      const h = historyOf.get(r.tournament_id);
      const team = ds.teams.get(`${r.tournament_id}|${id}`);
      const t = tournaments.get(r.tournament_id);
      const standing = t?.byPlayer.get(id);
      return {
        tournamentId: r.tournament_id,
        placing: r.placing,
        wins: r.wins,
        losses: r.losses,
        ties: r.ties,
        day2: r.day2,
        topCut: r.top_cut,
        topCutSeed: r.top_cut_seed,
        droppedAfter: r.dropped_after,
        ratingBefore: h?.rating_before ?? null,
        rdBefore: h?.rd_before ?? null,
        rating: h?.rating ?? null,
        rd: h?.rd ?? null,
        change: h?.rating_change ?? null,
        expectedPlacing: standing?.expectedPlacing ?? null,
        performance: standing?.performance ?? null,
        team: team?.pokemon ?? null,
        teamlistUrl: team?.teamlistUrl ?? null,
        rounds: roundsBy.get(r.tournament_id) ?? [],
      };
    });

    out.set(id, {
      summary: {
        events: results.length,
        ratedEvents: history.length,
        ratedMatches: matches.length,
        wins,
        losses,
        ties,
        winPct: pct(wins + 0.5 * ties, matches.length),
        day2: { count: withDay2.filter((r) => r.day2).length, of: withDay2.length, pct: pct(withDay2.filter((r) => r.day2).length, withDay2.length) },
        topCut: { count: results.filter((r) => r.top_cut).length, of: results.length, pct: pct(results.filter((r) => r.top_cut).length, results.length) },
        bestFinish: bestFinish && { placing: bestFinish.placing, of: attendance.get(bestFinish.tournament_id), tournamentId: bestFinish.tournament_id },
        averageFinish: placed.length ? r1(placed.reduce((s, r) => s + r.placing, 0) / placed.length) : null,
        longestWinStreak: longestStreak(matches, "W"),
        longestLossStreak: longestStreak(matches, "L"),
        peak: peakRow && { rating: peakRow.rating, tournamentId: peakRow.tournament_id, provisional: !established.length },
      },
      matchups: matchups(matches, maxRd),
      pokemon: {
        ...pokemonStats(events),
        ...opposingStats(matches, (m) => ds.teams.get(`${m.tournamentId}|${m.opponentId}`)?.pokemon),
        unexplored: unexplored(events, tournaments),
      },
      events,
    });
  }
  return out;
}

/**
 * Strongest opponent beaten, biggest upset, toughest loss, rival and best head-to-head.
 * The strongest opponent must have been established at the time; upsets and losses need both
 * players established (see establishedMatch).
 */
export function matchups(matches, maxRd = Infinity) {
  const pick = (list, cmp) => list.reduce((a, m) => (!a || cmp(m, a) < 0 ? m : a), null);
  const oppEstablished = (m) => m.opponentRd <= maxRd;
  const bothEstablished = (m) => oppEstablished(m) && m.rd <= maxRd;
  const wins = matches.filter((m) => m.result === "W");
  const losses = matches.filter((m) => m.result === "L");
  const entry = (m) => m && {
    opponentId: m.opponentId,
    tournamentId: m.tournamentId,
    round: m.round,
    phase: m.phase,
    opponentRating: m.opponentRating,
    opponentRd: m.opponentRd,
    rating: m.rating,
    expected: m.expected,
    change: m.change,
  };

  const h2h = new Map();
  matches.forEach((m, i) => {
    const rec = h2h.get(m.opponentId) ?? { opponentId: m.opponentId, wins: 0, losses: 0, ties: 0, last: -1 };
    rec[{ W: "wins", L: "losses", T: "ties" }[m.result]]++;
    rec.last = i;
    h2h.set(m.opponentId, rec);
  });
  const qualified = [...h2h.values()]
    .filter((r) => r.wins + r.losses + r.ties >= MIN_H2H_MATCHES)
    .map((r) => ({ ...r, played: r.wins + r.losses + r.ties, score: score(r.wins, r.losses, r.ties) }));
  // Ties on win%: more matches, then the more recent meeting, then ID.
  const order = (dir) => (a, b) => dir * (a.score - b.score) || b.played - a.played || b.last - a.last || a.opponentId.localeCompare(b.opponentId);
  const h2hEntry = (r) => r == null ? null : { opponentId: r.opponentId, wins: r.wins, losses: r.losses, ties: r.ties, winPct: pct(r.wins + 0.5 * r.ties, r.played) };

  return {
    strongestBeaten: entry(pick(wins.filter(oppEstablished), (a, b) => b.opponentRating - a.opponentRating)),
    biggestUpset: entry(pick(wins.filter(bothEstablished), (a, b) => a.expected - b.expected)),
    toughestLoss: entry(pick(losses.filter(bothEstablished), (a, b) => b.expected - a.expected)),
    biggestRival: h2hEntry([...qualified].sort(order(1))[0]),
    bestHeadToHead: h2hEntry([...qualified].sort(order(-1))[0]),
  };
}

/** Per-species record when brought (on the team sheet): events, matches, win%. */
export function pokemonStats(events) {
  const bySpecies = new Map();
  for (const e of events) {
    if (!e.team) continue;
    for (const species of new Set(e.team.map((p) => p.species))) {
      const s = bySpecies.get(species) ?? { species, events: 0, wins: 0, losses: 0, ties: 0 };
      s.events++;
      s.wins += e.wins;
      s.losses += e.losses;
      s.ties += e.ties;
      bySpecies.set(species, s);
    }
  }
  const table = [...bySpecies.values()]
    .map((s) => ({ ...s, winPct: pct(s.wins + 0.5 * s.ties, s.wins + s.losses + s.ties) }))
    .sort((a, b) => b.events - a.events || (b.winPct ?? -1) - (a.winPct ?? -1) || a.species.localeCompare(b.species));
  const eligible = table.filter((s) => s.events >= MIN_POKEMON_EVENTS && s.winPct != null);
  const byWin = (dir) => (a, b) => dir * (a.winPct - b.winPct) || b.events - a.events || a.species.localeCompare(b.species);
  return {
    teamsKnown: events.filter((e) => e.team).length,
    favourite: table[0]?.species ?? null,
    best: [...eligible].sort(byWin(-1))[0]?.species ?? null,
    worst: [...eligible].sort(byWin(1))[0]?.species ?? null,
    table,
  };
}

/**
 * Record against each species on opponents' team sheets. Nemesis: the lowest win %, free win: the
 * highest, among species faced in at least MIN_OPPOSING_MATCHES games. Ties go to more games.
 */
export function opposingStats(matches, teamOf) {
  const by = new Map();
  for (const m of matches) {
    const team = teamOf(m);
    if (!team) continue;
    for (const species of new Set(team.map((p) => p.species))) {
      const s = by.get(species) ?? { species, wins: 0, losses: 0, ties: 0 };
      s[{ W: "wins", L: "losses", T: "ties" }[m.result]]++;
      by.set(species, s);
    }
  }
  const eligible = [...by.values()]
    .map((s) => ({ ...s, played: s.wins + s.losses + s.ties }))
    .filter((s) => s.played >= MIN_OPPOSING_MATCHES)
    .map((s) => ({ ...s, winPct: pct(s.wins + 0.5 * s.ties, s.played) }));
  const order = (dir) => (a, b) => dir * (a.winPct - b.winPct) || b.played - a.played || a.species.localeCompare(b.species);
  const entry = (s) => s ? { species: s.species, wins: s.wins, losses: s.losses, ties: s.ties, winPct: s.winPct } : null;
  return { nemesis: entry([...eligible].sort(order(1))[0]), freeWin: entry([...eligible].sort(order(-1))[0]) };
}

/**
 * The species most used across the fields of this player's events (those with team sheets) that
 * they have never brought. Share = teams it was on / teams known, over those events.
 */
export function unexplored(events, tournaments) {
  const mine = new Set(events.flatMap((e) => (e.team ?? []).map((p) => p.species)));
  if (!mine.size) return null;
  const counts = new Map();
  let teams = 0;
  for (const e of events) {
    const usage = tournaments.get(e.tournamentId)?.pokemon;
    if (!usage?.teams) continue;
    teams += usage.teams;
    for (const u of usage.usage) counts.set(u.species, (counts.get(u.species) ?? 0) + u.count);
  }
  const top = [...counts.entries()]
    .filter(([species]) => !mine.has(species))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return top ? { species: top[0], teams: top[1], share: pct(top[1], teams) } : null;
}

// ---------------------------------------------------------------------------
// Site-wide
// ---------------------------------------------------------------------------

/** Current-rating index rows: rank (leaderboard players only) and percentile among all rated. */
export function playerIndex(ds, stats) {
  const maxRd = ds.config.leaderboard?.maxRd ?? Infinity;
  const rated = [...ds.players.values()].filter((p) => p.rating != null);
  const sortedRatings = rated.map((p) => p.rating).sort((a, b) => a - b);
  const below = (x) => {
    let lo = 0, hi = sortedRatings.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedRatings[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const ranked = rated.filter((p) => p.rd <= maxRd).sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));
  const rank = new Map();
  ranked.forEach((p, i) => rank.set(p.id, i > 0 && p.rating === ranked[i - 1].rating ? rank.get(ranked[i - 1].id) : i + 1));

  return [...ds.players.values()].map((p) => {
    const s = stats.get(p.id).summary;
    const last = stats.get(p.id).events.at(-1);
    return {
      id: p.id,
      name: p.name,
      country: p.country,
      rating: p.rating,
      rd: p.rd,
      rank: rank.get(p.id) ?? null,
      percentile: p.rating == null ? null : r1((100 * below(p.rating)) / sortedRatings.length),
      peak: s.peak?.rating ?? null,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      events: s.events,
      lastTournamentId: last?.tournamentId ?? null,
    };
  });
}

/** Records: biggest upsets, longest win streaks, highest peaks, rising stars. */
export function records(ds, stats, byPlayerMatches) {
  const size = RECORDS_SIZE;
  const maxRd = ds.config.leaderboard?.maxRd ?? Infinity;
  const upsets = ds.matches
    .filter((m) => m.winner_id != null && establishedMatch(m, maxRd))
    .map(upsetOf)
    .sort((a, b) => a.expected - b.expected || ds.order.get(a.tournamentId) - ds.order.get(b.tournamentId) || a.round - b.round)
    .slice(0, size);

  const streaks = [...stats.entries()]
    .filter(([, s]) => s.summary.longestWinStreak)
    .map(([id, s]) => ({ playerId: id, ...s.summary.longestWinStreak }))
    .sort((a, b) => b.length - a.length || ds.order.get(a.to) - ds.order.get(b.to) || a.playerId.localeCompare(b.playerId))
    .slice(0, size);

  // Highest peaks: established peaks only, so one big weekend at RD 300 doesn't top the list.
  const peaks = [...stats.entries()]
    .filter(([, s]) => s.summary.peak && !s.summary.peak.provisional)
    .map(([id, s]) => ({ playerId: id, rating: s.summary.peak.rating, tournamentId: s.summary.peak.tournamentId }))
    .sort((a, b) => b.rating - a.rating || a.playerId.localeCompare(b.playerId))
    .slice(0, size);

  // Rising stars: rating now minus rating a year before the latest week (the starting rating for
  // anyone who debuted since). Newcomers are allowed, but only with at least
  // records.risingStars.minEventsInYear rated events in that year, so one big weekend isn't enough.
  // (An RD limit can't do this: one deep Worlds run takes a debut's RD from 350 to ~120.)
  const latest = Number(ds.meta.latest_period);
  const weeks = Math.round(365 / ds.config.rating.periodDays);
  const since = latest - weeks;
  const initial = JSON.parse(ds.meta.algorithm_params).initialRating;
  const minEvents = Math.max(1, ds.config.records?.risingStars?.minEventsInYear ?? 1);
  const historyBy = groupBy(ds.history, (h) => h.player_id);
  const rising = [...ds.players.values()]
    .filter((p) => p.rating != null && (historyBy.get(p.id) ?? []).filter((h) => h.rating_period > since).length >= minEvents)
    .map((p) => {
      const before = (historyBy.get(p.id) ?? []).filter((h) => h.rating_period <= since).at(-1);
      const from = before ? before.rating : initial;
      return { playerId: p.id, from, to: p.rating, gain: p.rating - from, debut: !before };
    })
    .sort((a, b) => b.gain - a.gain || a.playerId.localeCompare(b.playerId))
    .slice(0, size);

  return { upsets, winStreaks: streaks, peaks, risingStars: rising, risingSince: since, risingMinEvents: minEvents };
}

export { r1, r2, r3, pct, compact };
