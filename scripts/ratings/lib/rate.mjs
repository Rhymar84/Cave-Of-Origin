// Rating step: runs the configured algorithm over every processed event, checks the result,
// and shapes it into what the database stores (per match, per player per tournament, per player).
import { algorithmFrom } from "../algorithms/index.mjs";
import { runRatings } from "./periods.mjs";

const DAY_MS = 86_400_000;

export function ratingPeriod(startDate, config) {
  const anchor = Date.parse(`${config.rating.periodAnchor}T00:00:00Z`);
  const start = Date.parse(`${startDate}T00:00:00Z`);
  return Math.floor((start - anchor) / (config.rating.periodDays * DAY_MS));
}

/** First day (YYYY-MM-DD) of a rating period. */
export function periodStart(period, config) {
  const anchor = Date.parse(`${config.rating.periodAnchor}T00:00:00Z`);
  return new Date(anchor + period * config.rating.periodDays * DAY_MS).toISOString().slice(0, 10);
}

const matchKey = (eventId, index) => `${eventId}#${index}`;

/**
 * @param {object} args
 * @param {object} args.config     data/ratings/config.json
 * @param {Array}  args.processed  from processEvents: [{ event, matches, ids }], in event order
 * @param {object} [args.report]   validation report; rating problems are added as errors
 * @param {Function} [args.nameOf]  player ID -> display name, for the report
 * @returns {{
 *   algorithm: { id, name, params },
 *   finalPeriod: number,
 *   matches: Map<string, { p1: Side, p2: Side, expected: number }>,  // key: "<event>#<match index>"
 *   history: Array<HistoryRow>,  // one per player per tournament with rated matches, in event order
 *   players: Map<string, PlayerSummary>,
 * }}
 * Side = { rating, rd, change }: start-of-period rating and RD, and this match's rating change.
 * expected = player 1's expected score from both start-of-period ratings.
 */
export function computeRatings({ config, processed, report, nameOf = (id) => id }) {
  const { algorithm, params } = algorithmFrom(config.rating);
  const order = new Map(processed.map((p, i) => [p.event.id, i]));
  const tournaments = processed.map(({ event, matches, ids }) => ({
    id: event.id,
    period: ratingPeriod(event.start, config),
    start: event.start,
    matches: matches.map((m, i) => ({
      p1: ids[m.a],
      p2: ids[m.b],
      winner: m.winner === null ? null : ids[m.winner],
      key: matchKey(event.id, i),
    })),
  }));

  const run = runRatings({ algorithm, params, tournaments });
  const matchRatings = new Map();
  const history = [];
  const players = new Map();

  for (const entry of run.history) {
    // Normally one tournament per player per week; if there are several, they are chained in
    // event order: each starts where the previous left off, and all end with the week's RD.
    const byTournament = new Map();
    for (const r of entry.results) byTournament.set(r.tournamentId, [...(byTournament.get(r.tournamentId) ?? []), r]);
    const ids = [...byTournament.keys()].sort((a, b) => order.get(a) - order.get(b));
    let before = entry.before;
    ids.forEach((tournamentId, k) => {
      const results = byTournament.get(tournamentId);
      const change = results.reduce((s, r) => s + r.change, 0);
      const last = k === ids.length - 1;
      const after = last ? entry.after : { ...entry.after, rating: before.rating + change };
      history.push({ playerId: entry.playerId, tournamentId, period: entry.period, before, after, change, matches: results.length });
      before = after;
    });

    for (const r of entry.results) {
      const record = matchRatings.get(r.key) ?? {};
      const side = { rating: entry.before.rating, rd: entry.before.rd, change: r.change };
      const [eventId] = r.key.split("#");
      const m = tournaments[order.get(eventId)].matches[Number(r.key.slice(eventId.length + 1))];
      if (m.p1 === entry.playerId) {
        record.p1 = side;
        record.expected = r.expected;
      } else record.p2 = side;
      matchRatings.set(r.key, record);
    }
  }
  history.sort((a, b) => order.get(a.tournamentId) - order.get(b.tournamentId) || a.playerId.localeCompare(b.playerId));

  for (const row of history) {
    const p = players.get(row.playerId) ?? { ratedMatches: 0, ratedTournaments: 0, firstPeriod: row.period, peak: null };
    p.ratedMatches += row.matches;
    p.ratedTournaments += 1;
    p.lastPeriod = row.period;
    if (!p.peak || row.after.rating > p.peak.rating) p.peak = { rating: row.after.rating, tournamentId: row.tournamentId };
    players.set(row.playerId, p);
  }
  for (const [id, p] of players) p.current = run.players.get(id).current;

  if (report) checkRatings({ params, tournaments, matchRatings, history, run, players, config, report, nameOf });
  return { algorithm: { id: algorithm.id, name: algorithm.name, params }, finalPeriod: run.finalPeriod, matches: matchRatings, history, players };
}

/** Self-checks on the computed ratings; any failure blocks the commit. */
function checkRatings({ params, tournaments, matchRatings, history, run, players, config, report, nameOf }) {
  const bad = (value) => typeof value !== "number" || !Number.isFinite(value);
  const maxRd = params.maxRd ?? Infinity;
  const problems = [];

  for (const t of tournaments) {
    for (const m of t.matches) {
      const r = matchRatings.get(m.key);
      if (!r?.p1 || !r?.p2 || bad(r.expected)) problems.push(`${m.key}: match has no rating data`);
      else if ([r.p1.rating, r.p1.rd, r.p1.change, r.p2.rating, r.p2.rd, r.p2.change].some(bad)) problems.push(`${m.key}: non-numeric rating value`);
    }
  }
  for (const entry of run.history) {
    for (const state of [entry.before, entry.after]) {
      if ([state.rating, state.rd, state.volatility].some(bad)) problems.push(`${entry.playerId} week ${entry.period}: non-numeric state`);
      if (state.rd < 0 || state.rd > maxRd + 1e-9) problems.push(`${entry.playerId} week ${entry.period}: RD ${state.rd} outside 0–${maxRd}`);
    }
    const shares = entry.results.reduce((s, r) => s + r.change, 0);
    if (Math.abs(shares - (entry.after.rating - entry.before.rating)) > 1e-6) {
      problems.push(`${entry.playerId} week ${entry.period}: match changes add up to ${shares}, rating moved ${entry.after.rating - entry.before.rating}`);
    }
  }
  // Ratings only move through games: each tournament starts exactly where the last one ended.
  const last = new Map();
  for (const row of history) {
    const prev = last.get(row.playerId);
    if (prev && Math.abs(prev.after.rating - row.before.rating) > 1e-9) {
      problems.push(`${row.playerId}: ${row.tournamentId} starts at ${row.before.rating}, ${prev.tournamentId} ended at ${prev.after.rating}`);
    }
    last.set(row.playerId, row);
  }
  for (const [id, p] of players) {
    if (bad(p.current?.rating) || bad(p.current?.rd)) problems.push(`${id}: no current rating`);
  }
  if (problems.length) report.error("ratings", `${problems.length} rating consistency problem(s)`, problems);

  const eligible = [...players.values()].filter((p) => p.current.rd <= (config.leaderboard?.maxRd ?? Infinity)).length;
  report.summary?.("Ratings", ratingSummary({ tournaments, matchRatings, run, players, eligible, config, nameOf }));
}

/** Plain facts for the report: size, calibration and the leaderboard top. */
function ratingSummary({ tournaments, matchRatings, run, players, eligible, config, nameOf }) {
  let n = 0, correct = 0, logLoss = 0, decided = 0;
  for (const t of tournaments) {
    for (const m of t.matches) {
      const r = matchRatings.get(m.key);
      if (!r || m.winner === null) continue;
      const p = m.winner === m.p1 ? r.expected : 1 - r.expected;
      decided++;
      if (r.p1.rd > 150 || r.p2.rd > 150) continue; // calibration only where both are established
      n++;
      if (p > 0.5) correct++;
      logLoss -= Math.log(Math.max(p, 1e-12));
    }
  }
  const maxRd = config.leaderboard?.maxRd;
  const top = [...players.entries()]
    .filter(([, p]) => maxRd == null || p.current.rd <= maxRd)
    .sort((a, b) => b[1].current.rating - a[1].current.rating || a[0].localeCompare(b[0]))
    .slice(0, 10);
  return {
    lines: [
      `${players.size} rated players over ${new Set(tournaments.map((t) => t.period)).size} weeks with events; ratings as of week ${run.finalPeriod} (${periodStart(run.finalPeriod, config)}).`,
      `${eligible} players have RD ≤ ${maxRd ?? "∞"} and appear on the leaderboard; the rest are provisional.`,
      `${decided} decided matches. Where both players had RD ≤ 150 (${n}), the higher-rated player won ${(100 * correct / Math.max(n, 1)).toFixed(1)}% (log-loss ${(logLoss / Math.max(n, 1)).toFixed(3)}).`,
    ],
    top: top.map(([id, p]) => ({ id, name: nameOf(id), rating: p.current.rating, rd: p.current.rd, tournaments: p.ratedTournaments })),
  };
}
