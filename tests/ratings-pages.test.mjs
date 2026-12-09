// Page smoke tests: render the ratings pages on the server against the real JSON export, so a page
// that throws on some player's or tournament's data fails `npm test`. Needs the export
// (npm run ratings:rebuild); the Pages workflow builds it before running the tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import React from "react";
import { renderToString } from "react-dom/server";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPORT = path.join(ROOT, "public/data/ratings");
const hasExport = fs.existsSync(path.join(EXPORT, "manifest.json"));
const skip = !hasExport && "no JSON export: run npm run ratings:rebuild first";
const read = (file) => JSON.parse(fs.readFileSync(path.join(EXPORT, file), "utf8"));

// Just enough browser for the modules that touch it at import time.
globalThis.document ??= { documentElement: { dataset: {} }, querySelector: () => null, title: "" };
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hash: "" };

let app;
/** App.jsx bundled once (JSX, no CSS), with every base file preloaded. */
async function loadApp() {
  if (app) return app;
  // Inside node_modules so the bundle's bare imports (react, lucide-react) resolve from the project.
  const out = path.join(ROOT, "node_modules/.cache/ratings-pages-test/app.mjs");
  await build({
    entryPoints: [path.join(ROOT, "src/ratings/App.jsx")],
    outfile: out,
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    packages: "external",
    logLevel: "silent",
  });
  app = await import(pathToFileURL(out).href);
  for (const file of ["manifest.json", "players.json", "tournaments.json", "records.json", "pokemon.json"]) app.preload(file, read(file));
  return app;
}

/** Render a route; the page must not throw or be stuck loading. */
function render(hash) {
  location.hash = hash;
  const html = renderToString(React.createElement(app.App));
  assert.doesNotMatch(html, /Loading (ratings|player|tournament)/, `${hash} rendered a loading state`);
  assert.doesNotMatch(html, /Couldn’t load|Not found/, `${hash} rendered an error`);
  return html;
}

test("leaderboard, records and tournament list render", { skip }, async () => {
  await loadApp();
  const manifest = read("manifest.json");
  assert.match(render("#/"), /Leaderboard/);
  assert.match(render("#/records"), /Biggest upsets/);
  const list = render("#/tournaments");
  assert.equal((list.match(/href="#\/tournament\//g) ?? []).length, manifest.counts.tournaments);
});

test("every tournament page renders", { skip }, async () => {
  await loadApp();
  for (const t of read("tournaments.json").tournaments) {
    app.preload(`tournaments/${t.id}.json`, read(`tournaments/${t.id}.json`));
    assert.match(render(`#/tournament/${t.id}`), /Standings/, t.id);
  }
});

test("player profiles render, expanded event rows included", { skip }, async () => {
  await loadApp();
  const manifest = read("manifest.json");
  const players = read("players.json");
  const col = Object.fromEntries(players.columns.map((c, i) => [c, i]));
  const rows = players.rows;
  // The top of the leaderboard, every 50th player, and the awkward cases.
  const ids = new Set([
    ...rows.filter((r) => r[col.rank] != null && r[col.rank] <= 50).map((r) => r[col.id]),
    ...rows.filter((_, i) => i % 50 === 0).map((r) => r[col.id]),
    rows.find((r) => r[col.rating] == null)?.[col.id], // never rated
    rows.find((r) => r[col.rank] == null && r[col.rating] != null)?.[col.id], // provisional
    rows.find((r) => r[col.ties] > 0)?.[col.id], // has ties
    rows.find((r) => r[col.events] === 1)?.[col.id], // one event
  ].filter(Boolean));

  const tournaments = new Map(read("tournaments.json").tournaments.map((t) => [t.id, t]));
  const pokemon = read("pokemon.json");
  for (const id of ids) {
    const profile = read(`players/${id}.json`);
    app.preload(`players/${id}.json`, profile);
    assert.match(render(`#/player/${id}`), /Tournament history/, id);
    for (const e of app.profileEvents(profile, manifest, tournaments)) {
      const html = renderToString(
        React.createElement(app.PokemonData.Provider, { value: pokemon }, React.createElement(app.EventRow, { e, profile, defaultOpen: true })),
      );
      assert.match(html, /Opponent rating/, `${id} at ${e.tournamentId}`);
    }
  }
  assert.ok(ids.size > 400, `checked ${ids.size} players`);
});
