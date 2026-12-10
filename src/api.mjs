import { toID } from "./engine.mjs";
import { siteUrl } from "./paths.mjs";

const cache = new Map();
const pending = new Map();
const API = "https://championsbattledata.com";

// Regulation pools carry their official dates (format.usage.window) and, once
// archived, the provider seasons that cover them (format.usage.seasons). Both come
// from regulations.json via dex.json, so nothing here names a specific regulation.
const windowOf = (format) => format.usage?.window || null;
const isArchived = (format) => format.status === "archived";
const providerDate = (date = "") => {
  const [day, month, year] = date.split("_");
  return `${year}-${month}-${day}`;
};
const inWindow = (iso, window) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) && (!window || (iso >= window.start && iso < window.end));
const regulationName = (format) => `Regulation ${format.label || format.id}`;

export async function loadOverallUsage(format) {
  const window = windowOf(format);
  const key = `overall:${window ? format.id : "latest"}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < 3600000) return cached.data;
  if (pending.has(key)) return pending.get(key);
  const work = (async () => {
    const index = await getJSON(`${API}/data/meta/index.json`);
    const snapshots = (index.seasons || []).flatMap(({ season, dates, formats }) =>
      formats?.includes("Doubles") ? (dates || []).map((date) => ({ season, date, iso: providerDate(date) })) : [],
    ).filter(({ iso }) => inWindow(iso, window))
      .sort((a, b) => b.iso.localeCompare(a.iso));
    const selected = snapshots[0];
    if (!selected)
      throw new Error(window
        ? `The provider has no overall doubles rankings dated within ${regulationName(format)} yet.`
        : "No overall doubles usage rankings are available.");
    const url = `${API}/data/meta/${encodeURIComponent(selected.season)}/${encodeURIComponent(selected.date)}/Doubles.json`;
    const snapshot = await getJSON(url);
    if (snapshot.format !== "Doubles" || snapshot.date !== selected.date || snapshot.season !== selected.season)
      throw new Error("The provider returned a mismatched usage snapshot.");
    const pokemon = Object.fromEntries(Object.entries(snapshot.pokemon || {})
      .filter(([, entry]) => Number.isInteger(entry.position) && entry.position > 0)
      .map(([name, entry]) => [toID(name), {
        rank: entry.position,
        name,
        // Top moves with usage percentages; threat coverage reads these.
        moves: (entry.move || [])
          .filter(([move, value]) => move && Number.isFinite(value))
          .map(([move, value]) => ({ id: toID(move), name: move, value })),
        // Ability usage percentages; the walls ranking reads these for immunities.
        abilities: (entry.ability || [])
          .filter(([ability, value]) => ability && Number.isFinite(value))
          .map(([ability, value]) => ({ name: ability, value })),
      }]));
    if (!Object.keys(pokemon).length) throw new Error("The provider returned no overall usage rankings.");
    const result = {
      pokemon,
      label: `${!window ? "Champions" : isArchived(format) ? `Archived ${format.label}` : format.label} doubles · ${selected.iso}`,
      sourceUrl: `${API}/meta/`,
      // position is the overall usage rank; category percentages describe sets.
      note: "The provider publishes overall usage ranks, not overall usage percentages.",
    };
    cache.set(key, { time: Date.now(), data: result });
    return result;
  })();
  pending.set(key, work);
  try { return await work; } finally { pending.delete(key); }
}
async function getJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) {
    const error = new Error(`Data provider returned ${r.status}`);
    error.status = r.status;
    throw error;
  }
  return r.json();
}

// Regulation pools read the provider's dated daily reports and keep only days
// inside the regulation's official window. Archived regulations name their
// provider seasons; the current one uses the newest days across all seasons.
// National Dex uses the provider's undated "current" root report.
async function fetchReport(id, format) {
  const window = windowOf(format);
  const url = (query) => `${API}/api/battle/Doubles/${encodeURIComponent(id)}${query}`;
  if (!window) return getJSON(url(""));
  const seasons = format.usage.seasons?.length ? format.usage.seasons : [null];
  let found = false;
  for (const season of seasons) {
    let response;
    try {
      response = await getJSON(url(season ? `?season=${encodeURIComponent(season)}&days=31` : "?days=31"));
    } catch (error) {
      if (error.status === 404) continue;
      throw error;
    }
    found = true;
    const day = (response.daily || [])
      .filter((d) => inWindow(providerDate(d.date), window) && d.rows?.length)
      .sort((a, b) => providerDate(b.date).localeCompare(providerDate(a.date)))[0];
    if (day) return { ...day, season };
  }
  if (!found) {
    const error = new Error("Data provider returned 404");
    error.status = 404;
    throw error;
  }
  return null;
}

async function getChampionsReport(pokemon, format) {
  try {
    return { response: await fetchReport(pokemon.id, format), note: "" };
  } catch (error) {
    if (error.status !== 404) throw error;
    // Only battle transformations have an unambiguous starting form. Regional,
    // gendered, and other distinct forms must never silently share a report.
    const startingForms = pokemon.battleOnly ? [pokemon.battleOnly].flat() : [];
    if (startingForms.length === 1) {
      const startingName = startingForms[0];
      const startingId = startingName.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (startingId !== pokemon.id) {
        try {
          return {
            response: await fetchReport(startingId, format),
            note: `Showing the ${startingName} report. The provider has no separate report for ${pokemon.name}. These percentages are not specific to this battle form.`,
          };
        } catch (fallbackError) {
          if (fallbackError.status !== 404) throw fallbackError;
        }
      }
    }
    throw new Error(`The provider has no usage report for ${pokemon.name || pokemon.id} in this format. Other Pokémon reports may still be available.`);
  }
}
export async function loadUsage(pokemon, format) {
  const key = `${format.id}:${pokemon.id}`;
  if (cache.has(key) && Date.now() - cache.get(key).time < 3600000)
    return cache.get(key).data;
  if (pending.has(key)) return pending.get(key);
  const work = (async () => {
    let result;
    if (format.champion) {
      const { response: data, note } = await getChampionsReport(pokemon, format);
      if (!data?.rows?.length)
        throw new Error(
          windowOf(format)
            ? `No usage data dated within ${regulationName(format)} is available for this Pokémon yet.`
            : "No usage data is available for this Pokémon in this format.",
        );
      const mapping = {
        move: "moves",
        held_item: "items",
        teammate: "partners",
        stat_alignment: "natures",
        ability: "abilities",
        stat_points: "spreads",
        stat_spread: "spreads",
      };
      const groups = {
        moves: [],
        items: [],
        partners: [],
        natures: [],
        abilities: [],
        spreads: [],
      };
      for (const r of data.rows) {
        const category =
          mapping[r.category] ||
          (r.category.includes("spread") ? "spreads" : undefined);
        if (!category) continue;
        const spread = [
          "hp_points",
          "attack_points",
          "defense_points",
          "sp_atk_points",
          "sp_def_points",
          "speed_points",
        ]
          .map((s) => r[s] || "0")
          .join(" / ");
        groups[category].push({
          name: category === "spreads" ? spread : r.name,
          value: r.percentage_value,
          rank: r.rank,
          extra: r.stat_up ? `+${r.stat_up} / −${r.stat_down}` : "",
        });
      }
      result = {
        groups,
        source: "Pokémon Champions Battle Data",
        sourceUrl: API,
        label: !windowOf(format)
          ? "Current Champions doubles · provider’s latest sample"
          : `${isArchived(format) ? `Archived ${format.label}` : format.label} doubles${data.season ? ` · provider season ${data.season}` : ""} · ${providerDate(data.date)}`,
        fetchedAt: new Date().toISOString(),
        dataDate: data.date || null,
        note,
      };
    } else {
      // Smogon does not permit cross-origin browser fetches. Serve a dated,
      // normalized report from this static host; refresh it before deployment.
      const archive = await getJSON(
        siteUrl("data/usage-national.json"),
      );
      const groups = archive.pokemon?.[pokemon.name];
      if (!groups)
        throw new Error("No usage report for this Pokémon in National Dex OU.");
      result = {
        groups,
        source: "Smogon usage statistics",
        sourceUrl: archive.sourceUrl,
        label: `${archive.month} · National Dex OU ladder · all ratings · bundled snapshot (not the unrestricted pool)`,
        fetchedAt: archive.generatedAt,
        dataDate: archive.month,
      };
    }
    cache.set(key, { time: Date.now(), data: result });
    return result;
  })();
  pending.set(key, work);
  try {
    return await work;
  } finally {
    pending.delete(key);
  }
}

// Tournament teammate pairings from the Player Ratings export (built with the site). A missing
// file (ratings not built) just leaves pairings out of the suggestions.
let teammates = null;
export function loadTeammates() {
  teammates ??= getJSON(siteUrl("data/ratings/teammates.json")).catch((error) => {
    teammates = null;
    throw error;
  });
  return teammates;
}
