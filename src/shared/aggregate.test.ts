import { describe, expect, it } from "vitest";
import { addSample, emptySummary, fpsBucketKey, mergeSummaries, nextRateLimit, removeSample, renderedFps, type Sample } from "./aggregate";
import { benchmarkDocId, sanitizeIdPart, summaryDocId } from "./ids";

const key = { port_runtime: "VODKA" as const, gpu_model: "NVIDIA GeForce RTX 4070", resolution: "1440p" as const };
const native = (avg_fps: number, one_percent_low: number): Sample => ({ avg_fps, one_percent_low, frame_gen: false, frame_gen_multiplier: null });
const fg = (avg_fps: number, one_percent_low: number, m: number): Sample => ({ avg_fps, one_percent_low, frame_gen: true, frame_gen_multiplier: m });

describe("renderedFps (frame generation removed)", () => {
  it("divides displayed FPS by the multiplier", () => {
    expect(renderedFps(fg(120, 80, 2))).toEqual({ fps: 60, low: 40 });
    expect(renderedFps(fg(180, 90, 3))).toEqual({ fps: 60, low: 30 });
    expect(renderedFps(fg(240, 100, 4))).toEqual({ fps: 60, low: 25 });
  });
  it("rounds to one decimal", () => {
    expect(renderedFps(fg(100, 50, 3))).toEqual({ fps: 33.3, low: 16.7 });
  });
  it("is the displayed value when frame gen is off, even if a multiplier is present", () => {
    expect(renderedFps(native(72.4, 51))).toEqual({ fps: 72.4, low: 51 });
    expect(renderedFps({ ...native(72.4, 51), frame_gen_multiplier: 4 })).toEqual({ fps: 72.4, low: 51 });
  });
});

describe("rendered aggregates", () => {
  it("tracks displayed and rendered FPS side by side", () => {
    let s = emptySummary(key);
    s = addSample(s, native(60, 40));
    s = addSample(s, fg(120, 80, 2)); // renders 60
    s = addSample(s, fg(200, 100, 4)); // renders 50
    expect(s.avg_fps_sum).toBe(380);
    expect(s.fps_buckets).toEqual({ "60": 1, "120": 1, "200": 1 });
    expect(s.base_fps_sum).toBe(170);
    expect(s.base_low_sum).toBe(105);
    expect(s.base_fps_buckets).toEqual({ "50": 1, "60": 2 });
  });
  it("removing a frame-gen sample reverses its rendered contribution", () => {
    let s = addSample(emptySummary(key), native(60, 40));
    s = addSample(s, fg(100, 50, 3));
    const after = removeSample(s, fg(100, 50, 3))!;
    expect(after.base_fps_sum).toBe(60);
    expect(after.base_low_sum).toBe(40);
    expect(after.base_fps_buckets).toEqual({ "60": 1 });
  });
  it("tolerates summaries written before rendered fields existed", () => {
    const legacy = { ...addSample(emptySummary(key), native(60, 40)) } as Partial<ReturnType<typeof emptySummary>>;
    delete legacy.base_fps_sum;
    delete legacy.base_low_sum;
    delete legacy.base_fps_buckets;
    const s = addSample(legacy as ReturnType<typeof emptySummary>, fg(120, 80, 2));
    expect(s.base_fps_sum).toBe(60);
    expect(s.base_fps_buckets).toEqual({ "60": 1 });
  });
});

describe("addSample / removeSample", () => {
  it("adds samples into sums and rounded buckets", () => {
    let s = emptySummary(key);
    s = addSample(s, native(59.6, 40));
    s = addSample(s, native(60.4, 42.5));
    expect(s.sample_count).toBe(2);
    expect(s.avg_fps_sum).toBe(120);
    expect(s.low_fps_sum).toBe(82.5);
    expect(s.fps_buckets).toEqual({ "60": 2 });
  });

  it("removes samples and drops empty buckets", () => {
    let s = emptySummary(key);
    s = addSample(s, native(60, 40));
    s = addSample(s, native(90, 70));
    const after = removeSample(s, native(90, 70));
    expect(after).not.toBeNull();
    expect(after!.sample_count).toBe(1);
    expect(after!.fps_buckets).toEqual({ "60": 1 });
    expect(after!.avg_fps_sum).toBe(60);
  });

  it("returns null when the last sample is removed", () => {
    const s = addSample(emptySummary(key), native(60, 40));
    expect(removeSample(s, native(60, 40))).toBeNull();
  });

  it("does not mutate its input", () => {
    const s = addSample(emptySummary(key), fg(120, 80, 2));
    const snapshot = structuredClone(s);
    addSample(s, native(61, 40));
    removeSample(s, fg(120, 80, 2));
    expect(s).toEqual(snapshot);
  });

  it("does not drift after many add/remove cycles of decimals", () => {
    let s = addSample(emptySummary(key), native(50, 30));
    for (let i = 0; i < 1000; i++) {
      s = addSample(s, fg(100, 33.3, 3));
      s = removeSample(s, fg(100, 33.3, 3))!;
    }
    expect(s.avg_fps_sum).toBe(50);
    expect(s.low_fps_sum).toBe(30);
    expect(s.base_fps_sum).toBe(50);
    expect(s.base_low_sum).toBe(30);
  });

  it("leaves samples without a 1% low out of the low sums and count", () => {
    const noLow: Sample = { ...native(50, 0), one_percent_low: null };
    expect(renderedFps({ ...fg(120, 0, 2), one_percent_low: null })).toEqual({ fps: 60, low: null });
    let s = addSample(emptySummary(key), native(60, 40));
    s = addSample(s, noLow);
    expect(s).toMatchObject({ sample_count: 2, avg_fps_sum: 110, low_fps_sum: 40, low_sample_count: 1, base_low_sum: 40 });
    s = removeSample(s, noLow)!;
    expect(s).toMatchObject({ sample_count: 1, low_fps_sum: 40, low_sample_count: 1 });
  });

  it("counts every sample as having a low on summaries written before low_sample_count", () => {
    const legacy = { ...addSample(emptySummary(key), native(60, 40)) };
    delete legacy.low_sample_count;
    expect(addSample(legacy, native(70, 50)).low_sample_count).toBe(2);
    expect(addSample(legacy, { ...native(70, 0), one_percent_low: null }).low_sample_count).toBe(1);
  });

  it("buckets by Math.round", () => {
    expect(fpsBucketKey(59.5)).toBe("60");
    expect(fpsBucketKey(59.49)).toBe("59");
  });
});

describe("ids", () => {
  it("sanitizes parts for Firestore IDs", () => {
    expect(sanitizeIdPart("NVIDIA GeForce RTX 4070 Ti SUPER")).toBe("nvidia-geforce-rtx-4070-ti-super");
    expect(sanitizeIdPart("0.9.0-beta")).toBe("0-9-0-beta");
    expect(sanitizeIdPart("../x/y")).toBe("x-y");
  });

  it("builds benchmark and summary doc IDs", () => {
    expect(benchmarkDocId("abc", "VODKA-RDNA", "0.7.2", "4K")).toBe("abc_vodka-rdna_0-7-2_4k");
    expect(summaryDocId("VODKA", "AMD Radeon RX 7800 XT", "1440p")).toBe("vodka_amd-radeon-rx-7800-xt_1440p");
  });
});

describe("nextRateLimit", () => {
  const HOUR = 3600_000;
  const t0 = new Date("2026-01-01T00:00:00Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);

  it("allows up to max in a window, then blocks", () => {
    let doc = null as ReturnType<typeof nextRateLimit>["doc"] | null;
    for (let i = 1; i <= 5; i++) {
      const r = nextRateLimit(doc, at(i * 1000), 5, HOUR);
      expect(r.allowed).toBe(true);
      expect(r.doc.count).toBe(i);
      doc = r.doc;
    }
    expect(nextRateLimit(doc, at(10_000), 5, HOUR).allowed).toBe(false);
  });

  it("resets after the window and sets expires_at", () => {
    const blocked = { window_start: t0, count: 5, expires_at: at(HOUR) };
    const r = nextRateLimit(blocked, at(HOUR), 5, HOUR);
    expect(r.allowed).toBe(true);
    expect(r.doc.count).toBe(1);
    expect(r.doc.expires_at.getTime()).toBe(at(2 * HOUR).getTime());
  });
});

describe("mergeSummaries", () => {
  it("equals one summary built from both sets of samples", () => {
    const a = [native(60, 40), fg(120, 80, 2)];
    const b = [native(61, 45), { ...native(90, 0), one_percent_low: null }];
    const build = (xs: Sample[]) => xs.reduce((s, x) => addSample(s, x), emptySummary(key));
    const merged = mergeSummaries(build(a), build(b));
    const all = build([...a, ...b]);
    expect(merged).toEqual(all);
  });
});
