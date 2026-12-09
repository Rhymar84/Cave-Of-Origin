// The ratings app shell: routes, shared data and the About modal. main.jsx mounts it; the page
// smoke tests (tests/ratings-pages.test.mjs) render it on the server.
import React, { useEffect, useMemo, useState } from "react";
import { CalendarDays, CircleHelp, ListOrdered, Medal } from "lucide-react";
import { Brand, SITE_NAME } from "../Brand.jsx";
import { ThemeSelector } from "../ThemeSelector.jsx";
import { IconButton, Modal } from "../common.jsx";
import { fmtDate, rows, useFiles } from "./data.mjs";
import { Failed, Loading, PokemonData } from "./components.jsx";
import { Leaderboard } from "./Leaderboard.jsx";
import { Records } from "./Records.jsx";
import { TournamentList, TournamentPage } from "./Tournaments.jsx";
import { PlayerPage } from "./Player.jsx";

const TABS = [
  ["", "Leaderboard", ListOrdered],
  ["records", "Records", Medal],
  ["tournaments", "Tournaments", CalendarDays],
];

/** "#/player/p000002" -> { view: "player", id: "p000002" } */
// For the page smoke tests.
export { preload } from "./data.mjs";
export { EventRow, profileEvents } from "./Player.jsx";
export { PokemonData } from "./components.jsx";

export function parseRoute(hash) {
  const [view = "", id = null] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  return { view, id };
}

function useRoute() {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

export function App() {
  const route = useRoute();
  const [about, setAbout] = useState(false);
  const { data, error } = useFiles("manifest.json", "players.json", "tournaments.json", "records.json", "pokemon.json");
  const ready = useMemo(() => {
    if (!data) return null;
    const [manifest, playersFile, tournaments, records, pokemon] = data;
    const players = rows(playersFile, manifest.columns.players);
    return {
      manifest, players, tournaments, records, pokemon,
      index: new Map(players.map((p) => [p.id, p])),
      tournamentMap: new Map(tournaments.tournaments.map((t) => [t.id, t])),
    };
  }, [data]);

  const tab = ["player", "tournament"].includes(route.view) ? null : route.view;
  useEffect(() => {
    if (!ready) return;
    const name = route.view === "player" ? ready.index.get(route.id)?.name
      : route.view === "tournament" ? ready.tournamentMap.get(route.id)?.name
      : TABS.find(([id]) => id === route.view)?.[1];
    document.title = `${name ? `${name} · ` : ""}Player Ratings · ${SITE_NAME}`;
  }, [ready, route]);

  let body;
  if (error) body = <Failed error={error} what="the ratings" />;
  else if (!ready) body = <Loading />;
  else if (route.view === "player") body = <PlayerPage key={route.id} id={route.id} manifest={ready.manifest} index={ready.index} tournaments={ready.tournamentMap} />;
  else if (route.view === "tournament") body = <TournamentPage key={route.id} id={route.id} manifest={ready.manifest} />;
  else {
    body = (
      <>
        <section className="page-heading ratings-heading">
          <div>
            <div className="eyebrow">VGC MASTERS · GLICKO-2</div>
            <h1>Player Ratings <span className="beta-label">2024 SEASON ONWARDS</span></h1>
            <p>
              {ready.manifest.counts.tournaments} Regionals, Special Events, Internationals and Worlds ·{" "}
              {ready.manifest.counts.matches.toLocaleString("en-GB")} matches · ratings as of the week of{" "}
              {fmtDate(ready.manifest.asOf.weekStart)}
            </p>
          </div>
          <button className="button" onClick={() => setAbout(true)}><CircleHelp size={16} /> How ratings work</button>
        </section>
        {route.view === "records" ? (
          <Records records={ready.records} tournaments={ready.tournamentMap} manifest={ready.manifest} />
        ) : route.view === "tournaments" ? (
          <TournamentList tournaments={ready.tournaments} />
        ) : (
          <Leaderboard players={ready.players} manifest={ready.manifest} />
        )}
      </>
    );
  }

  return (
    <PokemonData.Provider value={ready?.pokemon ?? { species: {}, items: {} }}>
      <header className="app-header">
        <Brand />
        <nav className="main-nav" aria-label="Player ratings">
          {TABS.map(([id, label, Icon]) => (
            <a key={id} href={`#/${id}`} className={tab === id ? "active" : ""} aria-current={tab === id ? "page" : undefined}>
              <Icon size={17} />
              <span>{label}</span>
            </a>
          ))}
        </nav>
        <div className="header-right">
          <ThemeSelector />
          <IconButton label="How ratings work" onClick={() => setAbout(true)}><CircleHelp size={20} /></IconButton>
        </div>
      </header>
      <main className="ratings-main">
        {body}
        <footer className="app-footer">
          <span>Results from RK9 via pokedata.ovh</span>
          <span>Unofficial Pokémon fan project</span>
        </footer>
      </main>
      {about && ready && <About manifest={ready.manifest} onClose={() => setAbout(false)} />}
    </PokemonData.Provider>
  );
}

function About({ manifest, onClose }) {
  const p = manifest.algorithm.params;
  return (
    <Modal title="How ratings work" onClose={onClose}>
      <div className="about-content">
        <p>
          Every Masters match at a Regional, Special Event, International or World Championship since the 2024 season
          is rated with <strong>Glicko-2</strong>. Each player has a rating, a rating deviation (RD: how uncertain the
          rating is) and a volatility.
        </p>
        <h3>Rating weeks</h3>
        <p>
          Results are grouped by calendar week. Every match in a week is scored against both players’ ratings from
          the start of that week, and everyone is updated together afterwards. Players who don’t compete keep their
          rating, but their RD grows each week. New players start at {p.initialRating} with an RD of {p.initialRd}.
        </p>
        <h3>The leaderboard</h3>
        <p>
          Only players with an RD of {manifest.leaderboard.maxRd} or less are ranked. Everyone else is provisional:
          new players need about three events, and players inactive for about a year drop off until they play again.
        </p>
        <h3>What counts</h3>
        <p>
          Played best-of-3 matches only. Byes, no-shows, drops and results the two players’ records disagree on are
          left out of ratings and W–L. Ratings run across every regulation and game.
        </p>
        <p className="help">
          Data: RK9 pairings and open team sheets, mirrored by{" "}
          <a href="https://www.pokedata.ovh" target="_blank" rel="noreferrer">pokedata.ovh</a>. Sprites from Pokémon
          Showdown. Flags from flagcdn.com. Not affiliated with Nintendo, Game Freak, Creatures or The Pokémon Company.
        </p>
      </div>
    </Modal>
  );
}

