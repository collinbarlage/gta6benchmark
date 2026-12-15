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
  frame_gen: boolean;
  frame_gen_multiplier: number | null;
}

/** Avoid float drift from repeated add/subtract of decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * FPS actually rendered by the GPU, i.e. what the user gets without frame generation:
 * displayed FPS divided by the frame-gen multiplier (2x/3x/4x). Without frame gen it equals
 * the displayed value. Always derived from the input fields, so adding and removing a
 * sample from a summary use exactly the same numbers.
 */
export function renderedFps(s: Sample): { fps: number; low: number } {
  const m = s.frame_gen && s.frame_gen_multiplier && s.frame_gen_multiplier > 1 ? s.frame_gen_multiplier : 1;
  return { fps: round1(s.avg_fps / m), low: round1(s.one_percent_low / m) };
}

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
    base_fps_sum: 0,
    base_low_sum: 0,
    base_fps_buckets: {},
  };
}

function bump(buckets: Record<string, number> | undefined, fps: number, delta: 1 | -1): Record<string, number> {
  const out = { ...buckets };
  const key = fpsBucketKey(fps);
  const next = (out[key] ?? 0) + delta;
  if (next > 0) out[key] = next;
  else delete out[key];
  return out;
}

export function addSample(summary: SummaryDoc, sample: Sample): SummaryDoc {
  const base = renderedFps(sample);
  return {
    ...summary,
    sample_count: summary.sample_count + 1,
    avg_fps_sum: round2(summary.avg_fps_sum + sample.avg_fps),
    low_fps_sum: round2(summary.low_fps_sum + sample.one_percent_low),
    fps_buckets: bump(summary.fps_buckets, sample.avg_fps, 1),
    base_fps_sum: round2((summary.base_fps_sum ?? 0) + base.fps),
    base_low_sum: round2((summary.base_low_sum ?? 0) + base.low),
    base_fps_buckets: bump(summary.base_fps_buckets, base.fps, 1),
  };
}

/** Returns null when the summary has no samples left (caller should delete the doc). */
export function removeSample(summary: SummaryDoc, sample: Sample): SummaryDoc | null {
  const count = summary.sample_count - 1;
  if (count <= 0) return null;
  const base = renderedFps(sample);
  return {
    ...summary,
    sample_count: count,
    avg_fps_sum: Math.max(0, round2(summary.avg_fps_sum - sample.avg_fps)),
    low_fps_sum: Math.max(0, round2(summary.low_fps_sum - sample.one_percent_low)),
    fps_buckets: bump(summary.fps_buckets, sample.avg_fps, -1),
    base_fps_sum: Math.max(0, round2((summary.base_fps_sum ?? 0) - base.fps)),
    base_low_sum: Math.max(0, round2((summary.base_low_sum ?? 0) - base.low)),
    base_fps_buckets: bump(summary.base_fps_buckets, base.fps, -1),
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
