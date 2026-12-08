// Glicko-2 (Glickman, "Example of the Glicko-2 system", 2013 revision).
// http://www.glicko.net/glicko/glicko2.pdf
//
// States are kept on the public scale: { rating, rd, volatility }.
// The system is translation-invariant (only rating differences matter), so the
// starting rating (e.g. 1000) does not need to match the paper's 1500 centre.

const SCALE = 173.7178; // 400 / ln(10)
const CENTRE = 1500;
const EPSILON = 0.000001;

export const defaults = {
  initialRating: 1500,
  initialRd: 350,
  initialVolatility: 0.06,
  tau: 0.5, // constrains volatility change; 0.3-1.2 per Glickman
  maxRd: 350, // RD never inflates past a newcomer's
};

const toMu = (rating) => (rating - CENTRE) / SCALE;
const toPhi = (rd) => rd / SCALE;
const g = (phi) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu, muJ, phiJ) => 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

function settings(config) {
  return { ...defaults, ...config };
}

export function initial(config = {}) {
  const c = settings(config);
  return { rating: c.initialRating, rd: c.initialRd, volatility: c.initialVolatility };
}

/** One rating period without games: only the deviation grows (step 6 of the paper). */
export function idle(state, config = {}) {
  const c = settings(config);
  const phi = toPhi(state.rd);
  const grown = Math.sqrt(phi * phi + state.volatility * state.volatility) * SCALE;
  return { ...state, rd: Math.min(grown, c.maxRd) };
}

/** New volatility, step 5 (Illinois algorithm). */
function newVolatility(sigma, phi, v, delta, tau) {
  const a = Math.log(sigma * sigma);
  const f = (x) => {
    const ex = Math.exp(x);
    const d = phi * phi + v + ex;
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * d * d) - (x - a) / (tau * tau);
  };
  let A = a;
  let B;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; Math.abs(B - A) > EPSILON && i < 1000; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  return Math.exp(A / 2);
}

/**
 * Rate one player for one period.
 * games: [{ opponent: { rating, rd }, score }]  score 1 = win, 0.5 = tie, 0 = loss.
 * Opponent states must be their ratings at the START of the period.
 */
export const ratePeriod = (state, games, config = {}) => rateDetailed(state, games, config).state;

/**
 * ratePeriod plus each game's share of the rating change. The Glicko-2 update is a sum over
 * games, phi'^2 * g(phi_j) * (s_j - E_j), so the shares add up exactly to the period's change.
 */
export function rateDetailed(state, games, config = {}) {
  const c = settings(config);
  if (games.length === 0) return { state: idle(state, c), changes: [] };

  const mu = toMu(state.rating);
  const phi = toPhi(state.rd);
  const sigma = state.volatility;

  let vInverse = 0;
  let sum = 0;
  const terms = games.map(({ opponent, score }) => {
    const muJ = toMu(opponent.rating);
    const gJ = g(toPhi(opponent.rd));
    const e = E(mu, muJ, toPhi(opponent.rd));
    vInverse += gJ * gJ * e * (1 - e);
    sum += gJ * (score - e);
    return gJ * (score - e);
  });
  const v = 1 / vInverse;
  const delta = v * sum;

  const sigmaNew = newVolatility(sigma, phi, v, delta, c.tau);
  const phiStar = Math.sqrt(phi * phi + sigmaNew * sigmaNew);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * sum;

  return {
    state: {
      rating: muNew * SCALE + CENTRE,
      rd: Math.min(phiNew * SCALE, c.maxRd),
      volatility: sigmaNew,
    },
    changes: terms.map((t) => phiNew * phiNew * t * SCALE),
  };
}

/**
 * Probability that `a` beats `b`, accounting for both deviations
 * (Glickman's expected outcome with combined uncertainty).
 */
export function expectedScore(a, b) {
  const phi = Math.sqrt(toPhi(a.rd) ** 2 + toPhi(b.rd) ** 2);
  return E(toMu(a.rating), toMu(b.rating), phi);
}

export default {
  id: "glicko2",
  name: "Glicko-2",
  defaults,
  initial,
  idle,
  ratePeriod,
  rateDetailed,
  expectedScore,
};
