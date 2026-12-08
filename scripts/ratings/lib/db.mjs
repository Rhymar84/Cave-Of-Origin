// SQLite schema for processed ratings data (built from raw snapshots; safe to delete).
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 2;

export const SCHEMA = `
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- meta keys: schema_version, algorithm, algorithm_params (JSON), latest_period,
-- latest_period_start (ratings are "as of" this week), leaderboard_max_rd

CREATE TABLE players (
  id                  TEXT PRIMARY KEY,   -- persistent, from data/ratings/players.json
  name                TEXT NOT NULL,      -- as on their most recent event
  country             TEXT,
  rating              REAL,               -- current rating; NULL if they never played a rated match
  rd                  REAL,               -- current RD, grown through inactive weeks up to latest_period
  volatility          REAL,
  provisional         INTEGER NOT NULL,   -- 1: RD above the leaderboard threshold (or unrated)
  rated_matches       INTEGER NOT NULL,
  rated_tournaments   INTEGER NOT NULL,
  first_period        INTEGER,
  last_period         INTEGER,            -- last week with a rated match
  peak_rating         REAL,               -- highest rating after any tournament
  peak_tournament_id  TEXT REFERENCES tournaments(id)
);

CREATE TABLE tournaments (
  id             TEXT PRIMARY KEY,        -- e.g. 2027-las-vegas-regional
  name           TEXT NOT NULL,
  start_date     TEXT NOT NULL,
  end_date       TEXT,
  season         INTEGER NOT NULL,
  tier           TEXT NOT NULL CHECK (tier IN ('regional','special','international','worlds')),
  attendance     INTEGER NOT NULL,        -- Masters entrants
  rounds         INTEGER NOT NULL,
  day1_rounds    INTEGER,                 -- NULL when the event had no day 2
  swiss_rounds   INTEGER NOT NULL,
  top_cut_size   INTEGER NOT NULL,
  rating_period  INTEGER NOT NULL,        -- week index from config.rating.periodAnchor
  source_feed    TEXT NOT NULL,
  source_id      TEXT NOT NULL,
  rk9_id         TEXT
);

-- Every best-of-3 actually played. Byes, no-shows and unmatched results are not matches.
CREATE TABLE matches (
  id             INTEGER PRIMARY KEY,
  tournament_id  TEXT NOT NULL REFERENCES tournaments(id),
  round          INTEGER NOT NULL,
  phase          TEXT NOT NULL CHECK (phase IN ('swiss','top_cut')),
  table_no       INTEGER,
  player1_id     TEXT NOT NULL REFERENCES players(id),
  player2_id     TEXT NOT NULL REFERENCES players(id),
  winner_id      TEXT REFERENCES players(id),   -- NULL = tie
  -- Ratings at the start of the week (frozen for the whole week), player 1's expected
  -- score from them, and each player's rating change from this match. Glicko-2's update
  -- is a sum over games, so a player's match changes add up to their tournament change.
  p1_rating      REAL NOT NULL,
  p1_rd          REAL NOT NULL,
  p2_rating      REAL NOT NULL,
  p2_rd          REAL NOT NULL,
  p1_expected    REAL NOT NULL,
  p1_change      REAL NOT NULL,
  p2_change      REAL NOT NULL,
  UNIQUE (tournament_id, round, player1_id, player2_id)
);

-- One row per player per tournament in which they played a rated match.
-- rating_before is the rating at the start of the week; rd_before includes inactive weeks.
CREATE TABLE rating_history (
  player_id          TEXT NOT NULL REFERENCES players(id),
  tournament_id      TEXT NOT NULL REFERENCES tournaments(id),
  rating_period      INTEGER NOT NULL,
  rating_before      REAL NOT NULL,
  rd_before          REAL NOT NULL,
  volatility_before  REAL NOT NULL,
  rating             REAL NOT NULL,
  rd                 REAL NOT NULL,
  volatility         REAL NOT NULL,
  rating_change      REAL NOT NULL,
  matches            INTEGER NOT NULL,
  PRIMARY KEY (player_id, tournament_id)
);

CREATE TABLE tournament_results (
  tournament_id   TEXT NOT NULL REFERENCES tournaments(id),
  player_id       TEXT NOT NULL REFERENCES players(id),
  placing         INTEGER,                -- NULL: no final standing (e.g. disqualified)
  wins            INTEGER NOT NULL,       -- played matches only (byes/no-shows excluded)
  losses          INTEGER NOT NULL,
  ties            INTEGER NOT NULL,
  source_wins     INTEGER NOT NULL,       -- record as published (includes byes)
  source_losses   INTEGER NOT NULL,
  source_ties     INTEGER NOT NULL,
  dropped_after   INTEGER,
  day2            INTEGER,                -- 0/1, NULL when the event had no day 2
  top_cut         INTEGER NOT NULL,       -- 0/1
  top_cut_seed    INTEGER,
  PRIMARY KEY (tournament_id, player_id)
);

CREATE TABLE tournament_teams (
  tournament_id   TEXT NOT NULL REFERENCES tournaments(id),
  player_id       TEXT NOT NULL REFERENCES players(id),
  pokepaste_url   TEXT,                   -- NULL: the site opens Showdown text in PokéPaste on demand
  teamlist_url    TEXT,                   -- official RK9 team list, when known
  showdown_text   TEXT NOT NULL,
  PRIMARY KEY (tournament_id, player_id)
);

CREATE TABLE team_pokemon (
  tournament_id   TEXT NOT NULL,
  player_id       TEXT NOT NULL,
  slot            INTEGER NOT NULL,
  species         TEXT NOT NULL,
  item            TEXT,
  ability         TEXT,
  nature          TEXT,
  tera_type       TEXT,
  moves           TEXT NOT NULL,          -- JSON array
  PRIMARY KEY (tournament_id, player_id, slot),
  FOREIGN KEY (tournament_id, player_id) REFERENCES tournament_teams(tournament_id, player_id)
);

CREATE INDEX matches_p1 ON matches(player1_id);
CREATE INDEX matches_p2 ON matches(player2_id);
CREATE INDEX matches_tournament ON matches(tournament_id, round);
CREATE INDEX results_player ON tournament_results(player_id);
CREATE INDEX history_tournament ON rating_history(tournament_id);
CREATE INDEX history_player ON rating_history(player_id, rating_period);
CREATE INDEX players_rating ON players(provisional, rating DESC);
CREATE INDEX team_pokemon_species ON team_pokemon(species);
`;

export function createDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
  db.exec(SCHEMA);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
  return db;
}

export const openDatabase = (file, { readOnly = true } = {}) => new DatabaseSync(file, { readOnly });
