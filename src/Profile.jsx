import React, { useMemo, useState } from "react";
import { Shield, Gauge, Swords, Plus, Target, BrickWall, TriangleAlert } from "lucide-react";
import {
  calculateStats, effectiveness, threatsFor, offensiveProfile, wallsFor,
  HAZARD_USAGE_RANK, HAZARD_THREAT_HITS, HAZARD_WALLED, UNCOVERED_WALLED,
} from "./engine.mjs";

function HazardIcon({ label }) {
  return (
    <span className="hazard-icon" title={label} aria-label={label} role="img">
      <TriangleAlert size={15} />
    </span>
  );
}
import { PokemonImage, TypeBadge, Empty } from "./common.jsx";
import { useOverallUsage } from "./OverallUsage.jsx";
export function Profile({ team, pool, types, format, onExplore, onInspect }) {
  const [abilities, setAbilities] = useState(true);
  const [mode, setMode] = useState("defensive");
  const { data: usage, error: usageError, retry } = useOverallUsage(format);
  const members = team.members
    .map((s) => ({ set: s, p: pool.pokemon.find((p) => p.id === s.species) }))
    .filter((m) => m.p);
  const threats = useMemo(() => threatsFor(team, pool, usage?.pokemon), [team, pool, usage]);
  const offense = useMemo(() => offensiveProfile(members, types, pool, abilities), [team, pool, types, abilities]);
  const walls = useMemo(() => wallsFor(team, pool, usage?.pokemon, abilities), [team, pool, usage, abilities]);
  const speeds = members
    .map((m) => ({
      ...m,
      speed: calculateStats(m.p, m.set, pool, format.champion).spe,
    }))
    .sort((a, b) => b.speed - a.speed);
  const usageNote = usage ? <>{usage.label} · <a href={usage.sourceUrl} target="_blank" rel="noreferrer">Pokémon Champions Battle Data</a>. {usage.note}</>
    : usageError ? <>{usageError} Showing coverage and name order. <button className="text-button" onClick={retry}>Retry</button></>
    : "Loading overall usage rankings…";
  if (!members.length)
    return (
      <Empty
        title="A team worth knowing"
        action={
          <button className="button primary" onClick={onExplore}>
            <Plus size={16} /> Add Pokémon
          </button>
        }
      >
        Add Pokémon to see all 18 defensive matchups, speed tiers, and potential
        threats.
      </Empty>
    );
  return (
    <div className="profile-content">
      <section className="panel speed-panel">
        <h3>
          <Gauge size={18} /> Speed spread{" "}
          <span className="muted">
            Calculated stats · level {format.champion ? 50 : "as set"}
          </span>
        </h3>
        <div className="speed-cards">
          {speeds.map((m) => (
            <div className="speed-card" key={m.set.uid}>
              <PokemonImage p={m.p} />
              <strong>{m.speed}</strong>
              <span>{m.p.name}</span>
              <div className="speed-track">
                <i
                  style={{
                    width: `${(m.speed / Math.max(...speeds.map((s) => s.speed))) * 100}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="help">
          Before battle modifiers such as Choice Scarf, Tailwind, paralysis, or
          weather abilities. Trick Room reverses the order within each priority
          bracket.
        </p>
      </section>
      <div className="profile-mode" role="radiogroup" aria-label="Profile view">
        <button
          role="radio"
          aria-checked={mode === "defensive"}
          className={mode === "defensive" ? "active" : ""}
          onClick={() => setMode("defensive")}
        >
          <Shield size={16} /> Defensive
        </button>
        <button
          role="radio"
          aria-checked={mode === "offensive"}
          className={mode === "offensive" ? "active" : ""}
          onClick={() => setMode("offensive")}
        >
          <Swords size={16} /> Offensive
        </button>
      </div>
      {mode === "offensive" ? (
        <OffensiveView
          members={members}
          offense={offense}
          walls={walls}
          usage={usage}
          usageNote={usageNote}
          onInspect={onInspect}
          abilities={abilities}
          setAbilities={setAbilities}
        />
      ) : (
      <div className="profile-grid">
        <section className="panel defense-panel">
          <h3>
            <Shield size={18} /> Defensive profile
          </h3>
          <label className="check-label">
            <input
              type="checkbox"
              checked={abilities}
              onChange={(e) => setAbilities(e.target.checked)}
            />{" "}
            Include passive type-based ability effects and held-item immunities
          </label>
          <div className="table-scroll">
            <table className="matchup-table">
              <thead>
                <tr>
                  <th>Attack type</th>
                  {members.map((m) => (
                    <th key={m.set.uid}>
                      <PokemonImage p={m.p} />
                      <span>{m.p.name}</span>
                    </th>
                  ))}
                  <th>Weak</th>
                </tr>
              </thead>
              <tbody>
                {types.map((t) => {
                  const values = members.map((m) =>
                    effectiveness(
                      t,
                      m.p,
                      pool.chart,
                      abilities ? m.set.ability : "",
                      abilities ? m.set.item : "",
                    ),
                  );
                  return (
                    <tr key={t}>
                      <td>
                        <TypeBadge type={t} small />
                      </td>
                      {values.map((v, i) => (
                        <td
                          key={i}
                          className={
                            v === 0
                              ? "immune-cell"
                              : v > 1
                                ? "weak-cell"
                                : v < 1
                                  ? "resist-cell"
                                  : "neutral-cell"
                          }
                        >
                          {v === 0.25
                            ? "¼"
                            : v === 0.5
                              ? "½"
                              : v === 1
                                ? "—"
                                : v}{" "}
                          {v !== 1 && "×"}
                        </td>
                      ))}
                      <td
                        className={
                          values.filter((n) => n > 1).length >= 3
                            ? "weak-text"
                            : "muted"
                        }
                      >
                        {values.filter((n) => n > 1).length}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="legend">
            <span className="weak-text">2–4× Weak</span>
            <span className="resist-text">¼–½× Resistant</span>
            <span className="immune-text">0× Immune</span>
          </div>
          <p className="help">
            Assumes the selected form and no Terastallization. Conditional
            effects, weather, terrain, damage rolls, and move-specific
            exceptions (e.g. Freeze-Dry) are not modeled.
          </p>
        </section>
        <section className="panel threats-panel">
          <h3>
            <Swords size={18} /> Potential threats
          </h3>
          <p className="help">
            Ranked by how many team members they hit super-effectively with
            their STABs used, then by overall usage. Non-STAB coverage counts if
            it's used commonly, and some moves count as separate entries.
            Weak moves used for their secondary effects like Fake Out don't count. 
            Pokémon without move data use their STAB types.
            This measures type coverage, not damage.
          </p>
          <p className="help">{usageNote}</p>
          {!threats.length && (
            <p className="muted">No super-effective threats found.</p>
          )}
          {threats.map((t, i) => (
            <button
              className={`threat-row${t.hazard ? " hazard" : ""}`}
              key={`${t.p.id}:${t.variant || ""}`}
              onClick={() => onInspect(t.p)}
            >
              <span className="rank">{i + 1}</span>
              <PokemonImage p={t.p} />
              <div>
                <strong>
                  {t.hazard && <HazardIcon label={`Hazard: top-${HAZARD_USAGE_RANK} usage, hits ${t.weak} team members super-effectively`} />}
                  {t.p.name}
                  {t.variant && <span className="muted"> ({t.variant})</span>}
                </strong>
                <span>{t.targets.join(", ")}</span>
                <span>Coverage: {t.coverage.join(", ")}</span>
                {usage && <span>{t.usage ? `Usage #${t.usage.rank}${t.usage.startingForm ? ` · ${t.usage.startingForm} starting form` : ""}` : "Usage unranked"}</span>}
              </div>
              <span className="threat-count">
                {t.weak}/{members.length}
              </span>
            </button>
          ))}
        </section>
      </div>
      )}
    </div>
  );
}

const multiplier = (v) =>
  v === 0.25 ? "¼×" : v === 0.5 ? "½×" : v === 1 ? "—" : `${v}×`;

function OffensiveView({ members, offense, walls, usage, usageNote, onInspect, abilities, setAbilities }) {
  const attackers = offense[0]?.best.filter((b) => b !== null).length ?? 0;
  return (
    <div className="profile-grid">
      <section className="panel defense-panel offense-panel">
        <h3>
          <Target size={18} /> Offensive profile
        </h3>
        <label className="check-label">
          <input
            type="checkbox"
            checked={abilities}
            onChange={(e) => setAbilities(e.target.checked)}
          />{" "}
          Include type-based ability effects (yours and the opponent's)
        </label>
        {!attackers ? (
          <p className="muted">Add damaging moves to your team to see its offensive coverage.</p>
        ) : (
          <>
            <div className="table-scroll">
              <table className="matchup-table">
                <thead>
                  <tr>
                    <th>Target type</th>
                    {members.map((m) => (
                      <th key={m.set.uid}>
                        <PokemonImage p={m.p} />
                        <span>{m.p.name}</span>
                      </th>
                    ))}
                    <th>SE moves</th>
                    <th>Resisted</th>
                  </tr>
                </thead>
                <tbody>
                  {offense.map((row) => (
                    <tr key={row.type}>
                      <td>
                        <TypeBadge type={row.type} small />
                      </td>
                      {row.best.map((v, i) => (
                        <td
                          key={i}
                          className={
                            v === null || v === 1
                              ? "neutral-cell"
                              : v === 0
                                ? "immune-cell"
                                : v > 1
                                  ? "resist-cell"
                                  : "weak-cell"
                          }
                        >
                          {v === null ? "" : multiplier(v)}
                        </td>
                      ))}
                      <td className={row.superEffective ? "resist-text" : "weak-text"}>
                        {row.superEffective}
                      </td>
                      <td className={row.resisted >= 4 ? "weak-text" : "muted"}>
                        {row.resisted}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="legend">
              <span className="resist-text">2–4× Super effective</span>
              <span className="weak-text">¼–½× Resisted</span>
              <span className="immune-text">0× No effect</span>
            </div>
            <p className="help">
              Each cell is that Pokémon's best move against a single-type
              target, ignoring the target's ability. The totals count every damaging move on the team;
              resisted includes moves the type is immune to. Status and
              fixed-damage moves are ignored. Freeze-Dry, Flying Press and,
              with abilities on, type-changing abilities (such as Pixilate,
              Liquid Voice, and Normalize) and Scrappy are modeled; Tera Blast, Weather Ball, and other
              conditional move types are not.
            </p>
          </>
        )}
      </section>
      <section className="panel threats-panel">
        <h3>
          <BrickWall size={18} /> Potential walls
        </h3>
        <p className="help">
          Ranked by how many team members they wall, then by how few team
          members cover them, then by overall usage. Pokemon with abilities 
          that provide immunities (Levitate, Flash Fire, etc.) are considered;
          when they have other viable ability options, they count as separate
          entries. Pokemon on your team with Mold Breaker always bypass ability-based
          immunities. This measures type coverage, not damage.
        </p>
        <p className="help">{usageNote}</p>
        {attackers > 0 && !walls.length && (
          <p className="muted">Nothing walls any member of your team.</p>
        )}
        {walls.map((w, i) => (
          <button
            className={`threat-row${w.hazard ? " hazard" : ""}`}
            key={`${w.p.id}:${w.variant || ""}`}
            onClick={() => onInspect(w.p)}
          >
            <span className="rank">{i + 1}</span>
            <PokemonImage p={w.p} />
            <div>
              <strong>
                {w.hazard && <HazardIcon label={`Hazard: top-${HAZARD_USAGE_RANK} usage, walls ${w.walled} team members`} />}
                {w.p.name}
                {w.variant && <span className="muted"> ({w.variant})</span>}
              </strong>
              <span>Walls: {w.walledBy.join(", ")}</span>
              <span>
                {w.hitBy.length
                  ? `Covered by: ${w.hitBy.join(", ")}`
                  : "Covered by: nothing"}
              </span>
              {usage && <span>{w.usage ? `Usage #${w.usage.rank}${w.usage.startingForm ? ` · ${w.usage.startingForm} starting form` : ""}` : "Usage unranked"}</span>}
            </div>
            <span className="threat-count">
              {w.walled}/{attackers}
            </span>
          </button>
        ))}
      </section>
    </div>
  );
}

