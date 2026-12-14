import type { SummaryDoc } from "./types";

/** Sorted [fps, count] pairs with positive counts. */
function sortedBuckets(buckets: Record<string, number>): Array<[number, number]> {
  return Object.entries(buckets)
    .map(([k, v]) => [Number(k), v] as [number, number])
    .filter(([k, v]) => Number.isFinite(k) && v > 0)
    .sort((a, b) => a[0] - b[0]);
}

export function bucketTotal(buckets: Record<string, number>): number {
  return sortedBuckets(buckets).reduce((n, [, c]) => n + c, 0);
}

/** Value at 0-based rank in the expanded, sorted sample list. */
function valueAtRank(sorted: Array<[number, number]>, rank: number): number {
  let seen = 0;
  for (const [fps, count] of sorted) {
    seen += count;
    if (rank < seen) return fps;
  }
  return sorted[sorted.length - 1][0];
}

/** Exact median of the (rounded) samples. Even counts average the two middle values. */
export function medianFromBuckets(buckets: Record<string, number>): number | null {
  const sorted = sortedBuckets(buckets);
  const n = sorted.reduce((s, [, c]) => s + c, 0);
  if (n === 0) return null;
  if (n % 2 === 1) return valueAtRank(sorted, (n - 1) / 2);
  return (valueAtRank(sorted, n / 2 - 1) + valueAtRank(sorted, n / 2)) / 2;
}

/** Nearest-rank percentile, p in [0, 100]. */
export function percentileFromBuckets(buckets: Record<string, number>, p: number): number | null {
  const sorted = sortedBuckets(buckets);
  const n = sorted.reduce((s, [, c]) => s + c, 0);
  if (n === 0) return null;
  const clamped = Math.min(100, Math.max(0, p));
  const rank = Math.max(1, Math.ceil((clamped / 100) * n)) - 1;
  return valueAtRank(sorted, rank);
}

export interface SummaryStats {
  samples: number;
  meanFps: number | null;
  medianFps: number | null;
  meanLow: number | null;
  p10: number | null;
  p90: number | null;
}

export function summaryStats(s: SummaryDoc): SummaryStats {
  const n = s.sample_count;
  return {
    samples: n,
    meanFps: n > 0 ? s.avg_fps_sum / n : null,
    medianFps: medianFromBuckets(s.fps_buckets),
    meanLow: n > 0 ? s.low_fps_sum / n : null,
    p10: percentileFromBuckets(s.fps_buckets, 10),
    p90: percentileFromBuckets(s.fps_buckets, 90),
  };
}
