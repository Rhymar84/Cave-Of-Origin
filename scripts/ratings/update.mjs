#!/usr/bin/env node
// One command to bring the ratings up to date. It is idempotent: running it again with no new
// results changes nothing (the database is rebuilt byte-identical).
//
//   npm run ratings:update                               discover + fetch new events, rebuild
//   npm run ratings:update -- --refresh                  re-read the event listings (bypass cache)
//   npm run ratings:update -- --event <id> [--event …]   also re-download these events
//   npm run ratings:update -- --dry-run                  do everything, commit nothing
//
// Steps: discover events → download new (and requested) events → validate → rate → build.
// Everything is staged in memory first. Only if every download succeeds and validation has no
// errors are events.json, the raw snapshots, players.json and the database written.
import fs from "node:fs";
import path from "node:path";
import { BUILD_DIR, EVENTS_FILE, isMain, writeFileAtomic, writeJson } from "./lib/paths.mjs";
import { discover } from "./discover.mjs";
import { fetchRaw, rawFile, readRaw, writeRaw } from "./fetch.mjs";
import { ingest } from "./ingest.mjs";

export async function update({ refresh = false, events: refetch = [], dryRun = false, log = console.log } = {}) {
  const { events } = await discover({ refresh, write: false, log });
  const known = new Set(events.map((e) => e.id));
  const unknown = refetch.filter((id) => !known.has(id));
  if (unknown.length) throw new Error(`Unknown event(s): ${unknown.join(", ")}`);

  const targets = events.filter((e) => e.include && (refetch.includes(e.id) || !fs.existsSync(rawFile(e.id))));
  const staged = new Map();
  const failures = [];
  for (const event of targets) {
    try {
      const raw = await fetchRaw(event, { refresh: refetch.includes(event.id) });
      if (raw) {
        staged.set(event.id, raw);
        log(`+ ${event.id}: ${raw.players.length} players`);
      } else log(`= ${event.id} unchanged`);
    } catch (error) {
      failures.push(`${event.id}: ${error.message}`);
      log(`! ${event.id}: ${error.message}`);
    }
  }
  if (failures.length) {
    log(`Nothing committed: ${failures.length} download(s) failed. Fix or exclude those events (include: false) and retry.`);
    return { ok: false, failures };
  }

  const result = ingest({
    dryRun,
    log,
    events,
    readRawFn: (id) => staged.get(id) ?? readRaw(id),
    beforeCommit: () => {
      for (const [id, raw] of staged) writeRaw(id, raw);
      writeJson(EVENTS_FILE, { events });
    },
  });
  if (result.ok && !dryRun) log(`Update complete: ${staged.size} new or changed event snapshot(s).`);
  return { ...result, staged: [...staged.keys()] };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const events = args.flatMap((a, i) => (a === "--event" && args[i + 1] ? [args[i + 1]] : []));
  try {
    const { ok } = await update({ refresh: args.includes("--refresh"), events, dryRun: args.includes("--dry-run") });
    process.exitCode = ok ? 0 : 1;
  } catch (error) {
    fs.mkdirSync(BUILD_DIR, { recursive: true });
    writeFileAtomic(path.join(BUILD_DIR, "update-error.txt"), `${error.stack}\n`);
    console.error(`Update failed, nothing committed: ${error.message}`);
    process.exitCode = 1;
  }
}
