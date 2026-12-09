import React, { useMemo, useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { countryName, fmtChance, fmtDate, fmtPct, fmtRating, fmtRd, ordinal, record, rows, useFiles, zip } from "./data.mjs";
import {
  Change, Failed, Flag, Loading, Mon, PasteButton, PlayerLink, Rating, Result, Stat, TeamSheet, TeamSprites, TournamentLink, Versus, shortName,
} from "./components.jsx";
import { RatingChart } from "./RatingChart.jsx";

export function PlayerPage({ id, manifest, index, tournaments }) {
  const { data, error } = useFiles(`players/${id}.json`);
  if (error) return <Failed error={error} what="this player" />;
  if (!data) return <Loading what="player" />;
  return <Profile profile={data[0]} current={index.get(id)} manifest={manifest} tournaments={tournaments} />;
}

/** A profile's event rows (newest first) as objects, with rounds and tournament info. */
export function profileEvents(profile, manifest, tournaments) {
  return profile.events.map((row) => {
    const e = zip(manifest.columns.events, row);
    return { ...e, rounds: e.rounds.map((r) => zip(manifest.columns.rounds, r)), info: tournaments.get(e.tournamentId) };
  });
}

function Profile({ profile, current, manifest, tournaments }) {
  const events = useMemo(() => profileEvents(profile, manifest, tournaments), [profile, manifest, tournaments]);
  const s = profile.summary;
  const people = profile.people;
  const maxRd = manifest.leaderboard.maxRd;
  const provisional = current?.rank == null;

  return (
    <>
      <section className="page-heading ratings-heading player-heading">
        <div>
          <div className="eyebrow">PLAYER PROFILE · {countryName(profile.country).toUpperCase()}</div>
          <h1><Flag country={profile.country} />{profile.name}</h1>
          <p>
            {s.events} {s.events === 1 ? "event" : "events"} · {record(s.wins, s.losses, s.ties)} in rated games
            {events.length > 0 && ` · last played ${events[0].info ? shortName(events[0].info) : events[0].tournamentId}`}
          </p>
        </div>
        <div className="rating-badge">
          <span className="stat-label">Rating</span>
          <strong>{fmtRating(current?.rating)}</strong>
          <span className="rd">{fmtRd(current?.rd)} RD</span>
          {current?.rating != null && (
            provisional
              ? <span className="tag" title={`RD above ${maxRd}: not enough recent games for a reliable rating`}>Provisional</span>
              : <span className="tag accent">Rank #{current.rank}</span>
          )}
        </div>
      </section>

      {events.some((e) => e.rating != null) && (
        <section className="panel" aria-labelledby="history-chart-title">
          <h3 id="history-chart-title" className="card-label">Rating history <span className="muted">after each event · shaded band ±1 RD</span></h3>
          <RatingChart events={[...events].reverse()} tournaments={tournaments} />
        </section>
      )}

      <div className="stat-grid">
        <Stat label="Rated games" value={s.ratedMatches} detail={`${record(s.wins, s.losses, s.ties)} · ${fmtPct(s.winPct)}`} />
        <Stat label="Peak rating" value={fmtRating(s.peak?.rating)} detail={s.peak && <>after <TournamentLink id={s.peak.tournamentId} tournaments={tournaments} short />{s.peak.provisional ? " (provisional)" : ""}</>} />
        <Stat label="Percentile" value={current?.percentile == null ? "–" : `${current.percentile.toFixed(1)}`} detail="of all rated players" />
        <Stat label="Day 2s" value={s.day2.count} detail={s.day2.of ? `${fmtPct(s.day2.pct)} of ${s.day2.of} events with a day 2` : "No events with a day 2"} />
        <Stat label="Top cuts" value={s.topCut.count} detail={`${fmtPct(s.topCut.pct)} of ${s.topCut.of} events`} />
        <Stat
          label="Best finish"
          value={s.bestFinish ? ordinal(s.bestFinish.placing) : "–"}
          detail={s.bestFinish && <>of {s.bestFinish.of} · <TournamentLink id={s.bestFinish.tournamentId} tournaments={tournaments} short /></>}
        />
        <Stat label="Average finish" value={s.averageFinish == null ? "–" : ordinal(Math.round(s.averageFinish))} detail="mean placing" />
        <Stat label="Longest win streak" value={s.longestWinStreak?.length ?? 0} detail={streakDetail(s.longestWinStreak, tournaments)} />
        <Stat label="Longest loss streak" value={s.longestLossStreak?.length ?? 0} detail={streakDetail(s.longestLossStreak, tournaments)} />
      </div>

      <h2 className="section-title">Matchups</h2>
      <div className="matchup-grid">
        <Meeting title="Strongest opponent beaten" m={profile.matchups.strongestBeaten} people={people} tournaments={tournaments} won />
        <Meeting title="Biggest upset" m={profile.matchups.biggestUpset} people={people} tournaments={tournaments} won gap />
        <Meeting title="Toughest loss" m={profile.matchups.toughestLoss} people={people} tournaments={tournaments} gap />
        <HeadToHead title="Biggest rival" h={profile.matchups.biggestRival} people={people} min={manifest.minimums.headToHeadMatches} />
        <HeadToHead title="Best head-to-head" h={profile.matchups.bestHeadToHead} people={people} min={manifest.minimums.headToHeadMatches} />
      </div>

      <PokemonSection pokemon={profile.pokemon} manifest={manifest} />

      <h2 className="section-title">Tournament history</h2>
      <div className="history-list">
        {events.map((e) => <EventRow key={e.tournamentId} e={e} profile={profile} />)}
      </div>
    </>
  );
}

function streakDetail(streak, tournaments) {
  if (!streak) return "none yet";
  return (
    <>
      <TournamentLink id={streak.from} tournaments={tournaments} short />
      {streak.to !== streak.from && <> → <TournamentLink id={streak.to} tournaments={tournaments} short /></>}
      {streak.ongoing && " · ongoing"}
    </>
  );
}

function Meeting({ title, m, people, tournaments, won = false, gap = false }) {
  return (
    <section className="panel matchup-card">
      <div className="matchup-head">
        <h3 className="card-label">{title}</h3>
        {m && <Versus mine={gap ? m.rating : null} theirs={m.opponentRating} won={won} />}
      </div>
      {m ? (
        <>
          <p><PlayerLink id={m.opponentId} people={people} /></p>
          <p className="muted">
            {gap ? `${fmtChance(m.expected)} win probability · ` : ""}<TournamentLink id={m.tournamentId} tournaments={tournaments} short />, {m.phase === "T" ? "top cut " : ""}round {m.round}
          </p>
        </>
      ) : <p className="muted">None between established players yet.</p>}
    </section>
  );
}

function HeadToHead({ title, h, people, min }) {
  return (
    <section className="panel matchup-card">
      <div className="matchup-head"><h3 className="card-label">{title}</h3></div>
      {h ? (
        <>
          <p><PlayerLink id={h.opponentId} people={people} /></p>
          <p className="muted">{record(h.wins, h.losses, h.ties)} · {fmtPct(h.winPct)}</p>
        </>
      ) : <p className="muted">No opponent met {min}+ times.</p>}
    </section>
  );
}

function PokemonSection({ pokemon, manifest }) {
  const [all, setAll] = useState(false);
  const table = rows({ rows: pokemon.rows }, manifest.columns.pokemon);
  const min = manifest.minimums.pokemonEvents;
  const find = (species) => table.find((p) => p.species === species);
  const pick = (label, species, note, empty = `Needs a Pokémon brought to ${min}+ events`, title) => (
    <div className="panel pokemon-pick" title={title}>
      <span className="stat-label">{label}</span>
      {species ? (
        <>
          <Mon species={species} size={64} />
          <strong>{species}</strong>
          <span className="muted">{note(find(species))}</span>
        </>
      ) : <span className="muted">{empty}</span>}
    </div>
  );
  const vs = (x) => () => `${fmtPct(x.winPct)} wins against · ${record(x.wins, x.losses, x.ties)}`;
  const faced = `Needs a Pokémon faced in ${manifest.minimums.opposingMatches}+ games`;
  return (
    <>
      <h2 className="section-title">Pokémon <span className="muted">from {pokemon.teamsKnown} team {pokemon.teamsKnown === 1 ? "sheet" : "sheets"}</span></h2>
      {table.length === 0 ? <p className="muted">No team sheets were published for this player’s events.</p> : (
        <div className="pokemon-layout">
          <div className="pokemon-picks">
            {pick("Favourite", pokemon.favourite, (p) => `${p.events} events`)}
            {pick("Best", pokemon.best, (p) => `${fmtPct(p.winPct)} wins · ${p.events} events`)}
            {pick("Worst", pokemon.worst, (p) => `${fmtPct(p.winPct)} wins · ${p.events} events`)}
            {pick("Nemesis", pokemon.nemesis?.species, pokemon.nemesis && vs(pokemon.nemesis), faced, "Lowest win % against, on opponents’ team sheets")}
            {pick("Free win", pokemon.freeWin?.species, pokemon.freeWin && vs(pokemon.freeWin), faced, "Highest win % against, on opponents’ team sheets")}
            {pick(
              "Unexplored",
              pokemon.unexplored?.species,
              () => `Used 0 times · appeared ${pokemon.unexplored.teams.toLocaleString("en-GB")} times at attended events`,
              "Never left out a common Pokémon",
              "The most used Pokémon at this player’s events that they have never brought",
            )}
          </div>
          <section className="panel">
            <h3 className="card-label">Top Pokémon <span className="muted">win % when brought</span></h3>
            <div className="table-scroll">
              <table className="ratings-table compact">
                <thead><tr><th>Pokémon</th><th className="num">Events</th><th className="num">W–L</th><th className="num">Win %</th></tr></thead>
                <tbody>
                  {(all ? table : table.slice(0, 10)).map((p) => (
                    <tr key={p.species}>
                      <td><span className="mon-cell"><Mon species={p.species} size={32} />{p.species}</span></td>
                      <td className="num">{p.events}</td>
                      <td className="num">{record(p.wins, p.losses, p.ties)}</td>
                      <td className="num">{fmtPct(p.winPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {table.length > 10 && (
              <button className="text-button show-more" onClick={() => setAll(!all)}>
                {all ? "Show top 10" : `Show all ${table.length}`}
              </button>
            )}
          </section>
        </div>
      )}
    </>
  );
}

export function EventRow({ e, profile, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const t = e.info;
  const panel = `event-${e.tournamentId}`;
  return (
    <section className={`history-item ${open ? "open" : ""}`}>
      <button className="history-summary" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        <span className="history-event">
          <strong>{t?.name ?? e.tournamentId}</strong>
          <span className="muted">{t ? fmtDate(t.start, t.end) : ""}</span>
        </span>
        <span className="history-place">
          <strong>{e.placing ? ordinal(e.placing) : "–"}</strong>
          <span className="muted">of {t?.attendance ?? "?"}</span>
        </span>
        <span className="history-record">
          {record(e.wins, e.losses, e.ties)}
          {e.topCut ? <span className="tag accent">Top cut</span> : e.day2 ? <span className="tag">Day 2</span> : null}
        </span>
        <span className="history-change"><Change value={e.change} /></span>
        <span className="history-team"><TeamSprites team={e.team} size={34} items={false} /></span>
        <ChevronDown className="history-chevron" size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="history-detail" id={panel}>
          <div className="history-facts">
            <span>Rating <Rating value={e.ratingBefore} /> → <Rating value={e.rating} /> <Change value={e.change} /></span>
            {e.expectedPlacing != null && <span>Expected {ordinal(Math.round(e.expectedPlacing))} by rating</span>}
            <span className="history-actions">
              <a className="button" href={`#/tournament/${e.tournamentId}`}>Standings</a>
              {e.teamlistUrl && <a className="button" href={e.teamlistUrl} target="_blank" rel="noreferrer">RK9 team list <ExternalLink size={12} /></a>}
              {e.team && <PasteButton team={e.team} title={`${profile.name} · ${t?.name ?? e.tournamentId}`} author={profile.name} />}
            </span>
          </div>
          {e.team && <TeamSheet team={e.team} />}
          <div className="table-scroll">
            <table className="ratings-table compact fit">
              <thead>
                <tr><th className="num">Round</th><th>Opponent</th><th className="num">Opponent rating</th><th className="num">Win chance</th><th>Result</th><th className="num">Rating gain</th></tr>
              </thead>
              <tbody>
                {e.rounds.map((r) => (
                  <tr key={`${r.round}-${r.opponentId}`} className={`row-${r.result}`}>
                    <td className="num">{r.phase === "T" ? <span title="Top cut">TC{r.round}</span> : r.round}</td>
                    <td><PlayerLink id={r.opponentId} people={profile.people} /></td>
                    <td className="num"><Rating value={r.opponentRating} /> <span className="rd">{fmtRd(r.opponentRd)}</span></td>
                    <td className="num">{fmtChance(r.expected)}</td>
                    <td><Result result={r.result} /></td>
                    <td className="num"><Change value={r.change} /></td>
                  </tr>
                ))}
                {e.rounds.length === 0 && <tr><td colSpan={6} className="empty-row">No rated games (byes or no-shows only).</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
