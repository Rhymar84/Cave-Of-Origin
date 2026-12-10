export const STATS = ["hp", "atk", "def", "spa", "spd", "spe"];
export const LABELS = {
  hp: "HP",
  atk: "Atk",
  def: "Def",
  spa: "SpA",
  spd: "SpD",
  spe: "Spe",
  bst: "BST",
  name: "Name",
};
export const TAGS = [
  "Spread",
  "Sound",
  "Sharpness",
  "Sheer Force",
  "Speed Control",
  "Priority",
];
export const toID = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export const emptyStats = (n = 0) =>
  Object.fromEntries(STATS.map((s) => [s, n]));
export const TYPE_COLORS = {
  Normal: "#999eaa",
  Fire: "#f78d58",
  Water: "#71a9ef",
  Electric: "#e9c954",
  Grass: "#85be65",
  Ice: "#77cdd2",
  Fighting: "#df867c",
  Poison: "#b28bcc",
  Ground: "#c6a47a",
  Flying: "#a6a0e6",
  Psychic: "#ef83a3",
  Bug: "#b0be55",
  Rock: "#c5b274",
  Ghost: "#9a8bcc",
  Dragon: "#9c8cf0",
  Dark: "#a99b93",
  Steel: "#94b9c5",
  Fairy: "#e8a0d3",
};

export function effectiveness(type, pokemon, chart, ability = "", item = "") {
  const grounded = item === "Iron Ball" && type === "Ground";
  let value = pokemon.types.reduce(
    (n, t) =>
      n *
      (grounded && t === "Flying"
        ? 1
        : item === "Ring Target" && chart[type]?.[t] === 0
          ? 1
          : (chart[type]?.[t] ?? 1)),
    1,
  );
  const immunities = {
    Levitate: "Ground",
    Eelevate: "Ground",
    "Flash Fire": "Fire",
    "Well-Baked Body": "Fire",
    "Water Absorb": "Water",
    "Storm Drain": "Water",
    "Dry Skin": "Water",
    "Volt Absorb": "Electric",
    "Lightning Rod": "Electric",
    "Motor Drive": "Electric",
    "Sap Sipper": "Grass",
    "Earth Eater": "Ground",
  };
  if (
    (immunities[ability] === type &&
      !(grounded && ["Levitate", "Eelevate"].includes(ability))) ||
    (item === "Air Balloon" && type === "Ground")
  )
    return 0;
  if (ability === "Wonder Guard" && value <= 1) return 0;
  if (ability === "Thick Fat" && ["Fire", "Ice"].includes(type)) value *= 0.5;
  if (ability === "Heatproof" && type === "Fire") value *= 0.5;
  if (ability === "Water Bubble" && type === "Fire") value *= 0.5;
  if (ability === "Dry Skin" && type === "Fire") value *= 1.25;
  if (ability === "Fluffy" && type === "Fire") value *= 2;
  if (["Filter", "Solid Rock", "Prism Armor"].includes(ability) && value > 1)
    value *= 0.75;
  if (ability === "Purifying Salt" && type === "Ghost") value *= 0.5;
  return value;
}
export function matchupAbilities(pokemon, chart, filters) {
  const abilities = filters.includeAbilities === false
    ? [""]
    : filters.ability
      ? pokemon.abilities.filter((a) => a === filters.ability)
      : [...new Set(pokemon.abilities)];
  // A single available ability must satisfy every matchup; never combine abilities.
  return abilities.filter((ability) => (filters.matchups || []).every((f) => {
    if (f.mode === "strong") {
      return pokemon.types.some((type) => (chart[type]?.[f.type] ?? 1) > 1);
    }
    const n = effectiveness(f.type, pokemon, chart, ability);
    return f.mode === "weak" ? n > 1
      : f.mode === "resist" ? n < 1
      : n === 0;
  }));
}
export function matchupAbilityWarning(pokemon, chart, filters) {
  if (filters.includeAbilities === false || !filters.matchups?.length) return "";
  const abilities = [...new Set(pokemon.abilities)];
  const matching = matchupAbilities(pokemon, chart, { ...filters, ability: "" });
  if (abilities.length < 2 || !matching.length || matching.length === abilities.length) return "";
  const required = filters.ability ? matching.filter((a) => a === filters.ability) : matching;
  if (!required.length) return "";
  const f = filters.matchups[0];
  const subject = filters.matchups.length === 1 && f.mode === "immune"
    ? `${f.type} immunity requires` : "These matchups require";
  return `${subject} ${required.join(" or ")}.`;
}
export function filterPokemon(pool, filters) {
  return pool.pokemon.filter((p) => {
    if (
      filters.query &&
      !toID(p.name).includes(toID(filters.query)) &&
      String(p.num) !== filters.query.trim()
    )
      return false;
    if (filters.types?.some((t) => !p.types.includes(t))) return false;
    if (filters.ability && !p.abilities.includes(filters.ability)) return false;
    if (filters.moves?.some((m) => !p.moves.includes(m))) return false;
    if (filters.matchups?.length && !matchupAbilities(p, pool.chart, filters).length)
      return false;
    return true;
  });
}
export function sortPokemon(list, key, direction) {
  return [...list].sort(
    (a, b) =>
      (key === "name"
        ? a.name.localeCompare(b.name)
        : (a.stats[key] ?? a[key]) - (b.stats[key] ?? b[key])) *
        (direction === "asc" ? 1 : -1) || a.name.localeCompare(b.name),
  );
}
export function filterMoves(moves, filters) {
  return moves.filter(
    (m) =>
      (!filters.query || toID(m.name).includes(toID(filters.query))) &&
      (!filters.type || m.type === filters.type) &&
      (!filters.category || m.category === filters.category) &&
      (filters.tags || []).every((t) => m.tags.includes(t)),
  );
}
export function makeSet(p) {
  return {
    uid: crypto.randomUUID(),
    species: p.id,
    nickname: "",
    item: p.requiredItem || "",
    ability: p.abilities[0] || "",
    nature: "Serious",
    level: 50,
    gender: p.gender || "",
    shiny: false,
    happiness: 255,
    teraType: p.types[0],
    evs: emptyStats(),
    ivs: emptyStats(31),
    moves: ["", "", "", ""],
  };
}
export function calculateStats(p, set, pool, champion) {
  const nature = pool.natures.find((n) => n.name === set.nature) || {};
  return Object.fromEntries(
    STATS.map((stat) => {
      const base = p.stats[stat];
      let n = champion
        ? base + (+set.evs[stat] || 0) + (stat === "hp" ? 75 : 20)
        : Math.floor(
            ((2 * base +
              (+set.ivs[stat] || 0) +
              Math.floor((+set.evs[stat] || 0) / 4)) *
              set.level) /
              100,
          ) + (stat === "hp" ? +set.level + 10 : 5);
      if (stat === "hp" && base === 1) n = 1;
      if (stat !== "hp")
        n = Math.floor(
          n * (nature.plus === stat ? 1.1 : nature.minus === stat ? 0.9 : 1),
        );
      return [stat, n];
    }),
  );
}
export function validateTeam(team, pool, champion) {
  const issues = [];
  const clauses = champion && !pool.unrestricted;
  if (clauses && team.members.length !== 6)
    issues.push("VGC requires a full team of 6 Pokémon (choose 4 for battle).");
  const species = new Set(),
    items = new Set();
  for (const s of team.members) {
    const p = pool.pokemon.find((p) => p.id === s.species);
    const name = p?.name || s.species;
    if (!p) {
      issues.push(`${name} is not available in this format.`);
      continue;
    }
    if (clauses && species.has(p.baseSpecies))
      issues.push(`${name}: Species Clause — duplicate species.`);
    species.add(p.baseSpecies);
    if (s.item && !pool.items.some((i) => i.name === s.item))
      issues.push(`${name}: ${s.item} is not available in this format.`);
    if (clauses && s.item && items.has(s.item))
      issues.push(`${name}: Item Clause — duplicate ${s.item}.`);
    if (s.item) items.add(s.item);
    if (!p.abilities.includes(s.ability))
      issues.push(`${name}: select an available ability.`);
    if (p.requiredItem && p.requiredItem !== s.item)
      issues.push(`${name} requires ${p.requiredItem}.`);
    if (!pool.natures.some((n) => n.name === s.nature))
      issues.push(`${name}: invalid nature.`);
    if (champion && s.level !== 50)
      issues.push(`${name}: Champions battles are level 50.`);
    const total = Object.values(s.evs).reduce((a, b) => a + b, 0);
    if (
      total > (champion ? 66 : 510) ||
      Object.values(s.evs).some((v) => v < 0 || v > (champion ? 32 : 252))
    )
      issues.push(
        `${name}: ${champion ? "stat point" : "EV"} budget exceeded.`,
      );
    if (Object.values(s.ivs).some((v) => v < 0 || v > 31))
      issues.push(`${name}: IVs must be between 0 and 31.`);
    if (!s.moves.filter(Boolean).length)
      issues.push(`${name}: select at least one move.`);
    const seen = new Set();
    for (const m of s.moves.filter(Boolean)) {
      if (!p.moves.includes(m))
        issues.push(
          `${name} cannot learn ${pool.moves[m]?.name || m} in this pool.`,
        );
      if (seen.has(m))
        issues.push(`${name}: duplicate move ${pool.moves[m]?.name || m}.`);
      seen.add(m);
    }
  }
  return issues;
}
export function exportTeam(team, pool, champion, allPools = []) {
  return team.members
    .map((s) => {
      const p =
        pool.pokemon.find((p) => p.id === s.species) ||
        allPools.flatMap((p) => p.pokemon).find((p) => p.id === s.species);
      const name = p?.name || s.species;
      const lines = [
        `${s.nickname ? `${s.nickname} (${name})` : name}${["M", "F"].includes(s.gender) ? ` (${s.gender})` : ""}${s.item ? ` @ ${s.item}` : ""}`,
        `Ability: ${s.ability}`,
        `Level: ${s.level}`,
      ];
      if (s.shiny) lines.push("Shiny: Yes");
      if (!champion) {
        lines.push(`Happiness: ${s.happiness}`);
        if (s.teraType) lines.push(`Tera Type: ${s.teraType}`);
      }
      if (Object.values(s.evs).some(Boolean))
        lines.push(
          `EVs: ${STATS.filter((k) => s.evs[k])
            .map((k) => `${s.evs[k]} ${LABELS[k]}`)
            .join(" / ")}`,
        );
      lines.push(`${s.nature} Nature`);
      if (!champion && STATS.some((k) => s.ivs[k] !== 31))
        lines.push(
          `IVs: ${STATS.filter((k) => s.ivs[k] !== 31)
            .map((k) => `${s.ivs[k]} ${LABELS[k]}`)
            .join(" / ")}`,
        );
      s.moves
        .filter(Boolean)
        .forEach((m) =>
          lines.push(
            `- ${pool.moves[m]?.name || allPools.map((p) => p.moves[m]).find(Boolean)?.name || m}`,
          ),
        );
      return lines.join("\n");
    })
    .join("\n\n");
}
export function importTeam(text, pool, champion) {
  const blocks = text
    .trim()
    .replace(/^===.*===\s*$/gm, "")
    .trim()
    .split(/\n\s*\n/)
    .filter((b) => b.trim());
  if (!blocks.length || blocks.length > 6)
    throw new Error("Paste a Showdown team containing 1–6 Pokémon.");
  return blocks.map((block) => {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const [head, item = ""] = lines.shift().split(" @ ");
    const gender = head.match(/ \(([MF])\)$/)?.[1] || "";
    const label = head.replace(/ \([MF]\)$/, "");
    const matched = label.match(/^(.*) \(([^)]+)\)$/);
    const speciesName = matched ? matched[2] : label;
    const p = pool.pokemon.find((p) => toID(p.name) === toID(speciesName));
    if (!p)
      throw new Error(
        `“${speciesName}” is not in the selected format. Select the matching format first.`,
      );
    const set = {
      ...makeSet(p),
      nickname: matched ? matched[1] : "",
      item,
      gender: gender || p.gender || "",
    };
    let moves = [];
    for (const line of lines) {
      if (line.startsWith("- ")) {
        const move = Object.values(pool.moves).find(
          (m) => toID(m.name) === toID(line.slice(2)),
        );
        if (!move) throw new Error(`Unknown move: ${line.slice(2)}`);
        moves.push(move.id);
      } else if (/ Nature$/.test(line))
        set.nature = line.replace(/ Nature$/, "");
      else {
        const [key, ...parts] = line.split(": ");
        const value = parts.join(": ");
        if (key === "Ability") set.ability = value;
        else if (key === "Level") {
          const v = Number(value);
          if (!Number.isInteger(v) || v < 1 || v > 100)
            throw new Error("Level must be 1–100.");
          set.level = v;
        } else if (key === "Shiny") set.shiny = value === "Yes";
        else if (key === "Happiness") {
          const v = Number(value);
          if (!Number.isInteger(v) || v < 0 || v > 255)
            throw new Error("Happiness must be 0–255.");
          set.happiness = v;
        } else if (key === "Tera Type") {
          if (!Object.keys(TYPE_COLORS).includes(value) && value !== "Stellar")
            throw new Error("Invalid Tera type.");
          set.teraType = value;
        } else if (key === "EVs" || key === "IVs") {
          const target = key === "EVs" ? "evs" : "ivs";
          for (const chunk of value.split("/")) {
            const match = chunk
              .trim()
              .match(/^(\d+)\s+(HP|Atk|Def|SpA|SpD|Spe)$/i);
            if (!match) throw new Error(`Invalid ${key} entry: ${chunk}`);
            set[target][match[2].toLowerCase()] = +match[1];
          }
        } else throw new Error(`Unsupported Showdown line: ${line}`);
      }
    }
    if (moves.length > 4) throw new Error(`${p.name} has more than 4 moves.`);
    set.moves = [...moves, ...Array(4 - moves.length).fill("")];
    const issues = validateTeam({ members: [set] }, pool, champion).filter(
      (s) => !s.startsWith("VGC requires"),
    );
    if (issues.length) throw new Error(issues.join(" "));
    return set;
  });
}
export function overallUsageFor(pokemon, usage = {}) {
  if (usage[pokemon.id]) return usage[pokemon.id];
  const startingForms = pokemon.battleOnly ? [pokemon.battleOnly].flat() : [];
  if (startingForms.length === 1) {
    const entry = usage[toID(startingForms[0])];
    if (entry) return { ...entry, startingForm: startingForms[0] };
  }
  return null;
}

// Move usage thresholds for threat coverage. A damaging move sharing a type with
// its user counts at >= 25% usage; an off-type move counts at >= 70%. Off-type
// moves at 50-70% are common but not standard, so each gets its own threat entry.
export const COVERAGE_STAB = 25;
export const COVERAGE_OFF_TYPE = 70;
export const COVERAGE_VARIANT = 50;
// Off-type moves weaker than this (power x max hits) are run for their side
// effect (Fake Out, Feint, Nuzzle), not their damage, so they add no coverage.
// Multi-hit moves such as Population Bomb count their full power.
export const COVERAGE_MIN_POWER = 50;

// Attacking types a Pokémon threatens. With move usage data the coverage comes
// from what it actually runs: a base set plus one variant per optional off-type
// move. Without data it falls back to every STAB type it can learn a move for.
export function coverageFor(p, pool, usageEntry) {
  const damaging = (id) => {
    const m = pool.moves[id];
    return m && m.category !== "Status" && !m.fixedDamage ? m : null;
  };
  // Power 0 means variable power (Low Kick, Heavy Slam), which is kept.
  const weak = (m) => m.power > 0 && m.power * (m.hits || 1) < COVERAGE_MIN_POWER;
  if (!usageEntry?.moves?.length)
    return [{ types: p.types.filter((t) => p.moves.some((id) => damaging(id)?.type === t)) }];
  const base = new Set(), variants = [];
  for (const { id, name, value } of usageEntry.moves) {
    const move = damaging(id);
    if (!move || (!p.types.includes(move.type) && weak(move))) continue;
    if (p.types.includes(move.type) ? value >= COVERAGE_STAB : value >= COVERAGE_OFF_TYPE)
      base.add(move.type);
    else if (!p.types.includes(move.type) && value >= COVERAGE_VARIANT)
      variants.push({ move: move.name || name, type: move.type });
  }
  return [
    { types: [...base] },
    ...variants
      .filter((v) => !base.has(v.type))
      .map((v) => ({ types: [...base, v.type], variant: v.move })),
  ];
}

// Hazards: top-20 overall usage Pokémon that threaten (hit 4+ members super
// effectively) or wall (3+ members) much of the team. They rank first.
export const HAZARD_USAGE_RANK = 20;
export const HAZARD_THREAT_HITS = 4;
export const HAZARD_WALLED = 3;
// A wall that blocks 2+ members and that nothing on the team hits super
// effectively ranks right after hazards.
export const UNCOVERED_WALLED = 2;
const isTopUsage = (entry) => (entry?.rank ?? Infinity) <= HAZARD_USAGE_RANK;

export function threatsFor(team, pool, usage = {}) {
  const members = team.members
    .map((s) => ({ set: s, p: pool.pokemon.find((p) => p.id === s.species) }))
    .filter((m) => m.p);
  if (!members.length) return [];
  return pool.pokemon
    .flatMap((p) => {
      const entry = overallUsageFor(p, usage);
      const sets = coverageFor(p, pool, entry).map((c) => {
        const hits = members.map((m) =>
          Math.max(
            0,
            ...c.types.map((t) =>
              effectiveness(t, m.p, pool.chart, m.set.ability, m.set.item),
            ),
          ),
        );
        return {
          p,
          variant: c.variant || null,
          coverage: c.types,
          weak: hits.filter((x) => x > 1).length,
          hazard: isTopUsage(entry) && hits.filter((x) => x > 1).length >= HAZARD_THREAT_HITS,
          usage: entry,
          targets: members.filter((m, i) => hits[i] > 1).map((m) => m.p.name),
        };
      });
      // A variant is only worth listing when its extra move hits someone new.
      const baseWeak = sets[0].weak;
      return sets.filter((t, i) => i === 0 || t.weak > baseWeak);
    })
    .filter((t) => t.weak)
    .sort((a, b) => b.hazard - a.hazard ||
      b.weak - a.weak ||
      (a.usage?.rank ?? Infinity) - (b.usage?.rank ?? Infinity) ||
      a.p.name.localeCompare(b.p.name) ||
      (a.variant || "").localeCompare(b.variant || ""))
    .filter(
      (t, i, all) =>
        all.findIndex((x) => x.p.baseSpecies === t.p.baseSpecies && x.variant === t.variant) === i,
    )
    .slice(0, 10);
}

// ---- Offensive profile -------------------------------------------------------

// Abilities that turn Normal-type moves into another type.
const ATE_ABILITIES = {
  Aerilate: "Flying",
  Pixilate: "Fairy",
  Refrigerate: "Ice",
  Galvanize: "Electric",
  Dragonize: "Dragon",
};
// Abilities that ignore the target's ability when attacking.
const MOLD_BREAKERS = ["Mold Breaker", "Teravolt", "Turboblaze"];

// The damaging moves a team member carries, with their effective type after
// the user's ability. Status and fixed-damage moves are left out.
export function attacksFor(set, pool) {
  return (set.moves || [])
    .map((id) => pool.moves[id])
    .filter((m) => m && m.category !== "Status" && !m.fixedDamage)
    .map((m) => {
      let type = m.type;
      if (set.ability === "Normalize") type = "Normal";
      else if (m.type === "Normal" && ATE_ABILITIES[set.ability]) type = ATE_ABILITIES[set.ability];
      else if (set.ability === "Liquid Voice" && m.tags?.includes("Sound")) type = "Water";
      return { move: m, type };
    });
}

// Effectiveness of one attack against a defender, with the attacker's ability
// and move-specific type exceptions (Scrappy, Freeze-Dry) applied.
export function attackEffectiveness(attack, attackerSet, defender, chart, defenderAbility = "", defenderItem = "") {
  let row = chart[attack.type] || {};
  if (["Scrappy", "Mind's Eye"].includes(attackerSet.ability) && ["Normal", "Fighting"].includes(attack.type))
    row = { ...row, Ghost: 1 };
  if (attack.move.id === "freezedry") row = { ...row, Water: 2 };
  if (attack.move.id === "flyingpress") {
    const fighting = effectiveness("Fighting", defender, chart, MOLD_BREAKERS.includes(attackerSet.ability) ? "" : defenderAbility, defenderItem);
    const flying = effectiveness("Flying", defender, chart, MOLD_BREAKERS.includes(attackerSet.ability) ? "" : defenderAbility, defenderItem);
    return fighting === 0 || flying === 0 ? 0 : fighting * flying;
  }
  return effectiveness(
    attack.type,
    defender,
    { ...chart, [attack.type]: row },
    MOLD_BREAKERS.includes(attackerSet.ability) ? "" : defenderAbility,
    defenderItem,
  );
}

// For each defending type: how many of the team's moves hit it super
// effectively and how many are resisted (immunities included), plus each
// member's best multiplier against it (null when the member has no attacks).
// With abilities off, attackers' type-changing abilities are ignored.
export function offensiveProfile(members, types, pool, abilities = true) {
  const attackers = members.map((m) => {
    const set = abilities ? m.set : { ...m.set, ability: "" };
    return { set, attacks: attacksFor(set, pool) };
  });
  return types.map((type) => {
    const defender = { types: [type] };
    let superEffective = 0, resisted = 0;
    const best = attackers.map((m) => {
      if (!m.attacks.length) return null;
      const values = m.attacks.map((a) => attackEffectiveness(a, m.set, defender, pool.chart));
      superEffective += values.filter((v) => v > 1).length;
      resisted += values.filter((v) => v < 1).length;
      return Math.max(...values);
    });
    return { type, best, superEffective, resisted };
  });
}

// An alternate ability used at least this often gets its own walls entry.
export const WALL_ABILITY_VARIANT = 20;

// Abilities to test a Pokémon with: its most-used ability plus alternates at
// >= 20% usage. Without usage data, every ability it can have.
export function wallAbilities(p, entry) {
  const legal = [...new Set(p.abilities.filter(Boolean))];
  const used = (entry?.abilities || []).filter((a) => legal.includes(a.name));
  if (used.length)
    return [used[0].name, ...used.slice(1).filter((a) => a.value >= WALL_ABILITY_VARIANT).map((a) => a.name)];
  return legal.length ? legal : [""];
}

// Pokémon the team may struggle to hit. A member walls a Pokémon when none of
// its attacks hit it for at least neutral damage. Hazards rank first, then
// uncovered walls; within each group, by members walled (most first), then
// members hitting it super effectively (fewest first), then overall usage. Each tested ability that changes the result is listed
// as its own entry. With abilities off, all abilities are ignored.
export function wallsFor(team, pool, usage = {}, abilities = true) {
  const attackers = team.members
    .map((s) => ({ set: abilities ? s : { ...s, ability: "" }, p: pool.pokemon.find((p) => p.id === s.species) }))
    .filter((m) => m.p)
    .map((m) => ({ ...m, attacks: attacksFor(m.set, pool) }))
    .filter((m) => m.attacks.length);
  if (!attackers.length) return [];
  return pool.pokemon
    .flatMap((p) => {
      const entry = overallUsageFor(p, usage);
      const test = (ability) => {
        const best = attackers.map((m) =>
          Math.max(...m.attacks.map((a) => attackEffectiveness(a, m.set, p, pool.chart, ability))),
        );
        return {
          p,
          ability,
          usage: entry,
          walled: best.filter((v) => v < 1).length,
          superEffective: best.filter((v) => v > 1).length,
          walledBy: attackers.filter((m, i) => best[i] < 1).map((m) => m.p.name),
          hitBy: attackers.filter((m, i) => best[i] > 1).map((m) => m.p.name),
        };
      };
      const results = (abilities ? wallAbilities(p, entry) : [""]).map(test);
      // Keep an ability's entry only when it changes the matchups.
      const key = (r) => `${r.walledBy}|${r.hitBy}`;
      const kept = results.filter((r, i) => results.findIndex((x) => key(x) === key(r)) === i);
      // Name the ability when it is what makes the difference: there are
      // several entries, or it changes the matchups from typing alone.
      const typing = key(test(""));
      return kept.map((r) => ({ ...r, variant: r.ability && (kept.length > 1 || key(r) !== typing) ? r.ability : null }));
    })
    .filter((w) => w.walled)
    .map((w) => ({
      ...w,
      hazard: isTopUsage(w.usage) && w.walled >= HAZARD_WALLED,
      uncovered: w.walled >= UNCOVERED_WALLED && !w.superEffective,
    }))
    .sort((a, b) => b.hazard - a.hazard ||
      b.uncovered - a.uncovered ||
      b.walled - a.walled ||
      a.superEffective - b.superEffective ||
      (a.usage?.rank ?? Infinity) - (b.usage?.rank ?? Infinity) ||
      a.p.name.localeCompare(b.p.name))
    .filter((w, i, all) => all.findIndex((x) => x.p.baseSpecies === w.p.baseSpecies && x.variant === w.variant) === i)
    .slice(0, 10);
}
