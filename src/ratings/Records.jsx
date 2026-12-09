import React from "react";
import { fmtChance, fmtRating } from "./data.mjs";
import { PlayerLink, TournamentLink, Versus } from "./components.jsx";

function Card({ title, caption, children }) {
  return (
    <section className="panel record-card">
      <h3 className="card-label">{title}</h3>
      {caption && <p className="muted record-caption">{caption}</p>}
      <ol className="record-list">{children}</ol>
    </section>
  );
}

export function Records({ records, tournaments, manifest }) {
  const people = records.people;
  const since = weekDate(manifest, records.risingSince);
  return (
    <div className="records-grid">
      <Card title="Biggest upsets" caption={`Lowest chance of winning, from both players’ ratings before the event. Both players established (RD ≤ ${manifest.leaderboard.maxRd}).`}>
        {records.upsets.map((u, i) => (
          <li key={i}>
            <div className="record-main record-pair">
              <span className="record-names">
                <PlayerLink id={u.winnerId} people={people} /> <span className="muted">beat</span> <PlayerLink id={u.loserId} people={people} />
              </span>
              <Versus mine={u.winnerRating} theirs={u.loserRating} won className="record-value" />
            </div>
            <div className="record-meta">
              <span><strong>{fmtChance(u.expected)}</strong> win probability</span>
              <span><TournamentLink id={u.tournamentId} tournaments={tournaments} short />, round {u.round}</span>
            </div>
          </li>
        ))}
      </Card>
      <Card title="Longest win streaks" caption="Consecutive match wins across events. A tie ends a streak.">
        {records.winStreaks.map((s) => (
          <li key={s.playerId}>
            <div className="record-main">
              <PlayerLink id={s.playerId} people={people} />
              <strong className="record-value">{s.length}</strong>
            </div>
            <div className="record-meta">
              <span>
                <TournamentLink id={s.from} tournaments={tournaments} short />
                {s.to !== s.from && <> → <TournamentLink id={s.to} tournaments={tournaments} short /></>}
              </span>
              {s.ongoing && <span className="tag">Ongoing</span>}
            </div>
          </li>
        ))}
      </Card>
      <Card title="Highest peaks" caption={`Highest rating reached while established (RD ≤ ${manifest.leaderboard.maxRd}).`}>
        {records.peaks.map((p) => (
          <li key={p.playerId}>
            <div className="record-main">
              <PlayerLink id={p.playerId} people={people} />
              <strong className="record-value">{fmtRating(p.rating)}</strong>
            </div>
            <div className="record-meta"><span>after <TournamentLink id={p.tournamentId} tournaments={tournaments} short /></span></div>
          </li>
        ))}
      </Card>
      <Card
        title="Rising stars"
        caption={`Biggest rating gain since ${since}. At least ${records.risingMinEvents} rated events in that time.`}
      >
        {records.risingStars.map((r) => (
          <li key={r.playerId}>
            <div className="record-main">
              <PlayerLink id={r.playerId} people={people} />
              <strong className="record-value change up">+{Math.round(r.gain)}</strong>
            </div>
            <div className="record-meta">
              <span><strong className="rating-num">{fmtRating(r.from)}</strong> → <strong className="rating-num">{fmtRating(r.to)}</strong></span>
              {r.debut && <span className="tag">Debut this year</span>}
            </div>
          </li>
        ))}
      </Card>
    </div>
  );
}

/** First day of a rating week, as a readable date. */
export function weekDate(manifest, period) {
  const step = (manifest.asOf.periodDays ?? 7) * 86_400_000;
  const anchor = Date.parse(`${manifest.asOf.weekStart}T00:00:00Z`) - manifest.asOf.period * step;
  return new Date(anchor + period * step).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
