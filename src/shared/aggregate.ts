import type { PortRuntime, Resolution } from "./constants";
import type { RateLimitDoc, SummaryDoc } from "./types";

export interface SummaryKey {
  port_runtime: PortRuntime;
  gpu_model: string;
  resolution: Resolution;
}

export interface Sample {
  avg_fps: number;
  one_percent_low: number;
}

/** Avoid float drift from repeated add/subtract of decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

export function fpsBucketKey(fps: number): string {
  return String(Math.round(fps));
}

export function emptySummary(key: SummaryKey): SummaryDoc {
  return {
    port_runtime: key.port_runtime,
    gpu_model: key.gpu_model,
    resolution: key.resolution,
    sample_count: 0,
    avg_fps_sum: 0,
    low_fps_sum: 0,
    fps_buckets: {},
  };
}

export function addSample(summary: SummaryDoc, sample: Sample): SummaryDoc {
  const key = fpsBucketKey(sample.avg_fps);
  return {
    ...summary,
    sample_count: summary.sample_count + 1,
    avg_fps_sum: round2(summary.avg_fps_sum + sample.avg_fps),
    low_fps_sum: round2(summary.low_fps_sum + sample.one_percent_low),
    fps_buckets: { ...summary.fps_buckets, [key]: (summary.fps_buckets[key] ?? 0) + 1 },
  };
}

/** Returns null when the summary has no samples left (caller should delete the doc). */
export function removeSample(summary: SummaryDoc, sample: Sample): SummaryDoc | null {
  const count = summary.sample_count - 1;
  if (count <= 0) return null;

  const key = fpsBucketKey(sample.avg_fps);
  const buckets = { ...summary.fps_buckets };
  const left = (buckets[key] ?? 0) - 1;
  if (left > 0) buckets[key] = left;
  else delete buckets[key];

  return {
    ...summary,
    sample_count: count,
    avg_fps_sum: Math.max(0, round2(summary.avg_fps_sum - sample.avg_fps)),
    low_fps_sum: Math.max(0, round2(summary.low_fps_sum - sample.one_percent_low)),
    fps_buckets: buckets,
  };
}

export interface RateLimitDecision {
  allowed: boolean;
  doc: RateLimitDoc;
}

/** Fixed-window counter. When not allowed, `doc` is the unchanged existing doc. */
export function nextRateLimit(
  existing: RateLimitDoc | null,
  now: Date,
  max: number,
  windowMs: number,
): RateLimitDecision {
  const fresh = !existing || now.getTime() - existing.window_start.getTime() >= windowMs;
  if (fresh) {
    return {
      allowed: true,
      doc: { window_start: now, count: 1, expires_at: new Date(now.getTime() + windowMs) },
    };
  }
  if (existing.count >= max) return { allowed: false, doc: existing };
  return { allowed: true, doc: { ...existing, count: existing.count + 1 } };
}
