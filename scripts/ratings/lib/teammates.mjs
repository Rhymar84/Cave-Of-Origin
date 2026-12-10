// Teammate co-occurrence from tournament team sheets, for the teambuilder's Suggestions tab.
//
// Teams are grouped by the Champions regulation their event falls in (regulations.json
// windows; an event belongs to the regulation in force on its first day). Events outside
// every window (Scarlet/Violet seasons) are left out. Events record no format, and an event
// early in a window may still be played under the previous regulation's rules, so with the
// regulations' Pokémon lists an event whose teams use none of the Pokémon its window's
// regulation added, and only Pokémon legal in the previous one, counts as the previous one. A Pokémon holding its Mega Stone counts
// as its Mega form ("Charizard" @ Charizardite Y -> "Charizard-Mega-Y"), because a Mega and
// its base form are picked for different reasons.

const toId = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Pairs seen fewer times than this are dropped: noise, and most of the file size.
export const MIN_PAIR_COUNT = 2;

/** Mega Stone lookup from the Pokédex items: item ID -> { "Base": "Base-Mega" }. */
export function megaStones(dexItems = []) {
  const stones = new Map();
  for (const item of dexItems) if (item.megaStone) stones.set(item.id, item.megaStone);
  return stones;
}

/** The name a team-sheet Pokémon is counted under: its Mega form when it holds its stone. */
export function teammateName(species, item, stones) {
  const stone = stones.get(toId(item));
  return stone?.[species] ?? species;
}

/**
 * The regulation an event was played under: its window's, or the previous one's when its teams
 * use none of the Pokémon the window's regulation added and only Pokémon legal before. `legal`
 * maps regulation id -> Set of Pokémon names; without both lists the window decides.
 */
export function playedUnder(windowReg, previousReg, teams, legal) {
  const now = legal.get(windowReg?.id), before = legal.get(previousReg?.id);
  if (!now || !before) return windowReg;
  const used = new Set(teams.flat());
  const usesAdded = [...used].some((name) => now.has(name) && !before.has(name));
  const allLegalBefore = [...used].every((name) => before.has(name));
  return !usesAdded && allLegalBefore ? previousReg : windowReg;
}

/**
 * { schema, minPairCount, regulations: [{ id, label, start, end, events, carriedOver, teams,
 * species, counts, pairs }] }, newest regulation first. species[i] was on counts[i] teams;
 * pairs are [i, j, teams with both], i < j. carriedOver lists events held in a later
 * regulation's window but played under this one's rules.
 */
export function teammateStats(ds, regulations = [], stones = new Map(), legal = new Map()) {
  const windows = [...regulations].sort((a, b) => b.start.localeCompare(a.start));
  const groups = new Map(windows.map((r) => [r.id, { events: [], carriedOver: [], teams: [] }]));
  const byEvent = new Map();
  for (const [key, team] of [...ds.teams].sort(([a], [b]) => a.localeCompare(b))) {
    if (!team.pokemon.length) continue;
    const id = key.slice(0, key.indexOf("|"));
    if (!byEvent.has(id)) byEvent.set(id, []);
    byEvent.get(id).push(team);
  }
  for (const t of ds.tournaments) {
    const w = windows.findIndex((r) => t.start_date >= r.start && t.start_date < r.end);
    const sheets = byEvent.get(t.id);
    if (w < 0 || !sheets) continue;
    const teams = sheets.map((team) => [...new Set(team.pokemon.map((p) => teammateName(p.species, p.item, stones)))].sort());
    const reg = playedUnder(windows[w], windows[w + 1], teams, legal);
    const group = groups.get(reg.id);
    group.events.push(t.id);
    if (reg !== windows[w]) group.carriedOver.push(t.id);
    group.teams.push(...teams);
  }
  return {
    schema: 1,
    minPairCount: MIN_PAIR_COUNT,
    regulations: windows.map((r) => {
      const { events, carriedOver, teams } = groups.get(r.id);
      const counts = new Map();
      for (const team of teams) for (const s of team) counts.set(s, (counts.get(s) ?? 0) + 1);
      const species = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b));
      const index = new Map(species.map((s, i) => [s, i]));
      const pairs = new Map();
      for (const team of teams) {
        const ids = team.map((s) => index.get(s)).sort((a, b) => a - b);
        for (let a = 0; a < ids.length; a++)
          for (let b = a + 1; b < ids.length; b++) {
            const key = ids[a] * 100000 + ids[b];
            pairs.set(key, (pairs.get(key) ?? 0) + 1);
          }
      }
      return {
        id: r.id,
        label: r.label,
        start: r.start,
        end: r.end,
        events,
        carriedOver,
        teams: teams.length,
        species,
        counts: species.map((s) => counts.get(s)),
        pairs: [...pairs]
          .filter(([, n]) => n >= MIN_PAIR_COUNT)
          .sort(([a], [b]) => a - b)
          .map(([key, n]) => [Math.floor(key / 100000), key % 100000, n]),
      };
    }),
  };
}
