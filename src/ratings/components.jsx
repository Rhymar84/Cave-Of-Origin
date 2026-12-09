import React, { createContext, useContext, useState } from "react";
import { ChevronLeft, ChevronRight, ClipboardList, ExternalLink, LoaderCircle } from "lucide-react";
import { countryName, fmtRating, flagUrl, showdownText, spriteUrl } from "./data.mjs";

/** pokemon.json: { species: { name: [spriteId, dexNumber] }, items: { name: spriteIndex } } */
export const PokemonData = createContext({ species: {}, items: {} });

export const playerHref = (id) => `#/player/${id}`;
export const tournamentHref = (id) => `#/tournament/${id}`;

export function Flag({ country }) {
  const [failed, setFailed] = useState(false);
  if (!country) return <span className="flag flag-none" title="Unknown country" />;
  const name = countryName(country);
  return failed ? (
    <span className="flag flag-text" title={name}>{country}</span>
  ) : (
    <img className="flag" src={flagUrl(country)} alt={name} title={name} width="20" height="15" loading="lazy" onError={() => setFailed(true)} />
  );
}

/** A player from a file's `people` map ({ id: [name, country] }). */
export function PlayerLink({ id, people, flag = true }) {
  const [name, country] = people?.[id] ?? [id, null];
  return (
    <a className="player-link" href={playerHref(id)}>
      {flag && <Flag country={country} />}
      <span>{name}</span>
    </a>
  );
}

export function TournamentLink({ id, tournaments, short = false }) {
  const t = tournaments?.get(id);
  return <a href={tournamentHref(id)}>{t ? (short ? shortName(t) : t.name) : id}</a>;
}

/**
 * "2026 Pokémon VGC World Championship" -> "Worlds 2026"; others keep their city. Uses the
 * season year, as the official names do (Louisville in Dec 2026 is a 2027 event).
 */
export function shortName(t) {
  const year = t.season;
  if (t.tier === "worlds") return `Worlds ${t.season}`;
  const name = t.name
    .replace(/^\d{4}\s*/, "")
    .replace(/Pok[eé]mon\s*/gi, "")
    .replace(/\b(VGC|Video Game Championships?|Championships?)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return /\d{4}/.test(name) ? name : `${name} ${year}`;
}

export function Mon({ species, item, size = 40, showItem = false }) {
  const data = useContext(PokemonData);
  const [failed, setFailed] = useState(false);
  const sprite = data.species[species]?.[0];
  const itemIndex = item != null ? data.items[item] : undefined;
  const label = item ? `${species} @ ${item}` : species;
  return (
    <span className="mon" title={label} style={{ "--mon-size": `${size}px` }}>
      {sprite && !failed ? (
        <img src={spriteUrl(sprite)} alt={species} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="mon-missing" aria-label={species}>{species.slice(0, 3)}</span>
      )}
      {showItem && itemIndex != null && (
        <span
          className="item-sprite mon-item"
          aria-hidden="true"
          style={{ backgroundPosition: `-${(itemIndex % 16) * 24}px -${Math.floor(itemIndex / 16) * 24}px` }}
        />
      )}
    </span>
  );
}

/** Team rows -> sprite strip. */
export function TeamSprites({ team, size = 40, items = true }) {
  if (!team?.length) return <span className="muted">No team sheet</span>;
  return (
    <span className="team-sprites">
      {team.map(([species, item], i) => (
        <Mon key={i} species={species} item={item} size={size} showItem={items} />
      ))}
    </span>
  );
}

/** Full team sheet: sprite, item, ability, Tera, nature and moves per slot. */
export function TeamSheet({ team }) {
  return (
    <div className="team-sheet">
      {team.map(([species, item, ability, nature, tera, moves], i) => (
        <div className="team-sheet-mon" key={i}>
          <Mon species={species} item={item} size={56} showItem />
          <div>
            <strong>{species}</strong>
            <span className="muted">{[item, ability].filter(Boolean).join(" · ")}</span>
            <span className="muted">{[tera && `Tera ${tera}`, nature && `${nature}`].filter(Boolean).join(" · ")}</span>
            <ul>{(moves ?? []).map((m) => <li key={m}>{m}</li>)}</ul>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Opens the team on PokéPaste. pokepast.es has no API for links, so like other community sites
 * this posts the Showdown text to its create form in a new tab.
 */
export function PasteButton({ team, title, author }) {
  return (
    <form method="post" action="https://pokepast.es/create" target="_blank" className="paste-form">
      <input type="hidden" name="paste" value={showdownText(team)} />
      <input type="hidden" name="title" value={title} />
      <input type="hidden" name="author" value={author} />
      <input type="hidden" name="notes" value="Open team sheet (no EVs). Shared from Cave of Origin." />
      <button className="button" type="submit">
        <ClipboardList size={15} /> PokéPaste <ExternalLink size={12} />
      </button>
    </form>
  );
}

export function Pager({ page, pages, total, label, onPage }) {
  if (pages <= 1) return <div className="pagination"><span>{total.toLocaleString("en-GB")} {label}</span></div>;
  return (
    <div className="pagination">
      <span>{total.toLocaleString("en-GB")} {label}</span>
      <div>
        <button className="icon-button" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={16} />
        </button>
        <span>Page {page + 1} of {pages}</span>
        <button className="icon-button" aria-label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function Loading({ what = "ratings" }) {
  return (
    <div className="ratings-state" role="status">
      <LoaderCircle className="spin" size={22} />
      <span>Loading {what}…</span>
    </div>
  );
}

export function Failed({ error, what = "this page" }) {
  return (
    <div className="ratings-state" role="alert">
      <strong>{error?.message === "not-found" ? "Not found" : `Couldn’t load ${what}`}</strong>
      <span className="muted">
        {error?.message === "not-found" ? "This link doesn’t match any player or tournament." : "Check your connection and try again."}
      </span>
    </div>
  );
}

export function Stat({ label, value, detail, title }) {
  return (
    <div className="stat-tile" title={title}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {detail && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

export function Result({ result }) {
  const text = { W: "Win", L: "Loss", T: "Tie" }[result];
  return <span className={`result result-${result}`} aria-label={text} title={text}>{result}</span>;
}

/** A rating number, in bold. */
export function Rating({ value }) {
  return <strong className="rating-num">{fmtRating(value)}</strong>;
}

/**
 * "1,100 vs 1,400" and the gap ("(+300)", opponent minus own rating): the two ratings behind an upset or loss,
 * from the first-named side. Green when that side won, red when it lost. Without `mine`, just
 * the opponent's rating.
 */
export function Versus({ mine, theirs, won, className = "" }) {
  const tone = won ? "versus-win" : "versus-loss";
  if (mine == null) return <span className={`versus ${tone} ${className}`}><span className="versus-pair">{fmtRating(theirs)}</span></span>;
  const gap = Math.round(theirs) - Math.round(mine);
  // Opponent minus own rating: + means they were rated higher.
  const note = `(${gap > 0 ? "+" : gap < 0 ? "−" : "±"}${Math.abs(gap).toLocaleString("en-GB")})`;
  return (
    <span className={`versus ${tone} ${className}`}>
      <span className="versus-pair" title="Ratings going into the event">
        {fmtRating(mine)} <span className="versus-vs">vs</span> {fmtRating(theirs)}
      </span>
      <span className="versus-gap" title={gap >= 0 ? "Opponent rated this much higher" : "Opponent rated this much lower"}>{note}</span>
    </span>
  );
}

/** Rating change with sign, coloured by direction (text also carries the sign). */
export function Change({ value }) {
  if (value == null) return <span className="muted">–</span>;
  const cls = value > 0.05 ? "up" : value < -0.05 ? "down" : "";
  return <span className={`change ${cls}`}>{value > 0 ? "+" : value < 0 ? "−" : "±"}{Math.abs(value).toFixed(1)}</span>;
}
