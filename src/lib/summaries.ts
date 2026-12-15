import { collection, getDocs, limit, query, where, type QueryConstraint } from "firebase/firestore/lite";
import { emptySummary, mergeSummaries } from "../shared/aggregate";
import { COLLECTIONS, type LeaderboardRuntime, type RamSize, type Resolution } from "../shared/constants";
import { summaryDocId } from "../shared/ids";
import type { HwSummaryDoc, SummaryDoc } from "../shared/types";
import { db } from "./firebase";

export interface LeaderboardFilters {
  port_runtime: LeaderboardRuntime | "";
  gpu_model: string;
  resolution: Resolution | "";
  /** "" = any CPU. */
  cpu_model: string;
  /** null = any amount. */
  ram_gb: RamSize | null;
}

export interface LeaderboardRow extends SummaryDoc {
  id: string;
}

const MAX_ROWS = 300;
/** hw_summaries docs are finer-grained (one per CPU/RAM combo), so allow more before merging. */
const MAX_HW_DOCS = 1000;
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; rows: LeaderboardRow[] }>();

/** Drop cached reads (e.g. after the user submits or deletes). */
export function invalidateSummaries() {
  cache.clear();
}

/**
 * Reads only pre-aggregated `summaries` docs. Equality-only filters, so no composite
 * indexes are needed. Results are cached in memory to keep Firestore reads low.
 */
export async function fetchSummaries(f: LeaderboardFilters): Promise<LeaderboardRow[]> {
  if (!db) throw new Error("Firebase is not configured. Fill in .env.local (see .env.example).");

  const key = JSON.stringify(f);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;

  const hw = Boolean(f.cpu_model || f.ram_gb);
  const constraints: QueryConstraint[] = [];
  if (f.resolution) constraints.push(where("resolution", "==", f.resolution));
  if (f.port_runtime) constraints.push(where("port_runtime", "==", f.port_runtime));
  if (f.gpu_model) constraints.push(where("gpu_model", "==", f.gpu_model));
  if (f.cpu_model) constraints.push(where("cpu_model", "==", f.cpu_model));
  if (f.ram_gb) constraints.push(where("ram_gb", "==", f.ram_gb));
  constraints.push(limit(hw ? MAX_HW_DOCS : MAX_ROWS));

  const snap = await getDocs(query(collection(db, hw ? COLLECTIONS.hwSummaries : COLLECTIONS.summaries), ...constraints));
  const all = hw
    ? mergeByGpu(snap.docs.map((d) => d.data() as HwSummaryDoc))
    : snap.docs.map((d) => ({ ...(d.data() as SummaryDoc), id: d.id }));
  const rows = all.filter((r) => r.sample_count > 0);

  cache.set(key, { at: Date.now(), rows });
  return rows;
}

/** Fold per-CPU/RAM docs back into one row per layer + GPU + resolution, like `summaries`. */
function mergeByGpu(docs: HwSummaryDoc[]): LeaderboardRow[] {
  const rows = new Map<string, LeaderboardRow>();
  for (const d of docs) {
    const id = summaryDocId(d.port_runtime, d.gpu_model, d.resolution);
    rows.set(id, mergeSummaries(rows.get(id) ?? { ...emptySummary(d), id }, d));
  }
  return [...rows.values()];
}
