// Switches Cave of Origin to a new Champions regulation in one command.
//
//   npm run regulation -- M-E --start 2027-03-03 --end 2027-06-02
//   npm run regulation -- M-E --check          (report only; changes nothing)
//
// Options:
//   --start / --end YYYY-MM-DD   official dates (UTC day the regulation starts / ends)
//   --format <id>                Showdown format ID, if it can't be found automatically
//   --announcement <url>         official announcement page for the new regulation
//   --seasons M9,M10,M11         usage-provider seasons of the regulation being archived
//
// What it does:
//   1. fetches the latest Pokémon Showdown and finds "[Gen 9 Champions] VGC ... Reg M-E";
//   2. archives the current regulation at the Showdown commit it was built from;
//   3. adds the new regulation, makes it current, and advances the Showdown pin;
//   4. rebuilds public/data/dex.json (restoring regulations.json if that fails).
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const CONFIG = "regulations.json";
const SOURCE = path.resolve(".data-source/showdown");
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (message) => {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
};
const git = (a) => execFileSync("git", a, { cwd: SOURCE, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

const VALUED = ["start", "end", "format", "announcement", "seasons"];
const raw = args.find((a, i) => !a.startsWith("--") && !VALUED.includes(args[i - 1]?.slice(2)));
if (!raw) fail("Name the new regulation, e.g. npm run regulation -- M-E --start 2027-03-03 --end 2027-06-02");
const letters = raw.toUpperCase().replace(/^REG(ULATION)?\s*/, "").replace(/[^A-Z]/g, "");
if (!/^M[A-Z]$/.test(letters)) fail(`"${raw}" doesn't look like a Champions regulation name such as M-E.`);
const label = `${letters[0]}-${letters[1]}`;
const id = `reg${letters.toLowerCase()}`;
const check = args.includes("--check");
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");

const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
if (config.regulations.some((r) => r.id === id)) fail(`${label} is already in ${CONFIG}. Use npm run data:refresh to rebuild it.`);

// 1. Latest Showdown
if (!fs.existsSync(SOURCE)) {
  fs.mkdirSync(path.dirname(SOURCE), { recursive: true });
  execFileSync("git", ["clone", "https://github.com/smogon/pokemon-showdown.git", SOURCE], { stdio: "inherit" });
}
git(["fetch", "--quiet", "origin", "master"]);
const latest = git(["rev-parse", "FETCH_HEAD"]);
const formatsSource = git(["show", "FETCH_HEAD:config/formats.ts"]);
const toID = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const available = [...formatsSource.matchAll(/name:\s*["'](\[Gen 9 Champions\] VGC [^"']*?Reg M-[A-Z])["']/g)].map((m) => m[1]);
let format = option("format");
if (!format) {
  const name = available.find((n) => n.endsWith(`Reg ${label}`));
  format = name && toID(name);
}
console.log(`Latest Showdown: ${latest.slice(0, 7)}`);
console.log(`Champions VGC formats there: ${available.map((n) => n.replace("[Gen 9 Champions] VGC ", "")).join(", ") || "none"}`);
if (!format || !available.some((n) => toID(n) === format))
  fail(`Showdown doesn't have Regulation ${label} yet. Wait for it to be added upstream, then run this again.`);
console.log(`Found ${label} as ${format}`);
if (check) process.exit(0);

const start = option("start"), end = option("end");
if (!isDate(start) || !isDate(end)) fail("Give the official dates: --start YYYY-MM-DD --end YYYY-MM-DD");
if (end <= start) fail("--end must be after --start.");

// 2–3. Update regulations.json
const original = fs.readFileSync(CONFIG, "utf8");
const outgoing = config.regulations.find((r) => r.id === config.current);
outgoing.showdown ||= config.showdown;
const seasons = option("seasons");
if (seasons) outgoing.usageSeasons = seasons.split(",").map((s) => s.trim()).filter(Boolean).reverse();
if (outgoing.end > start) {
  console.warn(`Note: ${outgoing.label} was recorded as ending ${outgoing.end}; using ${start} instead.`);
  outgoing.end = start;
}
const entry = { id, label, format, start, end };
const announcement = option("announcement");
if (announcement) entry.announcement = announcement;
config.regulations.unshift(entry);
config.current = id;
config.showdown = latest;
fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + "\n");

// 4. Rebuild
const result = spawnSync(process.execPath, ["scripts/build-data.mjs"], { stdio: "inherit" });
if (result.status !== 0) {
  fs.writeFileSync(CONFIG, original);
  fail(`Data build failed; ${CONFIG} has been restored. Fix the error above and try again.`);
}
console.log(`
✔ Cave of Origin now uses Regulation ${label}; ${outgoing.label} is archived at Showdown ${outgoing.showdown.slice(0, 7)}.

Next:
  1. Review the changes listed above and the diff of ${CONFIG}.${outgoing.usageSeasons ? "" : `
  2. Add ${outgoing.label}'s usage-provider seasons (e.g. "usageSeasons": ["M11", "M10", "M9"]) to ${CONFIG}
     so its archived usage keeps working once those seasons are older than 31 days.`}
  ${outgoing.usageSeasons ? 2 : 3}. npm test && npm run build
  ${outgoing.usageSeasons ? 3 : 4}. Commit and push. GitHub Pages redeploys automatically.
`);
