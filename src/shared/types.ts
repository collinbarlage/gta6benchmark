import type { FrameGenMultiplier, Launcher, PortRuntime, Preset, Resolution, Upscaling } from "./constants";

/** Benchmark fields supplied by the user (validated + normalized). */
export interface BenchmarkInput {
  port_runtime: PortRuntime;
  runtime_version: string;
  launcher: Launcher;
  gpu_model: string;
  cpu_model: string;
  ram_gb: number;
  resolution: Resolution;
  upscaling: Upscaling;
  frame_gen: boolean;
  /** Required when frame_gen is true (2, 3 or 4); null when frame_gen is false. */
  frame_gen_multiplier: FrameGenMultiplier | null;
  preset: Preset;
  /** As displayed (includes generated frames when frame_gen is on). */
  avg_fps: number;
  /** null when the source didn't report one (imported data only; the submit page requires it). */
  one_percent_low: number | null;
}

/** Where a benchmark row came from. `dev` and `fixture` rows can be purged by script. */
export type BenchmarkSource = "user" | "dev" | "fixture";

/** benchmarks/{device_hash}_{port_runtime}_{sanitized_runtime_version}_{resolution} */
export interface BenchmarkDoc extends BenchmarkInput {
  /** Rendered FPS with generated frames removed: avg_fps / frame_gen_multiplier (= avg_fps without FG). */
  base_fps: number;
  base_one_percent_low: number | null;
  device_hash: string;
  ip_hash: string | null;
  /** When ip_hash should be nulled; null once scrubbed. Lets the scrub job use a single-field range query. */
  ip_hash_expires_at: Date | null;
  source: BenchmarkSource;
  updated_at: Date;
}

/** summaries/{port_runtime}_{sanitized_gpu}_{resolution} */
export interface SummaryDoc {
  port_runtime: PortRuntime;
  gpu_model: string;
  resolution: Resolution;
  sample_count: number;
  avg_fps_sum: number;
  /** Sum over the samples that reported a 1% low (see low_sample_count). */
  low_fps_sum: number;
  /**
   * How many samples reported a 1% low, i.e. the divisor for low_fps_sum and base_low_sum.
   * Missing on summaries written before 1% low became optional: then every sample had one.
   */
  low_sample_count?: number;
  /** Math.round(avg_fps) -> count */
  fps_buckets: Record<string, number>;
  /** Same aggregates over rendered FPS (frame generation removed). */
  base_fps_sum: number;
  base_low_sum: number;
  /** Math.round(base_fps) -> count */
  base_fps_buckets: Record<string, number>;
}

/**
 * hw_summaries/{port_runtime}_{sanitized_gpu}_{sanitized_cpu}_{ram_gb}gb_{resolution}
 * The leaderboard merges these back into per-GPU rows when filtering by CPU and/or RAM.
 */
export interface HwSummaryDoc extends SummaryDoc {
  cpu_model: string;
  ram_gb: number;
}

/** rate_limits/{ip_hash} */
export interface RateLimitDoc {
  window_start: Date;
  count: number;
  expires_at: Date;
}

// ---- HTTP API ----

export interface SubmitBenchmarkRequest extends BenchmarkInput {
  device_token: string;
  "cf-turnstile-response": string;
}

export interface SubmitBenchmarkResponse {
  ok: true;
  /** true when an existing entry for this device/runtime/version/resolution was replaced. */
  updated: boolean;
  summary_id: string;
  dev_mode: boolean;
}

export interface DeleteMyDataRequest {
  device_token: string;
}

export interface DeleteMyDataResponse {
  ok: true;
  deleted: number;
}

export interface ApiErrorResponse {
  ok: false;
  error: string;
  details?: string[];
}
