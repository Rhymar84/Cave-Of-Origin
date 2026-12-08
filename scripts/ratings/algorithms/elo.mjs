// Plain Elo, applied per rating period (all of a player's games in the period are scored
// against opponents' start-of-period ratings, then applied at once). Exists mainly to prove
// the algorithm interface is swappable and to compare against Glicko-2.

export const defaults = {
  initialRating: 1500,
  k: 32,
};

const settings = (config) => ({ ...defaults, ...config });

export const initial = (config = {}) => ({ rating: settings(config).initialRating, rd: 0, volatility: 0 });

export const idle = (state) => state;

export const expectedScore = (a, b) => 1 / (1 + 10 ** ((b.rating - a.rating) / 400));

export function ratePeriod(state, games, config = {}) {
  const { k } = settings(config);
  let change = 0;
  for (const { opponent, score } of games) change += k * (score - expectedScore(state, opponent));
  return { ...state, rating: state.rating + change };
}

export default { id: "elo", name: "Elo", defaults, initial, idle, ratePeriod, expectedScore };
