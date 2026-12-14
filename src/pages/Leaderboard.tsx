import { useEffect, useMemo, useState } from "react";
import { Combobox } from "../components/Combobox";
import { firebaseConfigured } from "../lib/firebase";
import { Link, useLocation } from "../lib/router";
import { Notice } from "../components/Notice";
import { fetchSummaries, type LeaderboardFilters, type LeaderboardRow } from "../lib/summaries";
import { PORT_RUNTIMES, RESOLUTIONS, type PortRuntime, type Resolution } from "../shared/constants";
import { GPU_MODELS } from "../shared/hardware";

type SortKey = "median" | "mean" | "low" | "samples";
const SORTS: Record<SortKey, { label: string; value: (r: LeaderboardRow) => number }> = {
  median: { label: "Median FPS", value: (r) => r.stats.medianFps ?? 0 },
  mean: { label: "Mean FPS", value: (r) => r.stats.meanFps ?? 0 },
  low: { label: "Avg 1% low", value: (r) => r.stats.meanLow ?? 0 },
  samples: { label: "Samples", value: (r) => r.sample_count },
};

const DEFAULT_RES: Resolution = "1440p";

/** Filters live in the URL so results are linkable. `res=all` means no resolution filter. */
function readFilters(search: string): LeaderboardFilters & { sort: SortKey } {
  const p = new URLSearchParams(search);
  const runtime = p.get("runtime") ?? "";
  const res = p.get("res");
  const sort = p.get("sort") as SortKey | null;
  return {
    port_runtime: (PORT_RUNTIMES as readonly string[]).includes(runtime) ? (runtime as PortRuntime) : "",
    resolution: res === "all" ? "" : (RESOLUTIONS as readonly string[]).includes(res ?? "") ? (res as Resolution) : DEFAULT_RES,
    gpu_model: GPU_MODELS.includes(p.get("gpu") ?? "") ? p.get("gpu")! : "",
    sort: sort && sort in SORTS ? sort : "median",
  };
}

export function leaderboardHref(f: Partial<LeaderboardFilters>) {
  const p = new URLSearchParams();
  if (f.port_runtime) p.set("runtime", f.port_runtime);
  p.set("res", f.resolution || "all");
  if (f.gpu_model) p.set("gpu", f.gpu_model);
  return `/?${p}`;
}

const fmt = (n: number | null, digits = 0) => (n === null ? "—" : n.toFixed(digits));

export function Leaderboard() {
  const { search } = useLocation();
  const filters = useMemo(() => readFilters(search), [search]);
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const update = (patch: Partial<ReturnType<typeof readFilters>>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams();
    if (next.port_runtime) p.set("runtime", next.port_runtime);
    if (next.resolution !== DEFAULT_RES) p.set("res", next.resolution || "all");
    if (next.gpu_model) p.set("gpu", next.gpu_model);
    if (next.sort !== "median") p.set("sort", next.sort);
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
  }, [filters.port_runtime, filters.resolution, filters.gpu_model]);

  const sorted = useMemo(() => {
    if (!rows) return null;
    const v = SORTS[filters.sort].value;
    return [...rows].sort((a, b) => v(b) - v(a) || b.sample_count - a.sample_count);
  }, [rows, filters.sort]);

  const scaleMax = useMemo(
    () => Math.max(60, ...(sorted ?? []).map((r) => r.stats.p90 ?? r.stats.meanFps ?? 0)) * 1.05,
    [sorted],
  );

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Leaderboard</h1>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">
          Community-submitted average FPS by compatibility layer, GPU and resolution. Medians and percentiles are
          computed from per-FPS histograms, so one wild outlier can't drag a row around.
        </p>
      </section>

      <section className="grid gap-4 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.6fr_0.9fr]">
        <div>
          <label className="mb-1 block text-sm font-medium text-zinc-300" htmlFor="f-runtime">
            Compatibility layer
          </label>
          <select
            id="f-runtime"
            className="input"
            value={filters.port_runtime}
            onChange={(e) => update({ port_runtime: e.target.value as PortRuntime | "" })}
          >
            <option value="">All layers</option>
            {PORT_RUNTIMES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <div>
          <span className="mb-1 block text-sm font-medium text-zinc-300">Resolution</span>
          <div className="flex rounded-lg border border-zinc-700 bg-zinc-950 p-0.5" role="group" aria-label="Resolution">
            {(["", ...RESOLUTIONS] as const).map((r) => (
              <button
                key={r || "all"}
                type="button"
                aria-pressed={filters.resolution === r}
                onClick={() => update({ resolution: r })}
                className={`flex-1 rounded-md px-2 py-1.5 text-sm font-medium transition ${
                  filters.resolution === r ? "bg-pink-500 text-white" : "text-zinc-400 hover:text-white"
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
          <label className="mb-1 block text-sm font-medium text-zinc-300" htmlFor="f-sort">
            Sort by
          </label>
          <select id="f-sort" className="input" value={filters.sort} onChange={(e) => update({ sort: e.target.value as SortKey })}>
            {Object.entries(SORTS).map(([k, s]) => (
              <option key={k} value={k}>
                {s.label}
              </option>
            ))}
          </select>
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
            <div key={i} className="h-14 animate-pulse rounded-lg bg-zinc-900" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-700 p-10 text-center">
          <p className="text-zinc-300">No results for these filters yet.</p>
          <Link to="/submit" className="btn-primary mt-4 inline-block">
            Submit the first benchmark
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-zinc-800">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-zinc-900 text-xs uppercase tracking-wide text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <th className="px-4 py-3 font-medium">GPU</th>
                <th className="px-4 py-3 font-medium">Layer</th>
                <th className="px-4 py-3 font-medium">Res</th>
                <th className="px-4 py-3 text-right font-medium">Median</th>
                <th className="px-4 py-3 text-right font-medium">Mean</th>
                <th className="px-4 py-3 text-right font-medium">1% low</th>
                <th className="w-48 px-4 py-3 font-medium">Spread (p10–p90)</th>
                <th className="px-4 py-3 text-right font-medium">Samples</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {sorted.map((r, i) => (
                <tr key={r.id} className="bg-zinc-950 hover:bg-zinc-900/70">
                  <td className="px-4 py-3 tabular-nums text-zinc-500">{i + 1}</td>
                  <td className="px-4 py-3 font-medium text-zinc-100">{r.gpu_model}</td>
                  <td className="px-4 py-3 text-zinc-300">{r.port_runtime}</td>
                  <td className="px-4 py-3 text-zinc-300">{r.resolution}</td>
                  <td className="px-4 py-3 text-right text-base font-semibold tabular-nums text-white">{fmt(r.stats.medianFps)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-300">{fmt(r.stats.meanFps, 1)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-300">{fmt(r.stats.meanLow, 1)}</td>
                  <td className="px-4 py-3">
                    <SpreadBar row={r} max={scaleMax} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-400">{r.sample_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SpreadBar({ row, max }: { row: LeaderboardRow; max: number }) {
  const { p10, p90, medianFps } = row.stats;
  if (p10 === null || p90 === null || medianFps === null) return null;
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div
      className="relative h-2 rounded-full bg-zinc-800"
      title={`p10 ${p10} · median ${medianFps} · p90 ${p90} FPS`}
      aria-label={`p10 ${p10}, median ${medianFps}, p90 ${p90} FPS`}
    >
      <div
        className="absolute inset-y-0 rounded-full bg-gradient-to-r from-pink-500/50 to-orange-400/50"
        style={{ left: pct(p10), width: `calc(${pct(p90)} - ${pct(p10)} + 2px)` }}
      />
      <div className="absolute -top-0.5 h-3 w-0.5 rounded bg-white" style={{ left: pct(medianFps) }} />
    </div>
  );
}
