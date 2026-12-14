import type { Launcher, PortRuntime, Preset, Resolution, Upscaling } from "./constants";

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
  preset: Preset;
  avg_fps: number;
  one_percent_low: number;
}

/** Where a benchmark row came from. `dev` and `fixture` rows can be purged by script. */
export type BenchmarkSource = "user" | "dev" | "fixture";

/** benchmarks/{device_hash}_{port_runtime}_{sanitized_runtime_version}_{resolution} */
export interface BenchmarkDoc extends BenchmarkInput {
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
  low_fps_sum: number;
  /** Math.round(avg_fps) -> count */
  fps_buckets: Record<string, number>;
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
