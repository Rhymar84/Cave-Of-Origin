// Builds public/data/dex.json from pinned Pokémon Showdown sources.
//
// Every pool is described in regulations.json. The current regulation and the
// National Dex use the top-level "showdown" commit. An archived regulation keeps
// the commit it was last current at (its own "showdown" field), so later
// balance changes in Showdown's shared `champions` mod never rewrite history.
//
//   npm run data:refresh             rebuild from the pinned commits
//   npm run data:refresh -- --latest advance the main pin to Showdown master first
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";

const CONFIG = "regulations.json";
const OUTPUT = "public/data/dex.json";
const SOURCE = path.resolve(".data-source/showdown");
const BUILDS = path.resolve(".data-source/builds");
const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
const git = (args, cwd = SOURCE) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

// ---- 1. Showdown sources ---------------------------------------------------
if (!fs.existsSync(SOURCE)) {
  fs.mkdirSync(path.dirname(SOURCE), { recursive: true });
  execFileSync("git", ["clone", "https://github.com/smogon/pokemon-showdown.git", SOURCE], { stdio: "inherit" });
}
if (process.argv.includes("--latest")) {
  git(["fetch", "origin", "master"]);
  const latest = git(["rev-parse", "FETCH_HEAD"]);
  if (latest !== config.showdown) {
    console.log(`Advancing Showdown pin ${config.showdown.slice(0, 7)} → ${latest.slice(0, 7)}`);
    config.showdown = latest;
    fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + "\n");
  }
}

const loaded = new Map();
/** Checks out and compiles one Showdown commit (cached per commit). */
async function showdown(sha) {
  if (loaded.has(sha)) return loaded.get(sha);
  const dir = path.join(BUILDS, sha);
  if (!fs.existsSync(path.join(dir, "dist/sim/dex.js"))) {
    try { git(["cat-file", "-e", `${sha}^{commit}`]); }
    catch { git(["fetch", "origin", sha]); }
    fs.rmSync(dir, { recursive: true, force: true });
    try { git(["worktree", "prune"]); } catch { /* nothing to prune */ }
    git(["worktree", "add", "--quiet", "--detach", "--force", dir, sha]);
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith(".ts") && !p.endsWith(".d.ts")) files.push(p);
      }
    };
    for (const sub of ["sim", "data", "lib", "config"]) walk(path.join(dir, sub));
    await build({
      entryPoints: files, outdir: path.join(dir, "dist"), outbase: dir,
      platform: "node", format: "cjs", target: "node22", logLevel: "warning",
    });
  }
  const require = createRequire(import.meta.url);
  const result = {
    sha,
    dir,
    Dex: require(path.join(dir, "dist/sim/dex.js")).Dex,
    TeamValidator: require(path.join(dir, "dist/sim/team-validator.js")).TeamValidator,
  };
  loaded.set(sha, result);
  return result;
}

// ---- 2. Pool definitions ---------------------------------------------------
const ids = config.regulations.map((r) => r.id);
if (new Set(ids).size !== ids.length) throw new Error(`${CONFIG}: duplicate regulation ids.`);
if (!ids.includes(config.current)) throw new Error(`${CONFIG}: "current" (${config.current}) is not a listed regulation.`);
const archivedWithoutPin = config.regulations.filter((r) => r.id !== config.current && !r.showdown);
if (archivedWithoutPin.length)
  throw new Error(`${CONFIG}: archived regulation(s) ${archivedWithoutPin.map((r) => r.id).join(", ")} need their own "showdown" commit.`);

const dateText = (iso, year = true) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const span = (r) => `${dateText(r.start, r.start.slice(0, 4) !== r.end.slice(0, 4))} – ${dateText(r.end)}`;

const pools = [
  { ...config.national, sha: config.showdown, status: "open", usage: { window: null } },
  ...config.regulations.map((r) => {
    const status = r.id === config.current ? "current" : "archived";
    return {
      id: r.id,
      label: r.label,
      name: `Champions · VGC Regulation ${r.label}`,
      format: r.format,
      sha: r.showdown || config.showdown,
      status,
      description: `${status === "archived" ? "Archived format · " : ""}${span(r)} · Doubles · Bring 6, pick 4 · Level 50`,
      usage: { window: { start: r.start, end: r.end }, seasons: r.usageSeasons || [] },
      announcement: r.announcement,
    };
  }),
];

// ---- 3. Build each pool ----------------------------------------------------
const main = await showdown(config.showdown);
const types = main.Dex.types.all().filter((t) => t.name !== "Stellar").map((t) => t.name);
const previous = fs.existsSync(OUTPUT) ? JSON.parse(fs.readFileSync(OUTPUT, "utf8")) : null;
const out = {
  generatedAt: new Date().toISOString(),
  sha: config.showdown,
  current: config.current,
  types,
  sources: [
    { label: "Pokémon Showdown data", url: `https://github.com/smogon/pokemon-showdown/tree/${config.showdown}` },
    ...pools.filter((p) => p.announcement).map((p) => ({ label: `Official Regulation ${p.label}`, url: p.announcement })),
    { label: "Champions Battle Data API", url: "https://championsbattledata.com/api_guide" },
  ],
  formats: [],
  pools: {},
};

for (const pool of pools) {
  const { Dex, TeamValidator } = await showdown(pool.sha);
  let validator = null;
  let mod = pool.mod;
  if (pool.format) {
    const format = Dex.formats.get(pool.format);
    if (!format.exists)
      throw new Error(`Showdown ${pool.sha.slice(0, 7)} has no format "${pool.format}". Has Showdown added this regulation yet? Try --latest.`);
    if (format.gameType !== "doubles") throw new Error(`${pool.format} is not a doubles format.`);
    validator = new TeamValidator(pool.format);
    mod = format.mod;
  }
  const dex = Dex.mod(mod);
  const official = (x) => x.exists && !["CAP", "Custom", "LGPE", "Pokestar"].includes(x.isNonstandard);
  const moves = Object.fromEntries(
    dex.moves.all()
      .filter((m) => official(m) && (!validator || !validator.checkMove({ species: "", name: "" }, m, {})))
      .map((m) => {
        const secondary = m.secondaries || (m.secondary ? [m.secondary] : []);
        const speedEffect = (e) => !!(e && (e.boosts?.spe || e.status === "par" || e.self?.boosts?.spe));
        return [m.id, {
          id: m.id,
          name: m.name,
          type: m.type,
          category: m.category,
          power: m.basePower,
          // Max hits for multi-hit moves; fixed damage ignores type matchups.
          ...(m.multihit ? { hits: Math.max(...[m.multihit].flat()) } : {}),
          ...(m.category !== "Status" && (m.damage || m.damageCallback) ? { fixedDamage: true } : {}),
          accuracy: m.accuracy,
          pp: m.pp,
          priority: m.priority,
          description: dex.text.get(m).shortDesc || dex.text.get(m).desc,
          target: m.target,
          tags: [
            ["allAdjacent", "allAdjacentFoes"].includes(m.target) ? "Spread" : "",
            m.flags.sound ? "Sound" : "",
            m.flags.slicing ? "Sharpness" : "",
            m.category !== "Status" && (secondary.length || m.hasSheerForceBoost) ? "Sheer Force" : "",
            ["tailwind", "trickroom", "quash", "afteryou", "waterpledge", "grasspledge", "electrify", "instruct"].includes(m.id) ||
            speedEffect(m) || speedEffect(m.self) ||
            secondary.some((effect) => effect.chance === 100 && speedEffect(effect))
              ? "Speed Control" : "",
            m.priority > 0 ? "Priority" : "",
          ].filter(Boolean),
        }];
      }),
  );
  const items = dex.items.all()
    .filter((i) => official(i) && (!validator || !validator.checkItem({ species: "", name: "" }, i, {})))
    .map((i) => ({
      id: i.id,
      name: i.name,
      spritenum: i.spritenum,
      description: dex.text.get(i).shortDesc || dex.text.get(i).desc,
      megaStone: i.megaStone,
    }));
  function obtainableSpecies(p, seen = new Set()) {
    if (!official(p) || p.num <= 0 || seen.has(p.id)) return false;
    if (!validator) return true;
    if (validator.checkSpecies({ species: p.name, name: p.name }, p, p, {})) return false;
    if (p.requiredItem && !items.some((i) => i.name === p.requiredItem)) return false;
    if (p.battleOnly) {
      const visited = new Set([...seen, p.id]);
      return [p.battleOnly].flat().some((name) => obtainableSpecies(dex.species.get(name), visited));
    }
    return true;
  }
  const pokemon = dex.species.all().filter((p) => obtainableSpecies(p)).map((p) => {
    let learnset = [];
    try {
      learnset = [...dex.species.getMovePool(p.id, !validator)].filter((id) => moves[id]);
    } catch {
      /* Unobtainable forms can have no independent learnset. */
    }
    // Species declarations are authoritative for battle-only abilities. For example,
    // Aura Guard remains globally tagged Future upstream despite Lucario-Mega-Z's release.
    const abilities = Object.entries(p.abilities)
      .filter(([slot]) => !(slot === "H" && p.unreleasedHidden))
      .map(([, ability]) => ability);
    return {
      id: p.id,
      name: p.name,
      spriteid: p.spriteid,
      num: p.num,
      baseSpecies: p.baseSpecies,
      types: p.types,
      abilities: [...new Set(abilities)],
      stats: p.baseStats,
      bst: p.bst,
      tier: p.tier,
      moves: learnset,
      requiredItem: p.requiredItem || p.requiredItems?.[0] || "",
      requiredAbility: p.requiredAbility || "",
      battleOnly: p.battleOnly || false,
      gender: p.gender || "",
      weight: p.weightkg,
      height: p.heightm,
    };
  });
  out.formats.push({
    id: pool.id,
    name: pool.name,
    label: pool.label,
    status: pool.status,
    description: pool.description,
    showdown: pool.sha,
    champion: true,
    usage: pool.usage,
  });
  out.pools[pool.id] = {
    unrestricted: !validator,
    pokemon,
    moves,
    items,
    abilities: Object.fromEntries(
      dex.abilities.all().filter(official).map((a) => [a.name, dex.text.get(a).shortDesc || dex.text.get(a).desc]),
    ),
    natures: dex.natures.all().map((n) => ({ name: n.name, plus: n.plus, minus: n.minus })),
    chart: Object.fromEntries(types.map((t) => [t, Object.fromEntries(
      types.map((def) => [def, dex.getImmunity(t, def) ? 2 ** dex.getEffectiveness(t, def) : 0]),
    )])),
  };

  // Review report: what changed compared with the committed snapshot.
  // A brand-new regulation is compared with the previous current regulation.
  const baseline = previous?.pools?.[pool.id] ? pool.id : pool.status === "current" ? previous?.current || previous?.formats?.[1]?.id : null;
  const before = baseline && previous?.pools?.[baseline];
  let diff = before ? (baseline !== pool.id ? ` (new pool; changes vs ${baseline})` : "") : " (new pool)";
  if (before) {
    const delta = (a, b) => [a.filter((x) => !b.includes(x)), b.filter((x) => !a.includes(x))];
    const [addedMons, removedMons] = delta(pokemon.map((p) => p.name), before.pokemon.map((p) => p.name));
    const [addedItems, removedItems] = delta(items.map((i) => i.name), before.items.map((i) => i.name));
    const list = (sign, xs) => (xs.length ? `\n    ${sign} ${xs.join(", ")}` : "");
    diff = list("+ Pokémon:", addedMons) + list("− Pokémon:", removedMons) + list("+ Items:", addedItems) + list("− Items:", removedItems);
  }
  console.log(
    `${pool.name} [${pool.status}, Showdown ${pool.sha.slice(0, 7)}]: ${pokemon.length} Pokémon, ${Object.keys(moves).length} moves, ${items.length} items${diff}`,
  );
}

fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(OUTPUT, JSON.stringify(out));
fs.mkdirSync("public/licenses", { recursive: true });
fs.copyFileSync(path.join(main.dir, "LICENSE"), "public/licenses/pokemon-showdown.txt");
console.log(`Data snapshot written to ${OUTPUT} (current regulation: ${config.current}).`);
