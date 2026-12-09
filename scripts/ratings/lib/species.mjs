// RK9 team sheets name forms their own way ("Urshifu [Rapid Strike Style]", "Rotom [Wash Rotom]",
// "Arcanine (Hisuian Form)"). The site's sprites, Showdown export and the Pokédex use Showdown
// names, so every species is mapped once at export time against public/data/dex.json.

const toId = (s) => String(s ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");

// Regional adjectives -> Showdown's form suffix.
const REGIONS = { alolan: "alola", galarian: "galar", hisuian: "hisui", paldean: "paldea" };
// Words that only describe the kind of form ("Incarnate Forme", "Wellspring Mask").
const FILLER = new Set(["form", "forme", "style", "mask", "rider", "breed", "plumage", "pattern", "size", "flower", "family", "of", "the"]);
const GENDER = { female: "f", male: "" };

/** Split "Base [Tag]" or "Base (Tag)". */
export function splitForm(label) {
  const m = String(label).trim().match(/^(.*?)\s*[[(](.+)[\])]$/);
  return m ? { base: m[1].trim(), tag: m[2].trim() } : { base: String(label).trim(), tag: "" };
}

/**
 * Candidate Showdown IDs for an RK9 label, most specific first. The last candidate is the
 * base species, which is right for default forms ("Tornadus [Incarnate Forme]" -> Tornadus).
 */
export function candidateIds(label) {
  const { base, tag } = splitForm(label);
  const baseId = toId(base);
  if (!tag) return [baseId];
  const words = tag
    .split(/[\s\-–]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w && toId(w) !== baseId); // "Wash Rotom" -> "wash"
  const mapped = words.map((w) => REGIONS[w] ?? GENDER[w] ?? w).filter((w) => w !== "" && !FILLER.has(w));
  const ids = [baseId + mapped.map(toId).join("")];
  // "Family of Four" -> "four", "Paldean Form - Aqua Breed" -> "paldeaaqua": also try the last
  // meaningful word alone, for tags with extra description.
  if (mapped.length > 1) ids.push(baseId + toId(mapped.at(-1)));
  ids.push(baseId);
  return [...new Set(ids)];
}

/**
 * Map every RK9 species label to Showdown: { label: [name, spriteId, dexNumber] }.
 * Labels that match nothing (not even the base species) are returned in `unmatched`.
 */
export function mapSpecies(labels, dexPokemon) {
  const byId = new Map(dexPokemon.map((p) => [p.id, p]));
  const species = {};
  const unmatched = [];
  for (const label of [...new Set(labels)].sort()) {
    const hit = candidateIds(label).map((id) => byId.get(id)).find(Boolean);
    if (hit) species[label] = [hit.name, hit.spriteid ?? hit.id, hit.num];
    else {
      species[label] = [label, null, null];
      unmatched.push(label);
    }
  }
  return { species, unmatched };
}

/** Item name -> Showdown item sprite index, for items on team sheets. */
export function mapItems(names, dexItems) {
  const byId = new Map(dexItems.map((i) => [i.id, i]));
  const items = {};
  for (const name of [...new Set(names)].filter(Boolean).sort()) {
    const hit = byId.get(toId(name));
    if (hit) items[name] = hit.spritenum ?? 0;
  }
  return items;
}
