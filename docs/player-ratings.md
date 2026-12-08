# Player ratings: data pipeline

Glicko-2 ratings for VGC Masters players, built from every Regional, Special, International and World Championship since the 2024 season. This page covers the data layer (Milestone 1) and the rating algorithm (Milestone 2). Storing ratings, statistics and the site pages build on these.

## Commands

```sh
npm run ratings:discover   # find eligible events on pokedata.ovh, merge into data/ratings/events.json
npm run ratings:fetch      # download events with no snapshot yet (cached; ~1 request/second)
npm run ratings:ingest     # validate, then build data/ratings/build/ratings.db
npm run ratings:ingest -- --dry-run          # validate only
npm run ratings:fetch -- --event 2027-las-vegas-regional   # re-fetch one event
npm run ratings:fetch -- --force --refresh   # re-download everything
```

`ratings:ingest` always rebuilds the database from scratch from the raw snapshots. It writes `data/ratings/build/validation.md` first. **If validation finds any error, nothing is replaced**: not the database, not `players.json`. Warnings are listed but don't block.

## Where things live

| Path | Committed | What |
| --- | --- | --- |
| `data/ratings/config.json` | yes | Scope (first season, tiers), rating settings and leaderboard eligibility (see [Rating algorithm](#rating-algorithm)). |
| `data/ratings/events.json` | yes | Event registry. Discovery adds events and never undoes hand edits: `include`, `notes`, `structure`, `sourceLocked`. |
| `data/ratings/raw/<event>.json.gz` | yes | Raw data: one normalized snapshot per event (players, round results, team sheets). No IDs or ratings. |
| `data/ratings/players.json` | yes | Persistent player IDs (`p000001`…). Never renumbered or reused. |
| `data/ratings/overrides.json` | yes | Manual identity decisions (see below). |
| `data/ratings/build/` | no | `ratings.db` (SQLite) and `validation.md`. Delete it at any time. |
| `.cache/ratings/` | no | Verbatim HTTP responses, so re-runs don't re-download. |

## Sources

[pokedata.ovh](https://www.pokedata.ovh) mirrors RK9 pairings and open team sheets in two feeds:

- **`standingsVGC` (v1)**: 2024–2025 seasons. Opponents are given by name and table, so same-name opponents are resolved by table number. Has no Tera types.
- **`standings2` (v2)**: from the 2026 season. Opponents are given by index, and a roster file carries team sheets and the **official RK9 standing**. pokedata orders its standings itself, which differs from RK9, so placings come from the roster. Players the roster can't match (e.g. legal vs. preferred name) get the remaining placings and are counted as approximated in the report.

When an event is in both feeds, v2 is used.

## What counts as a match

Only best-of-3s that both players' records agree on. These are **excluded** from ratings and from W–L, and listed in the report:

- byes, late/no-show losses, rounds with no opponent
- double losses (both players lost, usually both absent)
- results only one player reports, or that contradict each other (more than 1% in one event is an error)
- results against unidentifiable "phantom" rows: one name repeated over single-round entries in the v1 feed

One source defect is repaired automatically. If a player's round list is shifted by one, both players report the match one round apart with complementary results. It's kept as one match and listed as repaired.

## Player identity

Sources give no player ID, only `Name [CC]` plus an in-game trainer name. A player is keyed by **normalized name + country**: case, accents, punctuation and spacing are ignored. The same name in another country is another person, unless both records share a **distinctive trainer name**. A distinctive trainer name has at least 4 characters once case and symbols are removed, and isn't just the player's first name. In that case the new country joins the existing player, so players who move stay one person (for example Ko Tsukide, JP → UK, as "ふゆばれ"). It never happens when both records appear at the same event. The report lists every player linked this way, and every remaining same-name pair, so you can check them. Split a wrong link with an `assign` override, or merge a missed one with an alias. A record with **no country** joins the one player of that name, if there is exactly one, and the report lists each such match.

When two people share a name, trainer names tell them apart. If that isn't enough, ingest **fails with an "ambiguous player" error and never guesses**. Settle it in `overrides.json`:

```jsonc
{
  "assign": [
    // a different person from anyone seen so far
    { "event": "2024-orlando-regional", "placing": 364, "name": "Matthew Suarez", "player": "new", "reason": "..." },
    // the same person as an earlier entry
    { "event": "2025-toronto-regional", "placing": 78, "name": "Joshua Robinson",
      "player": { "event": "2025-baltimore-regional", "placing": 120 }, "reason": "..." },
    // or an existing ID
    { "event": "...", "placing": 12, "name": "...", "player": "p000123" }
  ],
  "aliases": [{ "name": "Old Name", "country": "US", "player": "p000123" }],   // name/country changes
  "merges":  [{ "from": "p000999", "into": "p000123" }]                        // two IDs are one person
}
```

Every `assign` must give the player's `name`. If a source later changes its placings, the rule fails loudly instead of landing on someone else. `"reviewed": false` marks a conservative default (split rather than merge) that a person should confirm; the report lists them all.

For names shared by several people, `players.json` also stores which event entries each person was resolved to, so re-running is exactly repeatable.

## Database

`data/ratings/build/ratings.db` (SQLite, via Node's built-in `node:sqlite`):

| Table | Holds |
| --- | --- |
| `players` | id, name, country, latest rating, RD, volatility (ratings filled by the rating step) |
| `tournaments` | id, name, dates, season, tier, attendance, rounds, day 1 / swiss / top cut structure, rating period, source |
| `matches` | every played best-of-3: tournament, round, phase (swiss / top cut), table, player1, player2, winner (NULL = tie) |
| `rating_history` | per player per tournament: rating, RD, volatility before and after, rating change (rating step) |
| `tournament_results` | placing, W–L–T from played matches, published record, drop round, day 2, top cut, seed |
| `tournament_teams` | Showdown text, RK9 team list link, PokéPaste URL (NULL: the site opens the text in PokéPaste on demand) |
| `team_pokemon` | one row per team slot: species, item, ability, nature, Tera type, moves |

Event structure (day 1 rounds, swiss rounds, top cut) is detected from the round data: entrants drop sharply at each cut, and the top cut is the run of pure single-elimination rounds at the end. Where detection is wrong, pin it with `"structure": { "day1Rounds": 9, "swissRounds": 14 }` on the event in `events.json`.

## Rating algorithm

Ratings use **Glicko-2** ([Glickman's paper](http://www.glicko.net/glicko/glicko2.pdf)), in `scripts/ratings/algorithms/glicko2.mjs`. A test reproduces the paper's worked example exactly. Settings are in `data/ratings/config.json`:

```jsonc
"rating": {
  "algorithm": "glicko2",          // which module in scripts/ratings/algorithms/ to use
  "periodDays": 7,                 // one rating period per calendar week…
  "periodAnchor": "2023-09-04",    // …counted from this Monday
  "glicko2": { "initialRating": 1000, "initialRd": 350, "initialVolatility": 0.06, "tau": 0.5, "maxRd": 350 },
  "elo":     { "initialRating": 1000, "k": 32 }
}
```

**Rating periods** (`scripts/ratings/lib/periods.mjs`):

- A tournament belongs to the week it **started** in.
- Every match that week is scored against both players' ratings **at the start of the week**. Nobody's rating moves between matches, or between tournaments in the same week.
- Each player is updated **once**, after the week, from all of their games in it.
- Players who don't compete still go through every week. For Glicko-2, their RD grows by their volatility each week, capped at `maxRd`. Current ratings are brought up to the latest week the same way.
- A new player starts at the initial values in their first week, with no inactive weeks before it.

**Leaderboard eligibility.** `"leaderboard": { "maxRd": 100 }` in the config sets who is ranked. The leaderboard ranks players by rating and lists only those whose RD is at most `maxRd`. Everyone else is *provisional*: they have a rating on their profile and appear behind a toggle. A newcomer usually gets under 100 after about three events. An established player who stops competing passes 100 after about 14 months and comes back once they play again. Tests on the 2024–2027 data showed this keeps one-event players (often Worlds-only invitees) out of the top 20. Changing the Glicko-2 settings did not do that, and none of the alternatives predicted results better.

**Swapping the algorithm.** Algorithms are modules with one interface: `initial`, `ratePeriod`, `idle` and `expectedScore` (see `scripts/ratings/algorithms/index.mjs`). An Elo module is included as a second implementation. To try another algorithm, add a module, register it in `index.mjs`, set `"algorithm"` in the config, and rebuild. The period rules stay the same for every algorithm.

## Adding a new event

```sh
npm run ratings:discover
npm run ratings:fetch
npm run ratings:ingest
```

Read `data/ratings/build/validation.md`, settle any errors in `overrides.json` or `events.json`, re-run `ratings:ingest`, then commit `data/ratings/`.
