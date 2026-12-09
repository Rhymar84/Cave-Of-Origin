// Client for the static ratings API in public/data/ratings/ (built by scripts/ratings/export.mjs).
import { useEffect, useState } from "react";
import { siteUrl } from "../paths.mjs";

const cache = new Map(); // file -> Promise
const loaded = new Map(); // file -> parsed JSON, once it has arrived
const combined = new Map(); // useFiles key -> array of loaded files

/** Seed a file's contents (the page smoke tests render with real data this way). */
export function preload(file, value) {
  loaded.set(file, value);
  cache.set(file, Promise.resolve(value));
}

/** Fetch one export file once per page load. */
export function load(file) {
  if (!cache.has(file)) {
    const request = fetch(siteUrl(`data/ratings/${file}`)).then((r) => {
      if (!r.ok) throw new Error(r.status === 404 ? "not-found" : `HTTP ${r.status}`);
      // GitHub Pages answers a missing file with 404, but dev and preview servers fall back to
      // index.html with a 200. Either way the player or tournament doesn't exist.
      if ((r.headers.get("content-type") ?? "").includes("text/html")) throw new Error("not-found");
      return r.json();
    }).then((value) => {
      loaded.set(file, value);
      return value;
    });
    request.catch(() => cache.delete(file)); // allow a retry after a failure
    cache.set(file, request);
  }
  return cache.get(file);
}

/** { data, error } for a list of files; data is an array in the same order once all arrive. */
export function useFiles(...files) {
  const key = files.join("|");
  const [state, setState] = useState({ key: null, data: null, error: null });
  useEffect(() => {
    let live = true;
    Promise.all(files.map(load)).then(
      (data) => {
        if (!combined.has(key)) combined.set(key, data);
        if (live) setState({ key, data: combined.get(key), error: null });
      },
      (error) => live && setState({ key, data: null, error }),
    );
    return () => {
      live = false;
    };
  }, [key]);
  if (state.key === key) return state;
  // Already loaded (a page visited before, or preloaded): no loading flash.
  if (!files.every((f) => loaded.has(f))) return { key, data: null, error: null };
  // One array per key, so memos that depend on `data` don't rerun every render.
  if (!combined.has(key)) combined.set(key, files.map((f) => loaded.get(f)));
  return { key, data: combined.get(key), error: null };
}

/** Columnar rows -> objects. */
export const zip = (columns, row) => Object.fromEntries(columns.map((c, i) => [c, row[i]]));
export const rows = (table, columns = table.columns) => table.rows.map((r) => zip(columns, r));

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export const fmtRating = (x) => (x == null ? "–" : Math.round(x).toLocaleString("en-GB"));
export const fmtRd = (x) => (x == null ? "" : `±${Math.round(x)}`);
/** Whole percentages; never rounds a non-zero value to 0% or a non-certain one to 100%. */
export const fmtPct = (x) => (x == null ? "–" : x > 0 && x < 0.5 ? "<1%" : x < 100 && x >= 99.5 ? ">99%" : `${Math.round(x)}%`);
export const fmtChange = (x) => (x == null ? "–" : `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x).toFixed(1)}`);
export const fmtChance = (x) => (x == null ? "–" : fmtPct(100 * x));
export const record = (w, l, t) => (t ? `${w}–${l}–${t}` : `${w}–${l}`);

export function ordinal(n) {
  if (n == null) return "–";
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

const MONTH = { day: "numeric", month: "short", year: "numeric" };
export function fmtDate(start, end) {
  if (!start) return "";
  const a = new Date(`${start}T00:00:00Z`);
  if (!end || end === start) return a.toLocaleDateString("en-GB", { ...MONTH, timeZone: "UTC" });
  const b = new Date(`${end}T00:00:00Z`);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear();
  return sameMonth
    ? `${a.getUTCDate()}–${b.toLocaleDateString("en-GB", { ...MONTH, timeZone: "UTC" })}`
    : `${a.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} – ${b.toLocaleDateString("en-GB", { ...MONTH, timeZone: "UTC" })}`;
}

export const TIERS = { regional: "Regional", special: "Special Event", international: "International", worlds: "Worlds" };

// RK9 uses "UK"; flag files use ISO 3166 ("gb").
const COUNTRY_FIX = { UK: "GB" };
export const isoCountry = (code) => (code ? (COUNTRY_FIX[code] ?? code).toLowerCase() : null);
let regionNames;
export function countryName(code) {
  if (!code) return "Unknown country";
  try {
    regionNames ??= new Intl.DisplayNames(["en"], { type: "region" });
    return regionNames.of(isoCountry(code).toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

/** Team rows (manifest.columns.team) -> Showdown text, as used by PokéPaste. */
export function showdownText(team) {
  return team
    .map(([species, item, ability, nature, tera, moves]) => {
      const lines = [`${species}${item ? ` @ ${item}` : ""}`];
      if (ability) lines.push(`Ability: ${ability}`);
      if (tera) lines.push(`Tera Type: ${tera}`);
      if (nature) lines.push(`${nature} Nature`);
      for (const move of moves ?? []) lines.push(`- ${move}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export const spriteUrl = (sprite) => `https://play.pokemonshowdown.com/sprites/gen5/${sprite}.png`;
export const flagUrl = (code) => `https://flagcdn.com/w40/${isoCountry(code)}.png`;
