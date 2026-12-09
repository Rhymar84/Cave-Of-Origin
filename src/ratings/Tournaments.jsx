import React, { useMemo, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { fmtChance, fmtDate, fmtPct, fmtRating, fmtRd, ordinal, record, rows, TIERS } from "./data.mjs";
import {
  Change, Failed, Loading, Mon, Pager, PasteButton, PlayerLink, Rating, TeamSprites, Versus, tournamentHref,
} from "./components.jsx";
import { useFiles } from "./data.mjs";

export function TournamentList({ tournaments }) {
  const [season, setSeason] = useState("");
  const [tier, setTier] = useState("");
  const list = tournaments.tournaments;
  const seasons = [...new Set(list.map((t) => t.season))].sort((a, b) => b - a);
  const shown = list.filter((t) => (!season || t.season === Number(season)) && (!tier || t.tier === tier));
  return (
    <section className="panel ratings-panel" aria-labelledby="tournaments-title">
      <div className="panel-head">
        <div>
          <h2 id="tournaments-title">Tournaments</h2>
          <p className="muted">Every rated Masters event: Regionals, Special Events, Internationals and Worlds.</p>
        </div>
        <div className="leaderboard-controls compact">
          <label className="sr-only" htmlFor="season">Season</label>
          <select id="season" value={season} onChange={(e) => setSeason(e.target.value)}>
            <option value="">All seasons</option>
            {seasons.map((s) => <option key={s} value={s}>{s} season</option>)}
          </select>
          <label className="sr-only" htmlFor="tier">Event type</label>
          <select id="tier" value={tier} onChange={(e) => setTier(e.target.value)}>
            <option value="">All event types</option>
            {Object.entries(TIERS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
      </div>
      <div className="table-scroll">
        <table className="ratings-table">
          <thead>
            <tr><th>Date</th><th>Tournament</th><th>Type</th><th className="num">Players</th><th>Winner</th><th className="num" title="The winner’s rating after the event">Winner rating</th></tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.id}>
                <td className="nowrap muted">{fmtDate(t.start, t.end)}</td>
                <td><a href={tournamentHref(t.id)}>{t.name}</a></td>
                <td><span className={`tier tier-${t.tier}`}>{TIERS[t.tier]}</span></td>
                <td className="num">{t.attendance.toLocaleString("en-GB")}</td>
                <td>{t.winnerId ? <PlayerLink id={t.winnerId} people={tournaments.people} /> : <span className="muted">–</span>}</td>
                <td className="num">{t.winnerRating == null ? <span className="muted">–</span> : <Rating value={t.winnerRating} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pagination"><span>{shown.length} tournaments</span></div>
    </section>
  );
}

const PAGE = 50;

export function TournamentPage({ id, manifest }) {
  const { data, error } = useFiles(`tournaments/${id}.json`);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const standings = useMemo(() => (data ? rows(data[0].standings) : []), [data]);
  if (error) return <Failed error={error} what="this tournament" />;
  if (!data) return <Loading what="tournament" />;
  const [file] = data;
  const t = file.tournament;
  const people = file.people;
  const q = query.trim().toLowerCase();
  const shown = q ? standings.filter((s) => people[s.playerId][0].toLowerCase().includes(q)) : standings;
  const pages = Math.ceil(shown.length / PAGE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const usage = rows({ rows: file.pokemon.rows }, manifest.columns.usage).slice(0, 12);
  const topShare = Math.max(...usage.map((u) => u.share), 1);
  const topCut = standings.filter((s) => s.topCut && file.topCutTeams[s.playerId]);

  return (
    <>
      <section className="page-heading ratings-heading">
        <div>
          <div className="eyebrow">{TIERS[t.tier].toUpperCase()} · {t.season} SEASON</div>
          <h1>{t.name}</h1>
          <p>
            {fmtDate(t.start, t.end)} · {t.attendance.toLocaleString("en-GB")} Masters players · {t.swissRounds} Swiss rounds
            {t.day1Rounds ? ` (day 2 after round ${t.day1Rounds})` : ""}
            {t.topCutSize ? ` · ${t.topCutSize} players made top cut` : ""}
          </p>
        </div>
        {t.rk9Id && (
          <a className="button" href={`https://rk9.gg/tournament/${t.rk9Id}`} target="_blank" rel="noreferrer">
            RK9 page <ExternalLink size={13} />
          </a>
        )}
      </section>

      <div className="highlight-grid">
        <Highlight
          title="Biggest upset"
          aside={file.biggestUpset && <Versus mine={file.biggestUpset.winnerRating} theirs={file.biggestUpset.loserRating} won />}
        >
          {file.biggestUpset ? (
            <>
              <p><PlayerLink id={file.biggestUpset.winnerId} people={people} /> beat <PlayerLink id={file.biggestUpset.loserId} people={people} /></p>
              <p className="muted">
                {fmtChance(file.biggestUpset.expected)} win probability · {file.biggestUpset.phase === "T" ? "top cut " : ""}round {file.biggestUpset.round}
              </p>
            </>
          ) : <p className="muted">No decided matches between established players.</p>}
        </Highlight>
        <Highlight title="Biggest overperformance">
          <Performance entry={file.overperformer} people={people} />
        </Highlight>
        <Highlight title="Biggest underperformance">
          <Performance entry={file.underperformer} people={people} />
        </Highlight>
      </div>

      <div className="tournament-grid">
        <section className="panel" aria-labelledby="usage-title">
          <h3 id="usage-title" className="card-label">Most used Pokémon <span className="muted">{file.pokemon.teams} team sheets</span></h3>
          {usage.length === 0 ? <p className="muted">No team sheets were published for this event.</p> : (
            <ol className="usage-bars">
              {usage.map((u) => (
                <li key={u.species}>
                  <Mon species={u.species} size={36} />
                  <span className="usage-name">{u.species}</span>
                  <span className="usage-bar" aria-hidden="true"><span style={{ width: `${(100 * u.share) / topShare}%` }} /></span>
                  <span className="num"><strong>{fmtPct(u.share)}</strong></span>
                  <span className="num muted" title="Win % of players who brought it">{u.winPct == null ? "–" : `${fmtPct(u.winPct)} W`}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="panel" aria-labelledby="topcut-title">
          <h3 id="topcut-title" className="card-label">Top cut teams</h3>
          {topCut.length === 0 ? <p className="muted">No top cut team sheets.</p> : (
            <ol className="topcut-list">
              {topCut.map((s) => (
                <li key={s.playerId}>
                  <span className="placing">{ordinal(s.placing)}</span>
                  <PlayerLink id={s.playerId} people={people} />
                  <TeamSprites team={file.topCutTeams[s.playerId]} size={36} items={false} />
                  <PasteButton team={file.topCutTeams[s.playerId]} title={`${people[s.playerId][0]} · ${t.name}`} author={people[s.playerId][0]} />
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="panel ratings-panel" aria-labelledby="standings-title">
        <div className="panel-head">
          <div>
            <h2 id="standings-title">Standings</h2>
            <p className="muted">Ratings are as they stood before the event. Expected placing ranks players by that rating.</p>
          </div>
          <label className="search-input standings-search">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Search standings</span>
            <input type="search" value={query} placeholder="Search players" onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
          </label>
        </div>
        <div className="table-scroll">
          <table className="ratings-table">
            <thead>
              <tr>
                <th className="num">Place</th><th>Player</th><th className="num">W–L</th><th className="num">Rating before</th>
                <th className="num">Rating gain</th><th className="num">Expected</th><th className="num" title="Positive: finished better than the rating predicted">Performance</th><th>Made</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(current * PAGE, current * PAGE + PAGE).map((s) => (
                <tr key={s.playerId}>
                  <td className="num">{s.placing ?? "–"}</td>
                  <td><PlayerLink id={s.playerId} people={people} /></td>
                  <td className="num">{record(s.wins, s.losses, s.ties)}</td>
                  <td className="num"><Rating value={s.ratingBefore} /> <span className="rd">{fmtRd(s.rdBefore)}</span></td>
                  <td className="num"><Change value={s.change} /></td>
                  <td className="num">{s.expectedPlacing == null ? "–" : ordinal(Math.round(s.expectedPlacing))}</td>
                  <td className="num">{s.performance == null ? "–" : <span className={`change ${s.performance > 0 ? "up" : s.performance < 0 ? "down" : ""}`}>{s.performance > 0 ? "+" : ""}{s.performance.toFixed(2)}</span>}</td>
                  <td className="badges">
                    {s.topCut ? <span className="tag accent">Top cut</span> : s.day2 ? <span className="tag">Day 2</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={current} pages={pages} total={shown.length} label="players" onPage={setPage} />
      </section>
    </>
  );
}

function Highlight({ title, aside, children }) {
  return (
    <section className="panel highlight">
      <div className="matchup-head">
        <h3 className="card-label">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Performance({ entry, people }) {
  if (!entry) return <p className="muted">Not enough rated players.</p>;
  return (
    <>
      <p><PlayerLink id={entry.playerId} people={people} /></p>
      <p className="muted">
        Expected {ordinal(Math.round(entry.expectedPlacing))}, finished {ordinal(entry.placing)} · rated <strong className="rating-num">{fmtRating(entry.ratingBefore)}</strong>
      </p>
    </>
  );
}
