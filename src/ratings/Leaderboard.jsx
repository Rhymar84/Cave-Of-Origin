import React, { useMemo, useState } from "react";
import { ArrowDown, Search } from "lucide-react";
import { countryName, fmtPct, fmtRating, fmtRd, record } from "./data.mjs";
import { Flag, Pager, playerHref } from "./components.jsx";

const PAGE = 50;
const SORTS = {
  rating: { label: "Rating", value: (p) => p.rating },
  peak: { label: "Peak", value: (p) => p.peak },
  winPct: { label: "Win %", value: (p) => p.winPct },
  events: { label: "Events", value: (p) => p.events },
};
const fold = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function Leaderboard({ players, manifest }) {
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("");
  const [provisional, setProvisional] = useState(false);
  const [sort, setSort] = useState("rating");
  const [page, setPage] = useState(0);

  const rated = useMemo(
    () => players
      .filter((p) => p.rating != null)
      .map((p) => ({ ...p, winPct: p.wins + p.losses + p.ties ? (100 * (p.wins + 0.5 * p.ties)) / (p.wins + p.losses + p.ties) : null })),
    [players],
  );
  const countries = useMemo(
    () => [...new Set(rated.map((p) => p.country).filter(Boolean))]
      .map((c) => [c, countryName(c)])
      .sort((a, b) => a[1].localeCompare(b[1])),
    [rated],
  );
  const shown = useMemo(() => {
    const q = fold(query.trim());
    const value = SORTS[sort].value;
    return rated
      .filter((p) => (provisional || p.rank != null) && (!country || p.country === country) && (!q || fold(p.name).includes(q)))
      .sort((a, b) => (value(b) ?? -Infinity) - (value(a) ?? -Infinity) || b.rating - a.rating || a.id.localeCompare(b.id));
  }, [rated, query, country, provisional, sort]);

  const pages = Math.ceil(shown.length / PAGE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const update = (fn) => (value) => {
    fn(value);
    setPage(0);
  };

  return (
    <section className="panel ratings-panel" aria-labelledby="leaderboard-title">
      <div className="panel-head">
        <div>
          <h2 id="leaderboard-title">Leaderboard</h2>
          <p className="muted">
            Glicko-2 rating for VGC Masters. Players with a rating deviation (RD) above {manifest.leaderboard.maxRd} are
            provisional: they haven’t played enough recently for a reliable rating.
          </p>
        </div>
      </div>
      <div className="leaderboard-controls">
        <label className="search-input">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search players</span>
          <input value={query} onChange={(e) => update(setQuery)(e.target.value)} placeholder="Search players" type="search" />
        </label>
        <label className="sr-only" htmlFor="country">Country</label>
        <select id="country" value={country} onChange={(e) => update(setCountry)(e.target.value)}>
          <option value="">All countries</option>
          {countries.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
        <label className="check-label">
          <input type="checkbox" checked={provisional} onChange={(e) => update(setProvisional)(e.target.checked)} />
          Show provisional players
        </label>
      </div>
      <div className="table-scroll">
        <table className="ratings-table leaderboard-table">
          <thead>
            <tr>
              <th className="num">Rank</th>
              <th>Player</th>
              {Object.entries(SORTS).map(([key, s]) => (
                <th key={key} className="num" aria-sort={sort === key ? "descending" : "none"}>
                  <button className={sort === key ? "sorted" : ""} onClick={() => update(setSort)(key)}>
                    {s.label}
                    {sort === key && <ArrowDown size={12} aria-hidden="true" />}
                  </button>
                </th>
              ))}
              <th className="num">W–L</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(current * PAGE, current * PAGE + PAGE).map((p) => (
              <tr key={p.id}>
                <td className="num rank">{p.rank ?? <span className="provisional-tag" title={`RD ${Math.round(p.rd)} is above ${manifest.leaderboard.maxRd}`}>Prov.</span>}</td>
                <td>
                  <a className="player-link" href={playerHref(p.id)}>
                    <Flag country={p.country} />
                    <span>{p.name}</span>
                  </a>
                </td>
                <td className="num">
                  <strong className="rating-num">{fmtRating(p.rating)}</strong> <span className="rd">{fmtRd(p.rd)}</span>
                </td>
                <td className="num"><strong className="rating-num">{fmtRating(p.peak)}</strong></td>
                <td className="num">{fmtPct(p.winPct)}</td>
                <td className="num">{p.events}</td>
                <td className="num">{record(p.wins, p.losses, p.ties)}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={7} className="empty-row">No players match. {!provisional && "Try including provisional players."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager page={current} pages={pages} total={shown.length} label={provisional ? "rated players" : "ranked players"} onPage={setPage} />
    </section>
  );
}
