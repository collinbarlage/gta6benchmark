import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Combobox } from "../components/Combobox";
import { Notice } from "../components/Notice";
import { Select, optionsOf } from "../components/Select";
import { Turnstile, type TurnstileHandle } from "../components/Turnstile";
import { ApiClientError, submitBenchmark } from "../lib/api";
import { getDeviceToken } from "../lib/deviceToken";
import { DEV_MODE, TURNSTILE_SITE_KEY } from "../lib/env";
import { Link } from "../lib/router";
import { invalidateSummaries } from "../lib/summaries";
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
  knownVersionsFor,
  layerColor,
  type FrameGenMultiplier,
  type Launcher,
  type PortRuntime,
  type Preset,
  type Resolution,
  type Upscaling,
} from "../shared/constants";
import { CPU_MODELS, GPU_MODELS } from "../shared/hardware";
import { renderedFps } from "../shared/aggregate";
import type { BenchmarkInput, SubmitBenchmarkResponse } from "../shared/types";
import { validateBenchmarkInput } from "../shared/validation";
import { leaderboardHref } from "./Leaderboard";

interface FormState {
  port_runtime: PortRuntime | "";
  runtime_version: string;
  launcher: Launcher | "";
  gpu_model: string;
  cpu_model: string;
  ram_gb: string;
  resolution: Resolution;
  upscaling: Upscaling;
  frame_gen: boolean;
  frame_gen_multiplier: FrameGenMultiplier;
  preset: Preset;
  avg_fps: string;
  one_percent_low: string;
}

const HW_KEY = "gta6bench_last_hardware";

const RAM_OPTIONS = RAM_SIZES.map((n) => ({ value: String(n), label: `${n} GB` }));

/** Select value for the "type it yourself" escape hatch; never submitted. */
const OTHER_VERSION = "__other__";

function initialState(): FormState {
  let hw: Partial<FormState> = {};
  try {
    hw = JSON.parse(localStorage.getItem(HW_KEY) ?? "{}");
  } catch {
    /* ignore */
  }
  return {
    port_runtime: "",
    runtime_version: "",
    launcher: "",
    gpu_model: GPU_MODELS.includes(hw.gpu_model ?? "") ? hw.gpu_model! : "",
    cpu_model: CPU_MODELS.includes(hw.cpu_model ?? "") ? hw.cpu_model! : "",
    // Older saves could hold any number; only keep it if it's still a real RAM size.
    ram_gb: isRamSize(Number(hw.ram_gb)) ? hw.ram_gb! : "32",
    resolution: "1440p",
    upscaling: "Native",
    frame_gen: false,
    frame_gen_multiplier: 2,
    preset: "Series X",
    avg_fps: "",
    one_percent_low: "",
  };
}

function toCandidate(form: FormState) {
  return {
    ...form,
    ram_gb: Number(form.ram_gb),
    frame_gen_multiplier: form.frame_gen ? form.frame_gen_multiplier : null,
    avg_fps: Number(form.avg_fps),
    one_percent_low: Number(form.one_percent_low),
  };
}

export function Submit() {
  const [form, setForm] = useState<FormState>(initialState);
  const [token, setToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [customVersion, setCustomVersion] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ res: SubmitBenchmarkResponse; input: BenchmarkInput } | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);

  // Run the bot check only once the form would pass validation, not on every page load.
  // Re-runs after a submit or token expiry, as soon as the form is complete again.
  const formComplete = useMemo(() => validateBenchmarkInput(toCandidate(form)).ok, [form]);
  useEffect(() => {
    if (formComplete && !token && !turnstileError) turnstile.current?.execute();
  }, [formComplete, token, turnstileError]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const knownVersions = knownVersionsFor(form.port_runtime);
  const showVersionText = knownVersions.length === 0 || customVersion;

  function changeRuntime(v: PortRuntime | "") {
    if (v === form.port_runtime) return;
    // A version from one layer means nothing for another, so start fresh.
    setForm((f) => ({ ...f, port_runtime: v, runtime_version: "" }));
    setCustomVersion(false);
  }

  function pickVersion(v: string) {
    const other = v === OTHER_VERSION;
    setCustomVersion(other);
    set("runtime_version", other ? "" : v);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErrors([]);

    const parsed = validateBenchmarkInput(toCandidate(form)); // same validator the server runs
    if (!parsed.ok) return setErrors(parsed.errors);
    if (!token) {
      // Clearing the error lets the effect above retry a failed check.
      if (turnstileError) setTurnstileError(null);
      else turnstile.current?.execute();
      return;
    }

    setBusy(true);
    try {
      const res = await submitBenchmark({
        ...parsed.value,
        device_token: getDeviceToken(),
        "cf-turnstile-response": token,
      });
      localStorage.setItem(HW_KEY, JSON.stringify({ gpu_model: form.gpu_model, cpu_model: form.cpu_model, ram_gb: form.ram_gb }));
      invalidateSummaries();
      setDone({ res, input: parsed.value });
      setForm((f) => ({ ...f, avg_fps: "", one_percent_low: "" }));
    } catch (err) {
      const e = err as ApiClientError;
      setErrors([e.message, ...(e.details ?? [])]);
    } finally {
      setBusy(false);
      turnstile.current?.reset(); // tokens are single-use
    }
  }

  if (done) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <Notice tone="ok" title={done.res.updated ? "Benchmark updated" : "Benchmark submitted"}>
          {done.res.updated
            ? "You'd already submitted for this layer, version and resolution, so your previous numbers were replaced."
            : "Thanks! Your result now counts toward the leaderboard."}
          {done.res.dev_mode && " (dev mode: saved as a separate dev row.)"}
        </Notice>
        <div className="flex flex-wrap gap-3">
          <Link
            className="btn-primary"
            to={leaderboardHref({ port_runtime: done.input.port_runtime, resolution: done.input.resolution, gpu_model: done.input.gpu_model })}
          >
            See how it compares
          </Link>
          <button className="btn-secondary" onClick={() => setDone(null)}>
            Submit another
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Submit a benchmark</h1>
        <p className="mt-1 text-sm text-night-400">
          One entry per browser for each layer, version and resolution; submitting again replaces your earlier numbers.
          We never collect files or anything identifying. <Link to="/privacy" className="link">Privacy</Link>
        </p>
      </section>

      <form onSubmit={onSubmit} className="space-y-6" noValidate>
        <Fieldset title="Compatibility layer">
          <Field label="Layer" htmlFor="port_runtime" required>
            <Select<PortRuntime | "">
              id="port_runtime"
              value={form.port_runtime}
              options={optionsOf(PORT_RUNTIMES, layerColor)}
              onChange={changeRuntime}
            />
          </Field>
          <Field label="Layer version" htmlFor="runtime_version" required>
            {knownVersions.length > 0 && (
              <Select<string>
                id={showVersionText ? "runtime_version_pick" : "runtime_version"}
                value={customVersion ? OTHER_VERSION : form.runtime_version}
                options={[
                  ...knownVersions.map((v) => ({ value: v, label: v })),
                  { value: OTHER_VERSION, label: "Other / custom build…" },
                ]}
                onChange={pickVersion}
              />
            )}
            {showVersionText && (
              <input
                id="runtime_version"
                className={knownVersions.length > 0 ? "input mt-2" : "input"}
                placeholder={knownVersions.length > 0 ? "Type your version" : "e.g. 0.7.2"}
                maxLength={LIMITS.runtimeVersionMaxLength}
                autoFocus={customVersion}
                value={form.runtime_version}
                onChange={(e) => set("runtime_version", e.target.value)}
              />
            )}
          </Field>
          <Field label="Launcher" htmlFor="launcher" required>
            <Select<Launcher | ""> id="launcher" value={form.launcher} options={optionsOf(LAUNCHERS)} onChange={(v) => set("launcher", v)} />
          </Field>
        </Fieldset>

        <Fieldset title="Hardware">
          <div className="sm:col-span-2">
            <Combobox label="GPU" options={GPU_MODELS} value={form.gpu_model} onChange={(v) => set("gpu_model", v)} placeholder="Type to search, e.g. 4070 ti" required />
          </div>
          <Field label="RAM" htmlFor="ram_gb" required>
            <Select<string> id="ram_gb" value={form.ram_gb} options={RAM_OPTIONS} onChange={(v) => set("ram_gb", v)} />
          </Field>
          <div className="sm:col-span-3">
            <Combobox label="CPU" options={CPU_MODELS} value={form.cpu_model} onChange={(v) => set("cpu_model", v)} placeholder="Type to search, e.g. 7800x3d" required />
          </div>
        </Fieldset>

        <Fieldset title="Settings">
          <Field label="Resolution" htmlFor="resolution" required>
            <Select<Resolution> id="resolution" value={form.resolution} options={optionsOf(RESOLUTIONS)} onChange={(v) => set("resolution", v)} />
          </Field>
          <Field label="Upscaling" htmlFor="upscaling" required>
            <Select<Upscaling> id="upscaling" value={form.upscaling} options={optionsOf(UPSCALERS)} onChange={(v) => set("upscaling", v)} />
          </Field>
          <Field label="Graphics preset" htmlFor="preset" required>
            <Select<Preset> id="preset" value={form.preset} options={optionsOf(PRESETS)} onChange={(v) => set("preset", v)} />
          </Field>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-night-700 bg-night-950 px-3 py-2.5 sm:col-span-3">
            <label className="flex items-center gap-3 text-sm text-night-200">
              <input
                type="checkbox"
                className="size-4 accent-glow-500"
                checked={form.frame_gen}
                onChange={(e) => set("frame_gen", e.target.checked)}
              />
              Frame generation enabled
            </label>
            {form.frame_gen && (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-night-400" id="fg-mult-label">
                  Multiplier
                </span>
                <div className="flex rounded-md border border-night-700 p-0.5" role="radiogroup" aria-labelledby="fg-mult-label">
                  {FRAME_GEN_MULTIPLIERS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={form.frame_gen_multiplier === m}
                      onClick={() => set("frame_gen_multiplier", m)}
                      className={`rounded px-2.5 py-1 font-medium tabular-nums transition ${
                        form.frame_gen_multiplier === m ? "bg-sunset font-semibold text-night-950" : "text-night-400 hover:text-white"
                      }`}
                    >
                      {m}x
                    </button>
                  ))}
                </div>
                <span className="text-xs text-night-500">2x = DLSS 3 / FSR 3 / XeSS FG · 3x–4x = DLSS 4 Multi Frame Gen</span>
              </div>
            )}
          </div>
        </Fieldset>

        <Fieldset title="Results">
          <Field label="Average FPS" htmlFor="avg_fps" required>
            <input
              id="avg_fps"
              className="input"
              type="number"
              inputMode="decimal"
              min={LIMITS.fpsMin}
              max={LIMITS.fpsMax}
              step={0.1}
              value={form.avg_fps}
              onChange={(e) => set("avg_fps", e.target.value)}
            />
          </Field>
          <Field label="1% low FPS" htmlFor="one_percent_low" required>
            <input
              id="one_percent_low"
              className="input"
              type="number"
              inputMode="decimal"
              min={LIMITS.fpsMin}
              max={LIMITS.fpsMax}
              step={0.1}
              value={form.one_percent_low}
              onChange={(e) => set("one_percent_low", e.target.value)}
            />
          </Field>
          <RenderedReadout form={form} />
        </Fieldset>

        {errors.length > 0 && (
          <Notice tone="error" title="Couldn't submit">
            <ul className="list-disc space-y-0.5 pl-5">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Notice>
        )}
        {turnstileError && (
          <Notice tone="warn" title="Bot check problem">
            {turnstileError}
          </Notice>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="btn-primary" disabled={busy || verifying}>
            {busy ? "Submitting…" : "Submit benchmark"}
          </button>
          {verifying && <span className="text-sm text-night-500">Verifying you're human…</span>}
          {DEV_MODE && <span className="text-xs text-amber-300">Dev mode: every submit creates a new row.</span>}
        </div>
        {TURNSTILE_SITE_KEY ? (
          <Turnstile
            ref={turnstile}
            siteKey={TURNSTILE_SITE_KEY}
            onRunning={() => setVerifying(true)}
            onToken={(t) => {
              setToken(t);
              setVerifying(false);
              if (t) setTurnstileError(null);
            }}
            onError={(msg) => {
              setVerifying(false);
              setTurnstileError(msg);
            }}
          />
        ) : (
          <Notice tone="warn" title="Turnstile site key missing">
            Set <code>VITE_TURNSTILE_SITE_KEY</code> in your env file.
          </Notice>
        )}
      </form>
    </div>
  );
}

function Fieldset({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-night-800 bg-night-900/60 p-4 sm:p-5">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-glow-400">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-3">{children}</div>
    </fieldset>
  );
}

function Field({ label, htmlFor, required, children }: { label: string; htmlFor: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-night-300">
        {label}
        {required && <span className="text-glow-400"> *</span>}
      </label>
      {children}
    </div>
  );
}

/** Live "without frame gen" math under the FPS inputs. */
function RenderedReadout({ form }: { form: FormState }) {
  const avg = Number(form.avg_fps);
  const low = Number(form.one_percent_low);
  if (!form.frame_gen || !(avg > 0)) {
    return (
      <p className="self-end text-xs text-night-500">
        Use a frame-time tool (e.g. PresentMon, CapFrameX, MangoHud) over a few minutes of gameplay.
        {form.frame_gen && " Enter the FPS shown with frame generation on."}
      </p>
    );
  }
  const base = renderedFps({
    avg_fps: avg,
    one_percent_low: low > 0 ? low : 0,
    frame_gen: true,
    frame_gen_multiplier: form.frame_gen_multiplier,
  });
  return (
    <div className="self-end rounded-lg border border-glow-500/30 bg-glow-500/10 px-3 py-2 text-xs text-glow-100" aria-live="polite">
      <p className="font-semibold">
        ≈ {base.fps} FPS rendered{low > 0 && <> · {base.low} 1% low</>}
      </p>
      <p className="mt-0.5 text-glow-200/70">
        Without frame gen: {avg} ÷ {form.frame_gen_multiplier}. Ranked on the leaderboard's "Rendered" view.
      </p>
    </div>
  );
}
