// Rating algorithms are interchangeable modules. Each exports:
//
//   id, name, defaults
//   initial(params)                     -> state for a new player
//   ratePeriod(state, games, params)    -> state after one rating period
//                                          games: [{ opponent: state, score: 1 | 0.5 | 0 }],
//                                          opponents at their start-of-period state
//   rateDetailed(state, games, params)  -> { state, changes }: as ratePeriod, plus each game's
//                                          share of the rating change (they sum to the total)
//   idle(state, params)               -> state after one period with no games
//   expectedScore(a, b)                 -> probability a beats b
//
// A state is { rating, rd, volatility } (algorithms without RD/volatility report 0).
// Select one in data/ratings/config.json: "rating": { "algorithm": "glicko2", "glicko2": {...} }.
import glicko2 from "./glicko2.mjs";
import elo from "./elo.mjs";

export const ALGORITHMS = { glicko2, elo };

/** The configured algorithm and its parameters (defaults overlaid with config). */
export function algorithmFrom(ratingConfig) {
  const algorithm = ALGORITHMS[ratingConfig.algorithm];
  if (!algorithm) {
    throw new Error(`Unknown rating algorithm "${ratingConfig.algorithm}". Available: ${Object.keys(ALGORITHMS).join(", ")}`);
  }
  return { algorithm, params: { ...algorithm.defaults, ...(ratingConfig[algorithm.id] ?? {}) } };
}
