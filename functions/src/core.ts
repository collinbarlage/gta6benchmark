// Transaction logic for submitBenchmark / deleteMyData, written against a small
// TxStore interface so it can be unit-tested without Firestore.

import {
  DELETE_RATE_LIMIT_MAX,
  IP_HASH_RETENTION_DAYS,
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
} from "../../src/shared/constants";
import { addSample, emptySummary, nextRateLimit, removeSample, renderedFps } from "../../src/shared/aggregate";
import { benchmarkDocId, summaryDocId } from "../../src/shared/ids";
import type {
  BenchmarkDoc,
  BenchmarkInput,
  BenchmarkSource,
  RateLimitDoc,
  SummaryDoc,
} from "../../src/shared/types";

export interface TxStore {
  getBenchmark(id: string): Promise<BenchmarkDoc | null>;
  getSummary(id: string): Promise<SummaryDoc | null>;
  getRateLimit(id: string): Promise<RateLimitDoc | null>;
  findBenchmarksByDevice(deviceHash: string): Promise<Array<{ id: string; data: BenchmarkDoc }>>;
  setBenchmark(id: string, doc: BenchmarkDoc): void;
  deleteBenchmark(id: string): void;
  setSummary(id: string, doc: SummaryDoc): void;
  deleteSummary(id: string): void;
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

const summaryIdFor = (b: Pick<BenchmarkInput, "port_runtime" | "gpu_model" | "resolution">) =>
  summaryDocId(b.port_runtime, b.gpu_model, b.resolution);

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
  const newSummaryId = summaryIdFor(input);

  // ---- reads (all reads must happen before any write in a Firestore transaction) ----
  const rateLimitId = ipHash && !p.skipRateLimit ? ipHash : null;
  const rateDoc = rateLimitId ? await tx.getRateLimit(rateLimitId) : null;

  const rate = rateLimitId ? nextRateLimit(rateDoc, now, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS) : null;
  if (rate && !rate.allowed) {
    throw new ApiError(429, `Rate limit: max ${RATE_LIMIT_MAX} submissions per hour. Try again later.`);
  }

  const existing = await tx.getBenchmark(benchmarkId);
  const oldSummaryId = existing ? summaryIdFor(existing) : null;

  const summaries = new Map<string, SummaryDoc | null>();
  summaries.set(newSummaryId, await tx.getSummary(newSummaryId));
  if (oldSummaryId && oldSummaryId !== newSummaryId) {
    summaries.set(oldSummaryId, await tx.getSummary(oldSummaryId));
  }

  // ---- compute ----
  if (existing && oldSummaryId) {
    const old = summaries.get(oldSummaryId);
    if (old) summaries.set(oldSummaryId, removeSample(old, existing));
  }
  const target = summaries.get(newSummaryId) ?? emptySummary(input);
  summaries.set(newSummaryId, addSample(target, input));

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
  for (const [id, s] of summaries) {
    if (s) tx.setSummary(id, s);
    else tx.deleteSummary(id);
  }

  return { benchmarkId, summaryId: newSummaryId, updated: existing !== null };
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
  const summaries = new Map<string, SummaryDoc | null>();
  for (const { data } of rows) {
    const id = summaryIdFor(data);
    if (!summaries.has(id)) summaries.set(id, await tx.getSummary(id));
  }

  for (const { data } of rows) {
    const id = summaryIdFor(data);
    const s = summaries.get(id);
    if (s) summaries.set(id, removeSample(s, data));
  }

  for (const { id } of rows) tx.deleteBenchmark(id);
  for (const [id, s] of summaries) {
    if (s) tx.setSummary(id, s);
    else tx.deleteSummary(id);
  }
  return { deleted: rows.length };
}
