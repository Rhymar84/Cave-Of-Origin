import React, { useEffect, useMemo, useState } from "react";
import {
  Lightbulb, Plus, ArrowRightLeft, SlidersHorizontal, RotateCcw, Puzzle, Users, Check, X,
} from "lucide-react";
import { TAGS } from "./engine.mjs";
import {
  makeContext, membersOf, buildCandidates, suggestAdditions, suggestFills, suggestSwaps, suggestCloseSwaps,
  hasFilters, CLOSE_SWAP_MARGIN, FILTER_MOVE_USAGE,
} from "./suggest.mjs";
import { loadTeammates } from "./api.mjs";
import { useOverallUsage } from "./OverallUsage.jsx";
import { PokemonImage, TypeBadge } from "./common.jsx";

// megas: whether Mega Pokémon may be suggested. Reset keeps it.
export const blankSuggestFilters = () => ({ types: [], moveTypes: [], tags: [], megas: true });

function MegaToggle({ filters, setFilters }) {
  return (
    <label className="check-label suggest-mega-toggle">
      <input
        type="checkbox"
        checked={filters.megas !== false}
        onChange={(e) => setFilters((f) => ({ ...f, megas: e.target.checked }))}
      />{" "}
      Allow Mega Pokémon suggestions
    </label>
  );
}

function useTeammates() {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let active = true;
    loadTeammates().then(
      (data) => active && setState({ data }),
      () => active && setState({ error: true }),
    );
    return () => { active = false; };
  }, []);
  return state;
}

const signed = (n) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;
const pct = (x) => `${Math.round(x * 100)}%`;

/** The set a suggestion adds: ability, item and moves for the builder. */
const setFor = (cand) => ({
  ability: cand.set.ability || cand.p.abilities[0] || "",
  item: cand.set.item,
  moves: [...cand.set.moves, "", "", "", ""].slice(0, 4),
});

export function Suggestions({ team, pool, pools, types, format, filters, setFilters, onInspect, onAdd, onSwap }) {
  const { data: usage, error: usageError, retry } = useOverallUsage(format);
  const mates = useTeammates();
  const usageReady = !!usage || !!usageError;
  const ctx = useMemo(
    () => usageReady && !mates.loading
      ? makeContext({ pool, pools, types, usage: usage?.pokemon || null, teammates: mates.data || null, format })
      : null,
    [pool, pools, types, usage, usageReady, mates, format],
  );
  const members = useMemo(() => (ctx ? membersOf(ctx, team) : []), [ctx, team]);
  const slots = 6 - team.members.length;
  const filtering = slots > 0 && hasFilters(filters);
  const base = useMemo(() => (ctx ? buildCandidates(ctx, {}) : []), [ctx]);
  const filtered = useMemo(
    () => (ctx && filtering ? buildCandidates(ctx, filters) : base),
    [ctx, base, filtering, filters],
  );

  if (!ctx)
    return (
      <div className="panel suggest-loading">
        <Lightbulb size={18} /> Loading usage and tournament data…
      </div>
    );
  const notes = (
    <DataNotes usage={usage} usageError={usageError} retry={retry} ctx={ctx} matesError={mates.error} />
  );
  if (slots > 0)
    return (
      <FillView
        {...{ ctx, members, slots, base, filtered, filtering, filters, setFilters, types, onInspect, onAdd, notes }}
      />
    );
  return <SwapView {...{ ctx, members, candidates: base, filters, setFilters, onInspect, onSwap, notes }} />;
}

function DataNotes({ usage, usageError, retry, ctx, matesError }) {
  return (
    <div className="suggest-notes">
      <p className="help">
        Suggestions raise your team's score against the {ctx.field.source === "usage" ? "80 most used Pokémon" : ctx.field.source === "tournaments" ? "80 most used Pokémon on tournament teams" : "80 strongest Pokémon by base stats"}{" "}
        on four counts: defence (resisting common attacking types and likely threats, with stacked
        weaknesses costing more), offence (super-effective coverage of common types and likely walls,
        where extra hitters add less), how often Pokémon are paired on tournament team sheets, and
        how much a Pokémon is played, with rarely used Pokémon penalised. The first three count
        about equally. Additions and fills are scored against a typical pick; swaps against the
        member they replace. In the reasons, a Pokémon "hits" a member when one of its moves is
        super effective against it; its moves are listed one per attacking type it carries. Common move and ability options are separate entries, as on the
        Team profile. This measures typing and popularity, not damage.
      </p>
      <p className="help">
        {usage ? <>Usage: {usage.label} · <a href={usage.sourceUrl} target="_blank" rel="noreferrer">Pokémon Champions Battle Data</a>. </>
          : usageError ? <>{usageError} Using tournament teams instead. <button className="text-button" onClick={retry}>Retry</button> </> : null}
        {ctx.mates
          ? <>Pairings: {ctx.mates.teams.toLocaleString()} team sheets from {ctx.mates.events} event{ctx.mates.events === 1 ? "" : "s"} (Regulation {ctx.mates.labels.join(", ")}), from <a href="../ratings/">Player Ratings</a>. A pair only counts teams from regulations where both Pokémon were legal; a Pokémon with none yet gets a typical pairing score rather than none.</>
          : matesError ? "Tournament pairings are unavailable, so they don't count." : "No tournament team sheets cover this pool yet."}
      </p>
    </div>
  );
}

function Breakdown({ delta }) {
  const parts = [
    ["Defence", delta.defence],
    ["Offence", delta.offence],
    ["Teammates", delta.teammates],
    ["Play rate", delta.presence],
  ].filter(([, v]) => Math.abs(v) >= 0.05);
  return (
    <div className="suggest-breakdown">
      {parts.map(([label, v]) => (
        <span key={label} className={v > 0 ? "up" : "down"}>
          {label} {signed(v)}
        </span>
      ))}
    </div>
  );
}

function Reasons({ reasons, partners = [], cand = null, ctx = null }) {
  const unmeasured = cand?.unmeasured && ctx?.mates;
  if (!reasons.length && !partners.length && !unmeasured) return null;
  return (
    <ul className="suggest-reasons">
      {reasons.map((r) => (
        <li key={r.text} className={r.good ? "good" : "bad"}>
          {r.good ? <Check size={12} /> : <X size={12} />}
          {r.text}
        </li>
      ))}
      {unmeasured && (
        <li className="pair">
          <Users size={12} /> No tournament teams yet from a regulation with {cand.p.name}; its pairings count as typical
        </li>
      )}
      {partners.map((p) => (
        <li key={p.name} className="pair">
          <Users size={12} /> On {pct(p.share)} of {p.name} tournament teams
        </li>
      ))}
    </ul>
  );
}

function SetLine({ cand, pool }) {
  return (
    <span className="suggest-set">
      {cand.p.types.map((t) => <TypeBadge key={t} type={t} small />)}
      <span>
        {[cand.set.ability, cand.set.item, ...cand.set.moves.map((id) => pool.moves[id]?.name)].filter(Boolean).join(" · ")}
      </span>
    </span>
  );
}

function Name({ cand, onInspect }) {
  return (
    <button className="suggest-name" onClick={() => onInspect(cand.p)} title={`Open ${cand.p.name}`}>
      <strong>{cand.p.name}</strong>
      {cand.variant && <span className="muted"> ({cand.variant})</span>}
      {cand.mega && <span className="mega-tag">MEGA</span>}
    </button>
  );
}

function Score({ value, title = "Change in team score" }) {
  return (
    <span className={`suggest-score${value < 0 ? " down" : ""}`} title={title}>
      {signed(value)}
    </span>
  );
}

function FillView({ ctx, members, slots, base, filtered, filtering, filters, setFilters, types, onInspect, onAdd, notes }) {
  const [showFilters, setShowFilters] = useState(false);
  const allowMegas = filters.megas !== false;
  const additions = useMemo(
    () => suggestAdditions(ctx, members, filtered, { allowMegas, slots }),
    [ctx, members, filtered, allowMegas, slots],
  );
  const { slots: filling, fills } = useMemo(() => {
    if (slots < 2) return { slots, fills: [] };
    const ids = new Set(filtered.map((c) => c.id));
    const union = filtering ? [...base, ...filtered.filter((c) => !base.some((b) => b.id === c.id))] : base;
    return suggestFills(ctx, members, union, { slots, matches: filtering ? ids : null, allowMegas });
  }, [ctx, members, base, filtered, filtering, slots, allowMegas]);
  const count = filters.types.length + filters.moveTypes.length + filters.tags.length;
  const toggle = (key, value, max = Infinity) =>
    setFilters((f) => ({
      ...f,
      [key]: f[key].includes(value) ? f[key].filter((x) => x !== value) : [...f[key], value].slice(-max),
    }));
  const pool = ctx.pool;
  const available = types.filter((t) => pool.pokemon.some((p) => p.types.includes(t)));
  return (
    <div className={`explorer-layout suggest-layout`}>
      <aside className={`filter-sidebar ${showFilters ? "mobile-open" : ""}`}>
        <div className="filter-heading">
          <SlidersHorizontal size={16} />
          <strong>Filters</strong>
          <button className="text-button muted" onClick={() => setFilters((f) => ({ ...blankSuggestFilters(), megas: f.megas }))}>
            <RotateCcw size={13} /> Reset
          </button>
        </div>
        <div className="filter-section">
          <div className="section-label">Pokémon types <span>Match both</span></div>
          <div className="type-grid">
            {available.map((t) => (
              <button
                key={t}
                className={`type-option ${filters.types.includes(t) ? "selected" : ""}`}
                onClick={() => toggle("types", t, 2)}
                aria-pressed={filters.types.includes(t)}
              >
                <TypeBadge type={t} />
              </button>
            ))}
          </div>
          <p className="help">Select up to two types.</p>
        </div>
        <div className="filter-section">
          <div className="section-label">Move types <span>Match all</span></div>
          <div className="type-grid">
            {types.map((t) => (
              <button
                key={t}
                className={`type-option ${filters.moveTypes.includes(t) ? "selected" : ""}`}
                onClick={() => toggle("moveTypes", t)}
                aria-pressed={filters.moveTypes.includes(t)}
              >
                <TypeBadge type={t} />
              </button>
            ))}
          </div>
          <p className="help">Carries a damaging move of each selected type.</p>
        </div>
        <div className="filter-section">
          <div className="section-label">Move categories <span>Match all</span></div>
          <div className="move-tags">
            {TAGS.map((tag) => (
              <button
                key={tag}
                className={`tag-button ${filters.tags.includes(tag) ? "active" : ""}`}
                aria-pressed={filters.tags.includes(tag)}
                onClick={() => toggle("tags", tag)}
              >
                {tag}
              </button>
            ))}
          </div>
          <p className="help">
            At least one move in each selected category. Priority means priority attacks (Fake Out,
            Feint and Upper Hand don't count; Grassy Glide counts with Grassy Surge).
          </p>
        </div>
        <p className="help">
          Suggested sets use each Pokémon's most used moves. Move filters only count moves a
          Pokémon runs on at least {FILTER_MOVE_USAGE}% of its sets: when its set lacks one, its most
          used qualifying move replaces its least used move, and the entry names it. Pokémon without
          move usage data don't match move filters. Whole-team fills need one Pokémon that matches.
        </p>
      </aside>
      <section className="results-panel suggest-results">
        <div className="results-info">
          <div>
            <strong>{slots}</strong> <span className="muted">empty slot{slots === 1 ? "" : "s"}</span>
            {count > 0 && <span className="result-filter-count">{count} active filter{count === 1 ? "" : "s"}</span>}
          </div>
          <button className="button filters-toggle" onClick={() => setShowFilters(!showFilters)}>
            <SlidersHorizontal size={16} /> Filters {count > 0 && count}
          </button>
        </div>
        <MegaToggle filters={filters} setFilters={setFilters} />
        {additions.needMega && additions.allowed && (
          <p className="notice suggest-mega">
            Your team has no Mega Pokémon, so suggestions include one: single picks are Megas, and
            each fill contains a Mega.
          </p>
        )}
        {additions.reserve && !additions.blocked && (
          <p className="notice suggest-mega">
            Your team has no Mega Pokémon and Mega suggestions are off, so suggestions leave one
            slot free for a Mega of your choice.
          </p>
        )}
        {additions.blocked && (
          <p className="notice suggest-mega">
            Your team has no Mega Pokémon and only one slot left, which it needs for a Mega. Allow
            Mega suggestions, or add a Mega yourself.
          </p>
        )}
        {!additions.needMega && !additions.allowed && allowMegas && (
          <p className="notice suggest-mega">
            Your team already has two Mega Pokémon, so no more are suggested.
          </p>
        )}
        {fills.length > 0 && (
          <section className="suggest-section">
            <h3><Puzzle size={18} /> {filling === slots ? `Fill all ${slots} slots` : `Fill ${filling} of ${slots} slots`}</h3>
            <p className="help">Scores compare each fill with a typical fill of commonly played Pokémon.</p>
            <div className="fill-cards">
              {fills.map((f, i) => (
                <div className="fill-card" key={f.picks.map((c) => c.id).join("+")}>
                  <div className="fill-head">
                    <span className="rank">{i + 1}</span>
                    <Score value={f.delta.total} title="Team score compared with a typical fill" />
                    <button
                      className="button primary small"
                      onClick={() => onAdd(f.picks.map((c) => ({ p: c.p, set: setFor(c) })))}
                    >
                      <Plus size={15} /> Add all
                    </button>
                  </div>
                  {f.picks.map((c) => (
                    <div className="fill-pick" key={c.id}>
                      <PokemonImage p={c.p} />
                      <div>
                        <Name cand={c} onInspect={onInspect} />
                        <SetLine cand={c} pool={pool} />
                      </div>
                    </div>
                  ))}
                  <Breakdown delta={f.delta} />
                  <Reasons reasons={f.reasons} />
                </div>
              ))}
            </div>
          </section>
        )}
        <section className="suggest-section">
          <h3><Lightbulb size={18} /> Best single additions</h3>
          <p className="help">
            Scores compare each Pokémon with a typical pick for this team: a commonly played Pokémon
            scores about 0. Any addition brings new weaknesses as well as resists, so this shows
            which ones cover your team better than most, rather than a defence score that is
            almost always negative.
          </p>
          {!additions.list.length && !additions.blocked && (
            <p className="muted">No Pokémon match these filters. Try removing one.</p>
          )}
          {additions.list.map((s, i) => (
            <div className="suggest-row" key={s.cand.id}>
              <span className="rank">{i + 1}</span>
              <PokemonImage p={s.cand.p} />
              <div className="suggest-body">
                <Name cand={s.cand} onInspect={onInspect} />
                <SetLine cand={s.cand} pool={pool} />
                <Breakdown delta={s.delta} />
                <Reasons reasons={s.reasons} partners={s.partners} cand={s.cand} ctx={ctx} />
              </div>
              <div className="suggest-actions">
                <Score value={s.delta.total} title="Team score compared with a typical pick" />
                <button className="button small" onClick={() => onAdd([{ p: s.cand.p, set: setFor(s.cand) }])}>
                  <Plus size={15} /> Add
                </button>
              </div>
            </div>
          ))}
        </section>
        {notes}
      </section>
    </div>
  );
}

function SwapRow({ s, i, ctx, onInspect, onSwap }) {
  return (
    <div className="suggest-row swap">
      <span className="rank">{i + 1}</span>
      <div className="swap-pair">
        <span className="swap-out" title={`Take out ${s.out.p.name}`}>
          <PokemonImage p={s.out.p} />
        </span>
        <ArrowRightLeft size={15} />
        <PokemonImage p={s.cand.p} />
      </div>
      <div className="suggest-body">
        <span className="swap-label">
          <span className="muted">{s.out.p.name} out</span> · in:
        </span>
        <Name cand={s.cand} onInspect={onInspect} />
        <SetLine cand={s.cand} pool={ctx.pool} />
        <Breakdown delta={s.delta} />
        <Reasons reasons={s.reasons} partners={s.partners} cand={s.cand} ctx={ctx} />
      </div>
      <div className="suggest-actions">
        <Score value={s.delta.total} />
        <button className="button small" onClick={() => onSwap(s.out.uid, { p: s.cand.p, set: setFor(s.cand) })}>
          <ArrowRightLeft size={15} /> Swap
        </button>
      </div>
    </div>
  );
}

function SwapView({ ctx, members, candidates, filters, setFilters, onInspect, onSwap, notes }) {
  const [only, setOnly] = useState("");
  const allowMegas = filters.megas !== false;
  const opts = { only: only || null, allowMegas };
  const swaps = useMemo(
    () => suggestSwaps(ctx, members, candidates, { ...opts, limit: only ? 12 : 20 }),
    [ctx, members, candidates, only, allowMegas],
  );
  const close = useMemo(
    () => suggestCloseSwaps(ctx, members, candidates, { ...opts, limit: only ? 6 : 8 }),
    [ctx, members, candidates, only, allowMegas],
  );
  const row = (s, i) => <SwapRow key={`${s.out.uid}:${s.cand.id}`} {...{ s, i, ctx, onInspect, onSwap }} />;
  return (
    <div className="panel suggest-swaps">
      <h3><ArrowRightLeft size={18} /> Suggested swaps</h3>
      <p className="help">
        Your team is full. Each swap takes one member out and puts a new Pokémon in, ranked by how
        much the team improves. Removing stacked weaknesses or coverage your other members already
        provide counts in a swap's favour. Swaps always leave a Mega on the team, and never bring
        in a Mega when the other five already include two.
      </p>
      <MegaToggle filters={filters} setFilters={setFilters} />
      <div className="profile-mode suggest-only" role="radiogroup" aria-label="Member to replace">
        <button role="radio" aria-checked={!only} className={!only ? "active" : ""} onClick={() => setOnly("")}>
          Any member
        </button>
        {members.map((m) => (
          <button
            key={m.uid}
            role="radio"
            aria-checked={only === m.uid}
            className={only === m.uid ? "active" : ""}
            onClick={() => setOnly(m.uid)}
          >
            <PokemonImage p={m.p} /> {m.p.name}
          </button>
        ))}
      </div>
      {!swaps.length && (
        <p className="muted">No swap improves this team's score{only ? " for that member" : ""}.</p>
      )}
      {swaps.map(row)}
      {close.length > 0 && (
        <section className="suggest-close">
          <h4>Close alternatives</h4>
          <p className="help">
            Swaps that cost less than {CLOSE_SWAP_MARGIN} points of team score:
            different Pokémon that keep the team about as strong, if you want another option.
          </p>
          {close.map(row)}
        </section>
      )}
      {notes}
    </div>
  );
}
