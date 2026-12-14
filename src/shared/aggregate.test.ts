import { describe, expect, it } from "vitest";
import { addSample, emptySummary, fpsBucketKey, nextRateLimit, removeSample } from "./aggregate";
import { benchmarkDocId, sanitizeIdPart, summaryDocId } from "./ids";

const key = { port_runtime: "VODKA" as const, gpu_model: "NVIDIA GeForce RTX 4070", resolution: "1440p" as const };

describe("addSample / removeSample", () => {
  it("adds samples into sums and rounded buckets", () => {
    let s = emptySummary(key);
    s = addSample(s, { avg_fps: 59.6, one_percent_low: 40 });
    s = addSample(s, { avg_fps: 60.4, one_percent_low: 42.5 });
    expect(s.sample_count).toBe(2);
    expect(s.avg_fps_sum).toBe(120);
    expect(s.low_fps_sum).toBe(82.5);
    expect(s.fps_buckets).toEqual({ "60": 2 });
  });

  it("removes samples and drops empty buckets", () => {
    let s = emptySummary(key);
    s = addSample(s, { avg_fps: 60, one_percent_low: 40 });
    s = addSample(s, { avg_fps: 90, one_percent_low: 70 });
    const after = removeSample(s, { avg_fps: 90, one_percent_low: 70 });
    expect(after).not.toBeNull();
    expect(after!.sample_count).toBe(1);
    expect(after!.fps_buckets).toEqual({ "60": 1 });
    expect(after!.avg_fps_sum).toBe(60);
  });

  it("returns null when the last sample is removed", () => {
    const s = addSample(emptySummary(key), { avg_fps: 60, one_percent_low: 40 });
    expect(removeSample(s, { avg_fps: 60, one_percent_low: 40 })).toBeNull();
  });

  it("does not mutate its input", () => {
    const s = addSample(emptySummary(key), { avg_fps: 60, one_percent_low: 40 });
    const snapshot = structuredClone(s);
    addSample(s, { avg_fps: 61, one_percent_low: 40 });
    removeSample(s, { avg_fps: 60, one_percent_low: 40 });
    expect(s).toEqual(snapshot);
  });

  it("does not drift after many add/remove cycles of decimals", () => {
    let s = addSample(emptySummary(key), { avg_fps: 50, one_percent_low: 30 });
    for (let i = 0; i < 1000; i++) {
      s = addSample(s, { avg_fps: 33.3, one_percent_low: 11.1 });
      s = removeSample(s, { avg_fps: 33.3, one_percent_low: 11.1 })!;
    }
    expect(s.avg_fps_sum).toBe(50);
    expect(s.low_fps_sum).toBe(30);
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
