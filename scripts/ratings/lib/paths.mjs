// Every file the ratings pipeline reads or writes, in one place.
//
// data/ratings/            committed source of truth
//   config.json            rating + scope settings
//   events.json            event registry (discovered, hand-editable)
//   players.json           persistent player IDs (never renumbered)
//   overrides.json         manual identity and data fixes
//   raw/<event>.json.gz    normalized source snapshot per event (no IDs, no ratings)
// data/ratings/build/      generated, git-ignored (SQLite DB, validation reports)
// public/data/ratings/     generated JSON export for the site (committed)
// .cache/ratings/          git-ignored HTTP cache of verbatim source responses
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const DATA_DIR = path.join(ROOT, "data/ratings");
export const RAW_DIR = path.join(DATA_DIR, "raw");
export const BUILD_DIR = path.join(DATA_DIR, "build");
export const CACHE_DIR = path.join(ROOT, ".cache/ratings");
export const CONFIG_FILE = path.join(DATA_DIR, "config.json");
export const EVENTS_FILE = path.join(DATA_DIR, "events.json");
export const PLAYERS_FILE = path.join(DATA_DIR, "players.json");
export const OVERRIDES_FILE = path.join(DATA_DIR, "overrides.json");
export const DB_FILE = path.join(BUILD_DIR, "ratings.db");
// The site's static JSON "API", committed and served by GitHub Pages.
export const EXPORT_DIR = path.join(ROOT, "public/data/ratings");

export function readJson(file, fallback) {
  if (!fs.existsSync(file)) {
    if (fallback !== undefined) return structuredClone(fallback);
    throw new Error(`Missing ${path.relative(ROOT, file)}`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Write via a temp file + rename so a crash never leaves a half-written file. */
export function writeFileAtomic(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contents);
  fs.renameSync(tmp, file);
}

export const writeJson = (file, value) => writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n");

export const loadConfig = () => readJson(CONFIG_FILE);

/** True when the calling module was run directly (`node file.mjs`), not imported. */
export const isMain = (importMetaUrl) =>
  !!process.argv[1] && path.resolve(fileURLToPath(importMetaUrl)) === path.resolve(process.argv[1]);
