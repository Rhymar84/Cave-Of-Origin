// Team sheet helpers. Open team sheets list species, item, ability, nature (stat alignment),
// tera type (Scarlet/Violet) and moves; no EVs/stat points, so the Showdown text has none.

/** RK9 species labels -> Showdown names: "Indeedee [Female]" -> "Indeedee-F". */
export function showdownSpecies(species) {
  const s = String(species).trim();
  const form = s.match(/^(.*?)\s*\[(.+)\]$/);
  if (!form) return s;
  const [, base, tag] = form;
  if (/^female$/i.test(tag)) return `${base}-F`;
  if (/^male$/i.test(tag)) return base;
  return `${base}-${tag.replace(/\s*form(e)?$/i, "").replace(/\s+/g, "-")}`;
}

export function showdownText(team) {
  return team
    .map((p) => {
      const lines = [`${showdownSpecies(p.species)}${p.item ? ` @ ${p.item}` : ""}`];
      if (p.ability) lines.push(`Ability: ${p.ability}`);
      if (p.tera) lines.push(`Tera Type: ${p.tera}`);
      if (p.nature) lines.push(`${p.nature} Nature`);
      for (const move of p.moves) lines.push(`- ${move}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export const rk9TeamListUrl = (ref) => (ref ? `https://rk9.gg/teamlist/public/${ref}` : null);
