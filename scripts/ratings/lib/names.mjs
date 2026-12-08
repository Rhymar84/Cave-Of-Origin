// Name handling shared by sources and identity resolution.

/** Fold case, accents, punctuation and spacing so "ALEX  UNDERHILL" == "Alex Underhill". */
export function normalizeName(name) {
  return String(name ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’`.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export const identityKey = (name, country) => `${normalizeName(name)}|${(country || "").toUpperCase()}`;

/** "Owyn Kamerman [NL]" -> { name: "Owyn Kamerman", country: "NL" }. Tolerates "Name []". */
export function splitNameCountry(label) {
  const match = String(label).match(/^(.*?)\s*\[([A-Za-z]{0,3})\]\s*$/);
  if (!match) return { name: String(label).trim(), country: "" };
  return { name: match[1].trim(), country: match[2].toUpperCase() };
}

/** Decode the few HTML entities RK9-derived names contain (e.g. D&#39;Ortona). */
export function decodeEntities(text) {
  return String(text)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Clean a display name: decode entities, collapse whitespace. Case is kept as the source has it. */
export const cleanName = (name) => decodeEntities(name).replace(/\s+/g, " ").trim();

export function slugify(text) {
  return normalizeName(text).replace(/\s+/g, "-");
}

/**
 * Name for display. Some sources shout ("YUYA WAKASUGI") or whisper ("kazuki kobayashi");
 * those become title case. Mixed-case names are kept exactly ("Wolfe Glick", "D'Andrea").
 */
export function displayName(name) {
  const text = cleanName(name ?? "");
  const letters = text.replace(/[^\p{L}]/gu, "");
  const cased = /[\p{Lu}\p{Ll}]/u.test(letters);
  if (!cased || (letters !== letters.toUpperCase() && letters !== letters.toLowerCase())) return text;
  return text.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}
