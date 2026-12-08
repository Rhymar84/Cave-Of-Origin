#!/usr/bin/env node
// Fetch each included event's source data and store it as a normalized raw snapshot:
// data/ratings/raw/<event-id>.json.gz. Existing snapshots are kept unless --force.
//
//   npm run ratings:fetch                       fetch events that have no snapshot yet
//   npm run ratings:fetch -- --event <id>       (re)fetch one event (implies --force for it)
//   npm run ratings:fetch -- --force --refresh  re-download everything, bypassing the HTTP cache
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { EVENTS_FILE, RAW_DIR, isMain, readJson, writeFileAtomic } from "./lib/paths.mjs";
import { fetchEvent } from "./sources/pokedata.mjs";

export const rawFile = (eventId) => path.join(RAW_DIR, `${eventId}.json.gz`);

export function readRaw(eventId) {
  const file = rawFile(eventId);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString("utf8"));
}

export function writeRaw(eventId, raw) {
  // mtime 0 keeps gzip output byte-stable for identical content, so re-fetches don't churn git.
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(raw)), { level: 9 });
  gz.writeUInt32LE(0, 4);
  writeFileAtomic(rawFile(eventId), gz);
}

/**
 * Download one event and normalize it. Returns null when the snapshot on disk already has
 * the same content (fetchedAt aside), so unchanged events are never rewritten.
 */
export async function fetchRaw(event, { refresh = false } = {}) {
  const normalized = await fetchEvent(event.source, { refresh });
  const previous = readRaw(event.id);
  const raw = { ...normalized, eventId: event.id, name: event.name, start: event.start, end: event.end };
  const stable = (r) => JSON.stringify({ ...r, source: { ...r.source, fetchedAt: 0 } });
  return previous && stable(previous) === stable(raw) ? null : raw;
}

export async function fetchEvents({ only = null, force = false, refresh = false, log = console.log } = {}) {
  const { events } = readJson(EVENTS_FILE);
  const targets = events.filter((e) => e.include && (!only || e.id === only));
  if (only && targets.length === 0) throw new Error(`No included event "${only}" in events.json`);
  const failures = [];
  let fetched = 0;
  for (const event of targets) {
    if (!force && !only && fs.existsSync(rawFile(event.id))) continue;
    try {
      // Unchanged content keeps the old snapshot (and its fetchedAt), so files stay byte-identical.
      const raw = await fetchRaw(event, { refresh });
      if (!raw) {
        log(`= ${event.id} unchanged`);
        continue;
      }
      writeRaw(event.id, raw);
      fetched++;
      const teams = raw.players.filter((p) => p.team).length;
      log(`+ ${event.id}: ${raw.players.length} players, ${teams} teams`);
    } catch (error) {
      failures.push({ id: event.id, error: error.message });
      log(`! ${event.id}: ${error.message}`);
    }
  }
  log(`Fetched ${fetched} event(s); ${failures.length} failure(s).`);
  return { fetched, failures };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const eventAt = args.indexOf("--event");
  const { failures } = await fetchEvents({
    only: eventAt >= 0 ? args[eventAt + 1] : null,
    force: args.includes("--force"),
    refresh: args.includes("--refresh"),
  });
  process.exitCode = failures.length ? 1 : 0;
}
