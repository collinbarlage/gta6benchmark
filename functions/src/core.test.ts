import { describe, expect, it } from "vitest";
import type { BenchmarkDoc, BenchmarkInput, RateLimitDoc, SummaryDoc } from "../../src/shared/types";
import { ApiError, deleteMyDataTx, submitBenchmarkTx, type TxStore } from "./core";

/**
 * In-memory TxStore that also enforces Firestore's "all reads before any write"
 * transaction rule, and only commits writes when the callback succeeds.
 */
class MemoryDb {
  benchmarks = new Map<string, BenchmarkDoc>();
  summaries = new Map<string, SummaryDoc>();
  rateLimits = new Map<string, RateLimitDoc>();

  async run<T>(fn: (tx: TxStore) => Promise<T>): Promise<T> {
    const writes: Array<() => void> = [];
    let wrote = false;
    const read = <V>(v: V) => {
      if (wrote) throw new Error("read after write inside transaction");
      return structuredClone(v);
    };
    const write = (op: () => void) => {
      wrote = true;
      writes.push(op);
    };
    const tx: TxStore = {
      getBenchmark: async (id) => read(this.benchmarks.get(id) ?? null),
      getSummary: async (id) => read(this.summaries.get(id) ?? null),
      getRateLimit: async (id) => read(this.rateLimits.get(id) ?? null),
      findBenchmarksByDevice: async (h) =>
        read([...this.benchmarks].filter(([, d]) => d.device_hash === h).map(([id, data]) => ({ id, data }))),
      setBenchmark: (id, d) => write(() => this.benchmarks.set(id, structuredClone(d))),
      deleteBenchmark: (id) => write(() => this.benchmarks.delete(id)),
      setSummary: (id, d) => write(() => this.summaries.set(id, structuredClone(d))),
      deleteSummary: (id) => write(() => this.summaries.delete(id)),
      setRateLimit: (id, d) => write(() => this.rateLimits.set(id, structuredClone(d))),
    };
    const out = await fn(tx);
    writes.forEach((w) => w());
    return out;
  }

  /** Recompute every summary from raw rows — the invariant the transactions must maintain. */
  expectedSummaries() {
    const m = new Map<string, Pick<SummaryDoc, "sample_count" | "fps_buckets" | "base_fps_buckets">>();
    for (const b of this.benchmarks.values()) {
      const id = `${b.port_runtime}|${b.gpu_model}|${b.resolution}`;
      const s = m.get(id) ?? { sample_count: 0, fps_buckets: {}, base_fps_buckets: {} };
      s.sample_count++;
      const k = String(Math.round(b.avg_fps));
      s.fps_buckets[k] = (s.fps_buckets[k] ?? 0) + 1;
      const bk = String(Math.round(b.base_fps));
      s.base_fps_buckets[bk] = (s.base_fps_buckets[bk] ?? 0) + 1;
      m.set(id, s);
    }
    return m;
  }
  actualSummaries() {
    const m = new Map<string, Pick<SummaryDoc, "sample_count" | "fps_buckets" | "base_fps_buckets">>();
    for (const s of this.summaries.values()) {
      m.set(`${s.port_runtime}|${s.gpu_model}|${s.resolution}`, {
        sample_count: s.sample_count,
        fps_buckets: s.fps_buckets,
        base_fps_buckets: s.base_fps_buckets,
      });
    }
    return m;
  }
}

const base: BenchmarkInput = {
  port_runtime: "VODKA",
  runtime_version: "0.7.2",
  launcher: "VODKA Launcher",
  gpu_model: "NVIDIA GeForce RTX 4070",
  cpu_model: "AMD Ryzen 7 7800X3D",
  ram_gb: 32,
  resolution: "1440p",
  upscaling: "DLSS",
  frame_gen: false,
  frame_gen_multiplier: null,
  preset: "Series X",
  avg_fps: 60,
  one_percent_low: 40,
};

const now = new Date("2026-06-01T12:00:00Z");
const submit = (db: MemoryDb, input: Partial<BenchmarkInput>, extra: Partial<Parameters<typeof submitBenchmarkTx>[1]> = {}) =>
  db.run((tx) =>
    submitBenchmarkTx(tx, { input: { ...base, ...input }, deviceHash: "dev1", ipHash: "ip1", now, ...extra }),
  );

describe("submitBenchmarkTx", () => {
  it("creates a benchmark and a new summary", async () => {
    const db = new MemoryDb();
    const r = await submit(db, {});
    expect(r.updated).toBe(false);
    expect(r.benchmarkId).toBe("dev1_vodka_0-7-2_1440p");
    expect(db.summaries.get(r.summaryId)).toMatchObject({ sample_count: 1, avg_fps_sum: 60, low_fps_sum: 40, fps_buckets: { "60": 1 } });
    const b = db.benchmarks.get(r.benchmarkId)!;
    expect(b.ip_hash).toBe("ip1");
    expect(b.source).toBe("user");
    expect(b.ip_hash_expires_at!.getTime() - now.getTime()).toBe(30 * 86400_000);
  });

  it("re-submitting the same key replaces the score instead of double counting", async () => {
    const db = new MemoryDb();
    await submit(db, { avg_fps: 60, one_percent_low: 40 });
    const r = await submit(db, { avg_fps: 75, one_percent_low: 50 });
    expect(r.updated).toBe(true);
    expect(db.benchmarks.size).toBe(1);
    expect(db.summaries.get(r.summaryId)).toMatchObject({ sample_count: 1, avg_fps_sum: 75, low_fps_sum: 50, fps_buckets: { "75": 1 } });
  });

  it("moves the sample between summaries when the GPU changes on the same key", async () => {
    const db = new MemoryDb();
    const first = await submit(db, { gpu_model: "NVIDIA GeForce RTX 4070" });
    const second = await submit(db, { gpu_model: "NVIDIA GeForce RTX 4080" });
    expect(first.summaryId).not.toBe(second.summaryId);
    expect(db.summaries.has(first.summaryId)).toBe(false); // emptied -> deleted
    expect(db.summaries.get(second.summaryId)!.sample_count).toBe(1);
  });

  it("stores rendered (frame-gen removed) FPS on the benchmark and summary", async () => {
    const db = new MemoryDb();
    const r = await submit(db, { frame_gen: true, frame_gen_multiplier: 3, avg_fps: 165, one_percent_low: 90 });
    expect(db.benchmarks.get(r.benchmarkId)).toMatchObject({ avg_fps: 165, base_fps: 55, base_one_percent_low: 30 });
    expect(db.summaries.get(r.summaryId)).toMatchObject({
      avg_fps_sum: 165,
      base_fps_sum: 55,
      base_low_sum: 30,
      fps_buckets: { "165": 1 },
      base_fps_buckets: { "55": 1 },
    });
  });

  it("turning frame gen off on a re-submit replaces the rendered numbers too", async () => {
    const db = new MemoryDb();
    await submit(db, { frame_gen: true, frame_gen_multiplier: 2, avg_fps: 140, one_percent_low: 80 });
    const r = await submit(db, { frame_gen: false, frame_gen_multiplier: null, avg_fps: 75, one_percent_low: 50 });
    expect(r.updated).toBe(true);
    expect(db.summaries.get(r.summaryId)).toMatchObject({
      sample_count: 1,
      avg_fps_sum: 75,
      base_fps_sum: 75,
      base_low_sum: 50,
      base_fps_buckets: { "75": 1 },
    });
  });

  it("different runtime versions / resolutions are separate rows", async () => {
    const db = new MemoryDb();
    await submit(db, { runtime_version: "0.7.2" });
    await submit(db, { runtime_version: "0.7.3" });
    await submit(db, { resolution: "4K" });
    expect(db.benchmarks.size).toBe(3);
    expect(db.actualSummaries()).toEqual(db.expectedSummaries());
  });

  it("aggregates several devices into one summary", async () => {
    const db = new MemoryDb();
    for (const [i, fps] of [50, 60, 70].entries()) {
      await submit(db, { avg_fps: fps }, { deviceHash: `d${i}`, ipHash: `ip${i}` });
    }
    const s = [...db.summaries.values()][0];
    expect(s).toMatchObject({ sample_count: 3, avg_fps_sum: 180, fps_buckets: { "50": 1, "60": 1, "70": 1 } });
  });

  it("enforces 5 submissions/hour per ip hash and writes nothing when blocked", async () => {
    const db = new MemoryDb();
    for (let i = 0; i < 5; i++) await submit(db, { runtime_version: `0.${i}` });
    const before = structuredClone([...db.benchmarks]);
    await expect(submit(db, { runtime_version: "0.9" })).rejects.toMatchObject({ status: 429 });
    expect([...db.benchmarks]).toEqual(before);
    expect(db.rateLimits.get("ip1")!.count).toBe(5);
  });

  it("rate limit resets after an hour", async () => {
    const db = new MemoryDb();
    for (let i = 0; i < 5; i++) await submit(db, { runtime_version: `0.${i}` });
    await expect(submit(db, { runtime_version: "1.0" }, { now: new Date(now.getTime() + 3600_000) })).resolves.toBeTruthy();
  });

  it("dev mode: unique suffix makes every post a new row and skips rate limiting", async () => {
    const db = new MemoryDb();
    for (let i = 0; i < 8; i++) {
      const r = await submit(db, { avg_fps: 60 + i }, { skipRateLimit: true, uniqueSuffix: `dev${i}`, source: "dev" });
      expect(r.updated).toBe(false);
    }
    expect(db.benchmarks.size).toBe(8);
    expect(db.rateLimits.size).toBe(0);
    expect([...db.summaries.values()][0].sample_count).toBe(8);
    expect([...db.benchmarks.values()].every((b) => b.source === "dev")).toBe(true);
  });

  it("stores a null ip hash when the IP is unknown", async () => {
    const db = new MemoryDb();
    const r = await submit(db, {}, { ipHash: null });
    expect(db.benchmarks.get(r.benchmarkId)).toMatchObject({ ip_hash: null, ip_hash_expires_at: null });
  });
});

describe("deleteMyDataTx", () => {
  it("deletes only this device's rows and decrements summaries", async () => {
    const db = new MemoryDb();
    await submit(db, { avg_fps: 60 }, { deviceHash: "me" });
    await submit(db, { avg_fps: 90, resolution: "4K" }, { deviceHash: "me" });
    await submit(db, { avg_fps: 70 }, { deviceHash: "other", ipHash: "ip2" });

    const r = await db.run((tx) => deleteMyDataTx(tx, { deviceHash: "me", ipHash: "ip1", now }));
    expect(r.deleted).toBe(2);
    expect([...db.benchmarks.values()].map((b) => b.device_hash)).toEqual(["other"]);
    expect(db.actualSummaries()).toEqual(db.expectedSummaries());
    // the 4K summary only had my sample -> removed entirely
    expect([...db.summaries.values()].some((s) => s.resolution === "4K")).toBe(false);
  });

  it("is a no-op for unknown devices", async () => {
    const db = new MemoryDb();
    await submit(db, {});
    const r = await db.run((tx) => deleteMyDataTx(tx, { deviceHash: "nobody", ipHash: null, now }));
    expect(r.deleted).toBe(0);
    expect(db.benchmarks.size).toBe(1);
  });

  it("rate-limits delete calls separately from submissions", async () => {
    const db = new MemoryDb();
    for (let i = 0; i < 10; i++) await db.run((tx) => deleteMyDataTx(tx, { deviceHash: "x", ipHash: "ip1", now }));
    await expect(db.run((tx) => deleteMyDataTx(tx, { deviceHash: "x", ipHash: "ip1", now }))).rejects.toBeInstanceOf(ApiError);
    expect(db.rateLimits.has("ip1")).toBe(false);
  });
});

describe("summary invariant under random operations", () => {
  it("summaries always equal a recomputation from raw rows", async () => {
    const db = new MemoryDb();
    const gpus = ["NVIDIA GeForce RTX 4070", "NVIDIA GeForce RTX 4080", "AMD Radeon RX 7800 XT"];
    const res = ["1080p", "1440p", "4K"] as const;
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 16807) % 2147483647) % n;

    for (let step = 0; step < 400; step++) {
      const device = `d${rand(6)}`;
      if (rand(10) === 0) {
        await db.run((tx) => deleteMyDataTx(tx, { deviceHash: device, ipHash: null, now }));
      } else {
        await submit(
          db,
          {
            gpu_model: gpus[rand(3)],
            resolution: res[rand(3)],
            runtime_version: `0.${rand(3)}`,
            avg_fps: 20 + rand(1500) / 10,
            ...(rand(2) ? { frame_gen: true, frame_gen_multiplier: ([2, 3, 4] as const)[rand(3)] } : {}),
          },
          { deviceHash: device, ipHash: null },
        );
      }
      expect(db.actualSummaries()).toEqual(db.expectedSummaries());
    }
    for (const s of db.summaries.values()) {
      const rows = [...db.benchmarks.values()].filter(
        (b) => b.port_runtime === s.port_runtime && b.gpu_model === s.gpu_model && b.resolution === s.resolution,
      );
      expect(s.avg_fps_sum).toBeCloseTo(rows.reduce((a, b) => a + b.avg_fps, 0), 6);
      expect(s.base_fps_sum).toBeCloseTo(rows.reduce((a, b) => a + b.base_fps, 0), 6);
    }
  });
});
