// Shared constants used by both the React app and Cloud Functions.
// Keep this file dependency-free: it is compiled into functions/lib as well.

export const PORT_RUNTIMES = [
  "VODKA",
  "VODKA-RDNA",
  "LarpCity",
  "Foxhound",
  "VIctory",
  "OceanDrive",
] as const;
export type PortRuntime = (typeof PORT_RUNTIMES)[number];

/**
 * Layers the leaderboard can filter by: every submittable layer plus "Other", which can no
 * longer be submitted but still has older entries in the database.
 */
export const LEADERBOARD_RUNTIMES = [...PORT_RUNTIMES, "Other"] as const;
export type LeaderboardRuntime = (typeof LEADERBOARD_RUNTIMES)[number];

/** Each layer's color in dropdowns and the leaderboard. */
export const LAYER_COLORS: Record<PortRuntime, string> = {
  VODKA: "#f97316",
  "VODKA-RDNA": "#f9162a",
  LarpCity: "#e963c7",
  Foxhound: "#ffdb72",
  VIctory: "#58dd8d",
  OceanDrive: "#f5a4a4",
};

/** Color for a stored layer name; a layer with no color (e.g. old "Other" rows) gets neutral gray. */
export function layerColor(runtime: string): string {
  return LAYER_COLORS[runtime as PortRuntime] ?? "#94a3b8";
}

/**
 * Release versions we know exist for each layer, newest first. Layers listed here get a
 * version dropdown (plus an "Other" escape hatch); every other layer gets a free-text input.
 * Values must already be in normalizeRuntimeVersion() form (lowercase, no leading "v").
 * Source: versions stated in r/FitGirlRepack posts, Nov 30 – Dec 14 2026 (fixtures/reddit.json).
 */
export const KNOWN_RUNTIME_VERSIONS: Partial<Record<PortRuntime, readonly string[]>> = {
  VODKA: ["0.7.3", "0.7.2", "0.7.1", "0.7.0", "0.6.3", "0.6.0", "0.5.5", "0.5.3", "0.5.2"],
  "VODKA-RDNA": ["1.4.1-pre.1"],
  LarpCity: [
    "1.3.1",
    "1.3.1-rc.4",
    "1.3.1-rc.3",
    "1.3.1-rc.2",
    "1.3.0",
    "1.2.6",
    "1.2.6-rc.1",
    "1.2.5",
    "1.2.4",
    "1.2.3",
    "1.2.2",
    "1.2.1",
    "1.1.20",
    "1.1.11",
    "1.1.6",
    "1.1.4",
  ],
  Foxhound: ["0.8.2"],
  VIctory: ["2026.11.30.03"],
};

export function knownVersionsFor(runtime: PortRuntime | ""): readonly string[] {
  return (runtime && KNOWN_RUNTIME_VERSIONS[runtime]) || [];
}

export const LAUNCHERS = [
  "VODKA Launcher",
  "RecompLauncher",
  "OceanDrive",
  "Direct / CLI",
  "Steam",
  "Other",
] as const;
export type Launcher = (typeof LAUNCHERS)[number];

export const RESOLUTIONS = ["1080p", "1440p", "4K"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export const UPSCALERS = ["Native", "DLSS", "FSR", "XeSS"] as const;
export type Upscaling = (typeof UPSCALERS)[number];

export const PRESETS = ["Series S", "Series X", "Custom"] as const;
export type Preset = (typeof PRESETS)[number];

/**
 * Frame generation output multiplier: displayed frames per rendered frame.
 * DLSS 3 / FSR 3 / XeSS FG = 2x; DLSS 4 Multi Frame Generation = 3x or 4x.
 */
export const FRAME_GEN_MULTIPLIERS = [2, 3, 4] as const;
export type FrameGenMultiplier = (typeof FRAME_GEN_MULTIPLIERS)[number];

/**
 * Installed RAM totals (GB) we accept. Real systems only come in combinations of standard
 * module sizes (4/8/16/24/32/48/64 GB sticks, plus soldered laptop/handheld memory), so odd
 * totals like 17 or 30 are typos or "usable memory" readings. Ascending; append if a new size ships.
 */
export const RAM_SIZES = [4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 56, 64, 72, 80, 96, 112, 128, 160, 192, 256, 384, 512] as const;
export type RamSize = (typeof RAM_SIZES)[number];

export function isRamSize(n: unknown): n is RamSize {
  return (RAM_SIZES as readonly unknown[]).includes(n);
}

export const LIMITS = {
  fpsMin: 1,
  fpsMax: 1000,
  runtimeVersionMaxLength: 32,
} as const;

/** Max submissions per IP hash per window. */
export const RATE_LIMIT_MAX = 5;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

/** Max deleteMyData calls per IP hash per window. */
export const DELETE_RATE_LIMIT_MAX = 10;

/** ip_hash is nulled this long after the last write. */
export const IP_HASH_RETENTION_DAYS = 30;

/** localStorage key for the anonymous device UUID. */
export const DEVICE_TOKEN_KEY = "gta6bench_device_token";

/** Request header the frontend sends when started with `npm run devmode`. Only honored by the emulator. */
export const DEV_MODE_HEADER = "x-gta6bench-dev";

export const COLLECTIONS = {
  benchmarks: "benchmarks",
  summaries: "summaries",
  /** Same aggregates as `summaries`, also split by CPU and RAM. Read only when the leaderboard filters on those. */
  hwSummaries: "hw_summaries",
  rateLimits: "rate_limits",
} as const;

export type SummaryCollection = typeof COLLECTIONS.summaries | typeof COLLECTIONS.hwSummaries;
