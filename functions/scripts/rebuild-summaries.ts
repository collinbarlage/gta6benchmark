// Recompute `summaries` and `hw_summaries` from scratch out of the raw benchmarks.
// Use it once after deploying a new summary collection (hw_summaries didn't exist before
// the CPU/RAM leaderboard filters), or to repair drift. Submissions keep both collections
// in step afterwards.
//
//   npm run rebuild-summaries            # dry run: prints counts, writes nothing
//   npm run rebuild-summaries -- --write
//
// Not transactional across the whole collection: a submission landing mid-rebuild can be
// lost from the summaries. Run it when traffic is quiet and re-run if in doubt.

import type { Firestore } from "firebase-admin/firestore";
import { addSample, emptySummary } from "../../src/shared/aggregate";
import { COLLECTIONS, type SummaryCollection } from "../../src/shared/constants";
import { hwSummaryDocId, summaryDocId } from "../../src/shared/ids";
import type { BenchmarkDoc, SummaryDoc } from "../../src/shared/types";
import { adminDb } from "./admin";

const BATCH = 400;

async function replaceCollection(db: Firestore, name: SummaryCollection, docs: Map<string, SummaryDoc>) {
  const existing = await db.collection(name).select().get();
  const stale = existing.docs.filter((d) => !docs.has(d.id)).map((d) => d.ref);
  const writes = [
    ...stale.map((ref) => (b: FirebaseFirestore.WriteBatch) => b.delete(ref)),
    ...[...docs].map(([id, doc]) => (b: FirebaseFirestore.WriteBatch) => b.set(db.collection(name).doc(id), doc)),
  ];
  for (let i = 0; i < writes.length; i += BATCH) {
    const batch = db.batch();
    writes.slice(i, i + BATCH).forEach((w) => w(batch));
    await batch.commit();
  }
  console.log(`${name}: wrote ${docs.size}, deleted ${stale.length} stale.`);
}

async function main() {
  const write = process.argv.includes("--write");
  const db = adminDb();

  const snap = await db.collection(COLLECTIONS.benchmarks).get();
  const summaries = new Map<string, SummaryDoc>();
  const hw = new Map<string, SummaryDoc>();
  for (const d of snap.docs) {
    const b = d.data() as BenchmarkDoc;
    const id = summaryDocId(b.port_runtime, b.gpu_model, b.resolution);
    summaries.set(id, addSample(summaries.get(id) ?? emptySummary(b), b));
    const hwId = hwSummaryDocId(b.port_runtime, b.gpu_model, b.cpu_model, b.ram_gb, b.resolution);
    hw.set(hwId, addSample(hw.get(hwId) ?? { ...emptySummary(b), cpu_model: b.cpu_model, ram_gb: b.ram_gb }, b));
  }
  console.log(`${snap.size} benchmark(s) -> ${summaries.size} summaries, ${hw.size} hw_summaries.`);

  if (!write) {
    console.log("Dry run. Pass --write to replace both collections.");
    return;
  }
  await replaceCollection(db, COLLECTIONS.summaries, summaries);
  await replaceCollection(db, COLLECTIONS.hwSummaries, hw);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
