import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url)));
const config = read("regulations.json");
const data = read("public/data/dex.json");

test("The committed snapshot matches regulations.json", () => {
  assert.equal(data.current, config.current);
  assert.equal(data.sha, config.showdown, "Run npm run data:refresh after editing regulations.json");
  assert.deepEqual(data.formats.map((f) => f.id), [config.national.id, ...config.regulations.map((r) => r.id)]);
  for (const r of config.regulations) {
    const f = data.formats.find((x) => x.id === r.id);
    assert.equal(f.status, r.id === config.current ? "current" : "archived");
    assert.equal(f.showdown, r.showdown || config.showdown);
    assert.deepEqual(f.usage.window, { start: r.start, end: r.end });
    assert.ok(data.pools[r.id]?.pokemon.length, `${r.id} needs a pool`);
  }
});

test("Regulation dates are valid and archived regulations are pinned", () => {
  const sorted = [...config.regulations].sort((a, b) => a.start.localeCompare(b.start));
  for (const [i, r] of sorted.entries()) {
    assert.match(r.start, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.end > r.start, `${r.label} must end after it starts`);
    if (sorted[i + 1]) assert.ok(r.end <= sorted[i + 1].start, `${r.label} overlaps ${sorted[i + 1].label}`);
    if (r.id !== config.current) assert.match(r.showdown || "", /^[0-9a-f]{40}$/, `${r.label} needs its own Showdown commit`);
  }
  assert.equal(sorted.at(-1).id, config.current, "The current regulation should be the newest");
});

test("Application code never hard-codes a regulation", () => {
  const ids = config.regulations.map((r) => r.id);
  for (const file of fs.readdirSync(new URL("../src/", import.meta.url))) {
    if (!/\.(m?js|jsx)$/.test(file)) continue;
    const source = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    for (const id of ids) assert.ok(!source.includes(`"${id}"`) && !source.includes(`'${id}'`), `src/${file} mentions ${id}; read it from the data instead`);
  }
});
