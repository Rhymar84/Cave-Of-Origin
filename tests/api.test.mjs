import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadUsage } from "../src/api.mjs";

const data = JSON.parse(fs.readFileSync(new URL("../public/data/dex.json", import.meta.url)));
const format = (id) => data.formats.find((f) => f.id === id);
const current = format("regmd"), mc = format("regmc"), mb = format("regmb"), national = format("national");
const daily = (date, rows) => Response.json({ daily: [{ date, rows }] });
function mockFetch(t, handler) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const requests = [];
  globalThis.fetch = async (url) => { requests.push(url); return handler(url); };
  return requests;
}

test("Champions API maps real categories, spreads, and partner rankings", async (t) => {
  const requests = mockFetch(t, () => daily("05_12_2026", [
    { category: "move", name: "Fake Out", percentage_value: 97.7, rank: 1 },
    { category: "teammate", name: "Garchomp", percentage_value: null, rank: 1 },
    { category: "stat_points", name: "", hp_points: "32", attack_points: "0", defense_points: "2",
      sp_atk_points: "0", sp_def_points: "32", speed_points: "0", percentage_value: 8 },
    { category: "ability", name: "Intimidate", percentage_value: 99.7 },
  ]));
  const pokemon = { id: "api-test-one" };
  const [a, b] = await Promise.all([loadUsage(pokemon, current), loadUsage(pokemon, current)]);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].endsWith("/api-test-one?days=31"));
  assert.deepEqual(a, b);
  assert.equal(a.groups.moves[0].value, 97.7);
  assert.equal(a.groups.spreads[0].name, "32 / 0 / 2 / 0 / 32 / 0");
  assert.equal(a.groups.partners[0].value, null);
  assert.deepEqual(a.groups.items, []);
  assert.match(a.label, /^M-D doubles · 2026-12-05$/);
  await loadUsage(pokemon, current);
  assert.equal(requests.length, 1);
});

test("The current regulation ignores days from before it started", async (t) => {
  mockFetch(t, () => daily("30_11_2026", [{ category: "move", name: "Protect", percentage_value: 80 }]));
  await assert.rejects(loadUsage({ id: "api-test-early" }, current), /No usage data dated within Regulation M-D/);
});

test("Archived regulations reject reports outside their calendar window, even with an archive label", async (t) => {
  const requests = mockFetch(t, () => daily("10_09_2026", [{ category: "move", name: "Protect", percentage_value: 80 }]));
  await assert.rejects(loadUsage({ id: "api-test-two" }, mb), /No usage data/);
  assert.deepEqual(requests.map((u) => u.split("?")[1]), mb.usage.seasons.map((s) => `season=${s}&days=31`));
});

test("Archived regulations select a dated report inside the regulation", async (t) => {
  mockFetch(t, (url) => url.includes("season=M8")
    ? new Response("", { status: 404 })
    : daily("15_10_2026", [{ category: "held_item", name: "Life Orb", percentage_value: 20 }]));
  const result = await loadUsage({ id: "api-test-three" }, mc);
  assert.match(result.label, /Archived M-C doubles · provider season M7 · 2026-10-15/);
  assert.equal(result.dataDate, "15_10_2026");
  assert.equal(result.groups.items[0].name, "Life Orb");
});

test("National Dex uses the provider's latest undated sample", async (t) => {
  const requests = mockFetch(t, () => Response.json({ rows: [{ category: "move", name: "Protect", percentage_value: 50 }] }));
  const result = await loadUsage({ id: "api-test-national" }, national);
  assert.ok(requests[0].endsWith("/api-test-national"));
  assert.match(result.label, /latest sample/);
});

test("Unavailable providers produce an error, not fabricated report data", async (t) => {
  mockFetch(t, () => new Response("", { status: 503 }));
  await assert.rejects(loadUsage({ id: "api-test-four" }, current), /503/);
});

test("Missing Mega reports fall back to the starting form with a visible qualification", async (t) => {
  const requests = mockFetch(t, (url) => url.includes("/baxcaliburmega?")
    ? new Response('{"error":"Pokemon not found."}', { status: 404 })
    : daily("03_12_2026", [{ category: "held_item", name: "Baxcalibrite", percentage_value: 70 }]));
  const result = await loadUsage({ id: "baxcaliburmega", name: "Baxcalibur-Mega", battleOnly: "Baxcalibur" }, current);
  assert.deepEqual(requests, [
    "https://championsbattledata.com/api/battle/Doubles/baxcaliburmega?days=31",
    "https://championsbattledata.com/api/battle/Doubles/baxcalibur?days=31",
  ]);
  assert.match(result.note, /Showing the Baxcalibur report/);
  assert.match(result.note, /not specific to this battle form/);
  assert.equal(result.groups.items[0].value, 70);
});

test("Existing exact-form reports take precedence and distinct forms never use a base fallback", async (t) => {
  let respond = () => daily("03_12_2026", [{ category: "move", name: "Protect", percentage_value: 50 }]);
  const requests = mockFetch(t, () => respond());
  const exact = await loadUsage({ id: "charizardmegay", name: "Charizard-Mega-Y", battleOnly: "Charizard" }, current);
  assert.equal(requests.length, 1);
  assert.equal(exact.note, "");
  respond = () => new Response("", { status: 404 });
  await assert.rejects(loadUsage({ id: "indeedeef", name: "Indeedee-F", baseSpecies: "Indeedee", battleOnly: false }, current), /no usage report for Indeedee-F/);
  assert.equal(requests.length, 2);
  assert.ok(requests[1].includes("/indeedeef?"));
});

test("An archived battle-form fallback retains the archive query and date filter", async (t) => {
  const requests = mockFetch(t, (url) => url.includes("/charizardmegax?")
    ? new Response("", { status: 404 })
    : daily("05_08_2026", [{ category: "move", name: "Heat Wave", percentage_value: 40 }]));
  const result = await loadUsage({ id: "charizardmegax", name: "Charizard-Mega-X", battleOnly: "Charizard" }, mb);
  assert.ok(requests.every((url) => /\?season=M\d+&days=31$/.test(url)));
  assert.equal(result.dataDate, "05_08_2026");
  assert.match(result.note, /Charizard report/);
});

test("Missing fallback reports are friendly; server errors do not trigger substitution", async (t) => {
  let status = 404;
  const requests = mockFetch(t, () => new Response("", { status }));
  await assert.rejects(loadUsage({ id: "palafinhero", name: "Palafin-Hero", battleOnly: "Palafin" }, current), /no usage report for Palafin-Hero/);
  assert.equal(requests.length, 2);
  status = 503;
  await assert.rejects(loadUsage({ id: "venusaurmega", name: "Venusaur-Mega", battleOnly: "Venusaur" }, current), /503/);
  assert.equal(requests.length, 3);
});
