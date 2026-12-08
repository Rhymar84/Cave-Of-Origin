// Persistent player identity.
//
// Sources give no player ID, only "Name [CC]" plus an in-game trainer name. We key players by
// normalized name + country and keep every ID ever assigned in data/ratings/players.json, so
// IDs never change between runs. Hard cases are settled by hand in overrides.json:
//
//   "aliases":  [{ "name": "Alex Underhill", "country": "US", "player": "p000123" }]
//                 another name/country the same person has competed under
//   "assign":   [{ "event": "2027-las-vegas-regional", "placing": 412,
//                  "player": "p000777" | "new" | { "event": "...", "placing": 13 } }]
//                 pin one event entry to a player: an ID, a brand-new person, or "the same person
//                 as that earlier entry". Optional "reason" and "reviewed": false (reported).
//   "merges":   [{ "from": "p000999", "into": "p000123" }]
//                 two IDs turned out to be one person; "from" is retired, never reused
//
// A known name under a new country joins the existing player when both share a distinctive
// trainer name; ingest lists every such player in the report.
import { identityKey, normalizeName } from "./names.mjs";

export const formatId = (n) => `p${String(n).padStart(6, "0")}`;

export function createResolver(registry, overrides = {}) {
  const players = new Map(registry.players.map((p) => [p.id, { ...p, keys: [...p.keys], trainers: [...(p.trainers ?? [])] }]));
  // Players created by an "assign ... new" override remember it, so re-runs reuse the same ID.
  const byOrigin = new Map([...players.values()].filter((p) => p.origin).map((p) => [p.origin, p.id]));
  // For names shared by several people, the registry stores which entries ("event#placing")
  // each one was resolved to, so later runs replay those decisions exactly.
  const storedEntries = new Map();
  for (const p of players.values()) for (const entry of p.entries ?? []) storedEntries.set(entry, p.id);
  const appearances = new Map(); // id -> entries resolved in this run
  // Never hand out a number at or below an existing ID, even if nextNumber was edited by hand.
  const highest = Math.max(0, ...[...players.keys()].map((id) => Number(id.slice(1)) || 0));
  let nextNumber = Math.max(registry.nextNumber ?? 1, highest + 1);

  const mergedInto = new Map((overrides.merges ?? []).map((m) => [m.from, m.into]));
  const canonical = (id) => {
    const seen = new Set();
    while (mergedInto.has(id) && !seen.has(id)) {
      seen.add(id);
      id = mergedInto.get(id);
    }
    return id;
  };

  const byKey = new Map();
  const byName = new Map(); // normalized name (any country) -> ids
  const index = (id, key) => {
    const list = byKey.get(key) ?? [];
    if (!list.includes(id)) list.push(id);
    byKey.set(key, list);
    const name = key.split("|")[0];
    const named = byName.get(name) ?? [];
    if (!named.includes(id)) named.push(id);
    byName.set(name, named);
  };
  for (const p of players.values()) for (const key of p.keys) index(p.id, key);
  for (const a of overrides.aliases ?? []) index(a.player, identityKey(a.name, a.country));

  const assigned = new Map((overrides.assign ?? []).map((a) => [`${a.event}#${a.placing}`, a]));
  const usedAssignments = new Set();
  const entryIds = new Map(); // "event#placing" -> resolved ID, for { event, placing } references

  function create(name, country, key, trainer, origin) {
    const id = formatId(nextNumber++);
    players.set(id, { id, name, country, keys: [key], trainers: trainer ? [trainer] : [], ...(origin ? { origin } : {}) });
    if (origin) byOrigin.set(origin, id);
    index(id, key);
    return id;
  }

  function remember(id, name, country, key, trainer, eventStart) {
    const p = players.get(id);
    if (!p) return;
    // A new key (another country, or none) must be indexed, or the next event creates a duplicate.
    if (!p.keys.includes(key)) p.keys.push(key);
    index(id, key);
    if (trainer && !p.trainers.includes(trainer)) p.trainers.push(trainer);
    // Display name/country follow the most recent appearance; a missing country never
    // replaces a known one.
    if (!p.lastSeen || eventStart >= p.lastSeen) {
      p.name = name;
      if (country) p.country = country;
      p.lastSeen = eventStart;
    }
  }

  /**
   * Resolve every entrant of one event. Returns { ids, issues } where ids[i] is the player ID
   * for raw.players[i] and issues lists ambiguities that need an override.
   */
  function resolveEvent(event, raw, excluded = new Set()) {
    const ids = new Array(raw.players.length).fill(null);
    const issues = [];
    const keys = raw.players.map((p) => identityKey(p.name, p.country));
    const groups = new Map();
    keys.forEach((key, i) => {
      if (!excluded.has(i)) groups.set(key, [...(groups.get(key) ?? []), i]);
    });

    for (const [key, members] of groups) {
      const pending = [];
      for (const i of members) {
        const entry = `${event.id}#${raw.players[i].placing}`;
        const rule = assigned.get(entry);
        let pinned = rule?.player;
        if (rule) {
          usedAssignments.add(entry);
          // Placings can shift if a source is corrected, so every rule names its player.
          if (normalizeName(rule.name) !== normalizeName(raw.players[i].name)) {
            issues.push({ kind: "bad-override", event: event.id, placing: raw.players[i].placing, name: raw.players[i].name,
              message: `assign expects "${rule.name ?? "(no name given)"}" at this placing; fix the placing or name` });
            pending.push(i);
            continue;
          }
        }
        if (pinned && typeof pinned === "object") {
          const ref = `${pinned.event}#${pinned.placing}`;
          pinned = entryIds.get(ref);
          if (!pinned) {
            issues.push({ kind: "bad-override", event: event.id, placing: raw.players[i].placing, name: raw.players[i].name,
              message: `assign refers to ${ref}, which has not been resolved (it must be an earlier event's entry)` });
            continue;
          }
        }
        if (pinned === undefined) {
          const stored = storedEntries.get(entry);
          if (stored && players.get(canonical(stored))?.keys.includes(key)) pinned = canonical(stored);
        }
        if (pinned === "new") {
          const origin = `${event.id}#${raw.players[i].placing}`;
          ids[i] = byOrigin.get(origin) ?? create(raw.players[i].name, raw.players[i].country, key, raw.players[i].trainer, origin);
        }
        else if (pinned) ids[i] = canonical(pinned);
        else pending.push(i);
      }
      if (pending.length === 0) continue;

      const taken = new Set(members.map((i) => ids[i]).filter(Boolean));
      let candidates = [...new Set((byKey.get(key) ?? []).map(canonical))].filter((id) => !taken.has(id));

      // A missing country shouldn't split a person: with no country, take the one person of
      // that name; with a country, take the one person of that name seen only without one.
      if (candidates.length === 0 && pending.length === 1) {
        const [name, country] = key.split("|");
        const pool = [...new Set((byName.get(name) ?? []).map(canonical))].filter((id) => !taken.has(id));
        const fits = country ? pool.filter((id) => players.get(id)?.keys.every((k) => k.endsWith("|"))) : pool;
        if (fits.length === 1 && (country || pool.length === 1)) {
          candidates = fits;
          const p = raw.players[pending[0]];
          issues.push({ kind: "name-only-match", event: event.id, placing: p.placing, name: p.name, country: p.country, player: fits[0] });
        }
      }

      // A new country for a known name: the same person if they also share a distinctive
      // trainer name (players move, e.g. JP -> UK). Anyone who might be at this event under
      // their own key is left alone.
      if (candidates.length === 0 && pending.length === 1) {
        const [name, country] = key.split("|");
        const p = raw.players[pending[0]];
        const eventKeys = new Set(keys);
        if (country && isDistinctiveTrainer(p.trainer, p.name)) {
          const hits = [...new Set((byName.get(name) ?? []).map(canonical))]
            .filter((id) => !taken.has(id))
            .filter((id) => !players.get(id)?.keys.some((k) => eventKeys.has(k)))
            .filter((id) => players.get(id)?.trainers.some((t) => foldTrainer(t) === foldTrainer(p.trainer)));
          if (hits.length === 1) {
            candidates = hits;
            issues.push({ kind: "cross-country-match", event: event.id, placing: p.placing, name: p.name, country: p.country, trainer: p.trainer, player: hits[0] });
          }
        }
      }

      if (candidates.length === 0) {
        // Never seen: one new player per entrant (homonyms in the same event are different people).
        for (const i of pending) ids[i] = create(raw.players[i].name, raw.players[i].country, key, raw.players[i].trainer);
        continue;
      }
      if (candidates.length === 1 && pending.length === 1) {
        ids[pending[0]] = candidates[0];
        continue;
      }

      // Several people share this name: match on trainer name, then fall back to new IDs only
      // when there are more entrants than known people.
      const unresolved = [];
      for (const i of pending) {
        const trainer = raw.players[i].trainer;
        // Exact trainer name first, then the looser comparison.
        let hits = trainer ? candidates.filter((id) => players.get(id)?.trainers.includes(trainer)) : [];
        if (hits.length !== 1 && trainer) hits = candidates.filter((id) => players.get(id)?.trainers.some((t) => sameTrainer(t, trainer)));
        if (hits.length === 1) {
          ids[i] = hits[0];
          candidates = candidates.filter((id) => id !== hits[0]);
        } else unresolved.push(i);
      }
      if (unresolved.length === 0) continue;
      if (candidates.length === 0) {
        for (const i of unresolved) ids[i] = create(raw.players[i].name, raw.players[i].country, key, raw.players[i].trainer);
        continue;
      }
      if (candidates.length === 1 && unresolved.length === 1) {
        ids[unresolved[0]] = candidates[0];
        continue;
      }
      for (const i of unresolved) {
        const p = raw.players[i];
        issues.push({
          kind: "ambiguous-identity",
          event: event.id,
          placing: p.placing,
          name: p.name,
          country: p.country,
          trainer: p.trainer,
          candidates: candidates.map((id) => ({ id, trainers: players.get(id)?.trainers ?? [] })),
        });
      }
    }

    raw.players.forEach((p, i) => {
      if (!ids[i]) return;
      remember(ids[i], p.name, p.country, keys[i], p.trainer, event.start);
      if (p.placing != null) {
        const entry = `${event.id}#${p.placing}`;
        entryIds.set(entry, ids[i]);
        appearances.set(ids[i], [...(appearances.get(ids[i]) ?? []), entry]);
      }
    });
    return { ids, issues };
  }

  function snapshot() {
    const list = [...players.values()].sort((a, b) => a.id.localeCompare(b.id));
    const owners = new Map();
    for (const p of list) for (const key of p.keys) owners.set(key, (owners.get(key) ?? 0) + 1);
    return {
      nextNumber,
      players: list.map(({ id, name, country, keys, trainers, origin, entries }) => {
        const shared = keys.some((key) => owners.get(key) > 1);
        const resolved = appearances.get(id) ?? entries ?? [];
        return {
          id, name, country, keys, trainers,
          ...(origin ? { origin } : {}),
          ...(shared && resolved.length ? { entries: [...resolved].sort() } : {}),
        };
      }),
    };
  }

  /** Overrides that never matched an entrant (typos, or the event was excluded). */
  const unusedAssignments = () => [...assigned.keys()].filter((k) => !usedAssignments.has(k));

  return { resolveEvent, snapshot, canonical, unusedAssignments, get: (id) => players.get(id) };
}

const foldTrainer = (t) => String(t ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * A trainer name specific enough to link one person across countries: at least 4 characters
 * once folded and not just the player's first name ("Alex" says nothing; "mintypoke" does).
 */
export function isDistinctiveTrainer(trainer, name) {
  const t = foldTrainer(trainer);
  const first = foldTrainer(String(name ?? "").trim().split(/\s+/)[0]);
  return t.length >= 4 && t !== first;
}

/** Trainer names match ignoring case/symbols, or when one mostly contains the other ("izMatti" / "TTV-izMatti"). */
export function sameTrainer(a, b) {
  const x = foldTrainer(a), y = foldTrainer(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // Containment only counts when the shorter name is most of the longer ("izMatti" in
  // "TTV-izMatti"), not a common fragment ("Matt" in "izMatti").
  return short.length >= 4 && short.length / long.length >= 0.6 && long.includes(short);
}
