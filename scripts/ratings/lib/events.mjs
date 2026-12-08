// Event classification and identity: tier, season and a stable slug ID.
import { normalizeName, slugify } from "./names.mjs";

/** Tier from an official event name, or null for events that never count (cups, MSS, TCG...). */
export function classifyTier(name) {
  const n = normalizeName(name);
  if (/\btcg\b/.test(n)) return null;
  if (/\b(cup|mss|challenge|professor|online|last chance)\b/.test(n)) return null;
  if (/\bworld championships?\b/.test(n)) return "worlds";
  if (/\binternational championships?\b/.test(n)) return "international";
  if (/\bspecial (event|championships?)\b/.test(n)) return "special";
  if (/\bregional championships?\b/.test(n)) return "regional";
  return null;
}

/** Play! Pokémon seasons run September to August; Worlds (August) closes its season. */
export function seasonOf(isoDate) {
  const [year, month] = isoDate.split("-").map(Number);
  return month >= 9 ? year + 1 : year;
}

const TIER_WORDS =
  /\b(pokemon|vgc|vg|video game|regional|international|world|special|championships?|event|masters|the)\b/g;

/** Where the event was held ("Latin America", "Pittsburgh"); empty for Worlds. */
export function eventPlace(name) {
  return normalizeName(name)
    .replace(/\b(19|20)\d\d\b/g, " ")
    .replace(TIER_WORDS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Stable event ID, e.g. "2024-pittsburgh-regional", "2026-worlds". */
export function eventSlug(name, startDate) {
  const tier = classifyTier(name);
  const place = eventPlace(name);
  const season = seasonOf(startDate);
  if (tier === "worlds") return `${season}-worlds`;
  return [season, slugify(place), tier].filter(Boolean).join("-");
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * Parse RK9-style date ranges: "December 4-6, 2026", "October 31-November 1, 2026",
 * "November 7, 2026". Returns { start, end } as ISO dates, or null.
 */
export function parseDateRange(text) {
  const t = String(text).toLowerCase().replace(/\s+/g, " ").trim();
  const m = t.match(/^([a-z]+) (\d{1,2})(?:\s*[-–]\s*(?:([a-z]+) )?(\d{1,2}))?,? (\d{4})$/);
  if (!m) return null;
  const month1 = MONTHS.indexOf(m[1]) + 1;
  if (!month1) return null;
  const month2 = m[3] ? MONTHS.indexOf(m[3]) + 1 : month1;
  if (!month2) return null;
  const year = Number(m[5]);
  // A range crossing New Year ("December 30-January 1, 2027") is not expected; flag via null.
  if (month2 < month1) return null;
  return { start: iso(year, month1, Number(m[2])), end: iso(year, month2, Number(m[4] ?? m[2])) };
}
