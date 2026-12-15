import { describe, expect, it } from "vitest";
import { bucketTotal, medianFromBuckets, percentileFromBuckets, summaryStats } from "./stats";

/** Brute-force reference: expand buckets into a sorted list. */
function expand(b: Record<string, number>): number[] {
  return Object.entries(b)
    .flatMap(([k, c]) => Array<number>(c).fill(Number(k)))
    .sort((a, z) => a - z);
}
function refMedian(xs: number[]): number {
  const n = xs.length;
  return n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2;
}

describe("medianFromBuckets", () => {
  it("returns null for empty histograms", () => {
    expect(medianFromBuckets({})).toBeNull();
    expect(medianFromBuckets({ "60": 0 })).toBeNull();
  });

  it("handles a single sample", () => {
    expect(medianFromBuckets({ "60": 1 })).toBe(60);
  });

  it("odd count picks the middle value", () => {
    expect(medianFromBuckets({ "30": 1, "60": 1, "90": 1 })).toBe(60);
    expect(medianFromBuckets({ "30": 2, "90": 1 })).toBe(30);
  });

  it("even count averages the two middle values, even across buckets", () => {
    expect(medianFromBuckets({ "40": 1, "60": 1 })).toBe(50);
    expect(medianFromBuckets({ "40": 2, "61": 2 })).toBe(50.5);
    expect(medianFromBuckets({ "40": 1, "50": 2, "61": 1 })).toBe(50);
  });

  it("sorts keys numerically, not lexically", () => {
    // Lexical order would put "100" before "9".
    expect(medianFromBuckets({ "9": 1, "100": 1, "45": 1 })).toBe(45);
  });

  it("matches a brute-force median on random histograms", () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let t = 0; t < 200; t++) {
      const b: Record<string, number> = {};
      const keys = 1 + Math.floor(rand() * 15);
      for (let i = 0; i < keys; i++) b[String(1 + Math.floor(rand() * 300))] = 1 + Math.floor(rand() * 6);
      expect(medianFromBuckets(b)).toBe(refMedian(expand(b)));
    }
  });
});

describe("percentileFromBuckets", () => {
  const b = { "10": 1, "20": 1, "30": 1, "40": 1, "50": 1, "60": 1, "70": 1, "80": 1, "90": 1, "100": 1 };

  it("uses nearest-rank", () => {
    expect(percentileFromBuckets(b, 10)).toBe(10);
    expect(percentileFromBuckets(b, 50)).toBe(50);
    expect(percentileFromBuckets(b, 90)).toBe(90);
    expect(percentileFromBuckets(b, 100)).toBe(100);
    expect(percentileFromBuckets(b, 0)).toBe(10);
  });

  it("clamps out-of-range p and handles empty", () => {
    expect(percentileFromBuckets(b, 150)).toBe(100);
    expect(percentileFromBuckets({}, 50)).toBeNull();
  });
});

describe("summaryStats", () => {
  it("computes mean, median and low mean from a summary", () => {
    const s = summaryStats({
      port_runtime: "VODKA",
      gpu_model: "NVIDIA GeForce RTX 4070",
      resolution: "1440p",
      sample_count: 3,
      avg_fps_sum: 180.6,
      low_fps_sum: 120,
      fps_buckets: { "50": 1, "60": 1, "71": 1 },
      base_fps_sum: 150,
      base_low_sum: 90,
      base_fps_buckets: { "40": 1, "50": 1, "60": 1 },
    });
    expect(s.samples).toBe(3);
    expect(s.meanFps).toBeCloseTo(60.2);
    expect(s.medianFps).toBe(60);
    expect(s.meanLow).toBe(40);
    expect(bucketTotal({ "50": 1, "60": 1, "71": 1 })).toBe(3);
  });

  it("rendered metric reads the frame-gen-removed aggregates", () => {
    const doc = {
      port_runtime: "VODKA" as const,
      gpu_model: "NVIDIA GeForce RTX 5090",
      resolution: "4K" as const,
      sample_count: 2,
      avg_fps_sum: 300,
      low_fps_sum: 160,
      fps_buckets: { "60": 1, "240": 1 },
      base_fps_sum: 120,
      base_low_sum: 70,
      base_fps_buckets: { "60": 2 },
    };
    expect(summaryStats(doc, "displayed")).toMatchObject({ meanFps: 150, medianFps: 150, meanLow: 80 });
    expect(summaryStats(doc, "rendered")).toMatchObject({ meanFps: 60, medianFps: 60, meanLow: 35 });
  });

  it("averages the 1% low over only the samples that reported one", () => {
    const doc = {
      port_runtime: "VODKA" as const,
      gpu_model: "NVIDIA GeForce RTX 4070",
      resolution: "1440p" as const,
      sample_count: 3,
      avg_fps_sum: 150,
      low_fps_sum: 80,
      low_sample_count: 2,
      fps_buckets: { "50": 3 },
      base_fps_sum: 150,
      base_low_sum: 80,
      base_fps_buckets: { "50": 3 },
    };
    expect(summaryStats(doc).meanLow).toBe(40);
    expect(summaryStats({ ...doc, low_fps_sum: 0, base_low_sum: 0, low_sample_count: 0 }).meanLow).toBeNull();
  });

  it("returns nulls for an empty summary", () => {
    const s = summaryStats({
      port_runtime: "Foxhound",
      gpu_model: "Intel Arc B580",
      resolution: "4K",
      sample_count: 0,
      avg_fps_sum: 0,
      low_fps_sum: 0,
      fps_buckets: {},
      base_fps_sum: 0,
      base_low_sum: 0,
      base_fps_buckets: {},
    });
    expect(s.meanFps).toBeNull();
    expect(s.medianFps).toBeNull();
  });
});
