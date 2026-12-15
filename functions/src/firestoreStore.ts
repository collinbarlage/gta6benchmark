import { Timestamp, type Firestore, type Transaction } from "firebase-admin/firestore";
import { COLLECTIONS } from "../../src/shared/constants";
import type { BenchmarkDoc, RateLimitDoc, SummaryDoc } from "../../src/shared/types";
import type { RunTx, TxStore } from "./core";

/** Convert top-level Firestore Timestamps to Dates so core logic only sees plain values. */
function plain<T>(data: FirebaseFirestore.DocumentData | undefined): T | null {
  if (!data) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) out[k] = v instanceof Timestamp ? v.toDate() : v;
  return out as T;
}

export function txStore(db: Firestore, t: Transaction): TxStore {
  const benchmarks = db.collection(COLLECTIONS.benchmarks);
  const rateLimits = db.collection(COLLECTIONS.rateLimits);

  return {
    async getBenchmark(id) {
      return plain<BenchmarkDoc>((await t.get(benchmarks.doc(id))).data());
    },
    async getSummary(collection, id) {
      return plain<SummaryDoc>((await t.get(db.collection(collection).doc(id))).data());
    },
    async getRateLimit(id) {
      return plain<RateLimitDoc>((await t.get(rateLimits.doc(id))).data());
    },
    async findBenchmarksByDevice(deviceHash) {
      const snap = await t.get(benchmarks.where("device_hash", "==", deviceHash));
      return snap.docs.map((d) => ({ id: d.id, data: plain<BenchmarkDoc>(d.data())! }));
    },
    setBenchmark(id, doc) {
      t.set(benchmarks.doc(id), doc);
    },
    deleteBenchmark(id) {
      t.delete(benchmarks.doc(id));
    },
    setSummary(collection, id, doc) {
      t.set(db.collection(collection).doc(id), doc);
    },
    deleteSummary(collection, id) {
      t.delete(db.collection(collection).doc(id));
    },
    setRateLimit(id, doc) {
      t.set(rateLimits.doc(id), doc);
    },
  };
}

export function makeRunTx(db: Firestore): RunTx {
  return (fn) => db.runTransaction((t) => fn(txStore(db, t)));
}
