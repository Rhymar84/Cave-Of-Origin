# Cave of Origin: a VGC resource

**Search Pokémon by what they can do, build teams for Pokémon Champions VGC, and check your team's coverage.**

Cave of Origin is a static, multi-page web app: a home page links to each section, starting with the teambuilder (Pokémon explorer, set editor and team profile) at `/teambuilder/` and Glicko-2 player ratings for VGC Masters at `/ratings/`. It has no backend, account, or API key. It runs from a bundled data snapshot generated from [Pokémon Showdown](https://github.com/smogon/pokemon-showdown), so searching and team building are instant and need no network once the page has loaded.

**Current regulation: Champions VGC Regulation M-D** (2 December 2026 – 3 March 2027)

---

## Features

### Search
- Combine filters freely: up to two required types, an ability, several learned moves, and several type matchups at once.
- Matchup filters cover *weak to*, *resists* (including immunities), and *strong against* (STAB typing versus a defending type). They can account for a Pokémon's available abilities and warn when a result depends on one.
- Sort by name, Pokédex number, or any of the seven stat columns.
- Open any Pokémon for base stats, ability text, all 18 defensive matchups, overall usage rank, and live competitive usage.

### Team builder
- Keep several teams in your browser, each with six slots: nickname, item, ability, nature, gender, shiny, four moves, and Champions stat points (66 total, up to 32 per stat, level 50).
- A fast move picker: filter by type, category and tags (Spread, Sound, Sharpness, Sheer Force, Speed Control, Priority), sort by power or accuracy, and press Enter to add the top result.
- Import from and export to Showdown text, copy to the clipboard, or download a `.txt` file. Imports are validated before anything is replaced.
- Basic legality checks for the selected pool: species, items, abilities, moves, duplicates, and stat budgets.

### Team profile
- Calculated Speed tiers, an 18-type defensive matrix, and likely threats. Threats are ranked by how many of your Pokémon they hit super-effectively with STAB, then by usage.

### Suggestions
- Pokémon to fill your empty slots, single picks or whole fills, or swaps for a full team. Each is ranked by how much it improves the team: resisting the attacking types and likely threats it struggles with (stacked weaknesses cost more), adding coverage against common types and likely walls (redundant coverage adds little), and how often the Pokémon are paired on tournament team sheets from Player Ratings (only counting regulations where both were legal; a Pokémon with no tournament teams yet gets a typical pairing score). These three count about equally, and rarely used Pokémon are penalised. Additions and fills are scored against a typical pick of commonly played Pokémon (about 0), since every addition brings weaknesses as well as resists; swaps are scored against the member they replace.
- Common move and ability options are separate entries, as on the Team profile (Archaludon and Archaludon (Snarl), Heatran and Heatran (Flash Fire)). Suggestions always leave at least one Mega on the team.
- With empty slots, filter by Pokémon type, by the types of moves carried, and by move category (Spread, Speed Control, Priority, and more).

### Everything else
- Five themes (Kyogre, the default pastel-blue look, plus Daylight, Midnight, Violet and Ocean), a responsive layout, keyboard-friendly pickers, and reduced-motion support.

## Pokémon pools

| Pool | What it is |
| --- | --- |
| **Champions VGC Regulation M-D** | The current ranked and VGC ruleset: doubles, bring 6 pick 4, level 50. |
| Champions VGC Regulation M-C | Archived, 9 September – 2 December 2026. |
| Champions VGC Regulation M-B | Archived, 17 June – 9 September 2026. |
| National Dex | Every official Pokémon, historical item and transfer move, with Champions stat points. A research pool, not a tournament format. |

Pools are generated from Showdown's own format and validator rules. Archived regulations are frozen at the Showdown version they were played on, so later balance patches don't change them.

## Getting started

Requires **Node.js 22+**.

```sh
npm ci
npm run dev       # start a local dev server
npm test          # run the test suite
npm run build     # production build in dist/
npm run preview   # serve the production build locally
```

Use the URL Vite prints. Opening `index.html` directly through `file://` will not work.

## Deploying

### GitHub Pages

1. Push to `main` or `master`.
2. Under **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.

The included workflow (`.github/workflows/pages.yml`) installs, tests, builds and deploys on every push, and can also be run manually from the Actions tab. Asset URLs are relative, so it works both as a project site (`username.github.io/repo/`) and on a custom domain.

### Anywhere else

`dist/` is plain static files. Host it on any static host, with no rewrites needed.

## Keeping up with new regulations

All regulation details live in [`regulations.json`](regulations.json). When a new regulation launches and Showdown supports it:

```sh
npm run regulation -- M-E --start 2027-03-03 --end 2027-06-02 --seasons M9,M10,M11
npm test && npm run build
```

That fetches the latest Showdown, archives the outgoing regulation, adds the new one, and rebuilds the data. No source code changes are needed. See [docs/updating-regulations.md](docs/updating-regulations.md) for details and other maintenance commands.

## Data sources

| Data | Source | How it's used |
| --- | --- | --- |
| Pokémon, moves, items, abilities, learnsets, formats | [Pokémon Showdown](https://github.com/smogon/pokemon-showdown) (MIT) | Bundled snapshot in `public/data/dex.json`, rebuilt with `npm run data:refresh`. |
| Champions usage and rankings | [Pokémon Champions Battle Data](https://championsbattledata.com/api_guide) | Fetched live in the browser, cached for an hour, never mirrored. Used under [its API rules](https://championsbattledata.com/api-rules/). |
| Sprites | Pokémon Showdown | Loaded on demand, with a Pokédex-number fallback. |
| Tournament results and team sheets (player ratings) | [pokedata.ovh](https://www.pokedata.ovh), mirroring [RK9](https://rk9.gg) | Snapshotted per event in `data/ratings/raw/`. See [docs/player-ratings.md](docs/player-ratings.md). |

Usage reports always say which sample they come from. A regulation pool only shows data dated within that regulation, so right after a switch you'll see "no data yet" rather than the previous regulation's numbers. When a Mega or other battle form has no report of its own, Cave of Origin shows the starting form's report and labels it clearly. Regional and other distinct forms never borrow another form's data.

## Limitations

- **Teams are stored in your browser's localStorage.** They don't sync between devices, so export a backup.
- **Legality checks are advisory.** They don't cover event-only or mutually exclusive move sources. Validate your final team on Showdown.
- **The defensive profile is a typing model.** It accounts for type-changing abilities and Air Balloon, but not weather, terrain, Terastallization or damage calculations.
- **Speed tiers** are raw calculated stats before items, abilities and field effects.
- Sprites, fonts and usage data need a network connection. Search and team editing don't.

## Project structure

```
index.html              home page (welcome + section cards)
teambuilder/index.html  teambuilder page
ratings/index.html      player ratings page (leaderboard, records, tournaments, profiles)
regulations.json        regulation registry (the only place regulations are defined)
scripts/
  build-data.mjs        builds public/data/dex.json from pinned Showdown commits
  new-regulation.mjs    one-command switch to a new regulation
  refresh-usage.mjs     refreshes the bundled National Dex usage snapshot
  ratings/              player ratings pipeline: update, rebuild, ratings, JSON export (docs/player-ratings.md)
src/
  engine.mjs            filtering, stats, validation, import/export, threats (pure logic)
  api.mjs               usage and ranking requests
  home.jsx              home page; add a SECTIONS entry for each new section
  Brand.jsx             shared Kyogre logo and site name
  main.jsx              teambuilder shell; Explorer, Builder, Profile, Details and Moves screens
  ratings/              player ratings pages; reads the JSON in public/data/ratings/
tests/                  domain, data, API and regulation-registry tests
docs/                   maintainer guides
```

## Disclaimer

Pokémon and all related names and artwork are trademarks of Nintendo, Game Freak, Creatures and The Pokémon Company. Cave of Origin is an unofficial fan project and is not affiliated with or endorsed by them. Pokémon Showdown's license is included at `public/licenses/pokemon-showdown.txt`.
