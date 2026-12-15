// Transaction logic for submitBenchmark / deleteMyData, written against a small
// TxStore interface so it can be unit-tested without Firestore.

import {
  COLLECTIONS,
  DELETE_RATE_LIMIT_MAX,
  IP_HASH_RETENTION_DAYS,
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
  type SummaryCollection,
} from "../../src/shared/constants";
import { addSample, emptySummary, nextRateLimit, removeSample, renderedFps } from "../../src/shared/aggregate";
import { benchmarkDocId, hwSummaryDocId, summaryDocId } from "../../src/shared/ids";
import type {
  BenchmarkDoc,
  BenchmarkInput,
  BenchmarkSource,
  RateLimitDoc,
  SummaryDoc,
} from "../../src/shared/types";

export interface TxStore {
  getBenchmark(id: string): Promise<BenchmarkDoc | null>;
  getSummary(collection: SummaryCollection, id: string): Promise<SummaryDoc | null>;
  getRateLimit(id: string): Promise<RateLimitDoc | null>;
  findBenchmarksByDevice(deviceHash: string): Promise<Array<{ id: string; data: BenchmarkDoc }>>;
  setBenchmark(id: string, doc: BenchmarkDoc): void;
  deleteBenchmark(id: string): void;
  setSummary(collection: SummaryCollection, id: string, doc: SummaryDoc): void;
  deleteSummary(collection: SummaryCollection, id: string): void;
  setRateLimit(id: string, doc: RateLimitDoc): void;
}

export type RunTx = <T>(fn: (tx: TxStore) => Promise<T>) => Promise<T>;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: string[],
  ) {
    super(message);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

type SummaryRef = { collection: SummaryCollection; id: string; empty: () => SummaryDoc };
type SummaryKeyFields = Pick<BenchmarkInput, "port_runtime" | "gpu_model" | "cpu_model" | "ram_gb" | "resolution">;

const summaryIdFor = (b: SummaryKeyFields) => summaryDocId(b.port_runtime, b.gpu_model, b.resolution);

/** Every summary doc a benchmark counts toward: the per-GPU row and the per-GPU+CPU+RAM row. */
function summaryRefsFor(b: SummaryKeyFields): SummaryRef[] {
  return [
    { collection: COLLECTIONS.summaries, id: summaryIdFor(b), empty: () => emptySummary(b) },
    {
      collection: COLLECTIONS.hwSummaries,
      id: hwSummaryDocId(b.port_runtime, b.gpu_model, b.cpu_model, b.ram_gb, b.resolution),
      empty: () => ({ ...emptySummary(b), cpu_model: b.cpu_model, ram_gb: b.ram_gb }),
    },
  ];
}

/**
 * Summary docs touched by one transaction, keyed by collection + id. Read every ref first
 * (`load`), then apply sample changes, then `flush` writes (deleting docs that hit zero).
 */
class SummaryBatch {
  private docs = new Map<string, { ref: SummaryRef; doc: SummaryDoc | null }>();
  private key = (r: SummaryRef) => `${r.collection}/${r.id}`;

  async load(tx: TxStore, refs: SummaryRef[]) {
    for (const ref of refs) {
      const k = this.key(ref);
      if (!this.docs.has(k)) this.docs.set(k, { ref, doc: await tx.getSummary(ref.collection, ref.id) });
    }
  }
  add(refs: SummaryRef[], sample: BenchmarkInput) {
    for (const ref of refs) {
      const e = this.docs.get(this.key(ref))!;
      e.doc = addSample(e.doc ?? ref.empty(), sample);
    }
  }
  remove(refs: SummaryRef[], sample: BenchmarkInput) {
    for (const ref of refs) {
      const e = this.docs.get(this.key(ref))!;
      if (e.doc) e.doc = removeSample(e.doc, sample);
    }
  }
  flush(tx: TxStore) {
    for (const { ref, doc } of this.docs.values()) {
      if (doc) tx.setSummary(ref.collection, ref.id, doc);
      else tx.deleteSummary(ref.collection, ref.id);
    }
  }
}

export interface SubmitParams {
  input: BenchmarkInput;
  deviceHash: string;
  ipHash: string | null;
  now: Date;
  /** Skip the per-IP rate limit (dev mode / seeding). */
  skipRateLimit?: boolean;
  /** When set, appended to the doc ID so every post is a new row (dev mode). */
  uniqueSuffix?: string;
  source?: BenchmarkSource;
}

export interface SubmitResult {
  benchmarkId: string;
  summaryId: string;
  updated: boolean;
}

export async function submitBenchmarkTx(tx: TxStore, p: SubmitParams): Promise<SubmitResult> {
  const { input, deviceHash, ipHash, now } = p;
  const baseId = benchmarkDocId(deviceHash, input.port_runtime, input.runtime_version, input.resolution);
  const benchmarkId = p.uniqueSuffix ? `${baseId}_${p.uniqueSuffix}` : baseId;
  const newRefs = summaryRefsFor(input);

  // ---- reads (all reads must happen before any write in a Firestore transaction) ----
  const rateLimitId = ipHash && !p.skipRateLimit ? ipHash : null;
  const rateDoc = rateLimitId ? await tx.getRateLimit(rateLimitId) : null;

  const rate = rateLimitId ? nextRateLimit(rateDoc, now, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS) : null;
  if (rate && !rate.allowed) {
    throw new ApiError(429, `Rate limit: max ${RATE_LIMIT_MAX} submissions per hour. Try again later.`);
  }

  const existing = await tx.getBenchmark(benchmarkId);
  const oldRefs = existing ? summaryRefsFor(existing) : [];

  const summaries = new SummaryBatch();
  await summaries.load(tx, [...newRefs, ...oldRefs]);

  // ---- compute ----
  if (existing) summaries.remove(oldRefs, existing);
  summaries.add(newRefs, input);

  const base = renderedFps(input);
  const doc: BenchmarkDoc = {
    ...input,
    base_fps: base.fps,
    base_one_percent_low: base.low,
    device_hash: deviceHash,
    ip_hash: ipHash,
    ip_hash_expires_at: ipHash ? new Date(now.getTime() + IP_HASH_RETENTION_DAYS * DAY_MS) : null,
    source: p.source ?? "user",
    updated_at: now,
  };

  // ---- writes ----
  if (rateLimitId && rate) tx.setRateLimit(rateLimitId, rate.doc);
  tx.setBenchmark(benchmarkId, doc);
  summaries.flush(tx);

  return { benchmarkId, summaryId: newRefs[0].id, updated: existing !== null };
}

export interface DeleteParams {
  deviceHash: string;
  ipHash: string | null;
  now: Date;
  skipRateLimit?: boolean;
}

export async function deleteMyDataTx(tx: TxStore, p: DeleteParams): Promise<{ deleted: number }> {
  const rateLimitId = p.ipHash && !p.skipRateLimit ? `${p.ipHash}_delete` : null;
  const rateDoc = rateLimitId ? await tx.getRateLimit(rateLimitId) : null;
  const rate = rateLimitId ? nextRateLimit(rateDoc, p.now, DELETE_RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS) : null;
  if (rate && !rate.allowed) throw new ApiError(429, "Too many delete requests. Try again later.");

  const rows = await tx.findBenchmarksByDevice(p.deviceHash);
  const result = await removeRowsTx(tx, rows);

  if (rateLimitId && rate) tx.setRateLimit(rateLimitId, rate.doc);
  return result;
}

/**
 * Deletes the given benchmark rows and decrements their summaries.
 * Performs reads first, then writes — callers must not write before calling this.
 */
export async function removeRowsTx(
  tx: TxStore,
  rows: Array<{ id: string; data: BenchmarkDoc }>,
): Promise<{ deleted: number }> {
  const summaries = new SummaryBatch();
  for (const { data } of rows) await summaries.load(tx, summaryRefsFor(data));
  for (const { data } of rows) summaries.remove(summaryRefsFor(data), data);

  for (const { id } of rows) tx.deleteBenchmark(id);
  summaries.flush(tx);
  return { deleted: rows.length };
}
