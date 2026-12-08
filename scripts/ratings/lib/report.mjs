// Validation report: collects errors (block the commit), warnings (committed, listed) and
// per-event summaries, then renders Markdown.

export function createReport() {
  const errors = [];
  const warnings = [];
  const events = [];
  const summaries = [];
  return {
    summary: (heading, content) => summaries.push({ heading, ...content }),
    summaries,
    error: (scope, message, details) => errors.push({ scope, message, details }),
    warn: (scope, message, details) => warnings.push({ scope, message, details }),
    event: (summary) => events.push(summary),
    errors,
    warnings,
    events,
    get ok() {
      return errors.length === 0;
    },
  };
}

const list = (items, max = 25) => {
  const shown = items.slice(0, max).map((x) => `  - ${x}`);
  if (items.length > max) shown.push(`  - …and ${items.length - max} more`);
  return shown.join("\n");
};

export function renderReport(report, { title = "Ratings data validation", generatedAt = new Date().toISOString() } = {}) {
  const out = [`# ${title}`, "", `Generated ${generatedAt}`, ""];
  out.push(
    report.ok
      ? `**Result: PASS** (${report.warnings.length} warning(s)). Data was committed.`
      : `**Result: FAIL** (${report.errors.length} error(s), ${report.warnings.length} warning(s)). Nothing was committed.`,
    "",
  );

  const section = (heading, entries) => {
    out.push(`## ${heading} (${entries.length})`, "");
    if (entries.length === 0) out.push("None.", "");
    for (const e of entries) {
      out.push(`- **${e.scope}**: ${e.message}`);
      if (e.details?.length) out.push(list(e.details));
    }
    out.push("");
  };
  section("Errors", report.errors);
  section("Warnings", report.warnings);

  for (const s of report.summaries ?? []) {
    out.push(`## ${s.heading}`, "");
    for (const line of s.lines ?? []) out.push(`- ${line}`);
    if (s.top?.length) {
      out.push("", "| # | Player | Rating | RD | Events |", "| ---: | --- | ---: | ---: | ---: |");
      s.top.forEach((p, i) => out.push(`| ${i + 1} | ${p.name} (${p.id}) | ${p.rating.toFixed(1)} | ${p.rd.toFixed(1)} | ${p.tournaments} |`));
    }
    out.push("");
  }

  out.push(`## Events (${report.events.length})`, "");
  out.push(
    "| Event | Start | Tier | Players | Matches | Excluded | Rounds (D1/Swiss/Cut) | Top cut | Day 2 | Teams |",
    "| --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |",
  );
  for (const e of report.events) {
    out.push(
      `| ${e.id} | ${e.start} | ${e.tier} | ${e.players} | ${e.matches} | ${e.excluded} | ${e.day1Rounds ?? "–"}/${e.swissRounds}/${e.rounds - e.swissRounds} | ${e.topCut} | ${e.day2 ?? "–"} | ${e.teams} |`,
    );
  }
  out.push("");
  return out.join("\n");
}
