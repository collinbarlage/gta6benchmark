import { collection, getDocs, limit, query, where, type QueryConstraint } from "firebase/firestore/lite";
import { COLLECTIONS, type PortRuntime, type Resolution } from "../shared/constants";
import type { SummaryDoc } from "../shared/types";
import { db } from "./firebase";

export interface LeaderboardFilters {
  port_runtime: PortRuntime | "";
  gpu_model: string;
  resolution: Resolution | "";
}

export interface LeaderboardRow extends SummaryDoc {
  id: string;
}

const MAX_ROWS = 300;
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

  const constraints: QueryConstraint[] = [];
  if (f.resolution) constraints.push(where("resolution", "==", f.resolution));
  if (f.port_runtime) constraints.push(where("port_runtime", "==", f.port_runtime));
  if (f.gpu_model) constraints.push(where("gpu_model", "==", f.gpu_model));
  constraints.push(limit(MAX_ROWS));

  const snap = await getDocs(query(collection(db, COLLECTIONS.summaries), ...constraints));
  const rows = snap.docs
    .map((d) => ({ ...(d.data() as SummaryDoc), id: d.id }))
    .filter((r) => r.sample_count > 0);

  cache.set(key, { at: Date.now(), rows });
  return rows;
}
