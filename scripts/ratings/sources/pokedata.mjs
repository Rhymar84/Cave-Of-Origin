// pokedata.ovh adapter. It mirrors RK9 pairings and team lists in two feeds:
//   v1 "standingsVGC"  - JSON list + one JSON per event; opponents referenced by name + table.
//   v2 "standings2"    - newer events; standings JSON references opponents by index, plus a
//                        roster JSON with every team list.
// Both are converted to the same normalized raw event shape (see normalizedEvent below).
import { fetchJson, fetchText } from "../lib/http.mjs";
import { cleanName, decodeEntities, identityKey, splitNameCountry } from "../lib/names.mjs";
import { parseDateRange } from "../lib/events.mjs";

const BASE = "https://www.pokedata.ovh";

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

/** Every VGC event in the v1 feed: [{ feed, sourceId, name, start, end, rk9 }]. */
export async function listV1({ refresh } = {}) {
  const list = await fetchJson(`${BASE}/standingsVGC/tournaments.json`, { refresh });
  return list.map((t) => ({
    feed: "pokedata-v1",
    sourceId: t.id,
    name: cleanName(t.name),
    start: t.date.start,
    end: t.date.end,
    rk9: t.rk9link || null,
    status: t.tournamentStatus,
    mastersPlayers: Number(t.players?.masters) || 0,
  }));
}

/** Every VGC event in the v2 feed (parsed from its index page). */
export async function listV2({ refresh } = {}) {
  const html = await fetchText(`${BASE}/standings2/`, { refresh });
  const out = [];
  const re =
    /<div class="tournament vg"[^>]*>\s*<div class="title">([^<]+)<\/div>\s*<div class="dates">([^<]+)<\/div>[\s\S]*?name="id" value="(\d+)"/g;
  for (const m of html.matchAll(re)) {
    const dates = parseDateRange(decodeEntities(m[2]));
    out.push({
      feed: "pokedata-v2",
      sourceId: m[3],
      name: cleanName(m[1]),
      start: dates?.start ?? null,
      end: dates?.end ?? null,
      rawDates: decodeEntities(m[2]).trim(),
      rk9: null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Normalized raw event
// ---------------------------------------------------------------------------
//
// {
//   schema: 1,
//   source: { feed, sourceId, rk9, urls, fetchedAt },
//   name, start, end,
//   players: [{
//     name, country, placing, record: { wins, losses, ties },  // record as the source reports it
//     drop,            // round after which they dropped, or null
//     trainer,         // in-game trainer name (identity hint)
//     topCutSeed,      // v2 only; null when not in top cut / unknown
//     team,            // [{ species, item, ability, nature, tera, moves }] or null
//     r: [[round, opp, outcome, table, label]]
//         // opp: index into players, or -1 for no opponent (bye, no-show...)
//         // outcome: "W" | "L" | "T"; label: source text for opp-less rounds ("BYE", "LATE")
//   }]
// }

const outcomeFromPoints = (points) => (points === 3 ? "W" : points === 1 ? "T" : "L");
const asTable = (table) => {
  const n = Number(String(table ?? "").trim());
  return Number.isFinite(n) ? n : null;
};

function teamFromV1(decklist) {
  if (!Array.isArray(decklist) || decklist.length === 0) return null;
  return decklist.map((p) => ({
    species: cleanName(p.name),
    item: p.item || null,
    ability: p.ability || null,
    nature: p.stat_alignment || null,
    tera: p.tera_type || p.tera || null,
    moves: (p.badges || []).filter(Boolean),
  }));
}

function teamFromV2(tl) {
  if (!Array.isArray(tl) || tl.length === 0) return null;
  // [dexNo, formCode, nature, tera, ability, species, item, moves]
  return tl.map(([, , nature, tera, ability, species, item, moves]) => ({
    species: cleanName(species),
    item: item || null,
    ability: ability || null,
    nature: nature || null,
    tera: tera || null,
    moves: (moves || []).filter(Boolean),
  }));
}

/** v1: resolve opponent names to indexes using (round, table) first, unique name second. */
export function normalizeV1(meta, rows) {
  const players = rows.map((row) => {
    const { name, country } = splitNameCountry(cleanName(row.name));
    return {
      name,
      country,
      // 9999 marks entrants without a final standing (e.g. disqualified).
      placing: row.placing > 0 && row.placing < 9999 ? row.placing : null,
      placingSource: "rk9",
      record: { wins: row.record?.wins ?? 0, losses: row.record?.losses ?? 0, ties: row.record?.ties ?? 0 },
      drop: row.drop > 0 ? row.drop : null,
      trainer: row["Trainer name"] ? cleanName(row["Trainer name"]) : null,
      topCutSeed: null,
      team: teamFromV1(row.decklist),
      r: [],
    };
  });

  const byLabel = new Map();
  rows.forEach((row, i) => {
    const label = cleanName(row.name);
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(i);
  });
  // (round, table) -> indexes of players seated there.
  const seats = new Map();
  rows.forEach((row, i) => {
    for (const [round, m] of Object.entries(row.rounds || {})) {
      const table = asTable(m.table);
      if (!table) continue;
      const key = `${round}:${table}`;
      if (!seats.has(key)) seats.set(key, []);
      seats.get(key).push(i);
    }
  });

  rows.forEach((row, i) => {
    for (const [roundText, m] of Object.entries(row.rounds || {})) {
      const round = Number(roundText);
      const table = asTable(m.table);
      const label = cleanName(m.name ?? "");
      const outcome = m.result === "W" ? "W" : m.result === "T" ? "T" : "L";
      const named = byLabel.get(label) || [];
      let opp = -1;
      if (named.length === 1 && named[0] !== i) opp = named[0];
      else if (named.length > 1) {
        // Homonyms in this event: the one seated at the same table is the opponent.
        const seated = (seats.get(`${round}:${table}`) || []).filter((j) => j !== i && named.includes(j));
        if (seated.length === 1) opp = seated[0];
      }
      players[i].r.push(opp >= 0 ? [round, opp, outcome, table] : [round, -1, outcome, table, label || null]);
    }
    players[i].r.sort((a, b) => a[0] - b[0]);
  });

  return {
    schema: 1,
    source: meta,
    players,
  };
}

/** v2: opponents are already indexes (`i`); rounds are positional. Teams come from the roster. */
export function normalizeV2(meta, standings, roster) {
  const rows = standings.standings.players;
  const indexOf = new Map(rows.map((p, k) => [p.i, k]));
  // pokedata orders its standings itself, which can differ from RK9's official standings.
  // The roster carries the official standing ("#"), so join roster rows to players by
  // name + country; same-name entrants are zipped in order (pokedata order vs official).
  const masters = roster.filter((r) => r.d === "M" || r.d === "Masters");
  const rosterGroups = new Map();
  for (const r of masters) {
    const key = identityKey(r.n, r.c);
    rosterGroups.set(key, [...(rosterGroups.get(key) ?? []), r]);
  }
  for (const group of rosterGroups.values()) group.sort((a, b) => (Number(a["#"]) || 1e9) - (Number(b["#"]) || 1e9));
  const rosterFor = new Array(rows.length).fill(null);
  const taken = new Map();
  rows.forEach((p, k) => {
    const key = identityKey(p.n, p.c);
    const n = taken.get(key) ?? 0;
    rosterFor[k] = rosterGroups.get(key)?.[n] ?? null;
    taken.set(key, n + 1);
  });
  // Second pass: the roster may use a legal name where standings use a preferred one
  // ("Grant Laird" / "Gianna Laird"). Pair leftovers by surname + country when unique.
  const usedRows = new Set(rosterFor.filter(Boolean));
  const surnameKey = (name, country) => identityKey(String(name).trim().split(/\s+/).pop(), country);
  const leftoverRows = new Map();
  for (const r of masters) {
    if (usedRows.has(r)) continue;
    const key = surnameKey(r.n, r.c);
    leftoverRows.set(key, leftoverRows.has(key) ? null : r);
  }
  const leftoverPlayers = new Map();
  rows.forEach((p, k) => {
    if (rosterFor[k]) return;
    const key = surnameKey(p.n, p.c);
    leftoverPlayers.set(key, leftoverPlayers.has(key) ? null : k);
  });
  for (const [key, k] of leftoverPlayers) {
    const r = leftoverRows.get(key);
    if (k != null && r) rosterFor[k] = r;
  }

  // Official placings when the roster has them; players still unmatched take the unused
  // placings in pokedata's order (counted as approximate).
  const hasStandings = masters.some((r) => Number(r["#"]) > 0);
  const placings = rows.map((_, k) => (hasStandings && Number(rosterFor[k]?.["#"]) > 0 ? Number(rosterFor[k]["#"]) : null));
  const usedPlacings = new Set(placings.filter((x) => x != null));
  const free = [];
  for (let n = 1; free.length < rows.length; n++) if (!usedPlacings.has(n)) free.push(n);
  let nextFree = 0;

  const players = rows.map((p, k) => {
    const rosterRow = rosterFor[k];
    const official = placings[k] != null;
    const placing = official ? placings[k] : free[nextFree++];
    const sameName = !!rosterRow;
    return {
      name: cleanName(p.n),
      country: (p.c || "").toUpperCase(),
      placing,
      placingSource: official ? "rk9" : "pokedata",
      record: { wins: p.s?.[0] ?? 0, losses: p.s?.[1] ?? 0, ties: p.s?.[2] ?? 0 },
      drop: p.d ? Number(p.d) : null,
      trainer: sameName && rosterRow.t ? cleanName(rosterRow.t) : null,
      topCutSeed: p.top_cut_seed ?? null,
      team: sameName ? teamFromV2(rosterRow.tl) : null,
      teamListRef: sameName ? rosterRow["Team List"] || null : null,
      r: (p.r || []).map(([opp, points, table], round) => {
        const index = opp == null || opp < 0 ? -1 : indexOf.get(opp) ?? -1;
        return index >= 0
          ? [round + 1, index, outcomeFromPoints(points), asTable(table)]
          : [round + 1, -1, outcomeFromPoints(points), asTable(table), opp === -1 ? "BYE" : null];
      }),
    };
  });

  return {
    schema: 1,
    source: { ...meta, rk9: standings.rk9id || meta.rk9 || null },
    players,
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export async function fetchEvent(entry, { refresh } = {}) {
  const fetchedAt = new Date().toISOString();
  if (entry.feed === "pokedata-v1") {
    const url = `${BASE}/standingsVGC/${entry.sourceId}/masters/${entry.sourceId}_Masters.json`;
    // Some v1 files contain bare words such as "table":Bye, which is not valid JSON.
    const text = (await fetchText(url, { refresh })).replace(/:s*([A-Za-z]+)s*(?=[,}])/g, (m, word) =>
      ["true", "false", "null"].includes(word) ? m : `:"${word}"`);
    const rows = JSON.parse(text);
    if (!Array.isArray(rows)) throw new Error(`Unexpected v1 payload for ${entry.sourceId}`);
    return normalizeV1(
      { feed: entry.feed, sourceId: entry.sourceId, rk9: entry.rk9 ?? null, urls: [url], fetchedAt },
      rows,
    );
  }
  if (entry.feed === "pokedata-v2") {
    const rosterUrl = `${BASE}/standings2/RosterData/${entry.sourceId}.json`;
    // Most events name the division "Masters"; some special events use "Master".
    let standings, standingsUrl;
    for (const division of ["Masters", "Master"]) {
      standingsUrl = `${BASE}/standings2/standings/${entry.sourceId}_${division}.json`;
      try {
        standings = await fetchJson(standingsUrl, { refresh });
        break;
      } catch (error) {
        if (error.status !== 404 || division === "Master") throw error;
      }
    }
    if (!standings?.standings?.players) throw new Error(`Unexpected v2 payload for ${entry.sourceId}`);
    let roster = [];
    try {
      roster = await fetchJson(rosterUrl, { refresh });
    } catch (error) {
      if (error.status !== 404) throw error; // no team lists published: flagged by validation
    }
    return normalizeV2(
      { feed: entry.feed, sourceId: entry.sourceId, rk9: null, urls: [standingsUrl, rosterUrl], fetchedAt },
      standings,
      Array.isArray(roster) ? roster : [],
    );
  }
  throw new Error(`Unknown feed ${entry.feed}`);
}
