#!/usr/bin/env node
// Build the processed ratings database from raw snapshots, assigning persistent player IDs,
// then the site's JSON export. Writes a validation report first; the database, players.json
// and public/data/ratings/ are replaced only when validation and the export checks have no
// errors (all-or-nothing).
//
//   npm run ratings:ingest              validate + build data/ratings/build/ratings.db
//   npm run ratings:ingest -- --dry-run validate only, write nothing but the report
import fs from "node:fs";
import path from "node:path";
import {
  BUILD_DIR, DB_FILE, EVENTS_FILE, EXPORT_DIR, OVERRIDES_FILE, PLAYERS_FILE,
  isMain, loadConfig, readJson, writeFileAtomic, writeJson,
} from "./lib/paths.mjs";
import { readRaw } from "./fetch.mjs";
import { pairResults, detectStructure, findPhantomEntrants } from "./lib/structure.mjs";
import { createResolver } from "./lib/identity.mjs";
import { createDatabase } from "./lib/db.mjs";
import { rk9TeamListUrl, showdownText } from "./lib/teams.mjs";
import { createReport, renderReport } from "./lib/report.mjs";
import { stageExport, swapDirectory } from "./export.mjs";
import { identityKey, normalizeName } from "./lib/names.mjs";

import { computeRatings, periodStart, ratingPeriod } from "./lib/rate.mjs";

export { ratingPeriod };

/** Process every included event in order. Pure apart from reading files; returns everything to commit. */
export function processEvents({ config, events, registry, overrides, readRawFn = readRaw }) {
  const report = createReport();
  const resolver = createResolver(registry, overrides);
  const included = events.filter((e) => e.include).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const processed = [];
  const seenIds = new Set();

  for (const event of included) {
    if (seenIds.has(event.id)) report.error(event.id, "duplicate event ID in events.json");
    seenIds.add(event.id);
    if (!config.tiers.includes(event.tier)) report.error(event.id, `tier "${event.tier}" is not one of ${config.tiers.join(", ")}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(event.start ?? "")) report.error(event.id, `missing or invalid start date "${event.start}"`);

    const raw = readRawFn(event.id);
    if (!raw) {
      report.error(event.id, "no raw snapshot; run `npm run ratings:fetch`");
      continue;
    }
    if (raw.players.length === 0) {
      report.error(event.id, "snapshot has no Masters players");
      continue;
    }

    const excluded = findPhantomEntrants(raw, (p) => identityKey(p.name, p.country));
    if (excluded.size) {
      report.warn(event.id, `${excluded.size} unidentifiable entrant(s) excluded (one name repeated over single-round entries at the source)`,
        [...excluded].map((i) => `${raw.players[i].name} [${raw.players[i].country}] (#${raw.players[i].placing ?? "–"}, ${raw.players[i].r.length} round)`));
    }
    const { matches, nonMatches, anomalies, repaired } = pairResults(raw, excluded);
    if (repaired.length) {
      report.warn(event.id, `${repaired.length} match(es) repaired: the two players' records place them one round apart`,
        repaired.map((m) => `R${m.round}: ${m.players.map((i) => raw.players[i].name).join(" vs ")} (${m.detail})`));
    }
    if (matches.length === 0) {
      report.error(event.id, `no matches could be paired (${raw.players.length} players). Pairings missing at source?`);
      continue;
    }
    const structure = detectStructure(raw, matches, event.structure ?? {});
    const { ids, issues } = resolver.resolveEvent(event, raw, excluded);
    for (const issue of issues.filter((x) => x.kind === "bad-override")) {
      report.error(event.id, `override for "${issue.name}" (placing ${issue.placing}): ${issue.message}`);
    }
    for (const issue of issues.filter((x) => x.kind === "ambiguous-identity")) {
      report.error(
        event.id,
        `ambiguous player "${issue.name} [${issue.country}]" (placing ${issue.placing}, trainer "${issue.trainer ?? "?"}"): ` +
          `matches ${issue.candidates.map((c) => `${c.id} (${c.trainers.join("/") || "no trainer names"})`).join(", ")}. ` +
          `Add an "assign" entry to overrides.json.`,
      );
    }
    const duplicate = new Map();
    ids.forEach((id, i) => id && duplicate.set(id, [...(duplicate.get(id) ?? []), i]));
    for (const [id, idx] of duplicate) {
      if (idx.length > 1) report.error(event.id, `player ${id} resolved for ${idx.length} entrants (placings ${idx.map((i) => raw.players[i].placing).join(", ")})`);
    }

    checkEvent(event, raw, { matches, nonMatches, anomalies, structure, excluded }, report);

    processed.push({ event, raw, matches, nonMatches, anomalies, structure, ids, excluded });
    report.event({
      id: event.id,
      start: event.start,
      tier: event.tier,
      players: raw.players.length - excluded.size,
      matches: matches.length,
      excluded: nonMatches.length + anomalies.length,
      rounds: structure.rounds,
      day1Rounds: structure.day1Rounds,
      swissRounds: structure.swissRounds,
      topCut: structure.topCut.size,
      day2: structure.day1Rounds == null ? null : structure.day2.size,
      teams: raw.players.filter((p) => p.team).length,
    });
  }

  // Entrants whose identity rests on the name alone (no country on one side). Checked against
  // each player's final record, so the first run and every re-run report the same entries.
  for (const { event, raw, ids } of processed) {
    const nameOnly = raw.players.map((p, i) => i).filter((i) => {
      const person = ids[i] && resolver.get(ids[i]);
      return !!person && !raw.players[i].country && person.keys.some((k) => !k.endsWith("|"));
    });
    if (nameOnly.length) {
      report.warn(event.id, `${nameOnly.length} player(s) matched by name alone (one of their records has no country)`,
        nameOnly.map((i) => `${raw.players[i].name} [${raw.players[i].country || "–"}] (#${raw.players[i].placing}) → ${ids[i]}`));
    }
  }
  for (const entry of resolver.unusedAssignments()) report.error("overrides", `assign entry ${entry} matched no entrant`);
  const unreviewed = (overrides.assign ?? []).filter((a) => a.reviewed === false);
  if (unreviewed.length) {
    report.warn("overrides", `${unreviewed.length} identity decision(s) not yet reviewed by a person`,
      unreviewed.map((a) => `${a.event} #${a.placing} → ${typeof a.player === "object" ? `same as ${a.player.event} #${a.player.placing}` : a.player}: ${a.reason ?? ""}`));
  }
  const seen = new Set(processed.flatMap((p) => p.ids).filter(Boolean));
  const orphans = resolver.snapshot().players.filter((p) => !seen.has(p.id));
  if (orphans.length) {
    report.warn("players", `${orphans.length} registered player ID(s) appear in no included event (kept, never reused)`,
      orphans.map((p) => `${p.id} ${p.name} [${p.country}]${p.origin ? ` (created by override ${p.origin})` : ""}`));
  }
  const snapshot = resolver.snapshot();
  checkGlobal(snapshot, report);

  // Rate everything that was processed. A failure here is a validation error like any other.
  let ratings = null;
  try {
    const names = new Map(snapshot.players.map((p) => [p.id, p.name]));
    ratings = computeRatings({ config, processed, report, nameOf: (id) => names.get(id) ?? id });
  } catch (error) {
    report.error("ratings", `rating run failed: ${error.message}`);
  }
  return { report, processed, registry: snapshot, ratings };
}

function checkEvent(event, raw, { matches, nonMatches, anomalies, structure, excluded }, report) {
  const n = raw.players.length - excluded.size;
  const playerLabel = (i) => `${raw.players[i].name} [${raw.players[i].country}] (#${raw.players[i].placing ?? "–"})`;
  const active = raw.players.map((_, i) => i).filter((i) => !excluded.has(i));

  // Placed entrants must hold placings 1..k exactly; unplaced ones (e.g. DQ) are listed.
  // Excluded phantom rows still hold a placing at the source, so they count here.
  const placings = raw.players.map((p) => p.placing).filter((p) => p != null).sort((a, b) => a - b);
  const bad = placings.filter((p, k) => p !== k + 1);
  if (bad.length) report.error(event.id, `placings are not a clean 1..N sequence (first problem near ${bad[0]})`);
  const unplaced = active.filter((i) => raw.players[i].placing == null);
  if (unplaced.length) report.warn(event.id, `${unplaced.length} entrant(s) without a final placing (disqualified or removed)`, unplaced.map(playerLabel));
  const approximate = active.filter((i) => raw.players[i].placingSource === "pokedata");
  if (approximate.length === active.length) {
    report.warn(event.id, "official RK9 standings unavailable; placings use pokedata's own ordering");
  } else if (approximate.length) {
    report.warn(event.id, `${approximate.length} placing(s) approximated (player not found in the official roster)`, approximate.map(playerLabel));
  }

  // Results the two players disagree on are excluded from ratings. Double losses (both
  // players lost: usually both no-shows) are expected; contradictions above 1% are an error.
  const describe = (a) => `R${a.round} ${a.kind}: ${a.players.map(playerLabel).join(" vs ")} (${a.detail})`;
  const doubleLosses = anomalies.filter((a) => a.kind === "double-loss");
  const contradictions = anomalies.filter((a) => a.kind !== "double-loss");
  if (doubleLosses.length) {
    report.warn(event.id, `${doubleLosses.length} double loss(es) excluded (both players lost; usually both absent)`, doubleLosses.map(describe));
  }
  if (contradictions.length) {
    const share = contradictions.length / (matches.length + contradictions.length);
    (share > 0.01 ? report.error : report.warn)(
      event.id,
      `${contradictions.length} result(s) excluded because the two players' records disagree (${(share * 100).toFixed(2)}%)`,
      contradictions.map(describe),
    );
  }
  const unresolved = nonMatches.filter((m) => m.kind === "unresolved-opponent");
  if (unresolved.length) {
    report.warn(event.id, `${unresolved.length} result(s) name an opponent who could not be identified (excluded)`,
      unresolved.map((m) => `R${m.round}: ${playerLabel(m.player)} vs "${m.label}"`));
  }

  // Published record should equal played matches + opponent-less rounds.
  const computed = raw.players.map(() => ({ W: 0, L: 0, T: 0 }));
  for (const m of matches) {
    if (m.winner === null) { computed[m.a].T++; computed[m.b].T++; }
    else { computed[m.winner].W++; computed[m.winner === m.a ? m.b : m.a].L++; }
  }
  for (const m of nonMatches) computed[m.player][m.outcome]++;
  for (const a of anomalies) for (const i of a.players) {
    const own = raw.players[i].r.find(([round, opp]) => round === a.round && a.players.includes(opp));
    if (own) computed[i][own[2]]++;
  }
  const mismatched = raw.players
    .map((p, i) => ({ p, c: computed[i], i }))
    .filter(({ i }) => !excluded.has(i))
    .filter(({ p, c }) => p.record.wins !== c.W || p.record.losses !== c.L || p.record.ties !== c.T);
  if (mismatched.length) {
    report.warn(event.id, `${mismatched.length} player(s) whose published record differs from their round results`,
      mismatched.map(({ p, c, i }) => `${playerLabel(i)}: published ${p.record.wins}-${p.record.losses}-${p.record.ties}, rounds give ${c.W}-${c.L}-${c.T}`));
  }

  // Top cut: the v2 feed gives seeds; check the bracket we detected agrees.
  const seeded = new Set(raw.players.map((p, i) => (p.topCutSeed != null ? i : -1)).filter((i) => i >= 0));
  if (seeded.size) {
    const missing = [...seeded].filter((i) => !structure.topCut.has(i));
    const extra = [...structure.topCut].filter((i) => !seeded.has(i));
    if (missing.length || extra.length) {
      report.warn(event.id, `detected top cut (${structure.topCut.size}) differs from published seeds (${seeded.size}); seeds are used`,
        [...missing.map((i) => `seeded but not detected: ${playerLabel(i)}`), ...extra.map((i) => `detected but not seeded: ${playerLabel(i)}`)]);
    }
  }
  if (structure.swissRounds === structure.rounds) report.warn(event.id, "no top cut detected (all rounds look like swiss)");

  // Missing data, flagged explicitly.
  const noTeam = active.filter((i) => !raw.players[i].team);
  if (noTeam.length === n) report.warn(event.id, "no team lists at all for this event");
  else if (noTeam.length) {
    const important = noTeam.filter((i) => structure.day2.has(i) || structure.topCut.has(i));
    report.warn(event.id, `${noTeam.length} player(s) without a team list` + (important.length ? `, ${important.length} of them in day 2 / top cut` : ""),
      (important.length ? important : noTeam).map(playerLabel));
  }
  const badTeams = raw.players.map((p, i) => (p.team && p.team.length !== 6 ? i : -1)).filter((i) => i >= 0);
  if (badTeams.length) report.warn(event.id, `${badTeams.length} team list(s) without exactly 6 Pokémon`, badTeams.map((i) => `${playerLabel(i)}: ${raw.players[i].team.length}`));
  const noCountry = active.filter((i) => !raw.players[i].country);
  if (noCountry.length) report.warn(event.id, `${noCountry.length} player(s) with no country`, noCountry.map(playerLabel));
  const idle = active.filter((i) => !raw.players[i].r.length);
  if (idle.length) report.warn(event.id, `${idle.length} player(s) with no rounds at all`, idle.map(playerLabel));
  if (n < 32) report.warn(event.id, `only ${n} Masters players; is this a full event?`);
}

function checkGlobal(registry, report) {
  // One player under several countries: joined by a shared trainer name (or an alias).
  const moved = registry.players.filter((p) => new Set(p.keys.map((k) => k.split("|")[1]).filter(Boolean)).size > 1);
  if (moved.length) {
    report.warn("players", `${moved.length} player(s) linked across countries by a shared trainer name or alias (check; split with an "assign" override if wrong)`,
      moved.map((p) => `${p.id} ${p.name}: ${[...new Set(p.keys.map((k) => k.split("|")[1]).filter(Boolean))].join(" → ")} (trainers: ${p.trainers.join(", ") || "none"})`));
  }

  // Same name under different countries: possibly one person who moved or a data error.
  const byName = new Map();
  for (const p of registry.players) {
    const key = normalizeName(p.name);
    byName.set(key, [...(byName.get(key) ?? []), p]);
  }
  const multi = [...byName.values()].filter((list) => new Set(list.map((p) => p.country)).size > 1);
  if (multi.length) {
    report.warn("players", `${multi.length} name(s) appear under more than one country (kept as separate players; add an "aliases" override if they are one person)`,
      multi.map((list) => list.map((p) => `${p.id} ${p.name} [${p.country}]`).join(" · ")));
  }
}

/** Write everything for the processed events into a fresh SQLite file. */
export function buildDatabase(file, { config, processed, registry, ratings }) {
  const db = createDatabase(file);
  const insertPlayer = db.prepare(`INSERT INTO players
    (id, name, country, rating, rd, volatility, provisional, rated_matches, rated_tournaments, first_period, last_period, peak_rating, peak_tournament_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertHistory = db.prepare(`INSERT INTO rating_history
    (player_id, tournament_id, rating_period, rating_before, rd_before, volatility_before, rating, rd, volatility, rating_change, matches)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
  const insertTournament = db.prepare(`INSERT INTO tournaments
    (id, name, start_date, end_date, season, tier, attendance, rounds, day1_rounds, swiss_rounds, top_cut_size, rating_period, source_feed, source_id, rk9_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertMatch = db.prepare(`INSERT INTO matches
    (tournament_id, round, phase, table_no, player1_id, player2_id, winner_id, p1_rating, p1_rd, p2_rating, p2_rd, p1_expected, p1_change, p2_change)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertResult = db.prepare(`INSERT INTO tournament_results
    (tournament_id, player_id, placing, wins, losses, ties, source_wins, source_losses, source_ties, dropped_after, day2, top_cut, top_cut_seed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertTeam = db.prepare("INSERT INTO tournament_teams (tournament_id, player_id, pokepaste_url, teamlist_url, showdown_text) VALUES (?, ?, ?, ?, ?)");
  const insertMon = db.prepare(`INSERT INTO team_pokemon (tournament_id, player_id, slot, species, item, ability, nature, tera_type, moves)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  db.exec("BEGIN");
  const used = new Set(processed.flatMap((p) => p.ids));
  const maxRd = config.leaderboard?.maxRd ?? Infinity;
  // Tournaments go in first: players reference their peak tournament.
  const playerRows = [];
  for (const p of registry.players) {
    if (!used.has(p.id)) continue;
    const r = ratings.players.get(p.id);
    playerRows.push([
      p.id, p.name, p.country || null,
      r?.current.rating ?? null, r?.current.rd ?? null, r?.current.volatility ?? null,
      r && r.current.rd <= maxRd ? 0 : 1,
      r?.ratedMatches ?? 0, r?.ratedTournaments ?? 0, r?.firstPeriod ?? null, r?.lastPeriod ?? null,
      r?.peak.rating ?? null, r?.peak.tournamentId ?? null,
    ]);
  }
  db.exec("PRAGMA defer_foreign_keys = ON");
  for (const row of playerRows) insertPlayer.run(...row);

  for (const { event, raw, matches, structure, ids, excluded } of processed) {
    insertTournament.run(
      event.id, event.name, event.start, event.end ?? null, event.season, event.tier, raw.players.length - excluded.size,
      structure.rounds, structure.day1Rounds, structure.swissRounds, structure.topCut.size,
      ratingPeriod(event.start, config), raw.source.feed, raw.source.sourceId, raw.source.rk9 ?? null,
    );
    const record = raw.players.map(() => ({ W: 0, L: 0, T: 0 }));
    matches.forEach((m, index) => {
      const [p1, p2] = [ids[m.a], ids[m.b]];
      const r = ratings.matches.get(`${event.id}#${index}`);
      insertMatch.run(event.id, m.round, m.round > structure.swissRounds ? "top_cut" : "swiss", m.table ?? null, p1, p2,
        m.winner === null ? null : ids[m.winner],
        r.p1.rating, r.p1.rd, r.p2.rating, r.p2.rd, r.expected, r.p1.change, r.p2.change);
      if (m.winner === null) { record[m.a].T++; record[m.b].T++; }
      else { record[m.winner].W++; record[m.winner === m.a ? m.b : m.a].L++; }
    });
    const seeded = raw.players.some((p) => p.topCutSeed != null);
    raw.players.forEach((p, i) => {
      if (excluded.has(i)) return;
      const inTopCut = seeded ? p.topCutSeed != null : structure.topCut.has(i);
      insertResult.run(
        event.id, ids[i], p.placing, record[i].W, record[i].L, record[i].T,
        p.record.wins, p.record.losses, p.record.ties, p.drop ?? null,
        structure.day1Rounds == null ? null : structure.day2.has(i) ? 1 : 0,
        inTopCut ? 1 : 0, p.topCutSeed ?? null,
      );
      if (p.team) {
        insertTeam.run(event.id, ids[i], null, rk9TeamListUrl(p.teamListRef), showdownText(p.team));
        p.team.forEach((mon, slot) =>
          insertMon.run(event.id, ids[i], slot + 1, mon.species, mon.item, mon.ability, mon.nature, mon.tera, JSON.stringify(mon.moves)));
      }
    });
  }
  for (const h of ratings.history) {
    insertHistory.run(h.playerId, h.tournamentId, h.period, h.before.rating, h.before.rd, h.before.volatility,
      h.after.rating, h.after.rd, h.after.volatility, h.change, h.matches);
  }
  // No build timestamp: the same inputs give the same database, byte for byte.
  insertMeta.run("algorithm", ratings.algorithm.id);
  insertMeta.run("algorithm_params", JSON.stringify(ratings.algorithm.params));
  insertMeta.run("latest_period", String(ratings.finalPeriod));
  insertMeta.run("latest_period_start", periodStart(ratings.finalPeriod, config));
  insertMeta.run("leaderboard_max_rd", String(config.leaderboard?.maxRd ?? ""));
  db.exec("COMMIT");
  db.exec("VACUUM");
  db.close();
}

/**
 * Validate and rebuild everything. Callers (ratings:update) can pass staged events and raw
 * snapshots, plus a commit hook that writes them only after validation passes.
 */
export function ingest({ dryRun = false, log = console.log, events = readJson(EVENTS_FILE).events, readRawFn = readRaw, beforeCommit = () => {} } = {}) {
  const config = loadConfig();
  const registry = readJson(PLAYERS_FILE, { nextNumber: 1, players: [] });
  const overrides = readJson(OVERRIDES_FILE, { aliases: [], assign: [], merges: [] });

  const result = processEvents({ config, events, registry, overrides, readRawFn });
  const { report } = result;
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const reportFile = path.join(BUILD_DIR, "validation.md");

  if (!report.ok || dryRun) {
    writeFileAtomic(reportFile, renderReport(report));
    log(`${report.ok ? "Validation passed (dry run)" : "Validation FAILED"}: ${report.errors.length} error(s), ${report.warnings.length} warning(s). Report: ${path.relative(process.cwd(), reportFile)}`);
    return { ok: report.ok && dryRun, report };
  }

  // All-or-nothing: build the DB into a temp file and the JSON export into a staging
  // directory, check both, then swap everything in.
  const tmp = `${DB_FILE}.tmp`;
  fs.rmSync(tmp, { force: true });
  buildDatabase(tmp, { config, ...result });
  const staged = stageExport({ dbFile: tmp, config, report, log });
  if (!staged) {
    fs.rmSync(tmp, { force: true });
    writeFileAtomic(reportFile, renderReport(report));
    log(`Export FAILED: ${report.errors.length} error(s). Nothing was committed. Report: ${path.relative(process.cwd(), reportFile)}`);
    return { ok: false, report };
  }
  beforeCommit();
  fs.renameSync(tmp, DB_FILE);
  swapDirectory(staged, EXPORT_DIR);
  writeJson(PLAYERS_FILE, result.registry);
  writeFileAtomic(reportFile, renderReport(report));
  const matchCount = result.processed.reduce((s, p) => s + p.matches.length, 0);
  log(`Committed ${result.processed.length} events, ${matchCount} matches, ${result.registry.players.length} players. ` +
    `${report.warnings.length} warning(s); report: ${path.relative(process.cwd(), reportFile)}`);
  return { ok: true, report };
}

if (isMain(import.meta.url)) {
  const { ok } = ingest({ dryRun: process.argv.includes("--dry-run") });
  process.exitCode = ok ? 0 : 1;
}
