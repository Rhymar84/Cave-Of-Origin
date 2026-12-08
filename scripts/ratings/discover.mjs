#!/usr/bin/env node
// Discover eligible events from pokedata.ovh and merge them into data/ratings/events.json.
//
//   npm run ratings:discover            use cached listings
//   npm run ratings:discover -- --refresh
//
// Hand edits to an existing entry (include, notes, structure, sourceLocked) are preserved.
// The v2 feed is preferred over v1 when an event is in both, unless the entry has
// "sourceLocked": true.
import { EVENTS_FILE, isMain, loadConfig, readJson, writeJson } from "./lib/paths.mjs";
import { classifyTier, eventSlug, seasonOf } from "./lib/events.mjs";
import { listV1, listV2 } from "./sources/pokedata.mjs";

const FEED_RANK = { "pokedata-v2": 2, "pokedata-v1": 1 };

/** Merge newly listed events into events.json. With write: false, only returns the merged list. */
export async function discover({ refresh = false, write = true, log = console.log } = {}) {
  const config = loadConfig();
  const registry = readJson(EVENTS_FILE, { events: [] });
  const byId = new Map(registry.events.map((e) => [e.id, e]));
  const [v1, v2] = await Promise.all([listV1({ refresh }), listV2({ refresh })]);

  const candidates = new Map();
  const skipped = [];
  for (const entry of [...v1, ...v2]) {
    const tier = classifyTier(entry.name);
    if (!tier || !config.tiers.includes(tier)) continue;
    if (!entry.start) {
      skipped.push(`${entry.feed} ${entry.sourceId} "${entry.name}": unparseable dates "${entry.rawDates}"`);
      continue;
    }
    if (seasonOf(entry.start) < config.firstSeason) continue;
    const id = eventSlug(entry.name, entry.start);
    const list = candidates.get(id) ?? [];
    list.push({ ...entry, tier });
    candidates.set(id, list);
  }

  let added = 0, switched = 0;
  for (const [id, sources] of candidates) {
    sources.sort((a, b) => FEED_RANK[b.feed] - FEED_RANK[a.feed]);
    const best = sources[0];
    const sameFeed = sources.filter((s) => s.feed === best.feed);
    if (sameFeed.length > 1) {
      skipped.push(`${id}: ${sameFeed.length} ${best.feed} events share this ID (${sameFeed.map((s) => s.sourceId).join(", ")}); set ids by hand`);
    }
    const sourceRef = (s) => ({ feed: s.feed, sourceId: s.sourceId, ...(s.rk9 ? { rk9: s.rk9 } : {}) });
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, {
        id,
        name: best.name,
        tier: best.tier,
        season: seasonOf(best.start),
        start: best.start,
        end: best.end,
        include: true,
        source: sourceRef(best),
        alternates: sources.slice(1).map(sourceRef),
      });
      added++;
      continue;
    }
    existing.alternates = sources.filter((s) => s.sourceId !== existing.source.sourceId || s.feed !== existing.source.feed).map(sourceRef);
    if (!existing.sourceLocked && FEED_RANK[best.feed] > FEED_RANK[existing.source.feed]) {
      existing.alternates.push(existing.source);
      existing.source = sourceRef(best);
      existing.alternates = existing.alternates.filter((s) => !(s.feed === best.feed && s.sourceId === best.sourceId));
      switched++;
    }
  }

  const events = [...byId.values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  if (write) writeJson(EVENTS_FILE, { events });
  log(`events.json: ${events.length} events (${added} new, ${switched} switched to a newer feed)`);
  for (const line of skipped) log(`  ! ${line}`);
  return { events, added, switched, skipped };
}

if (isMain(import.meta.url)) {
  await discover({ refresh: process.argv.includes("--refresh") });
}
