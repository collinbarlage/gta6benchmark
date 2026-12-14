import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Combobox } from "../components/Combobox";
import { Notice } from "../components/Notice";
import { Turnstile, type TurnstileHandle } from "../components/Turnstile";
import { ApiClientError, submitBenchmark } from "../lib/api";
import { getDeviceToken } from "../lib/deviceToken";
import { DEV_MODE, TURNSTILE_SITE_KEY } from "../lib/env";
import { Link } from "../lib/router";
import { invalidateSummaries } from "../lib/summaries";
import {
  LAUNCHERS,
  LIMITS,
  PORT_RUNTIMES,
  PRESETS,
  RESOLUTIONS,
  UPSCALERS,
  type Launcher,
  type PortRuntime,
  type Preset,
  type Resolution,
  type Upscaling,
} from "../shared/constants";
import { CPU_MODELS, GPU_MODELS } from "../shared/hardware";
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
  preset: Preset;
  avg_fps: string;
  one_percent_low: string;
}

const HW_KEY = "gta6bench_last_hardware";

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
    ram_gb: hw.ram_gb ?? "32",
    resolution: "1440p",
    upscaling: "Native",
    frame_gen: false,
    preset: "Series X",
    avg_fps: "",
    one_percent_low: "",
  };
}

export function Submit() {
  const [form, setForm] = useState<FormState>(initialState);
  const [token, setToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ res: SubmitBenchmarkResponse; input: BenchmarkInput } | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErrors([]);

    const candidate = {
      ...form,
      ram_gb: Number(form.ram_gb),
      avg_fps: Number(form.avg_fps),
      one_percent_low: Number(form.one_percent_low),
    };
    const parsed = validateBenchmarkInput(candidate); // same validator the server runs
    if (!parsed.ok) return setErrors(parsed.errors);
    if (!token) return setErrors(["Please wait for the bot check to finish."]);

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
        <p className="mt-1 text-sm text-zinc-400">
          One entry per browser for each layer, version and resolution; submitting again replaces your earlier numbers.
          We never collect files or anything identifying. <Link to="/privacy" className="link">Privacy</Link>
        </p>
      </section>

      <form onSubmit={onSubmit} className="space-y-6" noValidate>
        <Fieldset title="Compatibility layer">
          <Field label="Layer" htmlFor="port_runtime" required>
            <select id="port_runtime" className="input" value={form.port_runtime} onChange={(e) => set("port_runtime", e.target.value as PortRuntime)}>
              <option value="" disabled>
                Choose…
              </option>
              {PORT_RUNTIMES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          <Field label="Layer version" htmlFor="runtime_version" required>
            <input
              id="runtime_version"
              className="input"
              placeholder="e.g. 0.7.2"
              maxLength={LIMITS.runtimeVersionMaxLength}
              value={form.runtime_version}
              onChange={(e) => set("runtime_version", e.target.value)}
            />
          </Field>
          <Field label="Launcher" htmlFor="launcher" required>
            <select id="launcher" className="input" value={form.launcher} onChange={(e) => set("launcher", e.target.value as Launcher)}>
              <option value="" disabled>
                Choose…
              </option>
              {LAUNCHERS.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </Field>
        </Fieldset>

        <Fieldset title="Hardware">
          <div className="sm:col-span-2">
            <Combobox label="GPU" options={GPU_MODELS} value={form.gpu_model} onChange={(v) => set("gpu_model", v)} placeholder="Type to search, e.g. 4070 ti" required />
          </div>
          <Field label="RAM (GB)" htmlFor="ram_gb" required>
            <input
              id="ram_gb"
              className="input"
              type="number"
              inputMode="numeric"
              min={LIMITS.ramMin}
              max={LIMITS.ramMax}
              step={1}
              value={form.ram_gb}
              onChange={(e) => set("ram_gb", e.target.value)}
            />
          </Field>
          <div className="sm:col-span-3">
            <Combobox label="CPU" options={CPU_MODELS} value={form.cpu_model} onChange={(v) => set("cpu_model", v)} placeholder="Type to search, e.g. 7800x3d" required />
          </div>
        </Fieldset>

        <Fieldset title="Settings">
          <Field label="Resolution" htmlFor="resolution" required>
            <select id="resolution" className="input" value={form.resolution} onChange={(e) => set("resolution", e.target.value as Resolution)}>
              {RESOLUTIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          <Field label="Upscaling" htmlFor="upscaling" required>
            <select id="upscaling" className="input" value={form.upscaling} onChange={(e) => set("upscaling", e.target.value as Upscaling)}>
              {UPSCALERS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </Field>
          <Field label="Graphics preset" htmlFor="preset" required>
            <select id="preset" className="input" value={form.preset} onChange={(e) => set("preset", e.target.value as Preset)}>
              {PRESETS.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <label className="flex items-center gap-3 self-end rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-200 sm:col-span-3">
            <input
              type="checkbox"
              className="size-4 accent-pink-500"
              checked={form.frame_gen}
              onChange={(e) => set("frame_gen", e.target.checked)}
            />
            Frame generation enabled
          </label>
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
          <p className="self-end text-xs text-zinc-500 sm:col-span-1">
            Use a frame-time tool (e.g. PresentMon, CapFrameX, MangoHud) over a few minutes of gameplay.
          </p>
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
          <button type="submit" className="btn-primary" disabled={busy || !token}>
            {busy ? "Submitting…" : "Submit benchmark"}
          </button>
          {!token && !turnstileError && <span className="text-sm text-zinc-500">Verifying you're human…</span>}
          {DEV_MODE && <span className="text-xs text-amber-300">Dev mode: every submit creates a new row.</span>}
        </div>
        {TURNSTILE_SITE_KEY ? (
          <Turnstile ref={turnstile} siteKey={TURNSTILE_SITE_KEY} onToken={(t) => { setToken(t); if (t) setTurnstileError(null); }} onError={setTurnstileError} />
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
    <fieldset className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-pink-400">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-3">{children}</div>
    </fieldset>
  );
}

function Field({ label, htmlFor, required, children }: { label: string; htmlFor: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-zinc-300">
        {label}
        {required && <span className="text-pink-400"> *</span>}
      </label>
      {children}
    </div>
  );
}
