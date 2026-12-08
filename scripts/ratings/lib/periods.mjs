// Rating-period engine: runs any rating algorithm (see ../algorithms) over tournaments.
//
// Rules:
// - One rating period per calendar week. A tournament belongs to the period in which it
//   started, and all of its matches are rated in that period.
// - Every match in a period is scored against both players' ratings at the START of the
//   period. Nobody's rating moves between matches, or between tournaments in the same week.
// - Each player is updated once, after the period, from all of their games in it.
// - Players who don't compete in a period still go through that period: idle() (for
//   Glicko-2, RD grows by the volatility). This is applied lazily when they next play, and
//   up to `asOfPeriod` for current ratings; the result is the same as stepping every week.
// - A new player enters at initial() in their first period, with no idle periods before it.

/**
 * @param {object} args
 * @param {object} args.algorithm  a module from ../algorithms
 * @param {object} args.params     algorithm parameters
 * @param {Array}  args.tournaments [{ id, period, start, matches: [{ p1, p2, winner, key? }] }]
 *                                  winner: p1 / p2 / null (tie); key: any match reference,
 *                                  passed back in history results
 * @param {number} [args.asOfPeriod] period to bring current ratings up to (default: last period)
 * @returns {{ players: Map, history: Array, finalPeriod: number }}
 *   players: id -> { state, lastPeriod, firstPeriod, current, rated }
 *     state: after their last rated period; current: idled up to finalPeriod
 *   history: one entry per player per period played, in period order:
 *     { playerId, period, tournamentIds, before, after, games, results }
 *     before = start-of-period state (after idle periods), after = end-of-period state
 *     results: one per game, in input order: { key, tournamentId, opponentId, score,
 *       expected (from both start-of-period states), change (this game's share of the
 *       rating change; the shares sum to after.rating - before.rating) }
 */
export function runRatings({ algorithm, params, tournaments, asOfPeriod }) {
  const byPeriod = new Map();
  for (const t of tournaments) {
    if (!Number.isInteger(t.period)) throw new Error(`Tournament ${t.id} has no integer rating period`);
    byPeriod.set(t.period, [...(byPeriod.get(t.period) ?? []), t]);
  }
  const periods = [...byPeriod.keys()].sort((a, b) => a - b);
  const players = new Map();
  const history = [];

  const idleFor = (state, count) => {
    let s = state;
    for (let k = 0; k < count; k++) s = algorithm.idle(s, params);
    return s;
  };

  for (const period of periods) {
    const events = byPeriod.get(period).sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.id.localeCompare(b.id));

    // Gather every player's games for the whole period.
    const games = new Map(); // id -> [{ opponentId, score, tournamentId, key }]
    const add = (id, opponentId, score, tournamentId, key) => {
      const list = games.get(id) ?? [];
      list.push({ opponentId, score, tournamentId, key });
      games.set(id, list);
    };
    for (const t of events) {
      for (const m of t.matches) {
        if (m.p1 === m.p2) throw new Error(`Tournament ${t.id}: ${m.p1} is paired with themselves`);
        const s1 = m.winner == null ? 0.5 : m.winner === m.p1 ? 1 : m.winner === m.p2 ? 0 : NaN;
        if (Number.isNaN(s1)) throw new Error(`Tournament ${t.id}: winner ${m.winner} played neither side`);
        add(m.p1, m.p2, s1, t.id, m.key);
        add(m.p2, m.p1, 1 - s1, t.id, m.key);
      }
    }

    // Start-of-period states, frozen for the whole period.
    const before = new Map();
    for (const id of games.keys()) {
      const known = players.get(id);
      before.set(id, known ? idleFor(known.state, period - known.lastPeriod - 1) : algorithm.initial(params));
    }

    // Everyone updates simultaneously from those frozen states.
    for (const [id, list] of games) {
      const start = before.get(id);
      const rated = list.map((game) => ({ opponent: before.get(game.opponentId), score: game.score }));
      const detailed = algorithm.rateDetailed
        ? algorithm.rateDetailed(start, rated, params)
        : { state: algorithm.ratePeriod(start, rated, params), changes: null };
      const after = detailed.state;
      // Without per-game shares from the algorithm, split the change evenly.
      const changes = detailed.changes ?? list.map(() => (after.rating - start.rating) / list.length);
      const known = players.get(id);
      players.set(id, {
        state: after,
        lastPeriod: period,
        firstPeriod: known?.firstPeriod ?? period,
        rated: (known?.rated ?? 0) + list.length,
      });
      history.push({
        playerId: id,
        period,
        tournamentIds: [...new Set(list.map((game) => game.tournamentId))],
        before: start,
        after,
        games: list.length,
        results: list.map((game, k) => ({
          key: game.key,
          tournamentId: game.tournamentId,
          opponentId: game.opponentId,
          score: game.score,
          expected: algorithm.expectedScore(start, before.get(game.opponentId)),
          change: changes[k],
        })),
      });
    }
  }

  const finalPeriod = asOfPeriod ?? (periods.length ? periods[periods.length - 1] : 0);
  for (const p of players.values()) p.current = idleFor(p.state, Math.max(0, finalPeriod - p.lastPeriod));
  return { players, history, finalPeriod };
}
