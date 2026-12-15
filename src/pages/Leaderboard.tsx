import { useEffect, useMemo, useState } from "react";
import { Combobox } from "../components/Combobox";
import { firebaseConfigured } from "../lib/firebase";
import { Link, useLocation } from "../lib/router";
import { Notice } from "../components/Notice";
import { Select, optionsOf } from "../components/Select";
import { fetchSummaries, type LeaderboardFilters, type LeaderboardRow } from "../lib/summaries";
import {
  LEADERBOARD_RUNTIMES,
  RAM_SIZES,
  RESOLUTIONS,
  isRamSize,
  layerColor,
  type LeaderboardRuntime,
  type RamSize,
  type Resolution,
} from "../shared/constants";
import { CPU_MODELS, GPU_MODELS } from "../shared/hardware";
import { summaryStats, type FpsMetric, type SummaryStats } from "../shared/stats";

type StatRow = LeaderboardRow & { stats: SummaryStats };

type SortKey = "median" | "mean" | "low" | "samples";
const SORTS: Record<SortKey, { label: string; value: (r: StatRow) => number }> = {
  median: { label: "Median FPS", value: (r) => r.stats.medianFps ?? 0 },
  mean: { label: "Mean FPS", value: (r) => r.stats.meanFps ?? 0 },
  low: { label: "Avg 1% low", value: (r) => r.stats.meanLow ?? 0 },
  samples: { label: "Samples", value: (r) => r.sample_count },
};

const SORT_OPTIONS = (Object.keys(SORTS) as SortKey[]).map((k) => ({ value: k, label: SORTS[k].label }));
const RUNTIME_OPTIONS = [{ value: "" as const, label: "All layers" }, ...optionsOf(LEADERBOARD_RUNTIMES, layerColor)];
const RAM_OPTIONS = [{ value: "", label: "All" }, ...RAM_SIZES.map((n) => ({ value: String(n), label: `${n} GB` }))];

const DEFAULT_RES: Resolution = "1440p";


/** Default view strips generated frames so 4x frame gen doesn't outrank a faster GPU running native. */
const DEFAULT_METRIC: FpsMetric = "rendered";
const METRICS: Array<{ value: FpsMetric; label: string; title: string }> = [
  { value: "rendered", label: "Rendered", title: "Frame generation removed: displayed FPS ÷ frame-gen multiplier" },
  { value: "displayed", label: "Displayed", title: "FPS as shown on screen, including generated frames" },
];

/** Filters live in the URL so results are linkable. `res=all` means no resolution filter. */
function readFilters(search: string): LeaderboardFilters & { sort: SortKey; metric: FpsMetric } {
  const p = new URLSearchParams(search);
  const runtime = p.get("runtime") ?? "";
  const res = p.get("res");
  const sort = p.get("sort") as SortKey | null;
  const ram = Number(p.get("ram"));
  return {
    port_runtime: (LEADERBOARD_RUNTIMES as readonly string[]).includes(runtime) ? (runtime as LeaderboardRuntime) : "",
    resolution: res === "all" ? "" : (RESOLUTIONS as readonly string[]).includes(res ?? "") ? (res as Resolution) : DEFAULT_RES,
    gpu_model: GPU_MODELS.includes(p.get("gpu") ?? "") ? p.get("gpu")! : "",
    cpu_model: CPU_MODELS.includes(p.get("cpu") ?? "") ? p.get("cpu")! : "",
    ram_gb: isRamSize(ram) ? ram : null,
    sort: sort && sort in SORTS ? sort : "median",
    metric: p.get("fps") === "displayed" ? "displayed" : DEFAULT_METRIC,
  };
}

export function leaderboardHref(f: Partial<LeaderboardFilters>) {
  const p = new URLSearchParams();
  if (f.port_runtime) p.set("runtime", f.port_runtime);
  p.set("res", f.resolution || "all");
  if (f.gpu_model) p.set("gpu", f.gpu_model);
  if (f.cpu_model) p.set("cpu", f.cpu_model);
  if (f.ram_gb) p.set("ram", String(f.ram_gb));
  return `/?${p}`;
}

const fmt = (n: number | null, digits = 0) => (n === null ? "—" : n.toFixed(digits));

export function Leaderboard() {
  const { search } = useLocation();
  const filters = useMemo(() => readFilters(search), [search]);
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hiddenActive = (filters.cpu_model ? 1 : 0) + (filters.ram_gb ? 1 : 0);
  // Open on load when a shared link already filters on CPU/RAM, so those filters aren't invisible.
  const [showMore, setShowMore] = useState(hiddenActive > 0);
  // The row clips its content while animating; once fully open it stops clipping so the
  // CPU/RAM dropdowns can extend past it.
  const [moreSettled, setMoreSettled] = useState(showMore);
  const toggleMore = () => {
    const open = !showMore;
    setShowMore(open);
    // With reduced motion there's no transition (and no transitionend), so settle right away.
    setMoreSettled(open && matchMedia("(prefers-reduced-motion: reduce)").matches);
  };

  const update = (patch: Partial<ReturnType<typeof readFilters>>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams();
    if (next.port_runtime) p.set("runtime", next.port_runtime);
    if (next.resolution !== DEFAULT_RES) p.set("res", next.resolution || "all");
    if (next.gpu_model) p.set("gpu", next.gpu_model);
    if (next.cpu_model) p.set("cpu", next.cpu_model);
    if (next.ram_gb) p.set("ram", String(next.ram_gb));
    if (next.sort !== "median") p.set("sort", next.sort);
    if (next.metric !== DEFAULT_METRIC) p.set("fps", next.metric);
    const qs = p.toString();
    history.replaceState(null, "", qs ? `/?${qs}` : "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  };

  useEffect(() => {
    if (!firebaseConfigured) return;
    let cancelled = false;
    setRows(null);
    setError(null);
    fetchSummaries(filters)
      .then((r) => !cancelled && setRows(r))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [filters.port_runtime, filters.resolution, filters.gpu_model, filters.cpu_model, filters.ram_gb]);

  const sorted = useMemo(() => {
    if (!rows) return null;
    const v = SORTS[filters.sort].value;
    return rows
      .map((r): StatRow => ({ ...r, stats: summaryStats(r, filters.metric) }))
      .sort((a, b) => v(b) - v(a) || b.sample_count - a.sample_count);
  }, [rows, filters.sort, filters.metric]);

  const scaleMax = useMemo(
    () => Math.max(60, ...(sorted ?? []).map((r) => r.stats.p90 ?? r.stats.meanFps ?? 0)) * 1.05,
    [sorted],
  );

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Leaderboard</h1>
        <p className="mt-1 max-w-2xl text-sm text-night-400">
          Community-submitted average FPS by compatibility layer, GPU and resolution. <strong className="text-night-300">Rendered</strong>{" "}
          FPS removes frame generation (displayed FPS ÷ 2x/3x/4x) so results compare fairly. Medians and percentiles come
          from per-FPS histograms, so one wild outlier can't drag a row around.
        </p>
      </section>

      <section className="rounded-xl border border-night-800 bg-night-900/60 p-4 pb-2">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr_0.9fr_0.9fr]">
          <div>
            <label className="mb-1 block text-sm font-medium text-night-300" htmlFor="f-runtime">
              Compatibility layer
            </label>
            <Select<LeaderboardRuntime | "">
              id="f-runtime"
              value={filters.port_runtime}
              options={RUNTIME_OPTIONS}
              onChange={(port_runtime) => update({ port_runtime })}
            />
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium text-night-300">Resolution</span>
            <div className="flex rounded-lg border border-night-700 bg-night-950 p-0.5" role="group" aria-label="Resolution">
              {(["", ...RESOLUTIONS] as const).map((r) => (
                <button
                  key={r || "all"}
                  type="button"
                  aria-pressed={filters.resolution === r}
                  onClick={() => update({ resolution: r })}
                  className={`flex-1 rounded-md px-2 py-1.5 text-sm font-medium transition ${
                    filters.resolution === r ? "bg-sunset font-semibold text-night-950" : "text-night-400 hover:text-white"
                  }`}
                >
                  {r || "All"}
                </button>
              ))}
            </div>
          </div>
          <Combobox
            label="GPU"
            options={GPU_MODELS}
            value={filters.gpu_model}
            onChange={(gpu_model) => update({ gpu_model })}
            placeholder="Any GPU — type to search"
            clearable
          />
          <div>
            <span className="mb-1 block text-sm font-medium text-night-300">FPS</span>
            <div className="flex rounded-lg border border-night-700 bg-night-950 p-0.5" role="group" aria-label="FPS metric">
              {METRICS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  title={m.title}
                  aria-pressed={filters.metric === m.value}
                  onClick={() => update({ metric: m.value })}
                  className={`flex-1 rounded-md px-2 py-1.5 text-sm font-medium transition ${
                    filters.metric === m.value ? "bg-sunset font-semibold text-night-950" : "text-night-400 hover:text-white"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-night-300" htmlFor="f-sort">
              Sort by
            </label>
            <Select<SortKey> id="f-sort" value={filters.sort} options={SORT_OPTIONS} onChange={(sort) => update({ sort })} />
          </div>
        </div>

        {/* Animates height via grid rows 0fr <-> 1fr, so no measuring is needed. */}
        <div
          inert={!showMore}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && e.propertyName === "grid-template-rows") setMoreSettled(showMore);
          }}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none ${
            showMore ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className={`min-h-0 ${showMore && moreSettled ? "" : "overflow-hidden"}`}>
            <div
              id="more-filters"
              className={`mt-4 grid gap-4 border-t border-night-800 pt-4 transition-transform duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr_0.9fr_0.9fr] ${
                showMore ? "translate-y-0" : "-translate-y-2"
              }`}
            >
              <div className="lg:col-span-2">
                <Combobox
                  label="CPU"
                  options={CPU_MODELS}
                  value={filters.cpu_model}
                  onChange={(cpu_model) => update({ cpu_model })}
                  placeholder="Any CPU — type to search"
                  clearable
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-night-300" htmlFor="f-ram">
                  RAM
                </label>
                <Select<string>
                  id="f-ram"
                  value={filters.ram_gb ? String(filters.ram_gb) : ""}
                  options={RAM_OPTIONS}
                  onChange={(v) => update({ ram_gb: v ? (Number(v) as RamSize) : null })}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-2 flex justify-end">
          <button
            type="button"
            aria-expanded={showMore}
            aria-controls="more-filters"
            onClick={toggleMore}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-night-400 transition hover:text-white"
          >
            {showMore ? "Less" : "More"}
            {!showMore && hiddenActive > 0 && (
              <span className="rounded-full bg-sunset px-1.5 text-xs font-semibold text-night-950">{hiddenActive}</span>
            )}
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className={`size-4 transition-transform ${showMore ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 8l4 4 4-4" />
            </svg>
          </button>
        </div>
      </section>

      {!firebaseConfigured ? (
        <Notice tone="warn" title="Firebase isn't configured">
          Copy <code>.env.example</code> to <code>.env.local</code>, fill in your Firebase web app config, and restart{" "}
          <code>npm run dev</code>.
        </Notice>
      ) : error ? (
        <Notice tone="error" title="Couldn't load the leaderboard">
          {error}
        </Notice>
      ) : !sorted ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-lg bg-night-900" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <div className="rounded-xl border border-dashed border-night-700 p-10 text-center">
          <p className="text-night-300">No results for these filters yet.</p>
          <Link to="/submit" className="btn-primary mt-4 inline-block">
            Submit the first benchmark
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-night-800">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-night-900 text-xs uppercase tracking-wide text-night-400">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <th className="px-4 py-3 font-medium">GPU</th>
                <th className="px-4 py-3 font-medium">Layer</th>
                {/* w-px + an invisible "1080p" sizer pins this column to the widest value, so the
                    grid doesn't reflow when every row is the narrower "4K". */}
                <th className="w-px whitespace-nowrap px-4 py-3 font-medium">
                  Res
                  <span aria-hidden="true" className="invisible block h-0 overflow-hidden text-sm normal-case tracking-normal tabular-nums">
                    1080p
                  </span>
                </th>
                <SortHeader label="Median FPS" sortKey="median" active={filters.sort} onSort={(sort) => update({ sort })} />
                <SortHeader label="Mean FPS" sortKey="mean" active={filters.sort} onSort={(sort) => update({ sort })} />
                <SortHeader label="1% low" sortKey="low" active={filters.sort} onSort={(sort) => update({ sort })} />
                <th className="w-48 px-4 py-3 font-medium">Spread (p10–p90)</th>
                <SortHeader label="Samples" sortKey="samples" active={filters.sort} onSort={(sort) => update({ sort })} />
              </tr>
            </thead>
            <tbody className="divide-y divide-night-800/80">
              {sorted.map((r, i) => (
                <tr key={r.id} className="bg-night-950/40 hover:bg-night-800/50">
                  <td className="px-4 py-3 tabular-nums text-night-500">{i + 1}</td>
                  <td className="px-4 py-3 font-medium text-night-100">{r.gpu_model}</td>
                  <td className="px-4 py-3">
                    <LayerBadge
                      runtime={r.port_runtime}
                      active={filters.port_runtime === r.port_runtime}
                      onPick={(port_runtime) => update({ port_runtime })}
                    />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-night-300">{r.resolution}</td>
                  <td className="px-4 py-3 text-right text-base font-semibold tabular-nums text-white">
                    {fmt(r.stats.medianFps)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-night-300">{fmt(r.stats.meanFps, 1)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-night-300">{fmt(r.stats.meanLow, 1)}</td>
                  <td className="px-4 py-3">
                    <SpreadBar row={r} max={scaleMax} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-night-400">{r.sample_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * Right-aligned numeric column header that sorts the table by its key. Sorting is always
 * highest-first, so the active column shows a down caret; inactive ones show a faint one on hover.
 * The caret sits left of the label so the label stays flush with the numbers below it.
 */
function SortHeader({
  label,
  sortKey,
  active,
  onSort,
}: {
  label: string;
  sortKey: SortKey;
  active: SortKey;
  onSort: (k: SortKey) => void;
}) {
  const isActive = active === sortKey;
  return (
    <th className="px-4 py-3 text-right font-medium" aria-sort={isActive ? "descending" : undefined}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={isActive ? `Sorted by ${SORTS[sortKey].label}` : `Sort by ${SORTS[sortKey].label}`}
        className={`group -mx-1 inline-flex items-center whitespace-nowrap gap-1 rounded px-1 uppercase tracking-wide transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sunset-gold ${
          isActive ? "text-white" : "hover:text-white"
        }`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className={`size-3.5 transition-opacity ${isActive ? "opacity-100" : "opacity-0 group-hover:opacity-50 group-focus-visible:opacity-50"}`}
          fill="currentColor"
        >
          <path d="M5.5 7.5h9L10 13z" />
        </svg>
        {label}
      </button>
    </th>
  );
}

function SpreadBar({ row, max }: { row: StatRow; max: number }) {
  const { p10, p90, medianFps } = row.stats;
  if (p10 === null || p90 === null || medianFps === null) return null;
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div
      className="relative h-2 rounded-full bg-night-800"
      title={`p10 ${p10} · median ${medianFps} · p90 ${p90} FPS`}
      aria-label={`p10 ${p10}, median ${medianFps}, p90 ${p90} FPS`}
    >
      <div
        className="absolute inset-y-0 rounded-full bg-sunset-linear opacity-60"
        style={{ left: pct(p10), width: `calc(${pct(p90)} - ${pct(p10)} + 2px)` }}
      />
      <div className="absolute -top-0.5 h-3 w-0.5 rounded bg-white" style={{ left: pct(medianFps) }} />
    </div>
  );
}

/** Colored layer pill; clicking it filters the leaderboard to that layer. */
function LayerBadge({ runtime, active, onPick }: { runtime: string; active: boolean; onPick: (r: LeaderboardRuntime) => void }) {
  const color = layerColor(runtime);
  const className = "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium";
  const style = { color, borderColor: `${color}66`, backgroundColor: `${color}1a` };
  if (active || !(LEADERBOARD_RUNTIMES as readonly string[]).includes(runtime)) {
    return (
      <span className={className} style={style}>
        {runtime}
      </span>
    );
  }
  return (
    <button
      type="button"
      title={`Show only ${runtime}`}
      onClick={() => onPick(runtime as LeaderboardRuntime)}
      className={`${className} cursor-pointer transition hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ ...style, outlineColor: color }}
    >
      {runtime}
    </button>
  );
}
