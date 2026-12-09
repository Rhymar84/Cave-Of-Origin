import React, { useEffect, useMemo, useRef, useState } from "react";
import { fmtChange, fmtDate, fmtRating } from "./data.mjs";
import { shortName } from "./components.jsx";

const HEIGHT = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 48 };
const DAY = 86_400_000;

function niceStep(span) {
  const raw = span / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw);
}

/**
 * Rating after each event over time: one 2px line in the theme accent, a ±1 RD band, a
 * crosshair that snaps to the nearest event, and a tooltip. Arrow keys move between events.
 * The tournament history below the chart is its table view.
 */
export function RatingChart({ events }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(720);
  const [active, setActive] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const points = useMemo(
    () => events
      .filter((e) => e.rating != null && e.info)
      .map((e) => ({ e, t: Date.parse(`${e.info.start}T00:00:00Z`), rating: e.rating, rd: e.rd })),
    [events],
  );

  if (points.length === 0) return null;
  const t0 = points[0].t, t1 = points.at(-1).t;
  const spanT = Math.max(t1 - t0, 60 * DAY);
  const lo = Math.min(...points.map((p) => p.rating - p.rd));
  const hi = Math.max(...points.map((p) => p.rating + p.rd));
  const step = niceStep(Math.max(hi - lo, 100));
  const yMin = Math.floor(lo / step) * step, yMax = Math.ceil(hi / step) * step;
  const innerW = width - PAD.left - PAD.right, innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (t) => PAD.left + (points.length === 1 ? innerW / 2 : ((t - t0) / spanT) * innerW);
  const y = (r) => PAD.top + (1 - (r - yMin) / (yMax - yMin)) * innerH;

  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.rating).toFixed(1)}`).join("");
  const band = [
    ...points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.rating + p.rd).toFixed(1)}`),
    ...[...points].reverse().map((p) => `L${x(p.t).toFixed(1)},${y(p.rating - p.rd).toFixed(1)}`),
    "Z",
  ].join("");
  const yTicks = [];
  for (let v = yMin; v <= yMax + 1e-9; v += step) yTicks.push(v);
  const xTicks = [];
  for (let year = new Date(t0).getUTCFullYear() + 1; Date.UTC(year, 0, 1) <= t0 + spanT; year++) xTicks.push([year, Date.UTC(year, 0, 1)]);

  const nearest = (clientX) => {
    const box = wrap.current.getBoundingClientRect();
    const px = clientX - box.left;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p.t) - px) < Math.abs(x(points[best].t) - px)) best = i;
    });
    return best;
  };
  const a = active == null ? null : points[Math.min(active, points.length - 1)];
  // Beside the crosshair (right if it fits, else left) so it never hides the point it describes.
  const tipLeft = a ? (x(a.t) + 232 <= width ? x(a.t) + 12 : Math.max(0, x(a.t) - 232)) : 0;

  return (
    <div className="rating-chart" ref={wrap}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`Rating history across ${points.length} events, from ${fmtRating(points[0].rating)} to ${fmtRating(points.at(-1).rating)}. Use the arrow keys to step through events.`}
        tabIndex={0}
        onPointerMove={(ev) => setActive(nearest(ev.clientX))}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive((v) => v ?? points.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={(ev) => {
          if (ev.key === "ArrowLeft") setActive((v) => Math.max(0, (v ?? points.length) - 1));
          else if (ev.key === "ArrowRight") setActive((v) => Math.min(points.length - 1, (v ?? -1) + 1));
          else return;
          ev.preventDefault();
        }}
      >
        <g className="chart-grid">
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
              <text x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end">{v.toLocaleString("en-GB")}</text>
            </g>
          ))}
          {xTicks.map(([year, t]) => (
            <text key={year} x={x(t)} y={HEIGHT - 8} textAnchor="middle">{year}</text>
          ))}
        </g>
        <path className="chart-band" d={band} />
        <path className="chart-line" d={line} />
        {points.length <= 40 && points.map((p, i) => (
          <circle key={i} className="chart-dot" cx={x(p.t)} cy={y(p.rating)} r={3} />
        ))}
        {a && (
          <g className="chart-cursor">
            <line x1={x(a.t)} x2={x(a.t)} y1={PAD.top} y2={HEIGHT - PAD.bottom} />
            <circle cx={x(a.t)} cy={y(a.rating)} r={5} />
          </g>
        )}
      </svg>
      {a && (
        <div className="chart-tooltip" style={{ left: tipLeft }} role="status">
          <strong>{fmtRating(a.rating)}</strong> <span className="muted">±{Math.round(a.rd)} RD · {fmtChange(a.e.change)}</span>
          <span>{shortName(a.e.info)}</span>
          <span className="muted">{fmtDate(a.e.info.start, a.e.info.end)} · {a.e.placing ? `placed ${a.e.placing}` : "unplaced"}</span>
        </div>
      )}
    </div>
  );
}
