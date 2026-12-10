#!/usr/bin/env node
// Static JSON "API" for the site, generated from the ratings database into
// public/data/ratings/ (committed; served as-is by GitHub Pages).
//
//   npm run ratings:export     re-export from data/ratings/build/ratings.db
//
// ratings:update and ratings:rebuild export automatically, before anything is committed.
// Output is deterministic: the same database gives byte-identical files.
//
// Files (see docs/player-ratings.md for every field):
//   manifest.json              as-of week, algorithm, counts, column layouts
//   players.json               every player: current rating, rank, percentile, W-L (columnar)
//   records.json               biggest upsets, win streaks, highest peaks, rising stars
//   tournaments.json           every tournament, newest first
//   tournaments/<id>.json      standings with ratings at the time, upsets, performance, Pokémon
//   players/<id>.json          profile: stats, matchups, Pokémon, tournament history with rounds
//   pokemon.json               Showdown sprite ID and dex number per species; item sprite indexes
//   teammates.json             species pairings on team sheets, per Champions regulation
//
// Profiles hold only what changes when that player plays. Current rating, RD, rank and
// percentile (which move every week for everyone) are only in players.json.
import fs from "node:fs";
import path from "node:path";
import { BUILD_DIR, DB_FILE, EXPORT_DIR, ROOT, isMain, loadConfig, readJson, writeFileAtomic } from "./lib/paths.mjs";
import { createReport, renderReport } from "./lib/report.mjs";
import {
  MIN_H2H_MATCHES, MIN_OPPOSING_MATCHES, MIN_POKEMON_EVENTS, loadDataset, playerIndex, playerMatches, playerStats, r1, r2, r3, records, tournamentStats,
} from "./lib/stats.mjs";
import { megaStones, teammateStats } from "./lib/teammates.mjs";

export const EXPORT_SCHEMA = 1;

const COLUMNS = {
  players: ["id", "name", "country", "rating", "rd", "rank", "percentile", "peak", "wins", "losses", "ties", "events", "lastTournamentId"],
  standings: ["placing", "playerId", "wins", "losses", "ties", "day2", "topCut", "ratingBefore", "rdBefore", "change", "expectedPlacing", "performance"],
  rounds: ["round", "phase", "opponentId", "result", "opponentRating", "opponentRd", "expected", "change"],
  events: ["tournamentId", "placing", "wins", "losses", "ties", "day2", "topCut", "topCutSeed", "droppedAfter",
    "ratingBefore", "rdBefore", "rating", "rd", "change", "expectedPlacing", "performance", "team", "teamlistUrl", "rounds"],
  team: ["species", "item", "ability", "nature", "tera", "moves"],
  pokemon: ["species", "events", "wins", "losses", "ties", "winPct"],
  usage: ["species", "count", "share", "wins", "losses", "ties", "winPct"],
};

/** A team as rows of COLUMNS.team. */
const teamRows = (team) => team && team.map((p) => [p.species, p.item ?? null, p.ability ?? null, p.nature ?? null, p.tera ?? null, p.moves ?? []]);

/**
 * Build every file in memory: Map(relative path -> value). regulations (regulations.json
 * windows), dexItems (for Mega Stones) and legal (regulation id -> Pokémon names, to tell which
 * rules an event was played under) feed teammates.json; without regulations it is empty.
 */
export function buildExport(ds, { regulations = [], dexItems = [], legal = new Map() } = {}) {
  const byPlayer = playerMatches(ds);
  const tournaments = tournamentStats(ds, byPlayer);
  const stats = playerStats(ds, byPlayer, tournaments);
  const index = playerIndex(ds, stats);
  const people = (ids) => {
    const out = {};
    for (const id of [...new Set(ids)].filter(Boolean).sort()) {
      const p = ds.players.get(id);
      out[id] = [p.name, p.country ?? null];
    }
    return out;
  };
  const files = new Map();
  const tournamentInfo = (t) => ({
    id: t.id, name: t.name, start: t.start_date, end: t.end_date, season: t.season, tier: t.tier,
    attendance: t.attendance, rounds: t.rounds, day1Rounds: t.day1_rounds, swissRounds: t.swiss_rounds,
    topCutSize: t.top_cut_size, period: t.rating_period, rk9Id: t.rk9_id,
  });
  const phase = (p) => (p === "top_cut" ? "T" : "S");
  const upset = (u) => u && {
    tournamentId: u.tournamentId, round: u.round, phase: phase(u.phase), winnerId: u.winnerId, loserId: u.loserId,
    winnerRating: r1(u.winnerRating), winnerRd: r1(u.winnerRd), loserRating: r1(u.loserRating), loserRd: r1(u.loserRd),
    expected: r3(u.expected), winnerChange: r2(u.winnerChange),
  };
  const perf = (s) => s && {
    playerId: s.playerId, placing: s.placing, expectedPlacing: r1(s.expectedPlacing), performance: r2(s.performance),
    ratingBefore: r1(s.ratingBefore),
  };

  // players.json
  const latestPeriod = Number(ds.meta.latest_period);
  files.set("players.json", {
    columns: COLUMNS.players,
    rows: index.map((p) => [p.id, p.name, p.country ?? null, r1(p.rating), r1(p.rd), p.rank, p.percentile, r1(p.peak), p.wins, p.losses, p.ties, p.events, p.lastTournamentId]),
  });

  // tournaments.json and tournaments/<id>.json
  const list = [];
  for (const t of [...ds.tournaments].reverse()) {
    const s = tournaments.get(t.id);
    const winner = s.standings.find((x) => x.placing === 1);
    const winnerRating = winner?.ratingBefore != null ? r1(winner.ratingBefore + winner.change) : null;
    list.push({ ...tournamentInfo(t), players: s.standings.length, winnerId: winner?.playerId ?? null, winnerRating });
    const topCutTeams = {};
    for (const x of s.standings.filter((x) => x.topCut)) {
      const team = ds.teams.get(`${t.id}|${x.playerId}`);
      if (team) topCutTeams[x.playerId] = teamRows(team.pokemon);
    }
    files.set(`tournaments/${t.id}.json`, {
      tournament: tournamentInfo(t),
      standings: {
        columns: COLUMNS.standings,
        rows: s.standings.map((x) => [x.placing, x.playerId, x.wins, x.losses, x.ties, x.day2, x.topCut, r1(x.ratingBefore), r1(x.rdBefore), r2(x.change), r1(x.expectedPlacing), r2(x.performance)]),
      },
      biggestUpset: upset(s.biggestUpset),
      overperformer: perf(s.overperformer),
      underperformer: perf(s.underperformer),
      pokemon: { teams: s.pokemon.teams, rows: s.pokemon.usage.map((u) => [u.species, u.count, u.share, u.wins, u.losses, u.ties, u.winPct]) },
      topCutTeams,
      people: people(s.standings.map((x) => x.playerId)),
    });
  }
  files.set("tournaments.json", { tournaments: list, people: people(list.map((t) => t.winnerId)) });

  // players/<id>.json
  for (const [id, p] of ds.players) {
    const s = stats.get(id);
    const m = s.matchups;
    const meeting = (x) => x && { ...x, phase: phase(x.phase), opponentRating: r1(x.opponentRating), opponentRd: r1(x.opponentRd), rating: r1(x.rating), expected: r3(x.expected), change: r2(x.change) };
    const streak = (x) => x && { length: x.length, from: x.from, to: x.to, ongoing: x.ongoing };
    files.set(`players/${id}.json`, {
      id,
      name: p.name,
      country: p.country ?? null,
      summary: {
        ...s.summary,
        longestWinStreak: streak(s.summary.longestWinStreak),
        longestLossStreak: streak(s.summary.longestLossStreak),
        peak: s.summary.peak && { ...s.summary.peak, rating: r1(s.summary.peak.rating) },
      },
      matchups: {
        strongestBeaten: meeting(m.strongestBeaten),
        biggestUpset: meeting(m.biggestUpset),
        toughestLoss: meeting(m.toughestLoss),
        biggestRival: m.biggestRival,
        bestHeadToHead: m.bestHeadToHead,
      },
      pokemon: {
        teamsKnown: s.pokemon.teamsKnown,
        favourite: s.pokemon.favourite,
        best: s.pokemon.best,
        worst: s.pokemon.worst,
        nemesis: s.pokemon.nemesis,
        freeWin: s.pokemon.freeWin,
        unexplored: s.pokemon.unexplored,
        rows: s.pokemon.table.map((x) => [x.species, x.events, x.wins, x.losses, x.ties, x.winPct]),
      },
      // Newest first, as the profile shows them. Rows of COLUMNS.events; team and rounds are
      // nested rows of COLUMNS.team and COLUMNS.rounds.
      events: [...s.events].reverse().map((e) => [
        e.tournamentId, e.placing, e.wins, e.losses, e.ties, e.day2, e.topCut, e.topCutSeed, e.droppedAfter,
        r1(e.ratingBefore), r1(e.rdBefore), r1(e.rating), r1(e.rd), r2(e.change), r1(e.expectedPlacing), r2(e.performance),
        teamRows(e.team), e.teamlistUrl,
        e.rounds.map((x) => [x.round, phase(x.phase), x.opponentId, x.result, r1(x.opponentRating), r1(x.opponentRd), r3(x.expected), r2(x.change)]),
      ]),
      people: people([
        ...s.events.flatMap((e) => e.rounds.map((x) => x.opponentId)),
        m.biggestRival?.opponentId, m.bestHeadToHead?.opponentId,
      ]),
    });
  }

  // records.json
  const rec = records(ds, stats, byPlayer);
  files.set("records.json", {
    upsets: rec.upsets.map(upset),
    winStreaks: rec.winStreaks.map((x) => ({ playerId: x.playerId, length: x.length, from: x.from, to: x.to, ongoing: x.ongoing })),
    peaks: rec.peaks.map((x) => ({ ...x, rating: r1(x.rating) })),
    risingStars: rec.risingStars.map((x) => ({ playerId: x.playerId, from: r1(x.from), to: r1(x.to), gain: r1(x.gain), debut: x.debut })),
    risingSince: rec.risingSince,
    risingMinEvents: rec.risingMinEvents,
    people: people([
      ...rec.upsets.flatMap((u) => [u.winnerId, u.loserId]),
      ...rec.winStreaks.map((x) => x.playerId), ...rec.peaks.map((x) => x.playerId), ...rec.risingStars.map((x) => x.playerId),
    ]),
  });

  // pokemon.json: species names are Showdown names (see lib/species.mjs).
  files.set("pokemon.json", { species: ds.sprites ?? {}, items: ds.items ?? {} });

  // teammates.json: read by the teambuilder's Suggestions tab.
  files.set("teammates.json", teammateStats(ds, regulations, megaStones(dexItems), legal));

  // manifest.json
  files.set("manifest.json", {
    schema: EXPORT_SCHEMA,
    asOf: { period: latestPeriod, weekStart: ds.meta.latest_period_start, periodDays: ds.config.rating.periodDays },
    algorithm: { id: ds.meta.algorithm, params: JSON.parse(ds.meta.algorithm_params) },
    leaderboard: { maxRd: ds.config.leaderboard?.maxRd ?? null },
    minimums: {
      headToHeadMatches: MIN_H2H_MATCHES,
      pokemonEvents: MIN_POKEMON_EVENTS,
      opposingMatches: MIN_OPPOSING_MATCHES,
      risingStarEventsInYear: Math.max(1, ds.config.records?.risingStars?.minEventsInYear ?? 1),
    },
    counts: {
      players: ds.players.size,
      rated: index.filter((p) => p.rating != null).length,
      ranked: index.filter((p) => p.rank != null).length,
      tournaments: ds.tournaments.length,
      matches: ds.matches.length,
    },
    latestTournamentId: ds.tournaments.at(-1)?.id ?? null,
    columns: COLUMNS,
  });
  return files;
}

/** Checks on the built files; problems are report errors, so nothing is committed. */
export function checkExport(files, report) {
  const problems = [];
  const index = files.get("players.json");
  const ids = new Set(index.rows.map((r) => r[0]));
  const tournamentIds = new Set(files.get("tournaments.json").tournaments.map((t) => t.id));

  // No NaN/Infinity anywhere (JSON would silently turn them into null).
  const scan = (value, where) => {
    if (typeof value === "number" && !Number.isFinite(value)) problems.push(`${where}: non-finite number`);
    else if (value && typeof value === "object") for (const v of Object.values(value)) scan(v, where);
  };
  for (const [file, value] of files) scan(value, file);

  for (const id of ids) if (!files.has(`players/${id}.json`)) problems.push(`players.json lists ${id} but there is no profile`);
  for (const id of tournamentIds) if (!files.has(`tournaments/${id}.json`)) problems.push(`tournaments.json lists ${id} but there is no file`);

  for (const [file, value] of files) {
    if (!file.startsWith("players/")) continue;
    const known = (id) => id in value.people;
    const totals = { wins: 0, losses: 0, ties: 0 };
    for (const row of value.events) {
      const e = Object.fromEntries(COLUMNS.events.map((c, i) => [c, row[i]]));
      if (!tournamentIds.has(e.tournamentId)) problems.push(`${file}: unknown tournament ${e.tournamentId}`);
      for (const k of Object.keys(totals)) totals[k] += e[k];
      const result = { W: 0, L: 0, T: 0 };
      let change = 0;
      for (const r of e.rounds) {
        if (!known(r[2])) problems.push(`${file}: opponent ${r[2]} missing from people`);
        result[r[3]]++;
        change += r[7];
      }
      if (result.W !== e.wins || result.L !== e.losses || result.T !== e.ties) problems.push(`${file}: ${e.tournamentId} rounds don't match its W-L-T`);
      if (e.change != null && Math.abs(change - e.change) > 0.01 * e.rounds.length + 0.01) problems.push(`${file}: ${e.tournamentId} round changes add to ${change.toFixed(2)}, not ${e.change}`);
    }
    for (const k of Object.keys(totals)) if (totals[k] !== value.summary[k]) problems.push(`${file}: event ${k} add to ${totals[k]}, summary says ${value.summary[k]}`);
  }
  for (const [file, value] of files) {
    if (!file.startsWith("tournaments/")) continue;
    for (const row of value.standings.rows) if (!(row[1] in value.people) || !ids.has(row[1])) problems.push(`${file}: unknown player ${row[1]}`);
  }
  const rec = files.get("records.json");
  for (const id of Object.keys(rec.people)) if (!ids.has(id)) problems.push(`records.json: unknown player ${id}`);

  if (problems.length) report.error("export", `${problems.length} problem(s) in the JSON export`, problems);
}

/** Write the files into a fresh directory. Returns { count, bytes, largest }. */
export function writeExport(files, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  let bytes = 0;
  let largest = { file: null, bytes: 0 };
  for (const [file, value] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const text = JSON.stringify(value);
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    const size = Buffer.byteLength(text);
    bytes += size;
    if (size > largest.bytes) largest = { file, bytes: size };
  }
  return { count: files.size, bytes, largest };
}

/** Swap a fully written directory into place (the old one is removed only after). */
export function swapDirectory(staged, target) {
  const old = `${target}.old`;
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(target)) {
    try {
      fs.renameSync(target, old);
    } catch (error) {
      // Windows won't rename a folder something is watching (a running Vite dev server). Update it
      // in place instead: not atomic, but the files are complete before any is copied over.
      if (error.code !== "EPERM" && error.code !== "EBUSY") throw error;
      syncDirectory(staged, target);
      fs.rmSync(staged, { recursive: true, force: true });
      return;
    }
  }
  fs.renameSync(staged, target);
  fs.rmSync(old, { recursive: true, force: true });
}

/** Make target's files match source's: copy changed files, delete ones source doesn't have. */
function syncDirectory(source, target) {
  const list = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.relative(dir, path.join(d.parentPath, d.name)));
  const wanted = new Set(list(source));
  for (const rel of list(target)) if (!wanted.has(rel)) fs.rmSync(path.join(target, rel));
  for (const rel of wanted) {
    const from = path.join(source, rel);
    const to = path.join(target, rel);
    const next = fs.readFileSync(from);
    if (fs.existsSync(to) && next.equals(fs.readFileSync(to))) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, next);
  }
}

/** Database -> staged export directory, checked. Returns the staged path, or null on errors. */
export function stageExport({ dbFile, config, report, log = console.log }) {
  const pools = readJson(path.join(ROOT, "public/data/dex.json")).pools;
  const dex = pools.national;
  // Each regulation's Pokémon, to tell which rules an event was played under.
  const legal = new Map(Object.entries(pools).map(([id, pool]) => [id, new Set(pool.pokemon.map((p) => p.name))]));
  const ds = loadDataset(dbFile, config, { dex });
  if (ds.unmatchedSpecies.length) {
    report.warn("export", `${ds.unmatchedSpecies.length} species name(s) match no Pokédex entry (shown as written, no sprite)`, ds.unmatchedSpecies);
  }
  const { regulations } = readJson(path.join(ROOT, "regulations.json"));
  const files = buildExport(ds, { regulations, dexItems: dex.items, legal });
  checkExport(files, report);
  if (!report.ok) return null;
  const staged = `${EXPORT_DIR}.staged`;
  const { count, bytes, largest } = writeExport(files, staged);
  report.summary?.("Export", {
    lines: [
      `${count} files, ${(bytes / 1048576).toFixed(1)} MB in ${path.relative(process.cwd(), EXPORT_DIR)}.`,
      `Largest: ${largest.file} (${(largest.bytes / 1024).toFixed(0)} KB).`,
    ],
  });
  log(`Export staged: ${count} files, ${(bytes / 1048576).toFixed(1)} MB`);
  return staged;
}

if (isMain(import.meta.url)) {
  const report = createReport();
  const staged = stageExport({ dbFile: DB_FILE, config: loadConfig(), report });
  if (staged) swapDirectory(staged, EXPORT_DIR);
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  writeFileAtomic(path.join(BUILD_DIR, "export.md"), renderReport(report, { title: "Ratings export" }));
  if (!report.ok) console.error(`Export FAILED: ${report.errors.length} error(s); see data/ratings/build/export.md`);
  process.exitCode = report.ok ? 0 : 1;
}
