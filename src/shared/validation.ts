import {
  FRAME_GEN_MULTIPLIERS,
  LAUNCHERS,
  LIMITS,
  PORT_RUNTIMES,
  PRESETS,
  RAM_SIZES,
  RESOLUTIONS,
  UPSCALERS,
  isRamSize,
} from "./constants";
import { CPU_SET, GPU_SET } from "./hardware";
import type { BenchmarkInput } from "./types";

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION_RE = /^[a-z0-9][a-z0-9.+_-]*$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function normalizeRuntimeVersion(value: string): string {
  return value.trim().toLowerCase().replace(/^v(?=\d)/, "");
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/** Round to 1 decimal place so stored values stay tidy. */
const round1 = (n: number) => Math.round(n * 10) / 10;

export interface ValidateOptions {
  /**
   * Accept a missing/null one_percent_low. Off for user submissions (the submit page and API
   * require it); on for imported data such as fixtures, where many sources only give an average.
   */
  allowMissingLow?: boolean;
}

export function validateBenchmarkInput(raw: unknown, opts: ValidateOptions = {}): ValidationResult<BenchmarkInput> {
  const errors: string[] = [];
  if (typeof raw !== "object" || raw === null) return { ok: false, errors: ["Body must be a JSON object."] };
  const r = raw as Record<string, unknown>;

  if (!oneOf(PORT_RUNTIMES, r.port_runtime)) errors.push("port_runtime is invalid.");
  if (!oneOf(LAUNCHERS, r.launcher)) errors.push("launcher is invalid.");
  if (!oneOf(RESOLUTIONS, r.resolution)) errors.push("resolution is invalid.");
  if (!oneOf(UPSCALERS, r.upscaling)) errors.push("upscaling is invalid.");
  if (!oneOf(PRESETS, r.preset)) errors.push("preset is invalid.");
  if (typeof r.frame_gen !== "boolean") errors.push("frame_gen must be a boolean.");
  const multiplier = r.frame_gen_multiplier ?? null;
  if (r.frame_gen === true && !(FRAME_GEN_MULTIPLIERS as readonly unknown[]).includes(multiplier)) {
    errors.push(`frame_gen_multiplier must be one of ${FRAME_GEN_MULTIPLIERS.join(", ")} when frame generation is on.`);
  }
  if (typeof r.gpu_model !== "string" || !GPU_SET.has(r.gpu_model)) errors.push("gpu_model must be from the GPU list.");
  if (typeof r.cpu_model !== "string" || !CPU_SET.has(r.cpu_model)) errors.push("cpu_model must be from the CPU list.");

  let version = "";
  if (typeof r.runtime_version !== "string") {
    errors.push("runtime_version is required.");
  } else {
    version = normalizeRuntimeVersion(r.runtime_version);
    if (!version || version.length > LIMITS.runtimeVersionMaxLength || !VERSION_RE.test(version)) {
      errors.push("runtime_version must look like 0.7.2 (letters, digits, . - + _ only).");
    }
  }

  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  const ram = num(r.ram_gb);
  if (!isRamSize(ram)) errors.push(`ram_gb must be one of ${RAM_SIZES.join(", ")} (installed GB).`);
  const avg = num(r.avg_fps);
  const lowMissing = r.one_percent_low === null || r.one_percent_low === undefined;
  const low = num(r.one_percent_low);
  if (!(avg >= LIMITS.fpsMin && avg <= LIMITS.fpsMax)) errors.push(`avg_fps must be between ${LIMITS.fpsMin} and ${LIMITS.fpsMax}.`);
  if (lowMissing && opts.allowMissingLow) {
    // fine: stored as null
  } else if (!(low >= LIMITS.fpsMin && low <= LIMITS.fpsMax)) {
    errors.push(`one_percent_low must be between ${LIMITS.fpsMin} and ${LIMITS.fpsMax}.`);
  } else if (low > avg) {
    errors.push("one_percent_low cannot be higher than avg_fps.");
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    value: {
      port_runtime: r.port_runtime as BenchmarkInput["port_runtime"],
      runtime_version: version,
      launcher: r.launcher as BenchmarkInput["launcher"],
      gpu_model: r.gpu_model as string,
      cpu_model: r.cpu_model as string,
      ram_gb: ram,
      resolution: r.resolution as BenchmarkInput["resolution"],
      upscaling: r.upscaling as BenchmarkInput["upscaling"],
      frame_gen: r.frame_gen as boolean,
      // Ignore any multiplier sent with frame_gen off.
      frame_gen_multiplier: r.frame_gen === true ? (multiplier as BenchmarkInput["frame_gen_multiplier"]) : null,
      preset: r.preset as BenchmarkInput["preset"],
      avg_fps: round1(avg),
      one_percent_low: lowMissing && opts.allowMissingLow ? null : round1(low),
    },
  };
}
