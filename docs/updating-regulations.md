# Updating to a new regulation

Pokémon Champions changes regulation every few months (M-B → M-C → M-D → …). Cave of Origin keeps everything about regulations in one file, `regulations.json`, and switching is one command.

## TL;DR

Once Pokémon Showdown has added the new regulation (usually on or just before launch day):

```sh
npm run regulation -- M-E --check                                   # does Showdown have it yet? (changes nothing)
npm run regulation -- M-E --start 2027-03-03 --end 2027-06-02 --seasons M9,M10,M11
npm test
npm run build
git add -A && git commit -m "Regulation M-E" && git push           # GitHub Pages redeploys
```

- `--start` / `--end`: the official dates, as `YYYY-MM-DD` (UTC). The end date is exclusive, so it's the day the next regulation starts.
- `--seasons`: the usage provider's ranked seasons that made up the **outgoing** regulation, oldest first. M-C was `M6,M7,M8`. You can leave this out and add it to `regulations.json` later. Without it, archived usage keeps working for about a month and then shows "no data".
- `--announcement <url>`: optional link to the official announcement. It appears under **Data sources** in the app.
- `--format <id>`: only needed if Showdown names the format unusually. Normally it's found automatically, e.g. `gen9championsvgc2026regmd`.

## What the command does

1. Fetches the latest Pokémon Showdown into `.data-source/showdown` (git-ignored) and looks for `[Gen 9 Champions] VGC … Reg M-E`. If Showdown hasn't added it yet, it stops without changing anything.
2. **Archives** the current regulation by pinning it to the Showdown commit it was built from.
3. Adds the new regulation, marks it `current`, and moves the main Showdown pin to the latest commit.
4. Runs `npm run data:refresh` to rebuild `public/data/dex.json`. It prints each pool's size and what changed: new or removed Pokémon and items. If the build fails, `regulations.json` is restored.

The app reads everything else from the data. This includes the pool list, which pool is current, captions, default pool for new teams, usage date windows, and provider seasons. **No source file needs editing.** A test fails if a regulation ID is hard-coded in `src/`.

## Why archived regulations are pinned

Showdown keeps one shared `champions` mod for the game, and it updates that mod with each balance patch. On 2 December 2026, for example, it gained the December balance changes, and M-C's item bans moved into its format definition. If M-C were rebuilt from today's Showdown, it would quietly pick up stats and mechanics it never had. Instead, each archived regulation is built from its own pinned commit. The builder checks out each distinct commit once into `.data-source/builds/<sha>`, using `git worktree`, and caches the compiled result.

## `regulations.json`

```jsonc
{
  "showdown": "<sha>",          // Showdown commit for the current regulation and National Dex
  "current": "regmd",
  "national": { … },            // National Dex pool definition
  "regulations": [              // newest first; this is the order shown in the pool picker
    { "id": "regmd", "label": "M-D", "format": "gen9championsvgc2026regmd",
      "start": "2026-12-02", "end": "2027-03-03" },
    { "id": "regmc", "label": "M-C", "format": "gen9championsvgc2026regmc",
      "start": "2026-09-09", "end": "2026-12-02",
      "showdown": "<sha>",        // required once archived
      "usageSeasons": ["M8", "M7", "M6"],   // newest first
      "announcement": "https://…" }
  ]
}
```

You can also edit this file by hand, then run `npm run data:refresh`. Tests check that the snapshot matches the file, that dates don't overlap, and that every archived regulation has a pin.

## Other routine updates

| Situation | Command |
| --- | --- |
| Showdown fixed data mid-regulation (balance patch, learnset fix) | `npm run data:refresh -- --latest` (advances the main pin; archived pools are unaffected) |
| Rebuild exactly what's pinned | `npm run data:refresh` |
| Refresh the bundled National Dex usage snapshot | `npm run usage:refresh` |

## What happens to users' saved teams

Teams are stored in each visitor's browser and remember their pool by ID. Teams on the old regulation stay on it, now labelled *Archived*, and users can switch them to the new pool from the pool picker. New teams default to the current regulation. If a pool is ever removed from the data entirely, its teams move to the current regulation instead of being discarded.

## Usage data around a switch

Regulation pools only show usage reports dated inside their own window. On launch day the provider usually has nothing dated within the new regulation, so Cave of Origin says so rather than showing the previous regulation's numbers. Reports appear on their own once the provider publishes them, with no redeploy needed. National Dex keeps using the provider's latest undated sample.

## If something goes wrong

- **"Showdown doesn't have Regulation M-E yet."** Wait and re-run. Don't point a new entry at an older format.
- **A test fails after the switch.** Usually a Showdown change affected a test fixture, such as a Pokémon or item that left a pool. Check the change list the builder printed.
- **`Cannot find module 'ts-chacha20'`.** Run `npm ci`. Showdown's simulator needs it at build time.
