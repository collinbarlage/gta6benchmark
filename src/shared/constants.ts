// Shared constants used by both the React app and Cloud Functions.
// Keep this file dependency-free: it is compiled into functions/lib as well.

export const PORT_RUNTIMES = [
  "VODKA",
  "VODKA-RDNA",
  "LarpCity",
  "Foxhound",
  "VIctory",
  "OceanDrive",
  "XCL",
  "Other",
] as const;
export type PortRuntime = (typeof PORT_RUNTIMES)[number];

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

export const LIMITS = {
  ramMin: 4,
  ramMax: 512,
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
  rateLimits: "rate_limits",
} as const;
